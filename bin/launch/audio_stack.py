#!/usr/bin/env python3
"""Houston 0.9 Python audio stack loader."""

from __future__ import annotations

import argparse
import json
import os
import pwd
import re
import shlex
import shutil
import socket
import subprocess
import sys
import time
from urllib.request import urlopen
from dataclasses import dataclass
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

try:
    from bin.launch import jack_graph
except Exception:  # pragma: no cover - script fallback
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
    from bin.launch import jack_graph

from backend.startup import span, event, write_status

try:
    from backend.uart_history import append_uart_history
except Exception:  # pragma: no cover - launch logging must stay non-fatal
    def append_uart_history(event: str, *, log_dir: Path | str | None = None, **fields: Any) -> None:
        return None

try:
    from backend.artemis_acp_runtime import VirtualRoutingNotSupported, apply_route_bytes, ping_firmware
    from backend.boot_audio_guard import write_boot_audio_guard
    from models.objects.base.route_contract import normalise_full_route, physical_order_fields, safe_route
except Exception:  # pragma: no cover - script fallback
    apply_route_bytes = None  # type: ignore[assignment]
    ping_firmware = None  # type: ignore[assignment]
    write_boot_audio_guard = None  # type: ignore[assignment]
    normalise_full_route = None  # type: ignore[assignment]
    safe_route = None  # type: ignore[assignment]

REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_STATUS_FILE = REPO_ROOT / "data" / "logs" / "loading_screen_status.json"
DEFAULT_LOADING_PID_FILE = REPO_ROOT / "data" / "logs" / "loading_screen.pid"
DEFAULT_ARTEMIS_UART_PORT = "/dev/ttyAMA0"
DEFAULT_ARTEMIS_UART_BAUDRATE = 460800
DEFAULT_GUITARIX_VERSION = "0.47.1"
DEFAULT_GUITARIX_HEADLESS = True
DEFAULT_GUITARIX_VERSION_FILE = Path("/etc/artemis/guitarix-source-version")
DEFAULT_METER_PORT_PRE = 7712
DEFAULT_METER_PORT_POST = 7713
# Keep the unmanaged/developer fallback aligned with the production 32/2
# profile. Managed production audio still comes exclusively from audio.env.
DEFAULT_JACK_FRAMES_PER_PERIOD = 32
DEFAULT_JACK_PERIODS = 2
ARTEMIS_AUDIO_ENV_KEYS = frozenset(
    {
        "ARTEMIS_AUDIO_CODEC",
        "ARTEMIS_PREEMPT_RT_EXPECTED",
        "ARTEMIS_JACK_SERVICE_MANAGED",
        "ARTEMIS_GUITARIX_SERVICE_MANAGED",
        "ARTEMIS_GUITARIX_EXECUTABLE",
        "ARTEMIS_AUDIO_IRQ_POLICY",
        "ARTEMIS_AUDIO_IRQ_AUDIT_PATTERN",
        "JACK_REALTIME",
        "JACK_REALTIME_PRIORITY",
        "JACK_NO_START_SERVER",
        "JACK_NO_AUDIO_RESERVATION",
        "JACK_SAMPLE_RATE",
        "JACK_FRAMES_PER_PERIOD",
        "JACK_PERIODS",
        "JACK_DEVICE",
        "JACK_PLAYBACK_DEVICE",
        "JACK_CAPTURE_DEVICE",
        "HOUSTON_JACK_LOG",
        "HOUSTON_GUITARIX_PORT_A",
        "HOUSTON_GUITARIX_PORT_B",
        "HOUSTON_GUITARIX_JACK_NAME_A",
        "HOUSTON_GUITARIX_JACK_NAME_B",
        "GUITARIX_JACK_CLIENT_MODE",
        "HOUSTON_METER_SERVICE",
        "HOUSTON_METER_PORT_PRE",
        "HOUSTON_METER_PORT_POST",
        "HOUSTON_METER_JACK_NAME_PRE",
        "HOUSTON_METER_JACK_NAME_POST",
    }
)
CS4282P_PLAYBACK_CONTROLS = ("OUT1 Volume", "OUT2 Volume")
CS4282P_CAPTURE_CONTROLS = ("IN1 Volume", "IN2 Volume")
CS4282P_FULL_SCALE = "100%"
DEFAULT_ARTEMIS_BASELINE_ROUTE = {
    "inputRouting": {"A": 1, "B": 2},
    "outputRouting": {"A": 1, "B": 2},
    "virtualLoop1Enabled": False,
    "virtualLoop2Enabled": False,
    "busASlots": [],
    "busBSlots": [],
    "globalMute": False,
    "busBPhaseInvert": False,
}


def env_bool(name: str, default: bool) -> bool:
    value = os.getenv(name)
    if value is None:
        return default
    return value.strip().lower() in {"1", "true", "yes", "on", "enabled"}


def env_int(name: str, default: int) -> int:
    try:
        return int(os.getenv(name, str(default)))
    except (TypeError, ValueError):
        return int(default)


def env_float(name: str, default: float) -> float:
    try:
        return float(os.getenv(name, str(default)))
    except (TypeError, ValueError):
        return float(default)


def load_artemis_audio_env() -> None:
    """Load the managed JACK profile without evaluating its values as shell."""

    path = Path(os.getenv("ARTEMIS_AUDIO_ENV_FILE", "/etc/artemis/audio.env"))
    try:
        lines = path.read_text(encoding="utf-8").splitlines()
    except OSError:
        return
    for line in lines:
        line = line.rstrip("\r")
        if not line or line.startswith(("#", ";")) or "=" not in line:
            continue
        key, value = line.split("=", 1)
        if key in ARTEMIS_AUDIO_ENV_KEYS:
            os.environ[key] = value

    # Start with the profile used when jackd started.
    boot_path = Path(os.getenv("ARTEMIS_JACK_BOOT_ENV_FILE", "/run/artemis-audio/buffer.env"))
    try:
        boot_values = dict(line.split("=", 1) for line in boot_path.read_text().splitlines() if "=" in line)
    except OSError:
        return
    profile = (boot_values.get("JACK_FRAMES_PER_PERIOD"), boot_values.get("JACK_PERIODS"))
    if profile in {("32", "2"), ("64", "2"), ("128", "2"), ("128", "3"), ("256", "2")}:
        os.environ["JACK_FRAMES_PER_PERIOD"], os.environ["JACK_PERIODS"] = profile

    # A Launchpad resize keeps the JACK process and its startup argv intact.
    # Accept the saved choice only once it matches the running server.
    if os.environ.get("ARTEMIS_JACK_SERVICE_MANAGED") == "1":
        preference = Path(os.getenv("ARTEMIS_JACK_BUFFER_FILE", "/data/artemis/config/jack-buffer-size"))
        try:
            selected = preference.read_text().strip()
        except (OSError, UnicodeError):
            return
        if selected in {"32", "64"} and selected != os.environ.get("JACK_FRAMES_PER_PERIOD"):
            if jack_runtime_value("jack_bufsize") == int(selected):
                os.environ["JACK_FRAMES_PER_PERIOD"] = selected


def houston_data_root() -> Path:
    configured = _clean_text(os.getenv("HOUSTON_DATA_DIR"))
    if configured:
        return Path(configured).expanduser().resolve()
    return (REPO_ROOT / "data").resolve()


def developer_jack_pid_file() -> Path:
    """Return the identity file for the JACK process Houston actually starts."""

    configured = _clean_text(os.getenv("HOUSTON_JACK_PID_FILE"))
    if configured:
        return Path(configured).expanduser().resolve()
    return (houston_data_root() / "run" / "houston" / "developer-jack.pid").resolve()


def process_start_ticks(pid: int, *, proc_root: Path = Path("/proc")) -> int | None:
    """Read Linux start ticks so a stale PID file cannot target a reused PID."""

    try:
        stat = (proc_root / str(int(pid)) / "stat").read_text(encoding="utf-8")
    except (OSError, ValueError):
        return None
    closing_paren = stat.rfind(")")
    if closing_paren < 0:
        return None
    fields = stat[closing_paren + 1 :].split()
    try:
        # The suffix starts at field 3 (state); starttime is field 22.
        return int(fields[19])
    except (IndexError, ValueError):
        return None


def write_developer_jack_owner(pid: int, *, pid_file: Path | None = None) -> tuple[int, int]:
    """Atomically persist the exact developer JACK process identity."""

    resolved_pid = int(pid)
    start_ticks = process_start_ticks(resolved_pid)
    if start_ticks is None:
        raise RuntimeError(f"could not read start time for jackd pid {resolved_pid}")
    target = pid_file or developer_jack_pid_file()
    target.parent.mkdir(parents=True, exist_ok=True)
    temporary = target.with_name(f".{target.name}.{resolved_pid}.tmp")
    try:
        temporary.write_text(f"{resolved_pid} {start_ticks}\n", encoding="utf-8")
        temporary.chmod(0o600)
        os.replace(temporary, target)
    finally:
        try:
            temporary.unlink()
        except FileNotFoundError:
            pass
    return resolved_pid, start_ticks


def clear_developer_jack_owner(
    identity: tuple[int, int],
    *,
    pid_file: Path | None = None,
) -> None:
    """Remove an identity file only when it still describes our process."""

    target = pid_file or developer_jack_pid_file()
    try:
        values = target.read_text(encoding="utf-8").split()
        recorded = (int(values[0]), int(values[1]))
    except (OSError, ValueError, IndexError):
        return
    if recorded != identity:
        return
    try:
        target.unlink()
    except FileNotFoundError:
        pass


@dataclass
class StepReporter:
    status_file: Path
    total_steps: int

    def __post_init__(self) -> None:
        self.completed_steps = 0
        self.status_file.parent.mkdir(parents=True, exist_ok=True)

    def update(self, message: str, detail: str = "", *, completed: bool = False) -> None:
        if completed:
            self.completed_steps = min(self.total_steps, self.completed_steps + 1)
        progress = self.completed_steps / max(1, self.total_steps)
        payload = {
            "title": "Houston",
            "message": message,
            "detail": detail,
            "completed": self.completed_steps,
            "total": self.total_steps,
            "progress": progress,
        }
        write_status(path=self.status_file, **payload)
        event("audio.progress", "updated", message=message, detail=detail)
        print(f"[audio] {self.completed_steps}/{self.total_steps} {message}" + (f" - {detail}" if detail else ""))


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Launch the Houston audio stack")
    parser.add_argument("--status-file", default=os.getenv("HOUSTON_LOADING_SCREEN_STATUS_FILE", str(DEFAULT_STATUS_FILE)))
    parser.add_argument("--loading-screen-pid-file", default=os.getenv("HOUSTON_LOADING_SCREEN_PID_FILE", str(DEFAULT_LOADING_PID_FILE)))
    parser.add_argument("--log-dir", default=os.getenv("HOUSTON_AUDIO_LOG_DIR", str(REPO_ROOT / "data" / "logs")))
    parser.add_argument("--strict", action="store_true", default=env_bool("HOUSTON_AUDIO_STRICT", False))
    parser.add_argument("--no-loading-screen", action="store_true", default=not env_bool("HOUSTON_LOADING_SCREEN", True))
    parser.add_argument("--defer-meters", action="store_true")
    parser.add_argument("--meters-only", action="store_true")
    return parser.parse_args(argv)


def gui_session_available() -> bool:
    return bool(os.getenv("DISPLAY") or os.getenv("WAYLAND_DISPLAY"))


def start_loading_screen(status_file: Path, pid_file: Path, *, disabled: bool) -> int | None:
    if disabled or not gui_session_available():
        return None
    script = Path(__file__).resolve().with_name("loading_screen.py")
    if not script.exists():
        return None
    log_path = status_file.parent / "loading_screen.log"
    log_path.parent.mkdir(parents=True, exist_ok=True)
    with open(log_path, "ab", buffering=0) as log:
        process = subprocess.Popen(
            [sys.executable, str(script), "--status-file", str(status_file)],
            cwd=str(REPO_ROOT),
            stdout=log,
            stderr=log,
            start_new_session=True,
        )
    pid_file.parent.mkdir(parents=True, exist_ok=True)
    pid_file.write_text(f"{process.pid}\n", encoding="utf-8")
    return process.pid


def _clean_text(value: Any) -> str:
    return str(value or "").strip()


def _default_artemis_home() -> Path:
    configured = _clean_text(os.getenv("ARTEMIS_HOME"))
    if configured:
        return Path(configured).expanduser()

    home = Path.home()
    if home.name != "root":
        return home

    try:
        return Path(pwd.getpwnam("artemis").pw_dir).expanduser()
    except KeyError:
        return home


def _candidate_fw_roots() -> tuple[Path, ...]:
    artemis_home = _default_artemis_home()
    return (
        artemis_home / "artemis-fw",
        REPO_ROOT.parent / "artemis-fw",
    )


def artemis_fw_root() -> Path:
    for env_name in ("HOUSTON_ARTEMIS_FW_ROOT", "ARTEMIS_FW_ROOT"):
        configured_root = _clean_text(os.getenv(env_name))
        if configured_root:
            return Path(configured_root).expanduser().resolve()

    candidates = _candidate_fw_roots()
    for candidate in candidates:
        if candidate.exists():
            return candidate.resolve()

    return candidates[0].resolve()


def artemis_uart_port(port: str | None = None) -> str:
    explicit_port = _clean_text(port)
    if explicit_port:
        return explicit_port
    for env_name in ("HOUSTON_SERIAL_PORT", "HOUSTON_ARTEMIS_UART"):
        configured_port = _clean_text(os.getenv(env_name))
        if configured_port:
            return configured_port
    return DEFAULT_ARTEMIS_UART_PORT


def artemis_uart_baudrate(baudrate: int | None = None) -> int:
    if baudrate is not None:
        return int(baudrate)
    serial_baudrate = _clean_text(os.getenv("HOUSTON_SERIAL_BAUDRATE"))
    if serial_baudrate:
        return env_int("HOUSTON_SERIAL_BAUDRATE", DEFAULT_ARTEMIS_UART_BAUDRATE)
    return env_int("HOUSTON_ARTEMIS_BAUDRATE", DEFAULT_ARTEMIS_UART_BAUDRATE)


def uart_bootstrap_log_path(log_dir: Path) -> Path:
    return log_dir / "uart-bootstrap.log"


def append_uart_bootstrap_log(log_dir: Path, message: str) -> None:
    log_path = uart_bootstrap_log_path(log_dir)
    log_path.parent.mkdir(parents=True, exist_ok=True)
    with open(log_path, "a", encoding="utf-8") as log:
        log.write(f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] {message}\n")


def artemis_fw_tools_ready(venv_python: Path) -> bool:
    """Return whether the firmware venv can run the reset helper."""
    if not venv_python.is_file():
        return False
    try:
        result = subprocess.run(
            [str(venv_python), "-c", "import gpiod, serial"],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            check=False,
            timeout=5.0,
        )
    except (OSError, subprocess.TimeoutExpired):
        return False
    return result.returncode == 0


def ensure_artemis_fw_tools(fw_root: Path, log_dir: Path) -> bool:
    venv_python = fw_root / "venv" / "bin" / "python"
    if artemis_fw_tools_ready(venv_python):
        return True

    if venv_python.exists():
        append_uart_bootstrap_log(
            log_dir,
            f"Artemis firmware environment is incomplete; repairing it with tools/init.sh: {venv_python}",
        )

    init_script = fw_root / "tools" / "init.sh"
    if not init_script.exists():
        detail = f"Artemis firmware init script not found, continuing with reset helper: {init_script}"
        append_uart_bootstrap_log(log_dir, detail)
        append_uart_history("uart_bootstrap.fw_init.skipped", log_dir=log_dir, cwd=str(fw_root), detail=detail)
        return True

    command = [os.getenv("HOUSTON_ARTEMIS_FW_INIT_SHELL", "bash"), "./tools/init.sh"]
    timeout_seconds = env_float("HOUSTON_ARTEMIS_FW_INIT_TIMEOUT_SECONDS", 180.0)
    log_path = uart_bootstrap_log_path(log_dir)
    log_path.parent.mkdir(parents=True, exist_ok=True)
    append_uart_history("uart_bootstrap.fw_init.begin", log_dir=log_dir, command=command, cwd=str(fw_root))

    try:
        init_env = os.environ.copy()
        # Updating pip is unrelated to runtime readiness and can consume the
        # entire launch timeout on an intermittently connected device.
        init_env.setdefault("ARTEMIS_SKIP_PIP_UPGRADE", "1")
        with open(log_path, "ab", buffering=0) as log:
            log.write(f"\n[{time.strftime('%Y-%m-%d %H:%M:%S')}] Starting: {shlex.join(command)} cwd={fw_root}\n".encode("utf-8"))
            result = subprocess.run(
                command,
                cwd=str(fw_root),
                stdout=log,
                stderr=log,
                check=False,
                timeout=timeout_seconds,
                env=init_env,
            )
            log.write(f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] Firmware init exited {result.returncode}\n".encode("utf-8"))
    except (OSError, subprocess.TimeoutExpired) as exc:
        append_uart_bootstrap_log(log_dir, f"Artemis firmware init failed: {exc}")
        append_uart_history("uart_bootstrap.fw_init.error", log_dir=log_dir, command=command, cwd=str(fw_root), error=str(exc))
        return False

    append_uart_history(
        "uart_bootstrap.fw_init.success" if result.returncode == 0 else "uart_bootstrap.fw_init.error",
        log_dir=log_dir,
        command=command,
        cwd=str(fw_root),
        exitCode=result.returncode,
    )
    if result.returncode != 0:
        return False

    ready = artemis_fw_tools_ready(venv_python)
    if not ready:
        detail = f"Firmware init completed but required modules gpiod and serial are unavailable in {venv_python}."
        append_uart_bootstrap_log(log_dir, detail)
        append_uart_history("uart_bootstrap.fw_init.error", log_dir=log_dir, cwd=str(fw_root), error=detail)
    return ready


def run_artemis_reset(fw_root: Path, log_dir: Path) -> bool:
    log_path = uart_bootstrap_log_path(log_dir)
    if not env_bool("HOUSTON_ARTEMIS_RESET", True):
        append_uart_bootstrap_log(log_dir, "Skipping Artemis reset because HOUSTON_ARTEMIS_RESET is disabled.")
        append_uart_history("uart_bootstrap.reset.skipped", log_dir=log_dir, cwd=str(fw_root))
        return True

    if not ensure_artemis_fw_tools(fw_root, log_dir):
        return False

    script = fw_root / "tools/reset.sh"
    command = [os.getenv("HOUSTON_ARTEMIS_RESET_SHELL", "bash"), "./tools/reset.sh"]
    append_uart_history(
        "uart_bootstrap.reset.begin",
        log_dir=log_dir,
        command=command,
        cwd=str(fw_root),
    )
    if not script.exists():
        detail = f"Artemis reset script not found: {script}"
        append_uart_bootstrap_log(log_dir, detail)
        append_uart_history("uart_bootstrap.reset.error", log_dir=log_dir, command=command, cwd=str(fw_root), error=detail)
        return False

    timeout_seconds = env_float("HOUSTON_ARTEMIS_RESET_TIMEOUT_SECONDS", 20.0)
    log_path.parent.mkdir(parents=True, exist_ok=True)
    try:
        with open(log_path, "ab", buffering=0) as log:
            log.write(f"\n[{time.strftime('%Y-%m-%d %H:%M:%S')}] Starting: {shlex.join(command)} cwd={fw_root}\n".encode("utf-8"))
            result = subprocess.run(
                command,
                cwd=str(fw_root),
                stdout=log,
                stderr=log,
                check=False,
                timeout=timeout_seconds,
            )
            log.write(f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] Reset exited {result.returncode}\n".encode("utf-8"))
    except (OSError, subprocess.TimeoutExpired) as exc:
        append_uart_bootstrap_log(log_dir, f"Artemis reset failed: {exc}")
        append_uart_history(
            "uart_bootstrap.reset.error",
            log_dir=log_dir,
            command=command,
            cwd=str(fw_root),
            error=str(exc),
        )
        return False

    append_uart_history(
        "uart_bootstrap.reset.success" if result.returncode == 0 else "uart_bootstrap.reset.error",
        log_dir=log_dir,
        command=command,
        cwd=str(fw_root),
        exitCode=result.returncode,
    )
    return result.returncode == 0


def ping_artemis_uart(fw_root: Path, log_dir: Path, *, port: str | None = None, baudrate: int | None = None) -> bool:
    resolved_port = artemis_uart_port(port)
    resolved_baudrate = artemis_uart_baudrate(baudrate)
    timeout_seconds = env_float("HOUSTON_ARTEMIS_UART_TIMEOUT_SECONDS", 0.25)
    retries = env_int("HOUSTON_ARTEMIS_UART_RETRIES", 2)
    append_uart_history(
        "uart_bootstrap.ping.begin",
        log_dir=log_dir,
        port=resolved_port,
        baudrate=resolved_baudrate,
        timeout=timeout_seconds,
        retries=retries,
    )
    try:
        if ping_firmware is None:
            raise RuntimeError("Artemis ACP ping helper is unavailable.")
        result = ping_firmware(
            port=resolved_port,
            baudrate=resolved_baudrate,
            timeout=timeout_seconds,
            retries=retries,
            fw_root=fw_root,
        )
    except Exception as exc:
        append_uart_bootstrap_log(log_dir, f"Native ACP PING failed on {resolved_port} @ {resolved_baudrate}: {exc}")
        append_uart_history(
            "uart_bootstrap.ping.error",
            log_dir=log_dir,
            port=resolved_port,
            baudrate=resolved_baudrate,
            timeout=timeout_seconds,
            retries=retries,
            error=str(exc),
        )
        return False

    append_uart_bootstrap_log(log_dir, f"Native ACP PING succeeded on {resolved_port} @ {resolved_baudrate}.")
    append_uart_history(
        "uart_bootstrap.ping.success",
        log_dir=log_dir,
        port=resolved_port,
        baudrate=resolved_baudrate,
        timeout=timeout_seconds,
        retries=retries,
        result=result,
    )
    return True


def artemis_baseline_commands() -> list[str]:
    raw_value = os.getenv("HOUSTON_ARTEMIS_BASELINE_COMMANDS")
    if raw_value is None:
        return []
    raw_commands = _clean_text(raw_value)
    if not raw_commands:
        return []
    return [command.strip() for command in raw_commands.split(",") if command.strip()]


def artemis_baseline_detail() -> str:
    commands = artemis_baseline_commands()
    if commands:
        return "unsafe bootstrap commands are disabled"
    return "muted preset-route handoff"


def _persisted_boot_route(data_root: Path) -> tuple:
    """Resolve the last desired topology without trusting malformed state."""

    fallback = safe_route() if safe_route is not None else None
    fallback_route = (
        int(fallback.route_iov),
        int(fallback.route_slots),
        int(fallback.route_misc),
        fallback.virtual_route,
        fallback.physical_order,
    ) if fallback is not None else (0x5A, 1, 0xC0, None, None)
    payload = _load_state_payload(data_root / "objects" / "firmware-route-state.json")
    desired = payload.get("desired")
    if not isinstance(desired, dict) or normalise_full_route is None:
        return fallback_route
    try:
        route = normalise_full_route(
            desired.get("routeIov", desired.get("route_iov")),
            desired.get("routeSlots", desired.get("route_slots")),
            desired.get("routeMisc", desired.get("route_misc")),
            virtual_route=desired.get("virtualRoute", desired.get("virtual_route")),
            physical_order=desired.get("physicalOrder", desired.get("physical_order")),
        )
    except (TypeError, ValueError):
        return fallback_route
    return int(route.route_iov), int(route.route_slots), int(route.route_misc), route.virtual_route, route.physical_order


def apply_artemis_uart_baseline(
    fw_root: Path,
    log_dir: Path,
    *,
    port: str | None = None,
    baudrate: int | None = None,
) -> bool:
    commands = artemis_baseline_commands()

    resolved_port = artemis_uart_port(port)
    resolved_baudrate = artemis_uart_baudrate(baudrate)
    timeout_seconds = env_float("HOUSTON_ARTEMIS_BASELINE_TIMEOUT_SECONDS", 0.5)
    retries = env_int("HOUSTON_ARTEMIS_BASELINE_RETRIES", 2)
    append_uart_history(
        "uart_bootstrap.baseline.begin",
        log_dir=log_dir,
        commands=commands,
        port=resolved_port,
        baudrate=resolved_baudrate,
        timeout=timeout_seconds,
        retries=retries,
    )
    if commands:
        message = "HOUSTON_ARTEMIS_BASELINE_COMMANDS is disabled; use the explicit unsafe runtime diagnostic API instead."
        append_uart_bootstrap_log(log_dir, message)
        append_uart_history(
            "uart_bootstrap.baseline.error",
            log_dir=log_dir,
            commands=commands,
            port=resolved_port,
            baudrate=resolved_baudrate,
            timeout=timeout_seconds,
            retries=retries,
            error=message,
        )
        return False

    if apply_route_bytes is None or write_boot_audio_guard is None:
        message = "Houston boot-mute helpers are unavailable."
        append_uart_bootstrap_log(log_dir, message)
        append_uart_history("uart_bootstrap.boot_guard.error", log_dir=log_dir, error=message)
        return False

    # Artemis comes out of reset with its hard global-mute relay open. Reapply
    # the last desired topology with that mute explicitly retained, then hand
    # ownership to the backend. The first successful preset scene transaction
    # is the sole operation allowed to remove this cross-process guard.
    route_iov, route_slots, target_misc, virtual_route, physical_order = _persisted_boot_route(houston_data_root())
    muted_misc = target_misc | 0x01
    virtual_fields = {"virtualRoute": {"v1": virtual_route[0], "v2": virtual_route[1]}} if virtual_route is not None else {}

    virtual_fields.update(physical_order_fields(physical_order, camel_case=True))

    def apply_muted_route(iov: int) -> dict[str, Any]:
        return apply_route_bytes(
            iov,
            route_slots,
            muted_misc,
            group="bootstrap",
            source="Houston Boot Audio Guard",
            port=resolved_port,
            baudrate=resolved_baudrate,
            timeout=timeout_seconds,
            retries=retries,
            fw_root=fw_root,
            **({"virtual_route": virtual_route} if virtual_route is not None else {}),
            **physical_order_fields(physical_order),
        )

    try:
        try:
            result = apply_muted_route(route_iov)
        except VirtualRoutingNotSupported:
            if virtual_route is not None or route_iov & 0x0A == 0x0A:
                raise
            # Rev-e cannot replay a legacy paired-loop cache. Startup owns
            # global mute, so keep its physical topology with both virtual
            # loops bypassed; explicit preset selection owns migration later.
            route_iov |= 0x0A
            result = apply_muted_route(route_iov)
            append_uart_bootstrap_log(log_dir, "Legacy paired virtual loops bypassed for muted startup; saved presets are unchanged.")
        applied = result.get("applied", {}) if isinstance(result, dict) else {}
        acknowledged = (
            int(applied.get("routeIov")) == route_iov
            and int(applied.get("routeSlots")) == route_slots
            and int(applied.get("routeMisc")) == muted_misc
            and applied.get("virtualRoute") == virtual_fields.get("virtualRoute")
            and applied.get("physicalOrder") == virtual_fields.get("physicalOrder")
        )
        if not acknowledged:
            raise RuntimeError("firmware acknowledged a different boot-mute route")
        guard = write_boot_audio_guard(
            houston_data_root(),
            target={"routeIov": route_iov, "routeSlots": route_slots, "routeMisc": target_misc, **virtual_fields},
            applied=applied,
        )
    except Exception as exc:
        append_uart_bootstrap_log(log_dir, f"Boot audio guard failed: {exc}")
        append_uart_history("uart_bootstrap.boot_guard.error", log_dir=log_dir, error=str(exc))
        return False

    append_uart_bootstrap_log(
        log_dir,
        f"Boot audio guard retained on route 0x{route_iov:02X}/{route_slots}/{muted_misc}.",
    )
    append_uart_history("uart_bootstrap.boot_guard.engaged", log_dir=log_dir, result=guard)

    append_uart_history(
        "uart_bootstrap.baseline.success",
        log_dir=log_dir,
        commands=commands,
        port=resolved_port,
        baudrate=resolved_baudrate,
        timeout=timeout_seconds,
        retries=retries,
    )
    return True


def ensure_uart_bootstrap(reporter: StepReporter, log_dir: Path) -> bool:
    if not env_bool("HOUSTON_UART_BOOTSTRAP", True):
        reporter.update("Motherboard UART Skipped", "HOUSTON_UART_BOOTSTRAP is disabled.", completed=True)
        append_uart_history("uart_bootstrap.skipped", log_dir=log_dir)
        return True

    fw_root = artemis_fw_root()
    port = artemis_uart_port()
    baudrate = artemis_uart_baudrate()
    reporter.update("Resetting Motherboard Firmware", f"Running tools/reset.sh in {fw_root}.")
    if not run_artemis_reset(fw_root, log_dir):
        reporter.update("Motherboard Reset Failed", f"Check {uart_bootstrap_log_path(log_dir)}.", completed=True)
        return False

    settle_seconds = env_float("HOUSTON_ARTEMIS_UART_SETTLE_SECONDS", 0.75)
    if settle_seconds > 0:
        time.sleep(settle_seconds)

    reporter.update("Checking Motherboard Firmware", f"Native ACP ping on {port} @ {baudrate}.")
    if not ping_artemis_uart(fw_root, log_dir, port=port, baudrate=baudrate):
        reporter.update("Motherboard Firmware Unavailable", f"Check {uart_bootstrap_log_path(log_dir)}.", completed=True)
        return False

    reporter.update("Preparing Motherboard Route Recovery", artemis_baseline_detail())
    if not apply_artemis_uart_baseline(fw_root, log_dir, port=port, baudrate=baudrate):
        reporter.update("Motherboard Baseline Failed", f"Check {uart_bootstrap_log_path(log_dir)}.", completed=True)
        return False

    reporter.update("Motherboard Firmware Ready", f"Native ACP ping responded on {port}; boot mute retained.", completed=True)
    return True


def pcm3060_card_line() -> str:
    cards_path = Path("/proc/asound/cards")
    if not cards_path.exists():
        return ""
    for line in cards_path.read_text(encoding="utf-8", errors="ignore").splitlines():
        if "pcm3060" in line.lower():
            return line.strip()
    return ""


def pcm3060_card_index() -> str:
    line = pcm3060_card_line()
    if not line:
        return ""
    return line.split("[", 1)[0].strip()


def cs4282p_card_line() -> str:
    cards_path = Path("/proc/asound/cards")
    if not cards_path.exists():
        return ""
    for line in cards_path.read_text(encoding="utf-8", errors="ignore").splitlines():
        if "cs4282p" in line.lower():
            return line.strip()
    return ""


def cs4282p_card_index() -> str:
    line = cs4282p_card_line()
    if not line:
        return ""
    return line.split("[", 1)[0].strip()


def artemis_audio_codec() -> str:
    configured = _clean_text(os.getenv("ARTEMIS_AUDIO_CODEC")).lower()
    if configured in {"cs4282p", "pcm3060", "none"}:
        return configured
    if cs4282p_card_line():
        return "cs4282p"
    if pcm3060_card_line():
        return "pcm3060"
    return ""


def tascam_us_1x2_card_line() -> str:
    cards_path = Path("/proc/asound/cards")
    if not cards_path.exists():
        return ""
    needles = ("tascam", "us-1x2", "us1x2")
    for line in cards_path.read_text(encoding="utf-8", errors="ignore").splitlines():
        lowered = line.lower()
        if any(needle in lowered for needle in needles):
            return line.strip()
    return ""


def tascam_us_1x2_card_index() -> str:
    line = tascam_us_1x2_card_line()
    if not line:
        return ""
    return line.split("[", 1)[0].strip()


def _alsa_duplex_devices_visible(card_index: str) -> bool:
    pcm_path = Path("/proc/asound/pcm")
    if not card_index or not pcm_path.exists():
        return False
    playback = False
    capture = False
    prefix = f"{int(card_index):02d}-"
    for line in pcm_path.read_text(encoding="utf-8", errors="ignore").splitlines():
        if not line.strip().startswith(prefix):
            continue
        lowered = line.lower()
        playback = playback or "playback" in lowered
        capture = capture or "capture" in lowered
    return playback and capture


def pcm3060_devices_visible() -> bool:
    return _alsa_duplex_devices_visible(pcm3060_card_index())


def cs4282p_devices_visible() -> bool:
    return _alsa_duplex_devices_visible(cs4282p_card_index())


def _process_stays_running(command: list[str], run_seconds: float = 0.35) -> tuple[subprocess.Popen[bytes], bool]:
    process = subprocess.Popen(command, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    deadline = time.monotonic() + max(0.05, float(run_seconds))
    while time.monotonic() < deadline:
        if process.poll() is not None:
            return process, False
        time.sleep(0.03)
    return process, process.poll() is None


def _terminate_probe(process: subprocess.Popen[bytes]) -> None:
    if process.poll() is not None:
        return
    process.terminate()
    try:
        process.wait(timeout=0.5)
    except subprocess.TimeoutExpired:
        process.kill()
        process.wait(timeout=0.5)


def pcm3060_streams_ready() -> bool:
    if not env_bool("HOUSTON_PCM3060_STREAM_PROBE", True):
        return pcm3060_devices_visible()
    if not (shutil.which("arecord") and shutil.which("aplay")):
        return pcm3060_devices_visible()
    card_index = pcm3060_card_index()
    if not card_index:
        return False
    sample_rate = os.getenv("JACK_SAMPLE_RATE", "48000")
    sample_format = os.getenv("HOUSTON_PCM3060_PROBE_FORMAT", "S24_LE")
    capture_command = [
        "arecord",
        "-q",
        "-D",
        f"hw:{card_index},1",
        "-f",
        sample_format,
        "-r",
        sample_rate,
        "-c",
        "2",
        "/dev/null",
    ]
    playback_command = [
        "aplay",
        "-q",
        "-D",
        f"hw:{card_index},0",
        "-f",
        sample_format,
        "-r",
        sample_rate,
        "-c",
        "2",
        "/dev/zero",
    ]
    processes: list[subprocess.Popen[bytes]] = []
    try:
        capture_process, capture_ok = _process_stays_running(capture_command)
        processes.append(capture_process)
        playback_process, playback_ok = _process_stays_running(playback_command)
        processes.append(playback_process)
        return capture_ok and playback_ok
    except Exception:
        return False
    finally:
        for process in processes:
            _terminate_probe(process)


def cs4282p_streams_ready() -> bool:
    if not env_bool("HOUSTON_CS4282P_STREAM_PROBE", True):
        return cs4282p_devices_visible()
    if not (shutil.which("arecord") and shutil.which("aplay")):
        return cs4282p_devices_visible()
    card_index = cs4282p_card_index()
    if not card_index:
        return False
    sample_rate = os.getenv("JACK_SAMPLE_RATE", "48000")
    sample_format = os.getenv("HOUSTON_CS4282P_PROBE_FORMAT", "S32_LE")
    capture_command = [
        "arecord",
        "-q",
        "-D",
        f"hw:{card_index},0",
        "-f",
        sample_format,
        "-r",
        sample_rate,
        "-c",
        "2",
        "/dev/null",
    ]
    playback_command = [
        "aplay",
        "-q",
        "-D",
        f"hw:{card_index},0",
        "-f",
        sample_format,
        "-r",
        sample_rate,
        "-c",
        "2",
        "/dev/zero",
    ]
    processes: list[subprocess.Popen[bytes]] = []
    try:
        capture_process, capture_ok = _process_stays_running(capture_command)
        processes.append(capture_process)
        playback_process, playback_ok = _process_stays_running(playback_command)
        processes.append(playback_process)
        return capture_ok and playback_ok
    except Exception:
        return False
    finally:
        for process in processes:
            _terminate_probe(process)


def recover_pcm3060_driver() -> bool:
    if not env_bool("HOUSTON_PCM3060_DRIVER_RECOVERY", True):
        return False
    if not shutil.which("sudo"):
        return False
    commands = (
        ["sudo", "-n", "modprobe", "-r", "snd_soc_artemis_pcm3060"],
        ["sudo", "-n", "modprobe", "snd_soc_artemis_pcm3060"],
    )
    for command in commands:
        try:
            result = subprocess.run(
                command,
                check=False,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=4.0,
            )
        except (OSError, subprocess.TimeoutExpired):
            return False
        if result.returncode != 0:
            return False
        time.sleep(0.75)
    return True


def wait_for_audio_devices(timeout_seconds: float) -> bool:
    codec = artemis_audio_codec()
    if codec == "cs4282p":
        devices_ready = cs4282p_devices_visible
        streams_ready = cs4282p_streams_ready
    elif codec == "pcm3060":
        devices_ready = pcm3060_devices_visible
        streams_ready = pcm3060_streams_ready
    else:
        return True
    deadline = time.monotonic() + max(0.2, float(timeout_seconds))
    while time.monotonic() < deadline:
        if devices_ready() and streams_ready():
            return True
        time.sleep(0.25)
    return devices_ready() and streams_ready()


def configure_pcm3060_mixer(log_dir: Path | None = None) -> None:
    if not shutil.which("amixer"):
        return
    log_path = None
    if log_dir is not None:
        log_dir.mkdir(parents=True, exist_ok=True)
        log_path = log_dir / "pcm3060-mixer.log"
    card = pcm3060_card_index() or _clean_text(os.getenv("HOUSTON_PCM3060_CARD")) or "PCM3060"
    command = ["amixer", "-c", card, "sset", "Master", "88%"]
    try:
        result = subprocess.run(command, check=False, capture_output=True, text=True, timeout=2.0)
    except (OSError, subprocess.TimeoutExpired) as exc:
        if log_path is not None:
            with open(log_path, "a", encoding="utf-8") as log:
                log.write(f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] {shlex.join(command)} failed: {exc}\n")
        return
    if log_path is not None:
        with open(log_path, "a", encoding="utf-8") as log:
            log.write(f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] {shlex.join(command)} exited {result.returncode}\n")
            if result.stdout:
                log.write(result.stdout)
            if result.stderr:
                log.write(result.stderr)


def configure_cs4282p_mixer(log_dir: Path | None = None) -> bool:
    """Enable ADCs/DACs, remove input DC, and set codec volumes to full scale."""
    log_path = None
    if log_dir is not None:
        log_dir.mkdir(parents=True, exist_ok=True)
        log_path = log_dir / "cs4282p-mixer.log"
    if not shutil.which("amixer"):
        if log_path is not None:
            with open(log_path, "a", encoding="utf-8") as log:
                log.write(f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] amixer is unavailable\n")
        return False
    card = (
        cs4282p_card_index()
        or _clean_text(os.getenv("ARTEMIS_CS4282P_CARD"))
        or _clean_text(os.getenv("HOUSTON_CS4282P_CARD"))
        or "CS4282P"
    )
    commands = [
        ["amixer", "-c", card, "cset", "name=ADC12 Enable Switch", "on"],
        ["amixer", "-c", card, "cset", "name=IN HPF Switch", "on"],
        ["amixer", "-c", card, "cset", "name=DAC12 Enable Switch", "on"],
        ["amixer", "-c", card, "cset", "name=Output Ramp Up", "4ms/6dB"],
        ["amixer", "-c", card, "cset", "name=Output Ramp Down", "4ms/6dB"],
    ]
    commands.extend(
        ["amixer", "-c", card, "cset", f"name={control_name}", CS4282P_FULL_SCALE]
        for control_name in CS4282P_PLAYBACK_CONTROLS
    )
    commands.extend(
        ["amixer", "-c", card, "cset", f"name={control_name}", CS4282P_FULL_SCALE]
        for control_name in CS4282P_CAPTURE_CONTROLS
    )
    configured = True
    for command in commands:
        try:
            result = subprocess.run(command, check=False, capture_output=True, text=True, timeout=2.0)
        except (OSError, subprocess.TimeoutExpired) as exc:
            configured = False
            if log_path is not None:
                with open(log_path, "a", encoding="utf-8") as log:
                    log.write(f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] {shlex.join(command)} failed: {exc}\n")
            continue
        if result.returncode != 0:
            configured = False
        if log_path is not None:
            with open(log_path, "a", encoding="utf-8") as log:
                log.write(f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] {shlex.join(command)} exited {result.returncode}\n")
                if result.stdout:
                    log.write(result.stdout)
                if result.stderr:
                    log.write(result.stderr)
    return configured


def jack_profile_args() -> list[str]:
    tascam_card_index = tascam_us_1x2_card_index()
    codec = artemis_audio_codec()
    sample_rate = os.getenv("JACK_SAMPLE_RATE", "48000")
    frames = os.getenv(
        "JACK_FRAMES_PER_PERIOD",
        os.getenv("PYTARIX_JACK_FRAMES_PER_PERIOD", str(DEFAULT_JACK_FRAMES_PER_PERIOD)),
    )
    periods = os.getenv("JACK_PERIODS", str(DEFAULT_JACK_PERIODS))
    jack_device = os.getenv("JACK_DEVICE", "").strip()
    capture_device = os.getenv("JACK_CAPTURE_DEVICE", "").strip()
    playback_device = os.getenv("JACK_PLAYBACK_DEVICE", "").strip()
    if codec == "cs4282p":
        card_index = cs4282p_card_index()
        capture_subdevice = "0"
    elif codec == "pcm3060":
        card_index = pcm3060_card_index()
        capture_subdevice = "1"
    else:
        card_index = ""
        capture_subdevice = "0"

    args = ["jackd"]
    if env_bool("JACK_REALTIME", True):
        args.append("-R")
        realtime_priority = _clean_text(os.getenv("JACK_REALTIME_PRIORITY", "80"))
        try:
            priority = int(realtime_priority)
        except ValueError:
            priority = 0
        if 1 <= priority <= 99:
            args.extend(["-P", str(priority)])
    else:
        args.append("-r")
    args.extend(["-d", "alsa"])
    if jack_device:
        args.extend(["-d", jack_device])
    elif playback_device and playback_device == capture_device:
        args.extend(["-d", playback_device, "-i", "2", "-o", "2"])
    elif codec == "cs4282p" and card_index and not playback_device and not capture_device:
        args.extend(["-d", f"hw:{card_index},0", "-i", "2", "-o", "2"])
    elif card_index:
        args.extend(
            [
                "-P",
                playback_device or f"hw:{card_index},0",
                "-C",
                capture_device or f"hw:{card_index},{capture_subdevice}",
                "-i",
                "2",
                "-o",
                "2",
            ]
        )
    elif tascam_card_index:
        args.extend(["-d", f"hw:{tascam_card_index}"])
    else:
        if playback_device:
            args.extend(["-P", playback_device])
        if capture_device:
            args.extend(["-C", capture_device])
    args.extend(["-r", sample_rate, "-p", frames, "-n", periods])
    return args


def jack_runtime_value(tool: str) -> int | None:
    executable = shutil.which(tool)
    if executable is None:
        return None
    try:
        env = os.environ.copy()
        env["JACK_NO_START_SERVER"] = "1"
        result = subprocess.run(
            [executable],
            check=False,
            capture_output=True,
            text=True,
            timeout=2.0,
            env=env,
        )
    except (OSError, subprocess.TimeoutExpired):
        return None
    if result.returncode != 0:
        return None
    value = result.stdout.strip()
    return int(value) if value.isdecimal() else None


def managed_jack_profile_status() -> tuple[bool, str]:
    expected_rate = env_int("JACK_SAMPLE_RATE", 48000)
    expected_frames = env_int("JACK_FRAMES_PER_PERIOD", DEFAULT_JACK_FRAMES_PER_PERIOD)
    expected_periods = env_int("JACK_PERIODS", DEFAULT_JACK_PERIODS)
    expected_priority = env_int("JACK_REALTIME_PRIORITY", 80)
    actual_rate = jack_runtime_value("jack_samplerate")
    command = jack_process_arguments()
    # Query the live server.  Its buffer can drift from the jackd startup
    # command line if another client attempted a live resize.
    actual_frames = jack_runtime_value("jack_bufsize")
    actual_periods = jack_process_argument(command, "-n")
    actual_priority = jack_process_argument(command, "-P")
    device_ok, actual_device, expected_device = jack_alsa_device_status(command)
    detail = (
        f"rate={actual_rate if actual_rate is not None else 'unknown'}/{expected_rate}, "
        f"frames={actual_frames if actual_frames is not None else 'unknown'}/{expected_frames}, "
        f"periods={actual_periods if actual_periods is not None else 'unknown'}/{expected_periods}, "
        f"priority={actual_priority if actual_priority is not None else 'unknown'}/{expected_priority}, "
        f"device={actual_device}/{expected_device}"
    )
    ok = (
        actual_rate == expected_rate
        and actual_frames == expected_frames
        and actual_periods == expected_periods
        and actual_priority == expected_priority
        and device_ok
    )
    return ok, detail


def jack_process_arguments() -> list[str]:
    if shutil.which("pgrep") is None:
        return []
    for process_name in ("jackd", "jackdmp"):
        try:
            result = subprocess.run(
                ["pgrep", "-x", process_name],
                check=False,
                capture_output=True,
                text=True,
                timeout=0.8,
            )
        except (OSError, subprocess.TimeoutExpired):
            continue
        if result.returncode != 0:
            continue
        for raw_pid in result.stdout.splitlines():
            if not raw_pid.strip().isdigit():
                continue
            try:
                payload = Path("/proc", raw_pid.strip(), "cmdline").read_bytes()
            except OSError:
                continue
            arguments = [part.decode("utf-8", errors="replace") for part in payload.split(b"\0") if part]
            if arguments:
                return arguments
    return []


def jack_process_argument(command: list[str], option: str) -> int | None:
    try:
        index = command.index(option)
        return int(command[index + 1])
    except (ValueError, IndexError):
        return None


def jack_alsa_device_status(command: list[str]) -> tuple[bool, str, str]:
    """Compare the live jackd ALSA argv with the generated device profile."""

    expected_playback = _clean_text(os.getenv("JACK_PLAYBACK_DEVICE"))
    expected_capture = _clean_text(os.getenv("JACK_CAPTURE_DEVICE"))
    if not expected_playback or not expected_capture or _clean_text(os.getenv("JACK_DEVICE")):
        return False, "unknown", "missing-generated-profile"

    driver_index: int | None = None
    for index in range(max(0, len(command) - 1)):
        if command[index] == "-d" and command[index + 1] == "alsa":
            driver_index = index
            break
    if driver_index is None:
        return False, "non-alsa", _jack_device_summary(expected_playback, expected_capture)

    device = ""
    playback = ""
    capture = ""
    index = driver_index + 2
    while index + 1 < len(command):
        option = command[index]
        value = command[index + 1]
        if option == "-d":
            device = value
        elif option == "-P":
            playback = value
        elif option == "-C":
            capture = value
        index += 1

    expected = _jack_device_summary(expected_playback, expected_capture)
    if expected_playback == expected_capture:
        actual = f"duplex:{device or 'missing'}"
        return device == expected_playback and not playback and not capture, actual, expected
    actual = f"playback:{playback or 'missing'},capture:{capture or 'missing'}"
    return not device and playback == expected_playback and capture == expected_capture, actual, expected


def _jack_device_summary(playback: str, capture: str) -> str:
    if playback == capture:
        return f"duplex:{playback}"
    return f"playback:{playback},capture:{capture}"


def jack_service_managed() -> bool:
    return env_bool("ARTEMIS_JACK_SERVICE_MANAGED", False)


def jack_autostart_allowed() -> bool:
    return env_bool(
        "HOUSTON_ALLOW_JACK_AUTOSTART",
        env_bool("ARTEMIS_ALLOW_JACK_AUTOSTART", False),
    )


def _stop_started_jack(process: subprocess.Popen[bytes]) -> bool:
    """Stop only the developer fallback process created by this invocation."""

    if process.poll() is not None:
        return True
    try:
        process.terminate()
        process.wait(timeout=2.0)
    except (OSError, subprocess.TimeoutExpired):
        try:
            process.kill()
            process.wait(timeout=1.0)
        except (OSError, subprocess.TimeoutExpired):
            pass
    return process.poll() is not None


def ensure_jack(reporter: StepReporter, log_dir: Path) -> bool:
    if jack_graph.jack_server_running():
        if jack_service_managed():
            profile_ok, detail = managed_jack_profile_status()
            reporter.update(
                "JACK Ready" if profile_ok else "JACK Profile Mismatch",
                detail,
                completed=True,
            )
            return profile_ok
        reporter.update("JACK Ready", "Existing developer-managed server is running.", completed=True)
        return True

    if jack_service_managed():
        reporter.update(
            "JACK Service Unavailable",
            "Managed artemis-jack.service is not running; Houston will not replace it.",
            completed=True,
        )
        return False

    if not jack_autostart_allowed():
        reporter.update(
            "JACK Unavailable",
            "Set HOUSTON_ALLOW_JACK_AUTOSTART=1 only for developer fallback.",
            completed=True,
        )
        return False

    if not shutil.which("jackd"):
        reporter.update("JACK Unavailable", "jackd was not found in PATH.", completed=True)
        return False

    wait_seconds = float(os.getenv("HOUSTON_AUDIO_DEVICE_WAIT_SECONDS", "6"))
    if not wait_for_audio_devices(wait_seconds):
        if artemis_audio_codec() == "pcm3060":
            reporter.update("Recovering PCM3060", "Reloading the audio driver after empty ALSA stream caps.")
            if recover_pcm3060_driver():
                wait_for_audio_devices(float(os.getenv("HOUSTON_AUDIO_RECOVERY_WAIT_SECONDS", "8"))) or None

    if not wait_for_audio_devices(0.5):
        codec_label = "CS4282P" if artemis_audio_codec() == "cs4282p" else "PCM3060"
        reporter.update("JACK Held Back", f"{codec_label} ALSA streams did not become ready.", completed=True)
        return False
    log_dir.mkdir(parents=True, exist_ok=True)
    log_path = log_dir / "jackd.log"
    args = jack_profile_args()
    with open(log_path, "ab", buffering=0) as log:
        log.write(f"\n[{time.strftime('%Y-%m-%d %H:%M:%S')}] Starting: {shlex.join(args)}\n".encode("utf-8"))
        process = subprocess.Popen(args, cwd=str(REPO_ROOT), stdout=log, stderr=log, start_new_session=True)
    try:
        owner_identity = write_developer_jack_owner(process.pid)
    except (OSError, RuntimeError, ValueError) as exc:
        _stop_started_jack(process)
        reporter.update(
            "JACK Ownership Failed",
            f"Refusing to leave an untracked developer jackd process: {exc}",
            completed=True,
        )
        return False

    timeout_seconds = float(os.getenv("JACK_SERVER_WAIT_SECONDS", "10"))
    deadline = time.monotonic() + max(0.5, timeout_seconds)
    while time.monotonic() < deadline:
        if jack_graph.jack_server_running():
            reporter.update("JACK Ready", "Started JACK audio server.", completed=True)
            return True
        if process.poll() is not None:
            clear_developer_jack_owner(owner_identity)
            reporter.update("JACK Did Not Start", f"jackd exited with code {process.returncode}. Check {log_path}.", completed=True)
            return False
        time.sleep(0.2)
    if _stop_started_jack(process):
        clear_developer_jack_owner(owner_identity)
    reporter.update("JACK Did Not Start", f"Check {log_path}.", completed=True)
    return False


def tcp_port_ready(port: int, timeout: float = 0.3) -> bool:
    try:
        with socket.create_connection(("127.0.0.1", int(port)), timeout=timeout):
            return True
    except OSError:
        return False


def wait_for_tcp_port(port: int, timeout_seconds: float) -> bool:
    deadline = time.monotonic() + max(0.2, float(timeout_seconds))
    while time.monotonic() < deadline:
        if tcp_port_ready(port):
            return True
        time.sleep(0.15)
    return tcp_port_ready(port)


def meter_service_path() -> Path:
    configured = _clean_text(os.getenv("HOUSTON_METER_SERVICE"))
    if configured:
        return Path(configured).expanduser().resolve()
    return (REPO_ROOT / "plugins" / "meter" / "bin" / "houston_meter_service").resolve()


def meter_instance_ready(port: int, jack_name: str) -> bool:
    try:
        with urlopen(f"http://127.0.0.1:{int(port)}/health", timeout=0.35) as response:
            payload = json.load(response)
    except (OSError, ValueError):
        return False
    return bool(payload.get("ok")) and payload.get("jack_client_name") == jack_name


def wait_for_meter_instance(port: int, jack_name: str, timeout_seconds: float) -> bool:
    deadline = time.monotonic() + max(0.2, float(timeout_seconds))
    while time.monotonic() < deadline:
        if meter_instance_ready(port, jack_name):
            return True
        time.sleep(0.15)
    return meter_instance_ready(port, jack_name)


def stop_existing_meters(service: Path) -> None:
    if not env_bool("HOUSTON_RESTART_METER", True):
        return
    # The bracketed first character keeps pkill from matching its own argv.
    escaped_path = re.escape(str(service))
    pattern = f"[{escaped_path[0]}]{escaped_path[1:]}"
    subprocess.run(
        ["pkill", "-TERM", "-f", pattern],
        check=False,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    deadline = time.monotonic() + max(0.1, env_float("HOUSTON_METER_STOP_WAIT_SECONDS", 1.5))
    while time.monotonic() < deadline:
        result = subprocess.run(
            ["pgrep", "-f", pattern],
            check=False,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        if result.returncode != 0:
            return
        time.sleep(0.1)


def launch_meter_instance(service: Path, port: int, jack_name: str, log_path: Path) -> None:
    command = [str(service), "--port", str(int(port)), "--jack-name", jack_name]
    with open(log_path, "ab", buffering=0) as log:
        log.write(f"\n[{time.strftime('%Y-%m-%d %H:%M:%S')}] Starting: {shlex.join(command)}\n".encode("utf-8"))
        subprocess.Popen(
            command,
            cwd=str(REPO_ROOT),
            stdout=log,
            stderr=log,
            start_new_session=True,
        )


def ensure_meters(reporter: StepReporter, log_dir: Path) -> bool:
    if not jack_graph.jack_server_running():
        reporter.update("Meters Held Back", "JACK is not running.", completed=True)
        return False

    service = meter_service_path()
    if not service.is_file() or not os.access(service, os.X_OK):
        reporter.update("Meters Unavailable", f"Meter service is not executable: {service}", completed=True)
        return False

    pre_port = env_int("HOUSTON_METER_PORT_PRE", DEFAULT_METER_PORT_PRE)
    post_port = env_int("HOUSTON_METER_PORT_POST", DEFAULT_METER_PORT_POST)
    pre_name, post_name = jack_graph.meter_instance_names()
    if pre_port == post_port or pre_name == post_name:
        reporter.update("Meters Unavailable", "Pre/post meter ports and JACK names must be distinct.", completed=True)
        return False

    if meter_instance_ready(pre_port, pre_name) and meter_instance_ready(post_port, post_name):
        reporter.update(
            "Meters Ready",
            f"Pre:{pre_port}/{pre_name}, post:{post_port}/{post_name}.",
            completed=True,
        )
        return True

    stop_existing_meters(service)
    log_dir.mkdir(parents=True, exist_ok=True)
    launch_meter_instance(service, pre_port, pre_name, log_dir / "meter-pre.log")
    launch_meter_instance(service, post_port, post_name, log_dir / "meter-post.log")

    timeout_seconds = env_float("HOUSTON_METER_WAIT_SECONDS", 6.0)
    with ThreadPoolExecutor(max_workers=2) as pool:
        pre = pool.submit(wait_for_meter_instance, pre_port, pre_name, timeout_seconds)
        post = pool.submit(wait_for_meter_instance, post_port, post_name, timeout_seconds)
        pre_ready, post_ready = pre.result(), post.result()
    detail = (
        f"Pre:{pre_port}/{pre_name} {'ready' if pre_ready else 'not ready'}, "
        f"post:{post_port}/{post_name} {'ready' if post_ready else 'not ready'}."
    )
    reporter.update("Meters Ready" if pre_ready and post_ready else "Meters Partially Ready", detail, completed=True)
    return pre_ready and post_ready


def guitarix_expected_version() -> str:
    return _clean_text(os.getenv("HOUSTON_GUITARIX_EXPECTED_VERSION")) or DEFAULT_GUITARIX_VERSION


def guitarix_source_root() -> Path:
    for env_name in ("HOUSTON_GUITARIX_SOURCE", "ARTEMIS_GUITARIX_SOURCE"):
        configured = _clean_text(os.getenv(env_name))
        if configured:
            return Path(configured).expanduser().resolve()
    return (REPO_ROOT.parent / "guitarix").resolve()


def guitarix_source_version() -> str:
    wscript = guitarix_source_root() / "trunk" / "wscript"
    try:
        for line in wscript.read_text(encoding="utf-8", errors="ignore").splitlines():
            stripped = line.strip()
            if stripped.startswith("VERSION="):
                return stripped.split("=", 1)[1].strip().strip("'\"")
    except OSError:
        return ""
    return ""


def guitarix_version_file() -> Path:
    configured = _clean_text(os.getenv("HOUSTON_GUITARIX_VERSION_FILE"))
    if configured:
        return Path(configured).expanduser()
    return DEFAULT_GUITARIX_VERSION_FILE


def _version_file_value(path: Path) -> str:
    try:
        for line in path.read_text(encoding="utf-8", errors="ignore").splitlines():
            key, _, value = line.partition("=")
            if key.strip() == "version":
                return value.strip()
    except OSError:
        return ""
    return ""


def _file_contains_text(path: Path, text: str) -> bool:
    if not text:
        return True
    needle = text.encode("utf-8", errors="ignore")
    if not needle:
        return True
    try:
        with open(path, "rb") as stream:
            while True:
                chunk = stream.read(1024 * 1024)
                if not chunk:
                    return False
                if needle in chunk:
                    return True
    except OSError:
        return False


def _unique_paths(paths: list[Path]) -> tuple[Path, ...]:
    seen: set[str] = set()
    output: list[Path] = []
    for path in paths:
        key = str(path)
        if key in seen:
            continue
        seen.add(key)
        output.append(path)
    return tuple(output)


def guitarix_launcher_candidates() -> tuple[Path, ...]:
    if env_bool("ARTEMIS_GUITARIX_SERVICE_MANAGED", False):
        managed_launcher = _clean_text(os.getenv("ARTEMIS_GUITARIX_EXECUTABLE")) or "/usr/bin/guitarix"
        return (Path(managed_launcher).expanduser(),)

    configured = _clean_text(os.getenv("HOUSTON_GUITARIX_LAUNCHER"))
    if configured:
        return (Path(configured).expanduser(),)

    candidates: list[Path] = []
    which_guitarix = shutil.which("guitarix")
    if which_guitarix:
        candidates.append(Path(which_guitarix))
    candidates.extend(
        [
            Path("/usr/bin/guitarix"),
            Path("/usr/local/bin/guitarix"),
            guitarix_source_root() / "trunk" / "build" / "default" / "src" / "guitarix",
            guitarix_source_root() / "trunk" / "build" / "src" / "guitarix",
            Path("/home/booky/Trinity Labs/gtx_a2/run.sh"),
        ]
    )
    return _unique_paths([candidate.expanduser() for candidate in candidates])


def guitarix_launcher() -> Path | None:
    for candidate in guitarix_launcher_candidates():
        if candidate.is_file() and os.access(candidate, os.X_OK):
            return candidate.resolve()
    return None


def guitarix_version_status(launcher: Path | None) -> tuple[bool, str]:
    if not env_bool("HOUSTON_GUITARIX_VERSION_CHECK", True):
        return True, "version check disabled"

    expected = guitarix_expected_version()
    if not expected:
        return True, "no expected Guitarix version configured"

    version_file = guitarix_version_file()
    installed_version = _version_file_value(version_file)
    if installed_version:
        if installed_version != expected:
            return False, f"{version_file} reports {installed_version}, expected {expected}"
        return True, f"{version_file} reports Guitarix {installed_version}"

    if launcher is not None and launcher.name == "guitarix" and _file_contains_text(launcher, expected):
        return True, f"{launcher} contains Guitarix {expected}"

    source_version = guitarix_source_version()
    explicit_launcher = bool(_clean_text(os.getenv("HOUSTON_GUITARIX_LAUNCHER")))
    if explicit_launcher and source_version == expected:
        return True, f"explicit launcher {launcher}; source tree is Guitarix {source_version}"

    detail = f"could not verify Guitarix {expected}"
    if launcher is not None:
        detail += f" from {launcher}"
    if source_version:
        detail += f"; source tree is {source_version}"
    if not env_bool("HOUSTON_GUITARIX_REQUIRE_VERSION", True):
        return True, detail
    return False, detail


def verified_guitarix_launcher() -> tuple[Path | None, str]:
    version_errors: list[str] = []
    for candidate in guitarix_launcher_candidates():
        if not candidate.is_file() or not os.access(candidate, os.X_OK):
            continue
        launcher = candidate.resolve()
        version_ok, version_detail = guitarix_version_status(launcher)
        if version_ok:
            return launcher, version_detail
        version_errors.append(version_detail)

    if version_errors:
        return None, "; ".join(version_errors)
    detail = ", ".join(str(path) for path in guitarix_launcher_candidates()) or "No candidates."
    return None, f"No executable launcher found. Checked: {detail}"


def guitarix_listen_args() -> list[str]:
    return ["--listen"] if env_bool("HOUSTON_GUITARIX_RPC_LISTEN", False) else []


def guitarix_service_managed() -> bool:
    return env_bool("ARTEMIS_GUITARIX_SERVICE_MANAGED", False)


def stop_existing_guitarix() -> None:
    if guitarix_service_managed():
        return
    if not env_bool("HOUSTON_RESTART_GUITARIX", True):
        return
    subprocess.run(["pkill", "-TERM", "-x", "guitarix"], check=False, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    timeout_seconds = float(os.getenv("HOUSTON_GUITARIX_STOP_WAIT_SECONDS", "2"))
    deadline = time.monotonic() + max(0.1, timeout_seconds)
    while time.monotonic() < deadline:
        result = subprocess.run(["pgrep", "-x", "guitarix"], check=False, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        if result.returncode != 0:
            return
        time.sleep(0.1)
    if env_bool("HOUSTON_GUITARIX_STOP_FORCE", True):
        subprocess.run(["pkill", "-KILL", "-x", "guitarix"], check=False, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        time.sleep(0.1)


def clear_guitarix_state() -> None:
    config_root = Path(os.getenv("XDG_CONFIG_HOME") or Path.home() / ".config").expanduser()
    guitarix_config_dir = config_root / "guitarix"
    if not guitarix_config_dir.is_dir():
        return

    for rc_path in guitarix_config_dir.glob("*_rc"):
        if not rc_path.is_file():
            continue
        try:
            rc_path.unlink()
        except OSError:
            pass

    scratchpad_path = guitarix_config_dir / "banks" / "scratchpad.gx"
    try:
        scratchpad_path.unlink()
    except FileNotFoundError:
        pass
    except OSError:
        pass


def launch_guitarix_instance(port: int, log_path: Path, jack_name: str, launcher: Path) -> bool:
    if tcp_port_ready(port):
        return True
    listen_args = guitarix_listen_args()
    command = [str(launcher), *listen_args, "-p", str(int(port)), "-n", str(jack_name)]
    if env_bool("HOUSTON_GUITARIX_HEADLESS", DEFAULT_GUITARIX_HEADLESS):
        command = [str(launcher), *listen_args, "-N", "-K", "-p", str(int(port)), "-n", str(jack_name)]
    with open(log_path, "ab", buffering=0) as log:
        log.write(f"\n[{time.strftime('%Y-%m-%d %H:%M:%S')}] Starting: {shlex.join(command)}\n".encode("utf-8"))
        subprocess.Popen(command, cwd=str(REPO_ROOT), stdout=log, stderr=log, start_new_session=True)
    return True


def ensure_guitarix(reporter: StepReporter, log_dir: Path) -> bool:
    if not jack_graph.jack_server_running():
        reporter.update("Guitarix Held Back", "JACK is not running.", completed=True)
        return False
    port_a = env_int("HOUSTON_GUITARIX_PORT_A", env_int("HOUSTON_GUITARIX_RPC_PORT", 7000))
    port_b = env_int("HOUSTON_GUITARIX_PORT_B", 7001)
    name_a, name_b = jack_graph.guitarix_instance_names()
    launcher, version_detail = verified_guitarix_launcher()
    if launcher is None:
        title = "Guitarix Unavailable" if version_detail.startswith("No executable") else "Guitarix Version Mismatch"
        reporter.update(title, version_detail, completed=True)
        return False
    managed = guitarix_service_managed()
    if not managed:
        stop_existing_guitarix()
        if env_bool("HOUSTON_RESTART_GUITARIX", True):
            clear_guitarix_state()
        log_dir.mkdir(parents=True, exist_ok=True)
        launched_a = launch_guitarix_instance(port_a, log_dir / "guitarix-vl1.log", name_a, launcher)
        launched_b = launch_guitarix_instance(port_b, log_dir / "guitarix-vl2.log", name_b, launcher)
        if not (launched_a and launched_b):
            reporter.update("Guitarix Unavailable", f"Launcher was not executable: {launcher}", completed=True)
            return False
    timeout_seconds = float(os.getenv("HOUSTON_GUITARIX_WAIT_SECONDS", "10"))
    with ThreadPoolExecutor(max_workers=2) as pool:
        first = pool.submit(wait_for_tcp_port, port_a, timeout_seconds)
        second = pool.submit(wait_for_tcp_port, port_b, timeout_seconds)
        ready_a, ready_b = first.result(), second.result()
    detail = (
        f"VL-1:{port_a}/{name_a} {'ready' if ready_a else 'not ready'}, "
        f"VL-2:{port_b}/{name_b} {'ready' if ready_b else 'not ready'}; "
        f"{'systemd-managed' if managed else 'developer-managed'}; {version_detail}."
    )
    reporter.update("Guitarix Ready" if ready_a and ready_b else "Guitarix Partially Ready", detail, completed=True)
    return ready_a and ready_b


def ensure_graph(reporter: StepReporter) -> bool:
    timeout_seconds = float(os.getenv("HOUSTON_JACK_GRAPH_TIMEOUT_SECONDS", "8"))
    ok = jack_graph.restore_dual_guitarix_graph(timeout_seconds=timeout_seconds)
    routes = jack_graph.houston_audio_routes() if jack_graph.jack_server_running() else ()
    detail = ", ".join(f"{src} -> {dst}" for src, dst in routes) or "No dual Guitarix routes discovered."
    reporter.update("JACK Graph Ready" if ok else "JACK Graph Incomplete", detail, completed=True)
    return ok


def virtual_stack_restore_log_path(log_dir: Path) -> Path:
    return log_dir / "virtual-stack-restore.log"


def append_virtual_stack_restore_log(log_dir: Path, message: str) -> None:
    log_path = virtual_stack_restore_log_path(log_dir)
    log_path.parent.mkdir(parents=True, exist_ok=True)
    with open(log_path, "a", encoding="utf-8") as log:
        log.write(f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] {message}\n")


def _load_state_payload(path: Path) -> dict[str, Any]:
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}
    if not isinstance(raw, dict):
        return {}
    payload = raw.get("payload")
    if isinstance(payload, dict):
        return payload
    return raw


def _list_value(value: Any) -> list[Any]:
    return list(value) if isinstance(value, list) else []


def _virtual_config_stack(source: Any, stack_id: str) -> list[Any]:
    if not isinstance(source, dict):
        return []
    config = source.get(stack_id)
    if isinstance(config, dict):
        stack = _list_value(config.get("virtual_stack"))
        return stack or _list_value(config.get("pedals"))
    return _list_value(config)


def _data_root_path(data_root: Path, value: Any) -> Path | None:
    """Resolve a persisted object reference without allowing it to escape data."""

    text = _clean_text(value)
    if not text:
        return None
    candidate = Path(text).expanduser()
    resolved = candidate.resolve() if candidate.is_absolute() else (data_root / candidate).resolve()
    try:
        resolved.relative_to(data_root)
    except ValueError:
        return None
    return resolved


def _referenced_virtual_stacks(preset: dict[str, Any], data_root: Path) -> dict[str, list[Any]]:
    """Load schema-2 virtual config documents referenced by a session preset."""

    stacks: dict[str, list[Any]] = {"primary": [], "secondary": []}
    references = _list_value(preset.get("virtual_config_paths"))
    for reference in references:
        path = _data_root_path(data_root, reference)
        if path is None:
            continue
        payload = _load_state_payload(path)
        stack_id = _clean_text(payload.get("stack_id", payload.get("stackId", "primary"))).lower()
        target = "secondary" if stack_id == "secondary" else "primary"
        stacks[target].extend(
            _list_value(payload.get("virtual_stack")) or _list_value(payload.get("pedals"))
        )
    return stacks


def _session_virtual_stacks(data_root: Path) -> dict[str, list[Any]]:
    snapshot = _load_state_payload(data_root / "objects" / "session-snapshot.json")
    preset = snapshot.get("preset") if isinstance(snapshot.get("preset"), dict) else snapshot
    if not isinstance(preset, dict):
        return {"primary": [], "secondary": []}

    stacks: dict[str, list[Any]] = {"primary": [], "secondary": []}
    virtual_stacks = preset.get("virtual_stacks")
    virtual_configs = preset.get("virtual_configs")

    primary_stack = [
        *_list_value(preset.get("virtual_stack")),
        *_list_value(preset.get("virtual_stack_fixed")),
    ]
    if not primary_stack and isinstance(virtual_stacks, dict):
        primary_stack = [
            *_list_value(virtual_stacks.get("primary")),
            *_list_value(virtual_stacks.get("fixed")),
        ]
    if not primary_stack:
        primary_stack = [
            *_virtual_config_stack(virtual_configs, "primary"),
            *_virtual_config_stack(virtual_configs, "fixed"),
        ]
    stacks["primary"] = primary_stack

    if isinstance(virtual_stacks, dict):
        stacks["secondary"] = _list_value(virtual_stacks.get("secondary"))
    if not stacks["secondary"]:
        stacks["secondary"] = _virtual_config_stack(virtual_configs, "secondary")

    # Schema 2 stores each stack in a compact VirtualConfig document and puts
    # only its path on the preset.  Older snapshots and merged API responses
    # retain an inline stack, so use references only as the final fallback.
    referenced = _referenced_virtual_stacks(preset, data_root)
    if not stacks["primary"]:
        stacks["primary"] = referenced["primary"]
    if not stacks["secondary"]:
        stacks["secondary"] = referenced["secondary"]
    return stacks


def _apply_runtime_virtual_stack(stack_id: str, stack: list[Any]) -> int:
    from models.objects.base.lib.pytarix.models.pedals.rpc.gtx import NullRpcSocket, shared_socket_for_port, wait_for_shared_socket
    from models.objects.base.lib.virtual_config import VirtualConfig

    canonical_stack_id = "secondary" if str(stack_id).strip().lower() == "secondary" else "primary"
    port = env_int("HOUSTON_GUITARIX_PORT_B", 7001) if canonical_stack_id == "secondary" else env_int(
        "HOUSTON_GUITARIX_PORT_A",
        env_int("HOUSTON_GUITARIX_RPC_PORT", 7000),
    )
    wait_timeout = env_float("HOUSTON_GUITARIX_RPC_WAIT_SECONDS", 4.0)
    live_sock = wait_for_shared_socket(
        timeout_seconds=wait_timeout,
        interval_seconds=0.15,
        start_if_missing=False,
        port=port,
    )
    if isinstance(live_sock, NullRpcSocket):
        raise RuntimeError(f"Guitarix RPC port {port} did not become available.")
    sock = shared_socket_for_port(port, start_if_missing=False)
    config = VirtualConfig(
        name=f"Boot {canonical_stack_id.title()} Virtual Stack",
        stack_id=canonical_stack_id,
        runtime_enabled=True,
    )
    config.attach_socket(sock)
    config.sync(stack, reconcile_runtime_inventory=True)
    return len(config.to_list())


def ensure_virtual_stack_restore(reporter: StepReporter, log_dir: Path) -> bool:
    if not env_bool("HOUSTON_BOOT_RESTORE_VIRTUAL_STACK", True):
        reporter.update("Virtual Stack Restore Skipped", "HOUSTON_BOOT_RESTORE_VIRTUAL_STACK is disabled.", completed=True)
        append_virtual_stack_restore_log(log_dir, "Skipped by HOUSTON_BOOT_RESTORE_VIRTUAL_STACK.")
        return True

    settle_seconds = env_float("HOUSTON_GUITARIX_RESTORE_SETTLE_SECONDS", 0.35)
    if settle_seconds > 0:
        time.sleep(settle_seconds)

    data_root = houston_data_root()
    stacks = _session_virtual_stacks(data_root)
    snapshot_path = data_root / "objects" / "session-snapshot.json"
    if not snapshot_path.exists():
        append_virtual_stack_restore_log(log_dir, f"No saved virtual stack snapshot in {data_root}; restoring bypassed base chains.")

    restored: dict[str, int] = {}
    errors: list[str] = []
    for stack_id in ("primary", "secondary"):
        stack = stacks.get(stack_id, [])
        try:
            restored[stack_id] = _apply_runtime_virtual_stack(stack_id, stack)
            append_virtual_stack_restore_log(log_dir, f"Restored {stack_id} virtual stack with {restored[stack_id]} entries.")
        except Exception as exc:
            errors.append(f"{stack_id}: {exc}")
            append_virtual_stack_restore_log(log_dir, f"Failed restoring {stack_id} virtual stack: {exc}")

    if errors:
        reporter.update("Virtual Stack Restore Failed", "; ".join(errors), completed=True)
        return False

    detail = ", ".join(f"{stack_id}:{count}" for stack_id, count in restored.items()) or "No stack entries restored."
    reporter.update("Virtual Stack Restored", detail, completed=True)
    return True


def main(argv: list[str] | None = None) -> int:
    load_artemis_audio_env()
    args = parse_args(argv)
    status_file = Path(args.status_file).expanduser().resolve()
    pid_file = Path(args.loading_screen_pid_file).expanduser().resolve()
    log_dir = Path(args.log_dir).expanduser().resolve()
    reporter = StepReporter(status_file=status_file, total_steps=6 if args.defer_meters is True else 7)
    uart_strict = env_bool("HOUSTON_UART_STRICT", True)

    if args.meters_only is True:
        if guitarix_service_managed():
            from backend.guitarix_meters import serve_native_meters
            serve_native_meters(
                env_int("HOUSTON_METER_PORT_PRE", DEFAULT_METER_PORT_PRE),
                env_int("HOUSTON_METER_PORT_POST", DEFAULT_METER_PORT_POST),
                reporter,
            )
        with span("audio.meters"):
            meters_ok = ensure_meters(reporter, log_dir)
            # Passive taps only: never prune/rebuild the live signal path here.
            for source, target in jack_graph.meter_tap_routes():
                jack_graph.connect_if_needed(source, target)
        return 0 if meters_ok else 1

    write_status(path=status_file, engineReady=False, backendReady=False)
    reporter.update("Starting Houston Audio", "Preparing the Loading Screen.")
    with span("audio.loading-screen"):
        start_loading_screen(status_file, pid_file, disabled=args.no_loading_screen)
    reporter.update("Loading Screen Ready", "Motherboard UART Is Starting.", completed=True)

    with span("audio.uart"):
        uart_ok = ensure_uart_bootstrap(reporter, log_dir)
    if not uart_ok and uart_strict:
        reporter.update(
            "Houston Startup Stopped",
            "Motherboard reset, ACP handshake or muted route setup failed. Check uart-bootstrap.log for the failing stage.",
        )
        return 1

    results: list[bool] = []
    codec = artemis_audio_codec()
    if codec == "cs4282p" or bool(cs4282p_card_line()):
        # Begin from a known 100% codec baseline before JACK opens the PCM
        # device. Houston's VL input faders own IN1/IN2 after startup.
        with span("audio.codec-mixer"):
            results.append(configure_cs4282p_mixer(log_dir))

    reporter.update("Starting Audio Server", "Checking the JACK Device and Audio Profile.")
    with span("audio.jack"):
        jack_ok = ensure_jack(reporter, log_dir)
    results.append(jack_ok)
    if not jack_ok:
        reporter.update(
            "Houston Audio Unhealthy",
            "JACK is unavailable or its managed profile drifted; Guitarix was not started.",
        )
        return 1
    if jack_ok and codec == "pcm3060":
        with span("audio.codec-mixer"):
            configure_pcm3060_mixer(log_dir)
    reporter.update("Starting Amplifier Engines", "Waiting for Both Guitarix Connections.")
    with span("audio.guitarix"):
        guitarix_ok = ensure_guitarix(reporter, log_dir)
        results.append(guitarix_ok)
    if guitarix_ok:
        reporter.update("Restoring Saved Effects", "Preparing Both Virtual Audio Stacks.")
        with span("audio.virtual-stack-restore"):
            results.append(ensure_virtual_stack_restore(reporter, log_dir))
        reporter.update("Connecting Audio Routes", "Verifying the JACK Signal Path.")
        with span("audio.graph"):
            results.append(ensure_graph(reporter))
    # Meters are parallel taps, never a prerequisite for sound.
    if args.defer_meters is not True:
        with span("audio.meters"):
            ensure_meters(reporter, log_dir)
            for source, target in jack_graph.meter_tap_routes():
                jack_graph.connect_if_needed(source, target)

    audio_ok = all(results)
    ok = uart_ok and audio_ok
    write_status(path=status_file, engineReady=ok)
    event("audio.engine", "ready" if ok else "unavailable")
    reporter.update(
        "Houston Engine Ready" if ok else "Houston Engine Started with Warnings",
        "Preparing backend control. Audio remains muted until a preset is selected." if ok else "Audio or routing is unavailable. Check the audio startup logs.",
    )
    return 0 if (audio_ok or not args.strict) and (uart_ok or not uart_strict) else 1


if __name__ == "__main__": raise SystemExit(main())
