"""Shared lifecycle helpers for native Houston plugin services."""

from __future__ import annotations

import errno
import json
import os
import platform
import shlex
import signal
import subprocess
import threading
import time
import urllib.request
from pathlib import Path
from typing import Any


def env_int(name: str, default: int) -> int:
    raw = os.getenv(name)
    if raw is None:
        return int(default)
    try:
        return int(raw.strip())
    except (TypeError, ValueError):
        return int(default)


class NativeServiceBridge:
    """Own process startup, health checks, logging, and shutdown for one service."""

    binary_env_var = ""
    default_jack_client_name = ""
    service_label = "plugin service"
    expected_service_name = ""

    def __init__(
        self,
        workspace_root: Path,
        plugin_logs_dir: Path,
        plugin_startup_timeout_seconds: float,
        *,
        host_env_var: str,
        port_env_var: str,
        default_port: int,
        log_filename: str,
    ) -> None:
        self._workspace_root = workspace_root.resolve()
        self._plugin_logs_dir = plugin_logs_dir.resolve()
        self._plugin_startup_timeout_seconds = float(plugin_startup_timeout_seconds)
        self._host = os.getenv(host_env_var, "127.0.0.1").strip() or "127.0.0.1"
        self._port = max(1, env_int(port_env_var, default_port))
        self._api_url = f"http://{self._host}:{self._port}"
        self._process: subprocess.Popen[bytes] | None = None
        self._log_handle: Any | None = None
        self._log_path = self._plugin_logs_dir / log_filename
        # RPC requests are handled concurrently.  Starting two heavyweight
        # JUCE standalones at once can orphan one process when the second
        # Popen overwrites ``_process``.  Serialize the complete lifecycle,
        # including health checks, so there is always exactly one owner.
        self._lifecycle_lock = threading.RLock()

    @property
    def process(self) -> subprocess.Popen[bytes] | None:
        return self._process

    @property
    def api_url(self) -> str:
        return self._api_url

    def reap_process(self) -> None:
        with self._lifecycle_lock:
            if self._process is not None and self._process.poll() is not None:
                self._signal_process_group(signal.SIGKILL)
                self._process = None
                self._close_log()

    def _signal_process_group(self, sig: int) -> None:
        # Popen creates a new session. Wrappers such as xvfb-run can exit
        # before their child service, so always clean up the entire group.
        if self._process is not None:
            try:
                os.killpg(self._process.pid, sig)
            except ProcessLookupError:
                pass

    def healthcheck(self, timeout_seconds: float = 0.35) -> dict[str, Any] | None:
        try:
            request = urllib.request.Request(f"{self._api_url}/health")
            with urllib.request.urlopen(request, timeout=timeout_seconds) as response:
                payload = json.loads(response.read().decode("utf-8"))
            return payload if isinstance(payload, dict) else None
        except Exception:
            return None

    def state(self, timeout_seconds: float = 0.35) -> dict[str, Any] | None:
        try:
            request = urllib.request.Request(f"{self._api_url}/state")
            with urllib.request.urlopen(request, timeout=timeout_seconds) as response:
                payload = json.loads(response.read().decode("utf-8"))
            return payload if isinstance(payload, dict) else None
        except Exception:
            return None

    def jack_client_name(self) -> str:
        health = self.healthcheck()
        if isinstance(health, dict):
            client_name = str(health.get("jack_client_name", "")).strip()
            if client_name:
                return client_name
        return self.default_jack_client_name

    def port_name(self, short_name: str) -> str:
        return f"{self.jack_client_name()}:{short_name}"

    def service_info(self, health: dict[str, Any]) -> dict[str, Any]:
        return {
            "apiUrl": self._api_url,
            "health": health,
        }

    def _validate_service_identity(self, health: dict[str, Any] | None) -> None:
        if self.expected_service_name and isinstance(health, dict):
            actual = health.get("service")
            if actual != self.expected_service_name:
                raise RuntimeError(
                    f"{self._api_url} belongs to {actual!r}, not {self.expected_service_name!r}. "
                    "Choose a different service port."
                )

    def ensure_service(self) -> dict[str, Any]:
        with self._lifecycle_lock:
            return self._ensure_service_locked()

    def _ensure_service_locked(self) -> dict[str, Any]:
        self.reap_process()
        health = self.healthcheck()
        self._validate_service_identity(health)
        if isinstance(health, dict) and health.get("ok"):
            return self.service_info(health)

        if self._process is not None or isinstance(health, dict):
            self.shutdown_service()
            self.reap_process()

        if self._log_handle is None or getattr(self._log_handle, "closed", False):
            self._plugin_logs_dir.mkdir(parents=True, exist_ok=True)
            self._log_handle = open(self._log_path, "ab")

        try:
            launch_command = self._launch_command()
            self._log_context_snapshot("ensure_service")
            self._append_log_line(
                f"Launching {self.service_label}: "
                + " ".join(shlex.quote(part) for part in launch_command)
            )
            self._process = subprocess.Popen(
                launch_command,
                cwd=str(self._workspace_root),
                env={**os.environ, "JACK_NO_START_SERVER": "1"},
                stdout=self._log_handle,
                stderr=subprocess.STDOUT,
                start_new_session=True,
            )
            self._append_log_line(f"[host] started pid={self._process.pid}")
        except OSError as exc:
            self._close_log()
            hint = str(exc)
            if exc.errno == errno.ENOEXEC:
                hint = f"{exc}. The service executable may be built for the wrong CPU architecture."
            elif exc.errno == errno.EACCES:
                hint = f"{exc}. The service executable exists but is not executable."
            raise RuntimeError(f"Could not launch the {self.service_label}: {hint}") from exc
        except Exception:
            self._close_log()
            raise

        try:
            deadline = time.monotonic() + self._plugin_startup_timeout_seconds
            while time.monotonic() < deadline:
                process = self._process
                self.reap_process()
                health = self.healthcheck()
                self._validate_service_identity(health)
                if isinstance(health, dict) and health.get("ok"):
                    return self.service_info(health)
                if process is not None and process.poll() is not None:
                    log_tail = self._read_log_tail()
                    if log_tail:
                        raise RuntimeError(f"{self.service_label.title()} exited during startup: {log_tail}")
                    raise RuntimeError(f"{self.service_label.title()} exited during startup. Check {self._log_path}.")
                time.sleep(0.1)

            timeout_seconds = int(self._plugin_startup_timeout_seconds)
            raise RuntimeError(
                f"{self.service_label.title()} did not become ready within {timeout_seconds} seconds. "
                f"Check {self._log_path}."
            )
        except Exception:
            # A failed readiness/identity check must not leave a JACK client
            # and its private Xvfb consuming roughly 180 MiB on the 2 GiB
            # target.  This also handles a listener-port collision cleanly.
            self._abort_owned_process()
            raise

    def shutdown_service(self) -> None:
        with self._lifecycle_lock:
            self._shutdown_service_locked()

    def _shutdown_service_locked(self) -> None:
        self.reap_process()
        self._before_shutdown()
        health = self.healthcheck()
        if self._process is None and health is None:
            return

        try:
            # A port collision must never shut down a different plugin.
            if self.expected_service_name:
                self._validate_service_identity(health)
                if health is None:
                    raise RuntimeError("Service identity unavailable; terminating owned process only.")
            payload = json.dumps({"action": "service.shutdown", "params": {}}).encode("utf-8")
            request = urllib.request.Request(
                f"{self._api_url}/api",
                data=payload,
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            with urllib.request.urlopen(request, timeout=1.0):
                pass
        except Exception:
            pass

        process = self._process
        if process is not None:
            try:
                process.wait(timeout=3.0)
            except subprocess.TimeoutExpired:
                self._signal_process_group(signal.SIGTERM)
                try:
                    process.wait(timeout=2.0)
                except subprocess.TimeoutExpired:
                    self._signal_process_group(signal.SIGKILL)
                    process.wait(timeout=2.0)

            self._signal_process_group(signal.SIGKILL)

        self._process = None
        self._close_log()

    def _abort_owned_process(self) -> None:
        """Terminate a partially started process group without a grace delay."""

        process = self._process
        if process is None:
            self._close_log()
            return

        try:
            self._signal_process_group(signal.SIGTERM)
            try:
                process.wait(timeout=2.0)
            except subprocess.TimeoutExpired:
                self._signal_process_group(signal.SIGKILL)
                process.wait(timeout=2.0)
            # Wrappers can exit before Xvfb or the JUCE process.  Sweep the
            # original group once more after the wrapper has been reaped.
            self._signal_process_group(signal.SIGKILL)
        finally:
            self._process = None
            self._close_log()

    def _binary_candidates(self) -> list[Path]:
        raise NotImplementedError

    def _launch_command(self) -> list[str]:
        raise NotImplementedError

    def _before_shutdown(self) -> None:
        return

    def _log_context_snapshot(self, reason: str) -> None:
        self._append_log_line(f"[host] {reason}: api_url={self._api_url} log_path={self._log_path}")

    def _resolve_binary_path(self) -> Path | None:
        host_machine = self._normalised_machine_name(platform.machine())
        incompatible_candidates: list[tuple[Path, str]] = []
        for candidate in self._binary_candidates():
            if not candidate.exists() or not candidate.is_file():
                continue
            binary_machine = self._binary_machine_name(candidate)
            if binary_machine is not None and host_machine and binary_machine != host_machine:
                incompatible_candidates.append((candidate, binary_machine))
                continue
            self._ensure_binary_executable(candidate)
            return candidate

        if incompatible_candidates and os.getenv(self.binary_env_var, "").strip():
            incompatible_lines = "\n".join(
                f"- {candidate} ({binary_machine})"
                for candidate, binary_machine in incompatible_candidates
            )
            raise RuntimeError(
                f"Found the {self.service_label} executable, but it does not match this machine architecture. "
                f"Host architecture: {host_machine or 'unknown'}.\n{incompatible_lines}"
            )
        return None

    @staticmethod
    def _normalised_machine_name(machine: str) -> str:
        raw = str(machine or "").strip().lower()
        aliases = {
            "amd64": "x86_64",
            "x86-64": "x86_64",
            "arm64": "aarch64",
        }
        return aliases.get(raw, raw)

    @staticmethod
    def _binary_machine_name(binary_path: Path) -> str | None:
        try:
            with open(binary_path, "rb") as handle:
                header = handle.read(20)
        except Exception:
            return None

        if len(header) < 20 or header[:4] != b"\x7fELF":
            return None

        byte_order = "little" if header[5] == 1 else "big"
        machine_id = int.from_bytes(header[18:20], byte_order)
        machine_names = {
            62: "x86_64",
            183: "aarch64",
        }
        return machine_names.get(machine_id, f"elf-machine-{machine_id}")

    @staticmethod
    def _ensure_binary_executable(binary_path: Path) -> None:
        if os.access(binary_path, os.X_OK):
            return
        current_mode = binary_path.stat().st_mode & 0o777
        binary_path.chmod(current_mode | 0o755)

    def _append_log_line(self, message: str) -> None:
        if self._log_handle is None or getattr(self._log_handle, "closed", False):
            return
        try:
            self._log_handle.write((str(message).rstrip() + "\n").encode("utf-8", errors="ignore"))
            self._log_handle.flush()
        except Exception:
            return

    def _read_log_tail(self) -> str:
        try:
            if self._log_path.exists():
                lines = self._log_path.read_text(encoding="utf-8", errors="ignore").splitlines()
                return lines[-1].strip() if lines else ""
        except Exception:
            return ""
        return ""

    def _close_log(self) -> None:
        if self._log_handle is None:
            return
        try:
            self._log_handle.close()
        except Exception:
            pass
        self._log_handle = None
