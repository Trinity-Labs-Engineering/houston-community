"""Native Artemis ACP runtime helpers.

This module is Houston's only runtime bridge to the Artemis firmware tooling.
It imports the firmware-owned ``artemis_acp.py`` module and delegates framing,
route byte construction, serial retries, and typed ACP calls to that module.
"""

from __future__ import annotations

import importlib.util
import inspect
import os
import pwd
import re
import sys
import threading
from time import monotonic, sleep
from functools import lru_cache
from pathlib import Path
from typing import Any, Callable

from .uart_history import append_uart_history, append_uart_history_async
from .expression_calibration import Capture, IDENTITY, Ranges, correct
from .priority_lock import PriorityRLock
from .preset_firmware import normalise_preset_settings
from models.objects.base.route_contract import (
    LOOP_1_PHYSICAL_BYPASS_MASK,
    LOOP_2_PHYSICAL_BYPASS_MASK,
    LOOP_6_BYPASS_MASK,
    LOOP_7_BYPASS_MASK,
    encode_route_slot_fields,
    normalise_full_route,
    normalise_route_iov,
    normalise_route_misc,
    normalise_route_slots,
    normalise_virtual_route,
    normalise_physical_order,
    physical_order_fields,
    physical_order_from_slots,
)

REPO_ROOT = Path(__file__).resolve().parents[1]
DEFAULT_ARTEMIS_UART_PORT = "/dev/ttyAMA0"
DEFAULT_ARTEMIS_UART_BAUDRATE = 460800
DEFAULT_ARTEMIS_UART_RETRIES = 2
DEFAULT_ARTEMIS_TIMEOUT_SECONDS = 0.25
DEFAULT_ARTEMIS_EVENT_CALLBACK_QUEUE_SIZE = 256
FEATURE_AUDIO_ROUTE_PREPARE_COMMIT = 0x0100
FEATURE_INDEPENDENT_VIRTUAL_ROUTING = 0x0200
FEATURE_PRESET_SETTINGS = 0x0400
VIRTUAL_BYPASS_MASK = 0x0A
ROUTE_MAPPING_FILENAME = "8bit_code_mapping.json"
FOOTSWITCH_EVENT_METHOD = "runtime.footswitchEvents.event"
EXPRESSION_EVENT_METHOD = "runtime.expressionEvents.event"
MIDI_EVENT_METHOD = "runtime.midiEvents.event"
MIDI_RECEIVE_MODES = {"off", "receive", "thru"}
LED_OPERATION_NAMES = {
    "noop": 0x00,
    "cycle": 0x06,
    "rgb-cycle": 0x06,
    "ramp": 0x07,
    "brightness-ramp": 0x07,
    "white-balance": 0x08,
    "wb": 0x08,
    "save": 0x0A,
    "save-animation": 0x0A,
    "chaser": 0x0E,
    "off": 0x0F,
}


class VirtualRoutingNotSupported(RuntimeError):
    """Raised before transmit when independent virtual routing is unavailable."""


class GuardedRouteNotSupported(RuntimeError):
    """Raised before transmit when firmware lacks guarded route activation."""


class _AcpClientContext:
    """Borrow the single UART owner with per-call timeout/retry policy."""

    def __init__(
        self,
        config: tuple[str, str, int, float, int],
        *,
        route_priority: bool = False,
    ) -> None:
        self.config = config
        self.route_priority = route_priority
        self.client: Any = None
        self.timeout = float(config[3])
        self.retries = int(config[4])
        self._previous: tuple[Any, Any, Any, Any] | None = None

    def _restore_policy(self) -> None:
        if self._previous is None or self.client is None:
            return
        previous_timeout, previous_retries, serial_timeout, write_timeout = self._previous
        self.client.timeout = previous_timeout
        self.client.retries = previous_retries
        serial = getattr(self.client, "ser", None)
        if serial is not None:
            if hasattr(serial, "timeout") and serial.timeout != serial_timeout:
                serial.timeout = serial_timeout
            if hasattr(serial, "write_timeout") and serial.write_timeout != write_timeout:
                serial.write_timeout = write_timeout

    def __enter__(self) -> Any:
        # The RLock also covers callers that did not historically wrap _client.
        # AcpClient has its own request lock, but policy must be changed while
        # that request is exclusively owned as well.
        queued_at = monotonic() if self.route_priority else 0.0
        _firmware_rpc_lock.acquire(route=self.route_priority)
        try:
            if self.route_priority:
                append_uart_history_async(
                    "firmware_uart.route_acquired",
                    queueWaitMs=round((monotonic() - queued_at) * 1000.0, 3),
                )
            with _footswitch_lock:
                self.client = _ensure_event_client(self.config)
            serial = getattr(self.client, "ser", None)
            self._previous = (
                getattr(self.client, "timeout", None),
                getattr(self.client, "retries", None),
                getattr(serial, "timeout", None),
                getattr(serial, "write_timeout", None),
            )
            try:
                self.client.timeout = self.timeout
                self.client.retries = self.retries
                if serial is not None:
                    if hasattr(serial, "timeout") and serial.timeout != self.timeout:
                        serial.timeout = self.timeout
                    if hasattr(serial, "write_timeout") and serial.write_timeout != self.timeout:
                        serial.write_timeout = self.timeout
            except Exception:
                try:
                    self._restore_policy()
                except Exception:
                    pass
                _invalidate_event_client(self.client)
                raise
            return self.client
        except BaseException:
            _firmware_rpc_lock.release()
            raise

    def __exit__(self, exc_type: Any, exc: Any, tb: Any) -> None:
        try:
            if exc is not None:
                # A lost acknowledgement may still have changed mixer state.
                self.client._houston_mixer_targets = {}
            if exc is not None and _is_fatal_client_error(exc, self.client):
                _invalidate_event_client(self.client)
                return
            try:
                self._restore_policy()
            except Exception:
                _invalidate_event_client(self.client)
                if exc is None:
                    raise
        finally:
            _firmware_rpc_lock.release()


_footswitch_lock = threading.RLock()
_firmware_rpc_lock = PriorityRLock()
_footswitch_client: Any | None = None
_footswitch_client_config: tuple[str, str, int, float, int] | None = None
_footswitch_listener_registered = False
_expression_listener_registered = False
_midi_listener_registered = False
_footswitch_callbacks: dict[int, Callable[[dict[str, Any]], None]] = {}
_expression_callbacks: dict[int, Callable[[dict[str, Any]], None]] = {}
_midi_callbacks: dict[int, Callable[[dict[str, Any]], None]] = {}
_footswitch_next_callback_id = 0
_expression_next_callback_id = 0
_midi_next_callback_id = 0
_footswitch_event_sequence = 0
_expression_event_sequence = 0
_ranges = Ranges()
_capture: Capture | None = None
_midi_event_sequence = 0
_system_clock_active = False
_event_history_at: dict[str, float] = {}


def _append_rate_limited_event_history(event: str, key: str, payload: dict[str, Any]) -> None:
    """Sample continuous UART events without filesystem work on the reader."""
    token = f"{event}:{key}"
    now = monotonic()
    with _footswitch_lock:
        if now - _event_history_at.get(token, 0.0) < 1.0:
            return
        _event_history_at[token] = now
    append_uart_history_async(event, **payload)


def _clean_text(value: Any) -> str:
    return str(value or "").strip()


def _default_artemis_home() -> Path:
    configured = _clean_text(os.environ.get("ARTEMIS_HOME"))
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


def _env_int(name: str, default: int) -> int:
    try:
        return int(os.environ.get(name, str(default)))
    except (TypeError, ValueError):
        return int(default)


def _env_float(name: str, default: float) -> float:
    try:
        return float(os.environ.get(name, str(default)))
    except (TypeError, ValueError):
        return float(default)


def _env_flag(name: str, default: bool = False) -> bool:
    raw_value = os.environ.get(name)
    if raw_value is None:
        return default
    return raw_value.strip().lower() not in {"", "0", "false", "no", "off"}


def artemis_fw_root(fw_root: str | Path | None = None) -> Path:
    explicit_root = _clean_text(fw_root)
    if explicit_root:
        return Path(explicit_root).expanduser().resolve()
    for env_name in ("HOUSTON_ARTEMIS_FW_ROOT", "ARTEMIS_FW_ROOT"):
        configured_root = _clean_text(os.environ.get(env_name))
        if configured_root:
            return Path(configured_root).expanduser().resolve()

    candidates = _candidate_fw_roots()
    for candidate in candidates:
        if candidate.exists():
            return candidate.resolve()

    return candidates[0].resolve()


def artemis_acp_tool_path(fw_root: str | Path | None = None) -> Path:
    return artemis_fw_root(fw_root) / "stm32cube" / "artemis-fw" / "tools" / "artemis_acp.py"


def artemis_route_mapping_path(fw_root: str | Path | None = None) -> Path:
    configured_path = _clean_text(os.environ.get("HOUSTON_ARTEMIS_ROUTE_MAPPING"))
    if configured_path:
        return Path(configured_path).expanduser().resolve()

    root = artemis_fw_root(fw_root)
    candidates = (
        root / "DOCS" / "state_codes" / ROUTE_MAPPING_FILENAME,
        root / "state_codes" / ROUTE_MAPPING_FILENAME,
    )
    for candidate in candidates:
        if candidate.exists():
            return candidate
    return candidates[0]


@lru_cache(maxsize=4)
def _load_artemis_acp(tool_path_text: str) -> Any:
    tool_path = Path(tool_path_text)
    if not tool_path.exists():
        raise FileNotFoundError(f"Artemis ACP tool not found: {tool_path}")
    spec = importlib.util.spec_from_file_location("houston_artemis_acp", tool_path)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Unable to load Artemis ACP tool: {tool_path}")
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


def artemis_acp(fw_root: str | Path | None = None) -> Any:
    return _load_artemis_acp(str(artemis_acp_tool_path(fw_root)))


def _route_slot_for_state(acp: Any, state_code: str, *, fw_root: str | Path | None = None) -> int:
    mapping_path = artemis_route_mapping_path(fw_root)
    try:
        return int(acp.route_slot_for_state(state_code, mapping_path=mapping_path))
    except TypeError:
        return int(acp.route_slot_for_state(state_code))


def firmware_serial_port(port: str | None = None) -> str:
    explicit_port = _clean_text(port)
    if explicit_port:
        return explicit_port
    for env_name in ("HOUSTON_SERIAL_PORT", "HOUSTON_ARTEMIS_UART"):
        configured_port = _clean_text(os.environ.get(env_name))
        if configured_port:
            return configured_port
    return DEFAULT_ARTEMIS_UART_PORT


def firmware_baudrate(baudrate: int | None = None) -> int:
    if baudrate is not None:
        return int(baudrate)
    serial_baudrate = _clean_text(os.environ.get("HOUSTON_SERIAL_BAUDRATE"))
    if serial_baudrate:
        return _env_int("HOUSTON_SERIAL_BAUDRATE", DEFAULT_ARTEMIS_UART_BAUDRATE)
    return _env_int("HOUSTON_ARTEMIS_BAUDRATE", DEFAULT_ARTEMIS_UART_BAUDRATE)


def firmware_timeout(timeout: float | None = None) -> float:
    if timeout is not None:
        return float(timeout)
    return _env_float("HOUSTON_ARTEMIS_UART_TIMEOUT_SECONDS", DEFAULT_ARTEMIS_TIMEOUT_SECONDS)


def firmware_retries(retries: int | None = None) -> int:
    if retries is not None:
        return int(retries)
    firmware_retries = _clean_text(os.environ.get("HOUSTON_FIRMWARE_RETRIES"))
    if firmware_retries:
        return _env_int("HOUSTON_FIRMWARE_RETRIES", DEFAULT_ARTEMIS_UART_RETRIES)
    return _env_int("HOUSTON_ARTEMIS_UART_RETRIES", DEFAULT_ARTEMIS_UART_RETRIES)


def _client_config(
    *,
    fw_root: str | Path | None = None,
    port: str | None = None,
    baudrate: int | None = None,
    timeout: float | None = None,
    retries: int | None = None,
) -> tuple[str, str, int, float, int]:
    return (
        str(artemis_fw_root(fw_root)),
        firmware_serial_port(port),
        firmware_baudrate(baudrate),
        firmware_timeout(timeout),
        firmware_retries(retries),
    )


def _open_client_for_config(config: tuple[str, str, int, float, int]) -> Any:
    fw_root_text, port, baudrate, timeout, retries = config
    acp = artemis_acp(fw_root_text)
    client_kwargs: dict[str, Any] = {
        "baud": baudrate,
        "timeout": timeout,
        "retries": retries,
    }
    try:
        parameters = inspect.signature(acp.AcpClient).parameters
    except (TypeError, ValueError):
        parameters = {}
    accepts_keywords = any(
        parameter.kind is inspect.Parameter.VAR_KEYWORD
        for parameter in parameters.values()
    )
    if "event_queue_size" in parameters or accepts_keywords:
        # Houston consumes callbacks, not the legacy polling queues.  Disabling
        # their storage prevents an expression/MIDI flood from accumulating a
        # second, never-read copy of every event.
        client_kwargs["event_queue_size"] = 0
    if "callback_queue_size" in parameters or accepts_keywords:
        client_kwargs["callback_queue_size"] = max(
            1,
            _env_int(
                "HOUSTON_ARTEMIS_EVENT_CALLBACK_QUEUE_SIZE",
                DEFAULT_ARTEMIS_EVENT_CALLBACK_QUEUE_SIZE,
            ),
        )
    return acp.AcpClient(port, **client_kwargs)


def _close_client(client: Any) -> None:
    close = getattr(client, "close", None)
    if callable(close):
        close()
        return
    exit_context = getattr(client, "__exit__", None)
    if callable(exit_context):
        exit_context(None, None, None)


def _coerce_bool(value: Any, *, default: bool = False) -> bool:
    if value is None:
        return bool(default)
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        return bool(value)
    text = _clean_text(value).lower()
    if not text:
        return bool(default)
    if text in {"1", "true", "yes", "y", "on", "enabled", "enable"}:
        return True
    if text in {"0", "false", "no", "n", "off", "disabled", "disable"}:
        return False
    return bool(default)


def _normalise_mixer_bus(value: Any) -> str:
    token = _clean_text(value).lower().replace("_", "-").replace(" ", "-")
    if token in {"a", "bus-a", "busa"}:
        return "a"
    if token in {"b", "bus-b", "busb"}:
        return "b"
    if token in {"both", "all"}:
        return "both"
    raise ValueError(f"Unsupported mixer bus: {value!r}")


def _route_mixer_targets(route: dict[str, Any]) -> list[dict[str, Any]]:
    source = route.get(
        "mixerTargets",
        route.get("mixer_targets", route.get("mixerCommands", route.get("mixer_commands", []))),
    )
    if source is None:
        return []
    if not isinstance(source, list):
        raise ValueError("route.mixerTargets must be a list.")

    targets: list[dict[str, Any]] = []
    for entry in source:
        if not isinstance(entry, dict):
            raise ValueError("route.mixerTargets entries must be objects.")
        raw_attenuation = entry.get(
            "attenuationDb",
            entry.get("attenuation_db", entry.get("attenDb", entry.get("atten_db"))),
        )
        attenuation_db = None
        if raw_attenuation is not None:
            try:
                attenuation_db = max(0.0, min(78.0, float(raw_attenuation)))
            except (TypeError, ValueError) as exc:
                raise ValueError("route.mixerTargets attenuationDb must be numeric.") from exc
        raw_mute = entry.get("mute", entry.get("muted"))
        mute = None if raw_mute is None else _coerce_bool(raw_mute)
        if attenuation_db is None and mute is None:
            raise ValueError("route.mixerTargets entries need attenuationDb or mute.")

        target: dict[str, Any] = {"bus": _normalise_mixer_bus(entry.get("bus", entry.get("target", "both")))}
        if attenuation_db is not None:
            target["attenuationDb"] = attenuation_db
        if mute is not None:
            target["mute"] = mute
        targets.append(target)
    return targets


def normalise_route_mixer_targets(route: dict[str, Any]) -> list[dict[str, Any]]:
    """Return validated AUDIO_ROUTE_SET appended mixer target descriptors."""
    return _route_mixer_targets(route)


def _remember_mixer_targets(client: Any, targets: list[dict[str, Any]]) -> None:
    """Cache acknowledged mixer fields only for this live UART connection."""
    known = getattr(client, "_houston_mixer_targets", {})
    for target in targets:
        buses = ("a", "b") if target["bus"] == "both" else (target["bus"],)
        for bus in buses:
            fields = known.setdefault(bus, {})
            fields.update(_mixer_target_fields(target))
    client._houston_mixer_targets = known


def _mixer_target_fields(target: dict[str, Any]) -> dict[str, Any]:
    # Firmware attenuation writes also unmute unless an explicit mute follows
    # in the same command (acp_apply_mixer_set_to_bus).
    fields = {key: value for key, value in target.items() if key != "bus"}
    if "attenuationDb" in fields:
        fields.setdefault("mute", False)
    return fields


def _mixer_targets_match(client: Any, targets: list[dict[str, Any]]) -> bool:
    known = getattr(client, "_houston_mixer_targets", {})
    return all(
        all(known.get(bus, {}).get(key) == value for key, value in _mixer_target_fields(target).items())
        for target in targets
        for bus in (("a", "b") if target["bus"] == "both" else (target["bus"],))
    )


def prepare_retained_route_mixer(route: dict[str, Any], *, connection: Any) -> bool:
    """Retain an audible route only when its mixer targets are unchanged.

    Even an attenuation decrease steps a passing waveform. Route equality
    cannot exempt a gain-only preset change from PREPARE/COMMIT's envelope.
    This probe must never write mixer values before the guard is acknowledged.
    """
    targets = normalise_route_mixer_targets(route)
    if not targets:
        return True
    with _firmware_rpc_lock.route():
        if connection is None or connection is not firmware_connection():
            return False
        known = getattr(connection, "_houston_mixer_targets", {})
        seen: set[str] = set()
        for target in targets:
            desired = _mixer_target_fields(target)
            for bus in (("a", "b") if target["bus"] == "both" else (target["bus"],)):
                current = known.get(bus, {})
                if bus in seen or any(key not in current for key in desired):
                    return False
                seen.add(bus)
                if any(current[key] != value for key, value in desired.items()):
                    return False
        return True


def _mixer_commands_from_targets(targets: list[dict[str, Any]], acp: Any) -> list[Any]:
    command_type = getattr(acp, "MixerSetCommand", None)
    if command_type is None:
        raise RuntimeError("Artemis ACP helper does not expose MixerSetCommand.")
    return [
        command_type(
            bus=target["bus"],
            attenuation_db=target.get("attenuationDb"),
            mute=target.get("mute"),
        )
        for target in targets
    ]


def normalise_midi_receive_mode(mode: Any) -> str:
    text = _clean_text(mode).lower().replace("_", "-").replace(" ", "-")
    if text in {"", "default"}:
        return "thru"
    if text in {"off", "none", "no-receive", "no-recieve", "disabled"}:
        return "off"
    if text in {"receive", "recieve", "recv", "pure", "on"}:
        return "receive"
    if text in {"thru", "through", "passthrough", "pass-through", "raw"}:
        return "thru"
    choices = ", ".join(sorted(MIDI_RECEIVE_MODES))
    raise ValueError(f"MIDI receive mode must be one of: {choices}.")


def _firmware_midi_receive_mode(mode: Any) -> str:
    normalised = normalise_midi_receive_mode(mode)
    # Firmware's regular ON monitor deliberately suppresses high-rate system
    # real-time messages.  Houston needs those messages to detect and measure
    # an incoming MIDI clock, while ALL retains receive-only behaviour (unlike
    # THRU, which also forwards the original bytes to MIDI OUT).
    if normalised == "receive":
        return "all"
    # Firmware THRU forwards each original MIDI byte to MIDI OUT and then
    # emits decoded input events for Houston's MIDI mappings.
    return normalised


def _coerce_byte(value: Any, *, field_name: str) -> int:
    try:
        parsed = int(str(value), 0) if isinstance(value, str) else int(value)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"{field_name} must be an integer byte.") from exc
    if parsed < 0 or parsed > 0xFF:
        raise ValueError(f"{field_name} must be in the range 0..255.")
    return parsed


def _coerce_led_operation(value: Any, *, field_name: str = "ledOp") -> int:
    text = _clean_text(value).lower().replace("_", "-").replace(" ", "-")
    if text in LED_OPERATION_NAMES:
        return LED_OPERATION_NAMES[text]
    parsed = _coerce_byte(value, field_name=field_name)
    if parsed > 0x0F:
        raise ValueError(f"{field_name} must be in the range 0x00..0x0F.")
    if parsed == 0x09:
        raise ValueError("LED operation 0x09 is not supported by the firmware.")
    return parsed


def _coerce_logical_led(value: Any, *, field_name: str = "led") -> int:
    led = _coerce_byte(value, field_name=field_name)
    if led < 1 or led > 5:
        raise ValueError(f"{field_name} must be in the range 1..5.")
    return led


def _coerce_led_rgb(value: Any, *, field_name: str = "rgb") -> tuple[int, int, int]:
    if isinstance(value, dict):
        raw_values = [value.get("r"), value.get("g"), value.get("b")]
    else:
        raw_values = list(value) if isinstance(value, (list, tuple)) else []
    if len(raw_values) != 3:
        raise ValueError(f"{field_name} must contain exactly three RGB byte values.")
    return tuple(
        _coerce_byte(raw_value, field_name=f"{field_name}[{index}]")
        for index, raw_value in enumerate(raw_values)
    )


def _normalise_led_color_entries(entries: Any) -> list[dict[str, Any]]:
    if not isinstance(entries, list):
        raise ValueError("leds must be an array.")
    normalised: list[dict[str, Any]] = []
    for index, entry in enumerate(entries):
        if not isinstance(entry, dict):
            raise ValueError(f"leds[{index}] must be an object.")
        led = _coerce_logical_led(entry.get("led", entry.get("ledId", entry.get("id"))), field_name=f"leds[{index}].led")
        rgb_value = entry.get("rgb")
        if rgb_value is None:
            rgb_value = {
                "r": entry.get("r"),
                "g": entry.get("g"),
                "b": entry.get("b"),
            }
        rgb = _coerce_led_rgb(rgb_value, field_name=f"leds[{index}].rgb")
        normalised.append({"led": led, "rgb": rgb})
    return normalised


def _input_token(value: Any, *, field_name: str) -> str:
    try:
        parsed = int(value)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"{field_name} must be 1 or 2.") from exc
    if parsed == 1:
        return "A"
    if parsed == 2:
        return "B"
    raise ValueError(f"{field_name} must be 1 or 2.")


def _output_selection(value: Any, *, field_name: str) -> tuple[int, ...]:
    if isinstance(value, str) and value.strip().upper() == "MIX":
        return (1, 2)
    try:
        parsed = int(value)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"{field_name} must be 1, 2, or MIX.") from exc
    if parsed in {1, 2}:
        return (parsed,)
    raise ValueError(f"{field_name} must be 1, 2, or MIX.")


def output_sources_from_bus_routing(output_routing: dict[str, Any]) -> tuple[str, str]:
    selected: dict[int, list[str]] = {1: [], 2: []}
    for bus in ("A", "B"):
        field_name = f"outputRouting.{bus}"
        fallback_output = 1 if bus == "A" else 2
        for output_id in _output_selection(output_routing.get(bus, fallback_output), field_name=field_name):
            selected[output_id].append(bus)

    def source_for(output_id: int) -> str | None:
        buses = set(selected[output_id])
        if buses == {"A"}:
            return "BUSA"
        if buses == {"B"}:
            return "BUSB"
        if buses == {"A", "B"}:
            return "MIX"
        return None

    left = source_for(1)
    right = source_for(2)
    if left is None and right is None:
        return "BUSA", "BUSB"
    if left is None:
        left = "BUSB" if right == "BUSA" else "BUSA" if right == "BUSB" else "MIX"
    if right is None:
        right = "BUSB" if left == "BUSA" else "BUSA" if left == "BUSB" else "MIX"
    return left, right


def _output_base_pair_token(value: Any, *, default: str = "BUSA/BUSB") -> str:
    text = _clean_text(value).upper().replace(" ", "")
    if text in {"BUSB/BUSA", "B/A", "BA", "2/1"}:
        return "BUSB/BUSA"
    if text in {"BUSA/BUSB", "A/B", "AB", "1/2"}:
        return "BUSA/BUSB"
    return default


def _validate_route_iov(value: Any, *, field_name: str = "routeIov") -> int:
    try:
        return normalise_route_iov(value)
    except ValueError as exc:
        raise ValueError(f"{field_name} must be one of the generated valid IOV bytes.") from exc


def _loop_number(value: Any) -> int | None:
    if isinstance(value, dict):
        value = value.get("loop_id", value.get("loopId", value.get("id")))
    digits = "".join(char for char in str(value or "") if char.isdigit())
    if not digits:
        return None
    parsed = int(digits)
    if 1 <= parsed <= 5:
        return parsed
    return None


def _normalise_loop_slots(
    source: Any,
    *,
    capacity: int,
    field_name: str,
    max_loop_id: int = 5,
) -> list[int]:
    raw_values = source if isinstance(source, list) else []
    slots: list[int] = []
    seen: set[int] = set()
    for raw_value in raw_values:
        loop_id = _loop_number(raw_value)
        if loop_id is None or loop_id in seen:
            continue
        if loop_id > max_loop_id:
            raise ValueError(f"{field_name} supports loop IDs 1..{max_loop_id}.")
        slots.append(loop_id)
        seen.add(loop_id)
        if len(slots) >= capacity:
            break
    if len(slots) > capacity:
        raise ValueError(f"{field_name} supports at most {capacity} loops.")
    return slots


def _normalise_loop_bypass(source: Any) -> dict[str, bool]:
    if not isinstance(source, dict):
        return {}

    bypass: dict[str, bool] = {}
    for raw_key, raw_value in source.items():
        loop_id = _loop_number(raw_key)
        if loop_id is None:
            continue
        bypass[str(loop_id)] = _coerce_bool(raw_value, default=False)
    return bypass


def _state_code_from_value(source: Any) -> str | None:
    text = _clean_text(source)
    if not text:
        return None
    if len(text) != 8 or any(char not in "012345" for char in text):
        raise ValueError("stateCode must be eight digits using loop IDs 0..5.")
    digits = [int(char) for char in text if char != "0"]
    if len(digits) != len(set(digits)):
        raise ValueError("stateCode cannot assign the same loop ID more than once.")
    bus_a = "".join(char for char in text[:5] if char != "0").ljust(5, "0")
    bus_b = "".join(char for char in text[5:] if char != "0").ljust(3, "0")
    return f"{bus_a}{bus_b}"


def loop_state_code(
    bus_a_slots: list[int],
    bus_b_slots: list[int],
    loop_bypass: dict[str, bool] | None = None,
) -> str:
    bypass = loop_bypass or {}
    bus_a = list(bus_a_slots[:5])
    bus_a_set = set(bus_a)
    bus_b = [loop_id for loop_id in bus_b_slots[:3] if loop_id not in bus_a_set]
    if len(bus_a) + len(bus_b) > 5:
        raise ValueError("route loop state supports at most five active physical loops.")

    # L1 and L2 are stable paired-loop anchors. Their digits describe assigned
    # position, while route_iov/route_misc independently bypass the virtual and
    # physical components. Other movable loops still disappear when bypassed.
    def included(loop_id: int) -> bool:
        return loop_id in {1, 2} or not bypass.get(str(loop_id), False)

    bus_a_text = "".join(str(loop_id) for loop_id in bus_a if included(loop_id)).ljust(5, "0")
    bus_b_text = "".join(str(loop_id) for loop_id in bus_b if included(loop_id)).ljust(3, "0")
    return f"{bus_a_text}{bus_b_text}"


def route_apply_mode(route: dict[str, Any]) -> str:
    mode = _clean_text(
        route.get(
            "routeApplyMode",
            route.get("route_apply_mode", route.get("applyMode", route.get("apply_mode", "full"))),
        )
    ).lower()
    if mode in {"", "full", "route", "full-route"}:
        return "full"
    if mode in {"iov", "io", "input-output"}:
        return "iov"
    if mode in {"state", "slots", "topology", "loops"}:
        return "state"
    raise ValueError("routeApplyMode must be one of: full, iov, state.")


def route_command_text(
    *,
    route_iov: Any | None = None,
    state_code: Any | None = None,
    route_misc: Any = 0,
    full_route: bool = False,
    virtual_route: Any = None,
) -> str:
    """Describe the equivalent artemis_acp.py route command for logging/UI."""
    resolved_misc = normalise_route_misc(route_misc)
    positions = normalise_virtual_route(virtual_route)
    logical_iov = normalise_route_iov(route_iov) if route_iov is not None else None
    if positions is not None and logical_iov is None:
        raise ValueError("Independent virtual route commands require route_iov.")
    prepared = positions is not None and not resolved_misc & 0x01
    parts = ["route-prepare" if prepared else "route"]
    if full_route:
        parts.append("--full-route")
    if route_iov is not None:
        physical_iov = logical_iov | (VIRTUAL_BYPASS_MASK if positions is not None else 0)
        parts.extend(["--iov", f"0x{physical_iov:02X}"])
    if state_code is not None:
        resolved_state_code = _state_code_from_value(state_code)
        if resolved_state_code is None:
            raise ValueError("stateCode is required for a route state command.")
        parts.extend(["--state", resolved_state_code])
    legacy_misc = resolved_misc & ~(
        LOOP_1_PHYSICAL_BYPASS_MASK | LOOP_2_PHYSICAL_BYPASS_MASK
    )
    if legacy_misc:
        parts.extend(["--misc", f"0x{legacy_misc:02X}"])
    if resolved_misc & LOOP_1_PHYSICAL_BYPASS_MASK:
        parts.append("--l1-physical-bypass")
    if resolved_misc & LOOP_2_PHYSICAL_BYPASS_MASK:
        parts.append("--l2-physical-bypass")
    command = " ".join(parts)
    if positions is not None:
        names = ("OFF", "A_PRE", "A_MID", "A_POST", "B_PRE", "B_MID", "B_POST")
        effective = (0 if logical_iov & 0x08 else positions[0], 0 if logical_iov & 0x02 else positions[1])
        command += f"; {'virtual-prepare' if prepared else 'virtual-route'} {names[effective[0]]} {names[effective[1]]}"
        if prepared:
            command += "; route-commit <latest-guard>"
    return command


def route_state_from_ui(route: dict[str, Any], *, fw_root: str | Path | None = None) -> dict[str, Any]:
    acp = artemis_acp(fw_root)
    input_routing = route.get("inputRouting", route.get("input_routing", {}))
    output_routing = route.get("outputRouting", route.get("output_routing", {}))
    if not isinstance(input_routing, dict):
        raise ValueError("route.inputRouting must be an object.")
    if not isinstance(output_routing, dict):
        raise ValueError("route.outputRouting must be an object.")

    input_a = _input_token(input_routing.get("A", 1), field_name="inputRouting.A")
    input_b = _input_token(input_routing.get("B", 2), field_name="inputRouting.B")
    left, right = output_sources_from_bus_routing(output_routing)
    route_iov_override = route.get("routeIov", route.get("route_iov"))
    override_iov = _validate_route_iov(route_iov_override) if route_iov_override is not None else None
    override_base_pair = (
        "BUSB/BUSA"
        if override_iov is not None and (override_iov & 0x30) == 0x20
        else "BUSA/BUSB"
    )
    output_base_pair = _output_base_pair_token(
        route.get(
            "outputBasePair",
            route.get(
                "output_base_pair",
                route.get("iovOutputBasePair", route.get("iov_output_base_pair")),
            ),
        ),
        default=override_base_pair,
    )
    base_iov = 0x20 if output_base_pair == "BUSB/BUSA" else 0x10
    virtual_loop_2_enabled = route.get(
        "virtualLoop2Enabled",
        route.get(
            "virtual_loop_2_enabled",
            route.get("virtualLoop0Enabled", route.get("virtual_loop_0_enabled", False)),
        ),
    )
    virtual_loop_1_enabled = route.get(
        "virtualLoop1Enabled",
        route.get("virtual_loop_1_enabled", False),
    )
    build_iov_parameters = inspect.signature(acp.build_route_iov).parameters.values()
    supports_v2_name = any(
        parameter.name == "v2_bypass" or parameter.kind == inspect.Parameter.VAR_KEYWORD
        for parameter in build_iov_parameters
    )
    virtual_2_keyword = "v2_bypass" if supports_v2_name else "v0_bypass"
    derived_route_iov = int(
        acp.build_route_iov(
            base_iov,
            input_a=input_a,
            input_b=input_b,
            left=left,
            right=right,
            v1_bypass=not _coerce_bool(virtual_loop_1_enabled, default=False),
            **{virtual_2_keyword: not _coerce_bool(virtual_loop_2_enabled, default=False)},
        )
    )
    if override_iov is None:
        route_iov = derived_route_iov
    else:
        route_iov = override_iov
        if override_iov != derived_route_iov:
            raise ValueError(
                f"routeIov 0x{override_iov:02X} does not match structured route 0x{derived_route_iov:02X}."
            )

    bus_a_slots = _normalise_loop_slots(
        route.get("busASlots", route.get("bus_a_slots", [])),
        capacity=5,
        field_name="busASlots",
    )
    bus_b_slots = _normalise_loop_slots(
        route.get("busBSlots", route.get("bus_b_slots", [])),
        capacity=3,
        field_name="busBSlots",
        max_loop_id=3,
    )
    loop_bypass = _normalise_loop_bypass(route.get("loopBypass", route.get("loop_bypass", {})))
    state_code = _state_code_from_value(route.get("stateCode", route.get("state_code")))
    has_structured_slots = any(
        key in route for key in ("busASlots", "bus_a_slots", "busBSlots", "bus_b_slots")
    )
    if state_code is None or has_structured_slots:
        state_code = loop_state_code(bus_a_slots, bus_b_slots, loop_bypass)
    route_slots = _route_slot_for_state(acp, state_code, fw_root=fw_root)
    assigned_loop_ids = {
        int(character)
        for character in state_code
        if character in "12345"
    }
    loop_1_physical_bypassed = (
        1 not in assigned_loop_ids or loop_bypass.get("1", False)
    )
    loop_2_physical_bypassed = (
        2 not in assigned_loop_ids or loop_bypass.get("2", False)
    )
    loop_6_bypassed = _coerce_bool(
        route.get("fixedLoop6Bypassed", route.get("loop_6_bypass", False))
    )
    loop_7_bypassed = _coerce_bool(
        route.get("fixedLoop7Bypassed", route.get("loop_7_bypass", False))
    )
    route_misc = (
        (0x01 if _coerce_bool(route.get("globalMute", route.get("global_mute", False))) else 0)
        | (0x02 if _coerce_bool(route.get("busBPhaseInvert", route.get("bus_b_phase_invert", False))) else 0)
        | (LOOP_6_BYPASS_MASK if loop_6_bypassed else 0)
        | (LOOP_7_BYPASS_MASK if loop_7_bypassed else 0)
        | (LOOP_1_PHYSICAL_BYPASS_MASK if loop_1_physical_bypassed else 0)
        | (LOOP_2_PHYSICAL_BYPASS_MASK if loop_2_physical_bypassed else 0)
    )
    virtual_route = route.get("virtualRoute", route.get("virtual_route"))
    physical_order = route.get("physicalOrder", route.get("physical_order"))
    if physical_order is None and has_structured_slots and virtual_route is not None:
        physical_order = physical_order_from_slots(
            route.get("busASlots", route.get("bus_a_slots", [])),
            route.get("busBSlots", route.get("bus_b_slots", [])),
        )
    canonical_route = normalise_full_route(
        route_iov, route_slots, route_misc,
        virtual_route=virtual_route, physical_order=physical_order,
    )
    return {
        "route_iov": canonical_route.route_iov,
        "route_slots": canonical_route.route_slots,
        "route_misc": canonical_route.route_misc,
        **_virtual_fields(canonical_route.virtual_route),
        **physical_order_fields(canonical_route.physical_order),
        "state_code": state_code,
        "left": left,
        "right": right,
        "output_base_pair": output_base_pair,
        "bus_a_slots": bus_a_slots,
        "bus_b_slots": [loop_id for loop_id in bus_b_slots if loop_id not in set(bus_a_slots)],
        "loop_bypass": loop_bypass,
        "loop_1_physical_bypassed": loop_1_physical_bypassed,
        "loop_2_physical_bypassed": loop_2_physical_bypassed,
        "normalization": {
            "v1_bypassed_without_l1": canonical_route.v1_normalized,
            "v2_bypassed_without_l2": canonical_route.v2_normalized,
            "l1_physical_bypassed_without_l1": canonical_route.l1_physical_normalized,
            "l2_physical_bypassed_without_l2": canonical_route.l2_physical_normalized,
        },
    }


def route_state_from_bytes(
    route_iov: Any,
    route_slots: Any,
    route_misc: Any,
    *,
    allow_no_change_route_slots: bool = False,
    virtual_route: Any = None,
    physical_order: Any = None,
) -> dict[str, Any]:
    virtual_route = normalise_virtual_route(virtual_route)
    if allow_no_change_route_slots and virtual_route is not None:
        raise ValueError("Independent virtual routing requires a complete route, not an IOV-only update.")
    if allow_no_change_route_slots:
        return {
            "route_iov": normalise_route_iov(route_iov),
            "route_slots": normalise_route_slots(route_slots, allow_no_change=True),
            "route_misc": normalise_route_misc(route_misc),
        }
    route = normalise_full_route(route_iov, route_slots, route_misc, virtual_route=virtual_route, physical_order=physical_order)
    return {
        "route_iov": route.route_iov,
        "route_slots": route.route_slots,
        "route_misc": route.route_misc,
        **_virtual_fields(route.virtual_route),
        **physical_order_fields(route.physical_order),
    }


def _client(
    *,
    fw_root: str | Path | None = None,
    port: str | None = None,
    baudrate: int | None = None,
    timeout: float | None = None,
    retries: int | None = None,
    route_priority: bool = False,
) -> Any:
    config = _client_config(
        fw_root=fw_root,
        port=port,
        baudrate=baudrate,
        timeout=timeout,
        retries=retries,
    )
    return _AcpClientContext(config, route_priority=route_priority)


def _client_feature_bits(client: Any) -> int:
    """Read GET_CAPS once for each cached ACP client connection."""

    cached = getattr(client, "_houston_acp_feature_bits", None)
    if isinstance(cached, int):
        return cached

    get_caps = getattr(client, "get_caps", None)
    if not callable(get_caps):
        feature_bits = 0
    else:
        caps = get_caps()
        if not isinstance(caps, dict):
            raise RuntimeError("Artemis GET_CAPS returned an invalid response.")
        try:
            feature_bits = int(caps.get("feature_bits", 0))
        except (TypeError, ValueError) as exc:
            raise RuntimeError("Artemis GET_CAPS returned invalid feature bits.") from exc

    try:
        setattr(client, "_houston_acp_feature_bits", feature_bits)
    except Exception:
        # Third-party/fake clients may use slots; the capability result remains
        # valid for this call even if it cannot be attached to the connection.
        pass
    return feature_bits


def _virtual_fields(positions: Any, *, camel_case: bool = False) -> dict[str, Any]:
    normalized = normalise_virtual_route(positions)
    if normalized is None:
        return {}
    return {"virtualRoute" if camel_case else "virtual_route": {"v1": normalized[0], "v2": normalized[1]}}


def _effective_virtual_route(route: dict[str, Any]) -> tuple[int, int] | None:
    positions = normalise_virtual_route(route.get("virtual_route"))
    if positions is None:
        return None
    return (
        0 if route["route_iov"] & 0x08 else positions[0],
        0 if route["route_iov"] & 0x02 else positions[1],
    )


def _runtime_virtual_route(client: Any, route: dict[str, Any]) -> tuple[int, int] | None:
    effective = _effective_virtual_route(route)
    if effective is not None:
        return effective
    if _client_feature_bits(client) & FEATURE_INDEPENDENT_VIRTUAL_ROUTING:
        if route["route_slots"] == 0:
            raise ValueError("Rev-e virtual routing requires a complete route; IOV-only legacy updates are unsupported.")
        if route["route_iov"] & VIRTUAL_BYPASS_MASK != VIRTUAL_BYPASS_MASK:
            raise VirtualRoutingNotSupported(
                "This preset uses legacy virtual loops paired with physical L1/L2. "
                "Place its virtual loops at Pre, Mid or Post before applying it to rev-e firmware."
            )
        # Legacy physical-only presets must clear independent insertions left
        # active by the previous preset: AUDIO_ROUTE_SET does not reset them.
        return (0, 0)
    return None


def _require_virtual_routing(client: Any, *, prepared: bool = False) -> None:
    feature_bits = _client_feature_bits(client)
    if not feature_bits & FEATURE_INDEPENDENT_VIRTUAL_ROUTING:
        raise VirtualRoutingNotSupported(
            "Incompatible firmware: Pre/Mid/Post virtual loops require rev-e firmware "
            "with independent virtual routing (firmware 2.0 / ACP 1.4 or later). Update firmware before applying this preset."
        )
    methods = ("virtual_route_prepare", "route_prepare", "route_commit") if prepared else ("virtual_route_set",)
    if prepared and not feature_bits & FEATURE_AUDIO_ROUTE_PREPARE_COMMIT:
        raise VirtualRoutingNotSupported("Incompatible firmware: independent virtual routing requires guarded route activation.")
    if any(not callable(getattr(client, method, None)) for method in methods):
        raise VirtualRoutingNotSupported("Update the Artemis ACP host tools: independent virtual routing commands are unavailable.")


def firmware_route_capabilities(**kwargs: Any) -> dict[str, Any]:
    with _client(**kwargs) as client:
        bits = _client_feature_bits(client)
        independent = bool(bits & FEATURE_INDEPENDENT_VIRTUAL_ROUTING)
        host_supported = all(callable(getattr(client, method, None)) for method in (
            "virtual_route_set", "virtual_route_prepare", "route_prepare", "route_commit",
        ))
        guarded = bool(bits & FEATURE_AUDIO_ROUTE_PREPARE_COMMIT)
    supported = independent and host_supported and guarded
    return {
        "independentVirtualRouting": supported,
        "guardedRouteActivation": guarded,
        "warning": None if supported else (
            "Pre/Mid/Post virtual loops require rev-e firmware with independent virtual routing "
            "(firmware 2.0 / ACP 1.4 or later), guarded route activation and updated Artemis ACP host tools."
        ),
    }


def _route_acknowledgement(applied_tuple: Any, requested: dict[str, Any], *, prepared: bool = False) -> dict[str, Any]:
    applied = {
        "route_iov": int(applied_tuple[0]),
        "route_slots": int(applied_tuple[1]),
        "route_misc": int(applied_tuple[2]),
    }
    if requested.get("virtual_route") is not None:
        expected = (
            requested["route_iov"] | VIRTUAL_BYPASS_MASK,
            requested["route_slots"],
            requested["route_misc"] | (0x01 if prepared else 0),
        )
        if tuple(applied.values()) != expected:
            raise RuntimeError("Firmware acknowledged a different physical route during independent virtual routing.")
        # Keep bypass intent separate from the retired physical IOV bits.
        applied["route_iov"] = requested["route_iov"]
        applied.update(_virtual_fields(requested["virtual_route"]))
        applied.update(physical_order_fields(requested.get("physical_order")))
    return applied


def supports_guarded_route_activation(
    *,
    port: str | None = None,
    baudrate: int | None = None,
    timeout: float | None = None,
    retries: int | None = None,
    fw_root: str | Path | None = None,
) -> bool:
    """Return the cached ACP capability for two-phase route activation."""

    config = _client_config(
        fw_root=fw_root,
        port=port,
        baudrate=baudrate,
        timeout=timeout,
        retries=retries,
    )
    # A capability belongs to the UART connection, not its per-call retry
    # policy. Reading an already-confirmed bit needs no serial configuration
    # changes and must not queue behind unrelated LED/meter commands.
    with _footswitch_lock:
        client = _footswitch_client
        cached = getattr(client, "_houston_acp_feature_bits", None)
        if (
            client is not None
            and _footswitch_client_config is not None
            and _footswitch_client_config[:3] == config[:3]
            and isinstance(cached, int)
            and not _client_is_broken(client)
        ):
            return bool(cached & FEATURE_AUDIO_ROUTE_PREPARE_COMMIT)
    # PREPARE itself still checks this capability under exclusive UART
    # ownership, including when discovery must replace a broken connection.
    with _AcpClientContext(config, route_priority=True) as client:
        return bool(_client_feature_bits(client) & FEATURE_AUDIO_ROUTE_PREPARE_COMMIT)


def _client_is_broken(client: Any) -> bool:
    """Return whether the cached UART owner can no longer service requests."""
    try:
        if bool(getattr(client, "closed", False)):
            return True
        serial = getattr(client, "ser", None)
        if serial is not None and getattr(serial, "is_open", True) is False:
            return True
        reader_error = getattr(client, "_reader_error", None)
        if reader_error is not None:
            reader_active = getattr(client, "_reader_active", None)
            if not callable(reader_active) or not bool(reader_active()):
                return True
    except Exception:
        return True
    return False


def firmware_connection() -> Any | None:
    """Return the live UART owner's identity without connecting or querying it."""
    with _footswitch_lock:
        client = _footswitch_client
        return client if client is not None and not _client_is_broken(client) else None


def _is_fatal_client_error(exc: BaseException, client: Any) -> bool:
    """Distinguish a dead serial transport from a recoverable ACP timeout."""
    if _client_is_broken(client):
        return True

    current: BaseException | None = exc
    seen: set[int] = set()
    fatal_names = {"SerialException", "SerialTimeoutException", "PortNotOpenError"}
    while current is not None and id(current) not in seen:
        seen.add(id(current))
        if isinstance(current, OSError) or type(current).__name__ in fatal_names:
            return True
        current = current.__cause__ or current.__context__
    return False


def _invalidate_event_client(client: Any) -> None:
    """Discard a failed UART owner without dropping logical subscriptions."""
    global _footswitch_client, _footswitch_client_config
    global _footswitch_listener_registered, _expression_listener_registered, _midi_listener_registered

    with _footswitch_lock:
        if _footswitch_client is not client:
            return
        _footswitch_client = None
        _footswitch_client_config = None
        _footswitch_listener_registered = False
        _expression_listener_registered = False
        _midi_listener_registered = False
    try:
        _close_client(client)
    except Exception:
        pass


def _ensure_event_client(config: tuple[str, str, int, float, int]) -> Any:
    global _footswitch_client, _footswitch_client_config
    global _footswitch_listener_registered, _expression_listener_registered, _midi_listener_registered

    # Timeout and retry count are request policy, not connection identity.
    # Keeping them out of this comparison prevents a zero-retry preview from
    # opening a second reader on the same serial port as event subscriptions.
    if (
        _footswitch_client is not None
        and _footswitch_client_config is not None
        and _footswitch_client_config[:3] == config[:3]
        and not _client_is_broken(_footswitch_client)
    ):
        return _footswitch_client

    if _footswitch_client is not None:
        _invalidate_event_client(_footswitch_client)

    client = _open_client_for_config(config)
    _footswitch_client = client
    _footswitch_client_config = config
    _footswitch_listener_registered = False
    _expression_listener_registered = False
    _midi_listener_registered = False
    try:
        # Logical subscriptions survive a failed serial owner. Reattach them
        # when the next command lazily opens the replacement connection.
        if _footswitch_callbacks:
            _register_footswitch_listener(client)
        if _expression_callbacks:
            _register_expression_listener(client)
        if _midi_callbacks:
            _register_midi_listener(client)
    except Exception:
        _invalidate_event_client(client)
        raise
    return client


def _register_footswitch_listener(client: Any) -> None:
    global _footswitch_listener_registered
    if _footswitch_listener_registered:
        return

    start_footswitch_listener = getattr(client, "start_footswitch_listener", None)
    if callable(start_footswitch_listener):
        start_footswitch_listener(_publish_footswitch_event)
    else:
        start_event_listener = getattr(client, "start_event_listener", None)
        if not callable(start_event_listener):
            raise RuntimeError("ACP client does not support footswitch event listening.")
        start_event_listener(footswitch_callback=_publish_footswitch_event)
    _footswitch_listener_registered = True


def _register_expression_listener(client: Any) -> None:
    global _expression_listener_registered
    if _expression_listener_registered:
        return

    client._houston_expression_positions = {}

    def receive(event: Any) -> None:
        _publish_expression_event(client, event)

    start_expression_listener = getattr(client, "start_expression_listener", None)
    if callable(start_expression_listener):
        start_expression_listener(receive)
    else:
        start_event_listener = getattr(client, "start_event_listener", None)
        if callable(start_event_listener):
            start_event_listener(expression_callback=receive)
        else:
            start_footswitch_listener = getattr(client, "start_footswitch_listener", None)
            if not callable(start_footswitch_listener):
                raise RuntimeError("ACP client does not support expression event listening.")
            start_footswitch_listener(None, expression_callback=receive)
    _expression_listener_registered = True

    # The firmware normally reports only movement. Seed this connection's
    # positions once, so an already stationary pedal can drive its first preset.
    try:
        output = client.text_exec("EXPREAD").output
    except Exception:
        output = ""
    for port, midi in re.findall(r"\bEXP([12]) raw=-?\d+ midi=(\d+)\b", output):
        pedal, value = int(port), int(midi)
        if 0 <= value <= 127:
            client._houston_expression_positions[pedal] = _expression_event_payload(pedal, value)


def _register_midi_listener(client: Any) -> None:
    global _midi_listener_registered
    if _midi_listener_registered:
        return

    start_midi_listener = getattr(client, "start_midi_listener", None)
    if callable(start_midi_listener):
        start_midi_listener(_publish_midi_event)
    else:
        start_event_listener = getattr(client, "start_event_listener", None)
        if callable(start_event_listener):
            start_event_listener(midi_callback=_publish_midi_event)
        else:
            start_footswitch_listener = getattr(client, "start_footswitch_listener", None)
            if not callable(start_footswitch_listener):
                raise RuntimeError("ACP client does not support MIDI event listening.")
            start_footswitch_listener(None, midi_callback=_publish_midi_event)
    _midi_listener_registered = True


def _footswitch_event_payload(event: Any) -> dict[str, Any]:
    global _footswitch_event_sequence
    with _footswitch_lock:
        _footswitch_event_sequence += 1
        sequence = _footswitch_event_sequence

    switch_id = int(getattr(event, "switch", 0))
    pressed = bool(getattr(event, "pressed", False))
    action = str(getattr(event, "action", "PRESS" if pressed else "RELEASE"))
    line = str(getattr(event, "line", f"FSW{switch_id} {action}"))
    timestamp = float(getattr(event, "timestamp", 0.0) or 0.0)
    key = "12345"[switch_id - 1] if 1 <= switch_id <= 5 else ""
    return {
        "method": FOOTSWITCH_EVENT_METHOD,
        "sequence": sequence,
        "switchId": switch_id,
        "switch": switch_id,
        "name": f"FSW{switch_id}" if switch_id else "",
        "action": action,
        "pressed": pressed,
        "edge": action,
        "line": line,
        "key": key,
        "timestamp": timestamp,
    }


def _publish_footswitch_event(event: Any) -> None:
    payload = _footswitch_event_payload(event)
    append_uart_history_async("footswitch.event", **payload)
    with _footswitch_lock:
        callbacks = tuple(_footswitch_callbacks.values())

    for callback in callbacks:
        try:
            callback(dict(payload))
        except Exception:
            pass


def _finish_capture(capture, *, changed=False):
    """Under _footswitch_lock, refresh preset replay without playing a cancelled sweep."""
    global _capture
    if not capture or capture is not _capture:
        return None
    _capture = None
    if capture.client is not _footswitch_client:
        return None
    positions = capture.client._houston_expression_positions
    previous = positions.get(capture.pedal)
    raw = capture.raw if capture.raw is not None else (previous or {}).get("rawValue")
    if raw is None:
        return None
    payload = _expression_event_payload(capture.pedal, raw)
    if changed:
        payload["calibrationChanged"] = True
    positions[capture.pedal] = payload
    return dict(payload)


def _active_capture():
    if _capture and (_capture.client is not _footswitch_client or monotonic() >= _capture.expires):
        _finish_capture(_capture)
    return _capture


def cancel_expression_calibration(owner):
    with _footswitch_lock:
        if _capture and _capture.owner is owner:
            return _finish_capture(_capture)
        return None


def expression_calibration(owner, action, pedal):
    global _capture
    if type(pedal) is not int or pedal not in (1, 2):
        raise ValueError("Choose EXP 1 or EXP 2.")
    with _footswitch_lock:
        capture = _active_capture()
        client = _footswitch_client
        if action == "cancel":
            if capture:
                if capture.owner is owner and capture.pedal == pedal:
                    return {"position": _finish_capture(capture)}
                return {}
            # Expiry or a failed write may have finished the capture already.
            cached = getattr(client, "_houston_expression_positions", {}).get(pedal)
            return {"position": dict(cached)} if cached else {}
        if capture and capture.owner is not owner:
            raise ValueError("Another player is calibrating a pedal.")
        if action == "begin":
            if client is None or not _expression_listener_registered:
                raise ValueError("Expression input unavailable. Connect the pedal and retry.")
            _finish_capture(capture)
            _capture = Capture(owner, client, pedal)
            return {}
        if not capture or capture.pedal != pedal:
            raise ValueError("Calibration ended. Retry to start again.")
        if action in ("save", "reset"):
            limits = IDENTITY if action == "reset" else capture.limits()
            try:
                _ranges.save(pedal, limits)
            except Exception:
                _finish_capture(capture)
                raise
            payload = _finish_capture(capture, changed=True)
            if payload is None:
                return {}
            callbacks = tuple(_expression_callbacks.values())
        elif action != "read":
            raise ValueError("Unknown calibration action.")
        revision = capture.event_revision

    if action != "read":
        _dispatch_expression_event(payload, callbacks)
        return {}
    # Do not hold the event lock across an ACP round trip. The other jack stays live.
    try:
        with _firmware_rpc_lock:
            output = client.text_exec("EXPREAD").output
        match = re.search(rf"\bEXP{pedal} raw=-?\d+ midi=(\d+)\b", output)
        if not match or int(match[1]) > 127:
            raise ValueError()
        raw = int(match[1])
    except Exception as exc:
        with _footswitch_lock:
            _finish_capture(capture)
        raise ValueError(f"No valid EXP {pedal} reading. Check the pedal and retry.") from exc
    with _footswitch_lock:
        if _active_capture() is not capture:
            raise ValueError("Calibration ended. Retry to start again.")
        # A movement during the serial request supersedes that response.
        if capture.event_revision != revision:
            raw = capture.raw
        return capture.read(raw, _ranges.values[pedal])


def _expression_event_payload(pedal: int, raw_value: int, event: Any = None) -> dict[str, Any]:
    global _expression_event_sequence
    _expression_event_sequence += 1
    value = correct(raw_value, _ranges.values.get(pedal, IDENTITY))
    line = str(getattr(event, "line", f"EXP{pedal} {value}"))
    timestamp = float(getattr(event, "timestamp", 0.0) or 0.0)
    return {
        "method": EXPRESSION_EVENT_METHOD,
        "sequence": _expression_event_sequence,
        "pedal": pedal,
        "expressionId": f"EXP{pedal}" if pedal else "",
        "name": f"EXP{pedal}" if pedal else "",
        "value": value,
        "rawValue": raw_value,
        "line": line,
        "timestamp": timestamp,
    }


def latest_expression_events() -> list[dict[str, Any]]:
    with _footswitch_lock:
        positions = getattr(_footswitch_client, "_houston_expression_positions", {})
        capture = _active_capture()
        return [dict(event) for jack, event in positions.items() if not capture or jack != capture.pedal]


def _publish_expression_event(client: Any, event: Any) -> None:
    with _footswitch_lock:
        pedal = int(event.pedal)
        if client is not _footswitch_client or pedal not in (1, 2):
            return
        capture = _active_capture()
        if capture and capture.pedal == pedal:
            capture.observe(event.value)
            return
        payload = _expression_event_payload(pedal, int(event.value), event)
        client._houston_expression_positions[pedal] = payload
        callbacks = tuple(_expression_callbacks.values())

    _dispatch_expression_event(payload, callbacks)


def _dispatch_expression_event(payload, callbacks):
    _append_rate_limited_event_history("expression.event", str(payload["pedal"]), payload)
    for callback in callbacks:
        try:
            callback(dict(payload))
        except Exception:
            pass


def _midi_field_value(fields: Any, key: str) -> Any:
    if isinstance(fields, dict):
        return fields.get(key)
    return None


def _midi_event_payload(event: Any) -> dict[str, Any]:
    global _midi_event_sequence
    with _footswitch_lock:
        _midi_event_sequence += 1
        sequence = _midi_event_sequence

    fields = getattr(event, "fields", {})
    data = getattr(event, "data", ())
    if isinstance(data, (bytes, bytearray, memoryview)):
        data_bytes = [int(byte) for byte in bytes(data)]
    elif isinstance(data, (list, tuple)):
        data_bytes = []
        for value in data:
            try:
                parsed = int(value)
            except (TypeError, ValueError):
                continue
            if 0 <= parsed <= 0xFF:
                data_bytes.append(parsed)
    else:
        data_bytes = []

    channel = getattr(event, "channel", None)
    if not isinstance(channel, int):
        channel = _midi_field_value(fields, "ch")
    status = getattr(event, "status", None)
    if not isinstance(status, int):
        status = _midi_field_value(fields, "status")
    source = getattr(event, "source", None)
    if not isinstance(source, str) or not source.strip():
        field_source = _midi_field_value(fields, "source")
        source = field_source if isinstance(field_source, str) and field_source.strip() else "firmware"

    return {
        "method": MIDI_EVENT_METHOD,
        "sequence": sequence,
        "source": source,
        "kind": str(getattr(event, "kind", "")),
        "line": str(getattr(event, "line", "")),
        "timestamp": float(getattr(event, "timestamp", 0.0) or 0.0),
        "channel": channel if isinstance(channel, int) else None,
        "status": status if isinstance(status, int) else None,
        "fields": dict(fields) if isinstance(fields, dict) else {},
        "bytes": data_bytes,
    }


def _publish_midi_event(event: Any) -> None:
    global _system_clock_active
    payload = _midi_event_payload(event)
    # Select one tempo source for every consumer, including preset routing.
    # This also prevents a physical loopback from doubling the system tempo.
    status = payload["status"]
    if status is None and payload["bytes"]:
        status = payload["bytes"][0]
    if status is None:
        status = {"clock": 0xF8, "timingclock": 0xF8, "start": 0xFA, "continue": 0xFB, "stop": 0xFC}.get(
            payload["kind"].strip().lower()
        )
    with _footswitch_lock:
        if payload["source"] == "system-clock":
            _system_clock_active = status != 0xFC
        elif _system_clock_active and status in (0xF8, 0xFA, 0xFB, 0xFC):
            return
    _append_rate_limited_event_history(
        "midi.event",
        f"{payload.get('kind', '')}:{payload.get('channel', '')}",
        payload,
    )
    with _footswitch_lock:
        callbacks = tuple(_midi_callbacks.values())

    for callback in callbacks:
        try:
            callback(dict(payload))
        except Exception:
            pass


def publish_midi_event(event: Any) -> None:
    """Publish one already-parsed MIDI event into Houston's runtime stream."""

    _publish_midi_event(event)


def subscribe_footswitch_events(
    callback: Callable[[dict[str, Any]], None],
    *,
    port: str | None = None,
    baudrate: int | None = None,
    timeout: float | None = None,
    retries: int | None = None,
    fw_root: str | Path | None = None,
) -> Callable[[], None]:
    """Subscribe to interrupt-style firmware footswitch events.

    The first subscriber starts one background ACP UART reader. While that
    reader is active, normal firmware RPC helpers borrow the same client so
    packets and unsolicited text events are demultiplexed in one place.
    """

    global _footswitch_client, _footswitch_client_config, _footswitch_next_callback_id
    global _footswitch_listener_registered, _expression_listener_registered, _midi_listener_registered

    config = _client_config(
        fw_root=fw_root,
        port=port,
        baudrate=baudrate,
        timeout=timeout,
        retries=retries,
    )

    with _firmware_rpc_lock, _footswitch_lock:
        _footswitch_next_callback_id += 1
        callback_id = _footswitch_next_callback_id
        _footswitch_callbacks[callback_id] = callback

        try:
            client = _ensure_event_client(config)
            was_registered = _footswitch_listener_registered
            _register_footswitch_listener(client)
            append_uart_history(
                "footswitch.subscribe" if was_registered else "footswitch.listener.start",
                port=config[1],
                baudrate=config[2],
                subscriberCount=len(_footswitch_callbacks),
            )
        except Exception:
            _footswitch_callbacks.pop(callback_id, None)
            _footswitch_client = None
            _footswitch_client_config = None
            _footswitch_listener_registered = False
            _expression_listener_registered = False
            _midi_listener_registered = False
            raise

    def unsubscribe() -> None:
        with _footswitch_lock:
            _footswitch_callbacks.pop(callback_id, None)
            append_uart_history(
                "footswitch.unsubscribe",
                port=config[1],
                baudrate=config[2],
                subscriberCount=len(_footswitch_callbacks),
            )

    return unsubscribe


def subscribe_midi_events(
    callback: Callable[[dict[str, Any]], None],
    *,
    port: str | None = None,
    baudrate: int | None = None,
    timeout: float | None = None,
    retries: int | None = None,
    fw_root: str | Path | None = None,
) -> Callable[[], None]:
    """Subscribe to parsed MIDI input events from the shared ACP UART reader."""

    global _footswitch_client, _footswitch_client_config, _midi_next_callback_id
    global _footswitch_listener_registered, _expression_listener_registered, _midi_listener_registered

    config = _client_config(
        fw_root=fw_root,
        port=port,
        baudrate=baudrate,
        timeout=timeout,
        retries=retries,
    )

    with _firmware_rpc_lock, _footswitch_lock:
        _midi_next_callback_id += 1
        callback_id = _midi_next_callback_id
        _midi_callbacks[callback_id] = callback

        try:
            client = _ensure_event_client(config)
            was_registered = _midi_listener_registered
            _register_midi_listener(client)
            append_uart_history(
                "midi.subscribe" if was_registered else "midi.listener.start",
                port=config[1],
                baudrate=config[2],
                subscriberCount=len(_midi_callbacks),
            )
        except Exception:
            _midi_callbacks.pop(callback_id, None)
            _footswitch_client = None
            _footswitch_client_config = None
            _footswitch_listener_registered = False
            _expression_listener_registered = False
            _midi_listener_registered = False
            raise

    def unsubscribe() -> None:
        with _footswitch_lock:
            _midi_callbacks.pop(callback_id, None)
            append_uart_history(
                "midi.unsubscribe",
                port=config[1],
                baudrate=config[2],
                subscriberCount=len(_midi_callbacks),
            )

    return unsubscribe


def subscribe_expression_events(
    callback: Callable[[dict[str, Any]], None],
    *,
    port: str | None = None,
    baudrate: int | None = None,
    timeout: float | None = None,
    retries: int | None = None,
    fw_root: str | Path | None = None,
) -> Callable[[], None]:
    """Subscribe to parsed expression pedal events from the shared ACP UART reader."""

    global _footswitch_client, _footswitch_client_config, _expression_next_callback_id
    global _footswitch_listener_registered, _expression_listener_registered, _midi_listener_registered

    config = _client_config(
        fw_root=fw_root,
        port=port,
        baudrate=baudrate,
        timeout=timeout,
        retries=retries,
    )

    with _firmware_rpc_lock, _footswitch_lock:
        _expression_next_callback_id += 1
        callback_id = _expression_next_callback_id
        _expression_callbacks[callback_id] = callback

        try:
            client = _ensure_event_client(config)
            was_registered = _expression_listener_registered
            _register_expression_listener(client)
            append_uart_history(
                "expression.subscribe" if was_registered else "expression.listener.start",
                port=config[1],
                baudrate=config[2],
                subscriberCount=len(_expression_callbacks),
            )
        except Exception:
            _expression_callbacks.pop(callback_id, None)
            _footswitch_client = None
            _footswitch_client_config = None
            _footswitch_listener_registered = False
            _expression_listener_registered = False
            _midi_listener_registered = False
            raise

    def unsubscribe() -> None:
        with _footswitch_lock:
            _expression_callbacks.pop(callback_id, None)
            append_uart_history(
                "expression.unsubscribe",
                port=config[1],
                baudrate=config[2],
                subscriberCount=len(_expression_callbacks),
            )

    return unsubscribe


def stop_footswitch_listener() -> None:
    """Stop the shared firmware event listener, used during backend shutdown."""

    global _footswitch_client, _footswitch_client_config
    global _footswitch_listener_registered, _expression_listener_registered, _midi_listener_registered
    with _firmware_rpc_lock:
        with _footswitch_lock:
            client = _footswitch_client
            _footswitch_client = None
            _footswitch_client_config = None
            _footswitch_listener_registered = False
            _expression_listener_registered = False
            _midi_listener_registered = False
            _footswitch_callbacks.clear()
            _expression_callbacks.clear()
            _midi_callbacks.clear()

        if client is not None:
            try:
                _close_client(client)
            except Exception:
                pass


def _apply_physical_order(client: Any, value: Any) -> None:
    """Apply validated Rev-E positions under the caller's mute and UART lock.

    ACP route slots describe active-loop membership, not bypassed positions.
    The existing PERM commands preserve those masks and independent VL sites.
    A text ACK alone is insufficient: firmware reports command errors in text.
    """
    order = normalise_physical_order(value)
    for bus, prefix, permutation in zip(("A", "B"), ("PERM", "PERMB"), order):
        command = prefix + "".join(map(str, permutation))
        result = client.text_exec(command)
        output = str(result.output).strip()
        if result.truncated or not output.startswith(f"BUS {bus} PERM command applied, relay byte=0x"):
            raise RuntimeError(f"Firmware did not confirm {command}: {output}")
        append_uart_history_async("firmware_route.physical_order", command=command, output=output)
    # Relay switch/settle time required by the firmware route contract.
    sleep(0.005)


def apply_route_bytes(
    route_iov: Any,
    route_slots: Any,
    route_misc: Any,
    *,
    group: str = "firmware",
    source: str = "Runtime Firmware Route",
    port: str | None = None,
    baudrate: int | None = None,
    timeout: float | None = None,
    retries: int | None = None,
    fw_root: str | Path | None = None,
    dry_run: bool | None = None,
    extra: dict[str, Any] | None = None,
    allow_no_change_route_slots: bool = False,
    mixer_targets: list[dict[str, Any]] | None = None,
    virtual_route: Any = None,
    physical_order: Any = None,
) -> dict[str, Any]:
    route_state = route_state_from_bytes(
        route_iov,
        route_slots,
        route_misc,
        allow_no_change_route_slots=allow_no_change_route_slots,
        virtual_route=virtual_route,
        physical_order=physical_order,
    )
    resolved_mixer_targets = list(mixer_targets or [])
    acp = artemis_acp(fw_root) if resolved_mixer_targets else None
    mixer_commands = _mixer_commands_from_targets(resolved_mixer_targets, acp) if acp is not None else []
    resolved_port = firmware_serial_port(port)
    resolved_baudrate = firmware_baudrate(baudrate)
    resolved_timeout = firmware_timeout(timeout)
    resolved_retries = firmware_retries(retries)
    group_name = _clean_text(group).lower() or "firmware"
    extra_payload = dict(extra or {})
    if resolved_mixer_targets:
        extra_payload["mixerTargets"] = [dict(target) for target in resolved_mixer_targets]
    history_payload = {
        "source": source,
        "group": group_name,
        "port": resolved_port,
        "baudrate": resolved_baudrate,
        "timeout": resolved_timeout,
        "retries": resolved_retries,
        **route_state,
        **extra_payload,
    }
    append_uart_history("firmware_route.begin", **history_payload)

    use_dry_run = _env_flag("HOUSTON_FIRMWARE_DRY_RUN") if dry_run is None else bool(dry_run)
    if use_dry_run:
        applied = dict(route_state)
        append_uart_history("firmware_route.dry_run", **history_payload, applied=applied)
    else:
        guarded_attempted = False
        try:
            with _firmware_rpc_lock.route():
                with _client(
                    fw_root=fw_root,
                    port=resolved_port,
                    baudrate=resolved_baudrate,
                    timeout=resolved_timeout,
                    retries=resolved_retries,
                ) as client:
                    effective = _runtime_virtual_route(client, route_state)
                    if effective is not None:
                        _require_virtual_routing(client, prepared=not bool(route_state["route_misc"] & 0x01))
                    kwargs = {"mixer_commands": mixer_commands} if mixer_commands else {}
                    if effective is not None and not route_state["route_misc"] & 0x01:
                        # Retain protected mute across both physical and virtual
                        # updates. VIRTUAL_ROUTE_PREPARE replaces the first guard.
                        guarded_attempted = True
                        prepared_result = prepare_route_bytes(
                            route_state["route_iov"], route_state["route_slots"], route_state["route_misc"],
                            physical_order=route_state.get("physical_order"),
                            virtual_route=route_state.get("virtual_route"), group=group, source=source,
                            port=port, baudrate=baudrate, timeout=timeout, retries=retries,
                            fw_root=fw_root, dry_run=False, mixer_targets=resolved_mixer_targets,
                        )
                        committed = commit_route_guard(
                            prepared_result["guard"], route_iov=route_state["route_iov"],
                            route_slots=route_state["route_slots"], route_misc=route_state["route_misc"],
                            physical_order=route_state.get("physical_order"),
                            virtual_route=route_state.get("virtual_route"), group=group, source=source,
                            port=port, baudrate=baudrate, timeout=timeout, retries=retries,
                            fw_root=fw_root, dry_run=False,
                        )
                        applied_tuple = (
                            committed["applied"]["routeIov"] | VIRTUAL_BYPASS_MASK,
                            committed["applied"]["routeSlots"], committed["applied"]["routeMisc"],
                        )
                    else:
                        applied_tuple = client.route_set(
                            route_state["route_iov"] | (VIRTUAL_BYPASS_MASK if effective is not None else 0),
                            route_state["route_slots"], route_state["route_misc"], **kwargs,
                        )
                        if route_state.get("physical_order") is not None:
                            _route_acknowledgement(applied_tuple, route_state)
                            _apply_physical_order(client, route_state["physical_order"])
                        if effective is not None:
                            echoed_virtual = client.virtual_route_set(*effective)
                            if tuple(echoed_virtual) != effective:
                                raise RuntimeError("Firmware acknowledged different virtual insertion positions.")
                    client._houston_mixer_targets = {}
                    _remember_mixer_targets(client, resolved_mixer_targets)
            applied = _route_acknowledgement(applied_tuple, route_state)
        except Exception as exc:
            if guarded_attempted:
                setattr(exc, "_houston_guarded_route_uncertain", True)
            append_uart_history("firmware_route.error", **history_payload, error=str(exc))
            raise
        append_uart_history("firmware_route.success", **history_payload, applied=applied)

    wire_slot, wire_misc = encode_route_slot_fields(
        route_state["route_slots"],
        route_state["route_misc"],
    )

    return {
        "group": group_name,
        "port": resolved_port,
        "baudrate": resolved_baudrate,
        "timeout": resolved_timeout,
        "retries": resolved_retries,
        "routeIov": route_state["route_iov"],
        "routeSlots": route_state["route_slots"],
        "routeMisc": route_state["route_misc"],
        **_virtual_fields(route_state.get("virtual_route"), camel_case=True),
        **physical_order_fields(route_state.get("physical_order"), camel_case=True),
        "routeHex": f"{(route_state['route_iov'] | (VIRTUAL_BYPASS_MASK if virtual_route is not None else 0)):02X}{wire_slot:02X}{wire_misc:02X}",
        "applied": {
            "routeIov": applied["route_iov"],
            "routeSlots": applied["route_slots"],
            "routeMisc": applied["route_misc"],
            **_virtual_fields(applied.get("virtual_route"), camel_case=True),
            **physical_order_fields(applied.get("physical_order"), camel_case=True),
            **({"effectiveVirtualRoute": dict(zip(("v1", "v2"), _effective_virtual_route(applied)))} if applied.get("virtual_route") is not None else {}),
        },
        "dryRun": use_dry_run,
        **extra_payload,
    }


def prepare_route_bytes(
    route_iov: Any,
    route_slots: Any,
    route_misc: Any,
    *,
    group: str = "firmware",
    source: str = "Runtime Firmware Route Prepare",
    port: str | None = None,
    baudrate: int | None = None,
    timeout: float | None = None,
    retries: int | None = None,
    fw_root: str | Path | None = None,
    dry_run: bool | None = None,
    mixer_targets: list[dict[str, Any]] | None = None,
    virtual_route: Any = None,
    physical_order: Any = None,
) -> dict[str, Any]:
    """Apply and settle one full route while firmware retains protected mute.

    Capability validation and PREPARE are performed under the same UART lock.
    Once ``client.route_prepare`` is entered, every exception is treated as an
    uncertain, potentially successful prepare; callers must not issue a legacy
    route as a fallback.
    """

    route_state = route_state_from_bytes(route_iov, route_slots, route_misc, virtual_route=virtual_route, physical_order=physical_order)
    if route_state["route_misc"] & 0x01:
        raise ValueError("Guarded route target must be unmuted.")

    resolved_mixer_targets = list(mixer_targets or [])
    acp = artemis_acp(fw_root) if resolved_mixer_targets else None
    mixer_commands = _mixer_commands_from_targets(resolved_mixer_targets, acp) if acp is not None else []
    resolved_port = firmware_serial_port(port)
    resolved_baudrate = firmware_baudrate(baudrate)
    resolved_timeout = firmware_timeout(timeout)
    resolved_retries = firmware_retries(retries)
    group_name = _clean_text(group).lower() or "firmware"
    history_payload = {
        "source": source,
        "group": group_name,
        "port": resolved_port,
        "baudrate": resolved_baudrate,
        "timeout": resolved_timeout,
        "retries": resolved_retries,
        **route_state,
        "mixerTargets": [dict(target) for target in resolved_mixer_targets],
    }
    append_uart_history_async("firmware_route_prepare.begin", **history_payload)

    use_dry_run = _env_flag("HOUSTON_FIRMWARE_DRY_RUN") if dry_run is None else bool(dry_run)
    if use_dry_run:
        applied_tuple = (
            route_state["route_iov"] | (VIRTUAL_BYPASS_MASK if virtual_route is not None else 0),
            route_state["route_slots"],
            route_state["route_misc"] | 0x01,
            1,
        )
    else:
        try:
            with _client(
                fw_root=fw_root,
                port=resolved_port,
                baudrate=resolved_baudrate,
                timeout=resolved_timeout,
                retries=resolved_retries,
                route_priority=True,
            ) as client:
                effective = _runtime_virtual_route(client, route_state)
                if effective is not None:
                    _require_virtual_routing(client, prepared=True)
                if not (_client_feature_bits(client) & FEATURE_AUDIO_ROUTE_PREPARE_COMMIT):
                    raise GuardedRouteNotSupported(
                        "Artemis firmware does not advertise guarded route activation."
                    )
                route_prepare = getattr(client, "route_prepare", None)
                if not callable(route_prepare):
                    raise GuardedRouteNotSupported(
                        "Artemis ACP client does not expose route_prepare."
                    )
                if route_state.get("physical_order") is not None:
                    # Firmware rejects text commands with a pending guard. Hold
                    # global mute first, set the full permutations, then prepare
                    # only the virtual relays (physical PREPARE would compact again).
                    applied_tuple = client.route_set(
                        route_state["route_iov"] | VIRTUAL_BYPASS_MASK,
                        route_state["route_slots"], route_state["route_misc"] | 0x01,
                        **({"mixer_commands": mixer_commands} if mixer_commands else {}),
                    )
                    _route_acknowledgement(applied_tuple, route_state, prepared=True)
                    _apply_physical_order(client, route_state["physical_order"])
                elif mixer_commands:
                    applied_tuple = route_prepare(
                        route_state["route_iov"] | (VIRTUAL_BYPASS_MASK if effective is not None else 0),
                        route_state["route_slots"],
                        route_state["route_misc"],
                        mixer_commands=mixer_commands,
                    )
                else:
                    applied_tuple = route_prepare(
                        route_state["route_iov"] | (VIRTUAL_BYPASS_MASK if effective is not None else 0),
                        route_state["route_slots"],
                        route_state["route_misc"],
                    )
                if effective is not None:
                    _route_acknowledgement(applied_tuple, route_state, prepared=True)
                    # Physical PREPARE already holds mute. Confirm the actual
                    # placements under the same UART lock before retaining its
                    # guard. PERM uses route_set and still needs a new guard.
                    read_sites = getattr(client, "virtual_route_get", None)
                    physical_guard = route_state.get("physical_order") is None
                    if not (physical_guard and callable(read_sites) and tuple(read_sites()) == effective):
                        virtual_ack = client.virtual_route_prepare(*effective)
                        if tuple(virtual_ack[:2]) != effective:
                            raise RuntimeError("Firmware acknowledged different prepared virtual insertion positions.")
                        applied_tuple = (*applied_tuple[:3], int(virtual_ack[2]))
                client._houston_mixer_targets = {}
                _remember_mixer_targets(client, resolved_mixer_targets)
        except Exception as exc:
            append_uart_history("firmware_route_prepare.error", **history_payload, error=str(exc))
            raise

    try:
        applied = _route_acknowledgement(applied_tuple, route_state, prepared=True)
        guard = int(applied_tuple[3])
    except (IndexError, TypeError, ValueError) as exc:
        raise RuntimeError("Artemis route_prepare returned an invalid acknowledgement.") from exc
    if guard <= 0 or guard > 0xFF:
        raise RuntimeError("Artemis route_prepare returned an invalid guard.")

    append_uart_history_async(
        "firmware_route_prepare.success",
        **history_payload,
        applied=applied,
        guard=guard,
    )
    return {
        "group": group_name,
        "port": resolved_port,
        "baudrate": resolved_baudrate,
        "timeout": resolved_timeout,
        "retries": resolved_retries,
        "routeIov": route_state["route_iov"],
        "routeSlots": route_state["route_slots"],
        "routeMisc": route_state["route_misc"],
        **_virtual_fields(route_state.get("virtual_route"), camel_case=True),
        **physical_order_fields(route_state.get("physical_order"), camel_case=True),
        "applied": {
            "routeIov": applied["route_iov"],
            "routeSlots": applied["route_slots"],
            "routeMisc": applied["route_misc"],
            **_virtual_fields(applied.get("virtual_route"), camel_case=True),
            **physical_order_fields(applied.get("physical_order"), camel_case=True),
            **({"effectiveVirtualRoute": dict(zip(("v1", "v2"), _effective_virtual_route(applied)))} if applied.get("virtual_route") is not None else {}),
        },
        "guard": guard,
        "mixerTargets": [dict(target) for target in resolved_mixer_targets],
        "dryRun": use_dry_run,
    }


def commit_route_guard(
    guard: Any,
    *,
    route_iov: Any | None = None,
    route_slots: Any | None = None,
    route_misc: Any | None = None,
    virtual_route: Any = None,
    physical_order: Any = None,
    group: str = "firmware",
    source: str = "Runtime Firmware Route Commit",
    port: str | None = None,
    baudrate: int | None = None,
    timeout: float | None = None,
    retries: int | None = None,
    fw_root: str | Path | None = None,
    dry_run: bool | None = None,
) -> dict[str, Any]:
    """Release a prepared guard without capability re-query or legacy fallback."""

    try:
        resolved_guard = int(guard)
    except (TypeError, ValueError) as exc:
        raise ValueError("Prepared route guard must be an integer.") from exc
    if resolved_guard <= 0 or resolved_guard > 0xFF:
        raise ValueError("Prepared route guard must be in the range 1..255.")

    expected_route = None
    if route_iov is not None or route_slots is not None or route_misc is not None:
        expected_route = route_state_from_bytes(route_iov, route_slots, route_misc, virtual_route=virtual_route, physical_order=physical_order)
        if expected_route["route_misc"] & 0x01:
            raise ValueError("Committed route target must be unmuted.")

    resolved_port = firmware_serial_port(port)
    resolved_baudrate = firmware_baudrate(baudrate)
    resolved_timeout = firmware_timeout(timeout)
    resolved_retries = firmware_retries(retries)
    group_name = _clean_text(group).lower() or "firmware"
    history_payload = {
        "source": source,
        "group": group_name,
        "port": resolved_port,
        "baudrate": resolved_baudrate,
        "timeout": resolved_timeout,
        "retries": resolved_retries,
        "guard": resolved_guard,
    }
    append_uart_history_async("firmware_route_commit.begin", **history_payload)

    use_dry_run = _env_flag("HOUSTON_FIRMWARE_DRY_RUN") if dry_run is None else bool(dry_run)
    if use_dry_run:
        if expected_route is None:
            raise ValueError("Dry-run guarded commit requires the expected route.")
        applied_tuple = (
            expected_route["route_iov"] | (VIRTUAL_BYPASS_MASK if virtual_route is not None else 0),
            expected_route["route_slots"],
            expected_route["route_misc"],
            resolved_guard,
        )
    else:
        try:
            with _client(
                fw_root=fw_root,
                port=resolved_port,
                baudrate=resolved_baudrate,
                timeout=resolved_timeout,
                retries=resolved_retries,
                route_priority=True,
            ) as client:
                route_commit = getattr(client, "route_commit", None)
                if not callable(route_commit):
                    raise RuntimeError(
                        "Artemis ACP client cannot commit a route that may already be prepared."
                    )
                applied_tuple = route_commit(resolved_guard)
        except Exception as exc:
            append_uart_history("firmware_route_commit.error", **history_payload, error=str(exc))
            raise

    try:
        applied = _route_acknowledgement(applied_tuple, expected_route or {})
        echoed_guard = int(applied_tuple[3])
    except (IndexError, TypeError, ValueError) as exc:
        raise RuntimeError("Artemis route_commit returned an invalid acknowledgement.") from exc
    if echoed_guard != resolved_guard:
        raise RuntimeError("Artemis route_commit acknowledged a different guard.")

    append_uart_history_async(
        "firmware_route_commit.success",
        **history_payload,
        applied=applied,
    )
    return {
        "group": group_name,
        "port": resolved_port,
        "baudrate": resolved_baudrate,
        "timeout": resolved_timeout,
        "retries": resolved_retries,
        "guard": resolved_guard,
        "routeIov": applied["route_iov"],
        "routeSlots": applied["route_slots"],
        "routeMisc": applied["route_misc"],
        **_virtual_fields(applied.get("virtual_route"), camel_case=True),
        **physical_order_fields(applied.get("physical_order"), camel_case=True),
        "applied": {
            "routeIov": applied["route_iov"],
            "routeSlots": applied["route_slots"],
            "routeMisc": applied["route_misc"],
            **_virtual_fields(applied.get("virtual_route"), camel_case=True),
            **physical_order_fields(applied.get("physical_order"), camel_case=True),
            **({"effectiveVirtualRoute": dict(zip(("v1", "v2"), _effective_virtual_route(applied)))} if applied.get("virtual_route") is not None else {}),
        },
        "dryRun": use_dry_run,
    }


def apply_route_state(
    route: dict[str, Any],
    *,
    group: str = "firmware",
    source: str = "Runtime Firmware Route",
    port: str | None = None,
    baudrate: int | None = None,
    timeout: float | None = None,
    retries: int | None = None,
    fw_root: str | Path | None = None,
    dry_run: bool | None = None,
) -> dict[str, Any]:
    resolved = route_state_from_ui(route, fw_root=fw_root)
    apply_mode = route_apply_mode(route)
    if apply_mode in {"iov", "state"} and resolved.get("virtual_route") is not None:
        # Editor I/O changes include the complete physical topology. Independent
        # insertions must be prepared with it: slot zero cannot describe the
        # physical route protected by the shared virtual-route commit guard.
        apply_mode = "full"
    mixer_targets = _route_mixer_targets(route)
    if apply_mode == "iov":
        command = route_command_text(route_iov=resolved["route_iov"], route_misc=resolved["route_misc"])
        return apply_route_bytes(
            resolved["route_iov"],
            0,
            resolved["route_misc"],
            group=group,
            source=source,
            port=port,
            baudrate=baudrate,
            timeout=timeout,
            retries=retries,
            fw_root=fw_root,
            dry_run=dry_run,
            extra={
                "left": resolved["left"],
                "right": resolved["right"],
                "outputBasePair": resolved["output_base_pair"],
                "routeApplyMode": "iov",
                "routeCommand": command,
            },
            allow_no_change_route_slots=True,
            mixer_targets=mixer_targets,
            virtual_route=resolved.get("virtual_route"),
            physical_order=resolved.get("physical_order"),
        )

    command = route_command_text(
        route_iov=resolved["route_iov"] if apply_mode == "full" or resolved.get("virtual_route") is not None else None,
        state_code=resolved["state_code"],
        route_misc=resolved["route_misc"],
        full_route=apply_mode == "full",
        virtual_route=resolved.get("virtual_route"),
    )
    normalised_route = route_state_from_bytes(
        resolved["route_iov"],
        resolved["route_slots"],
        resolved["route_misc"],
        virtual_route=resolved.get("virtual_route"),
        physical_order=resolved.get("physical_order"),
    )
    return apply_route_bytes(
        normalised_route["route_iov"],
        resolved["route_slots"],
        normalised_route["route_misc"],
        group=group,
        source=source,
        port=port,
        baudrate=baudrate,
        timeout=timeout,
        retries=retries,
        fw_root=fw_root,
        dry_run=dry_run,
        extra={
            "stateCode": resolved["state_code"],
            "left": resolved["left"],
            "right": resolved["right"],
            "outputBasePair": resolved["output_base_pair"],
            "routeApplyMode": apply_mode,
            "routeCommand": command,
        },
        mixer_targets=mixer_targets,
        virtual_route=resolved.get("virtual_route"),
        physical_order=resolved.get("physical_order"),
    )


def get_active_route(
    *,
    port: str | None = None,
    baudrate: int | None = None,
    timeout: float | None = None,
    retries: int | None = None,
    fw_root: str | Path | None = None,
) -> dict[str, Any]:
    with _client(fw_root=fw_root, port=port, baudrate=baudrate, timeout=timeout, retries=retries) as client:
        route_iov, route_slots, route_misc = client.route_get()
        result = {"route_iov": int(route_iov), "route_slots": int(route_slots), "route_misc": int(route_misc)}
        if _client_feature_bits(client) & FEATURE_INDEPENDENT_VIRTUAL_ROUTING:
            getter = getattr(client, "virtual_route_get", None)
            if not callable(getter):
                raise VirtualRoutingNotSupported("Update the Artemis ACP host tools: virtual route readback is unavailable.")
            positions = normalise_virtual_route(tuple(getter()))
            result.update(_virtual_fields(positions))
            # Firmware IOV has both retired bits set; expose effective enable
            # state alongside the independently read insertion sites.
            if positions[0]:
                result["route_iov"] &= ~0x08
            if positions[1]:
                result["route_iov"] &= ~0x02
    return result


def update_route_misc(
    *,
    global_mute: bool | None = None,
    bus_b_phase_invert: bool | None = None,
    source: str = "Runtime Route Misc",
    group: str = "firmware",
    port: str | None = None,
    baudrate: int | None = None,
    timeout: float | None = None,
    retries: int | None = None,
    fw_root: str | Path | None = None,
    dry_run: bool | None = None,
) -> dict[str, Any]:
    """Deprecated legacy partial-route helper.

    The firmware accepts slot zero for wire compatibility, but Houston's normal
    runtime must never use it because V1 depends on an explicit topology.
    """
    raise RuntimeError(
        "Partial route-misc updates are not deterministic. Use FirmwareRouteCoordinator.update_misc instead."
    )


def ping_firmware(
    *,
    port: str | None = None,
    baudrate: int | None = None,
    timeout: float | None = None,
    retries: int | None = None,
    fw_root: str | Path | None = None,
    dry_run: bool | None = None,
    history: bool = True,
) -> dict[str, Any]:
    resolved_port = firmware_serial_port(port)
    resolved_baudrate = firmware_baudrate(baudrate)
    resolved_timeout = firmware_timeout(timeout)
    resolved_retries = firmware_retries(retries)
    use_dry_run = _env_flag("HOUSTON_FIRMWARE_DRY_RUN") if dry_run is None else bool(dry_run)
    if history:
        append_uart_history(
            "firmware_ping.begin",
            port=resolved_port,
            baudrate=resolved_baudrate,
            timeout=resolved_timeout,
            retries=resolved_retries,
        )
    if not use_dry_run:
        try:
            with _firmware_rpc_lock:
                with _client(
                    fw_root=fw_root,
                    port=resolved_port,
                    baudrate=resolved_baudrate,
                    timeout=resolved_timeout,
                    retries=resolved_retries,
                ) as client:
                    client.ping()
        except Exception as exc:
            if history:
                append_uart_history("firmware_ping.error", port=resolved_port, baudrate=resolved_baudrate, error=str(exc))
            raise
    if history:
        append_uart_history("firmware_ping.success", port=resolved_port, baudrate=resolved_baudrate, dryRun=use_dry_run)
    return {
        "port": resolved_port,
        "baudrate": resolved_baudrate,
        "timeout": resolved_timeout,
        "retries": resolved_retries,
        "dryRun": use_dry_run,
    }


def restart_firmware_connection(
    *,
    port: str | None = None,
    baudrate: int | None = None,
    timeout: float | None = None,
    retries: int | None = None,
    fw_root: str | Path | None = None,
    dry_run: bool | None = None,
) -> dict[str, Any]:
    """Disable/re-enable the shared UART owner and verify it by ACP PING."""

    use_dry_run = _env_flag("HOUSTON_FIRMWARE_DRY_RUN") if dry_run is None else bool(dry_run)
    if use_dry_run:
        return ping_firmware(
            port=port,
            baudrate=baudrate,
            timeout=timeout,
            retries=retries,
            fw_root=fw_root,
            dry_run=True,
            history=False,
        )

    with _firmware_rpc_lock:
        with _footswitch_lock:
            old_client = _footswitch_client
        if old_client is not None:
            _invalidate_event_client(old_client)

        try:
            return ping_firmware(
                port=port,
                baudrate=baudrate,
                timeout=timeout,
                retries=retries,
                fw_root=fw_root,
                dry_run=False,
                history=False,
            )
        except Exception:
            with _footswitch_lock:
                failed_client = _footswitch_client
            if failed_client is not None:
                _invalidate_event_client(failed_client)
            raise


def execute_text_commands(
    commands: list[str],
    *,
    source: str = "Runtime Firmware Text",
    group: str = "firmware",
    port: str | None = None,
    baudrate: int | None = None,
    timeout: float | None = None,
    retries: int | None = None,
    fw_root: str | Path | None = None,
    dry_run: bool | None = None,
) -> dict[str, Any]:
    command_texts = [_clean_text(command) for command in commands if _clean_text(command)]
    if not command_texts:
        raise ValueError("At least one firmware text command is required.")
    resolved_port = firmware_serial_port(port)
    resolved_baudrate = firmware_baudrate(baudrate)
    resolved_timeout = firmware_timeout(timeout)
    resolved_retries = firmware_retries(retries)
    use_dry_run = _env_flag("HOUSTON_FIRMWARE_DRY_RUN") if dry_run is None else bool(dry_run)
    history_payload = {
        "source": source,
        "group": group,
        "commands": command_texts,
        "port": resolved_port,
        "baudrate": resolved_baudrate,
        "timeout": resolved_timeout,
        "retries": resolved_retries,
        "commandCount": len(command_texts),
    }
    append_uart_history("firmware_text.begin", **history_payload)
    outputs: list[dict[str, Any]] = []
    if use_dry_run:
        outputs = [{"command": command, "output": "", "truncated": False} for command in command_texts]
        append_uart_history("firmware_text.dry_run", **history_payload)
    else:
        try:
            with _firmware_rpc_lock:
                with _client(
                    fw_root=fw_root,
                    port=resolved_port,
                    baudrate=resolved_baudrate,
                    timeout=resolved_timeout,
                    retries=resolved_retries,
                ) as client:
                    for command in command_texts:
                        # Text diagnostics can change gains outside typed ACP.
                        client._houston_mixer_targets = {}
                        result = client.text_exec(command)
                        outputs.append(
                            {
                                "command": command,
                                "output": result.output,
                                "outputId": result.output_id,
                                "totalLen": result.total_len,
                                "truncated": result.truncated,
                            }
                        )
        except Exception as exc:
            append_uart_history("firmware_text.error", **history_payload, error=str(exc))
            raise
        append_uart_history("firmware_text.success", **history_payload, outputs=outputs)
    return {
        "group": group,
        "commands": command_texts,
        "command": command_texts[-1],
        "commandText": "".join(f"{command}\n" for command in command_texts),
        "outputs": outputs,
        "port": resolved_port,
        "baudrate": resolved_baudrate,
        "dryRun": use_dry_run,
    }


def send_midi_realtime(
    event: Any,
    *,
    port: str | None = None,
    baudrate: int | None = None,
    timeout: float | None = 0.25,
    retries: int | None = 1,
    fw_root: str | Path | None = None,
    dry_run: bool | None = None,
) -> dict[str, Any]:
    """Send one realtime MIDI byte without per-tick filesystem logging."""

    kind = _clean_text(event).upper()
    if kind not in {"CLOCK", "START", "CONTINUE", "STOP", "ACTIVE"}:
        raise ValueError("event must be CLOCK, START, CONTINUE, STOP, or ACTIVE.")
    resolved_port = firmware_serial_port(port)
    resolved_baudrate = firmware_baudrate(baudrate)
    use_dry_run = _env_flag("HOUSTON_FIRMWARE_DRY_RUN") if dry_run is None else bool(dry_run)
    if use_dry_run:
        return {"event": kind, "command": f"MIDI {kind}", "dryRun": True}

    with _client(
        fw_root=fw_root,
        port=resolved_port,
        baudrate=resolved_baudrate,
        timeout=timeout,
        retries=retries,
    ) as client:
        result = client.text_exec(f"MIDI {kind}")
    return {
        "event": kind,
        "command": f"MIDI {kind}",
        "output": result.output,
        "truncated": result.truncated,
        "dryRun": False,
    }


def _midi_value(value: Any, *, field_name: str, min_value: int, max_value: int) -> int | None:
    text = _clean_text(value)
    if not text or text.lower() == "none":
        return None
    try:
        parsed = int(text, 0)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"{field_name} must be an integer from {min_value} to {max_value}, or None.") from exc
    if parsed < min_value or parsed > max_value:
        raise ValueError(f"{field_name} must be in the range {min_value}..{max_value}.")
    return parsed


def _mapping_value(mapping: dict[str, Any], *keys: str) -> Any:
    for key in keys:
        if key in mapping:
            return mapping.get(key)
    return None


def _midi_send_page_from_preset(preset: dict[str, Any]) -> tuple[dict[str, Any], dict[str, Any]]:
    if not isinstance(preset, dict):
        return {}, {}

    metadata = preset.get("metadata") if isinstance(preset.get("metadata"), dict) else {}
    ui_state = metadata.get("ui_state") if isinstance(metadata.get("ui_state"), dict) else {}
    midi_send_page = (
        ui_state.get("midi_send_page")
        if isinstance(ui_state.get("midi_send_page"), dict)
        else metadata.get("midi_send_page")
        if isinstance(metadata.get("midi_send_page"), dict)
        else preset.get("midi_send_page")
        if isinstance(preset.get("midi_send_page"), dict)
        else {}
    )
    midi = preset.get("midi") if isinstance(preset.get("midi"), dict) else {}
    return midi_send_page, midi


def _midi_send_command_from_message(message: dict[str, Any], *, index: int) -> str | None:
    kind = str(message.get("type") or "").strip().lower()
    if kind and kind not in {"cc", "pc"}:
        raise ValueError(f"midi.messages[{index}].type must be cc or pc.")
    channel = _midi_value(
        _mapping_value(message, "channel", "ch", "Ch"),
        field_name=f"midi.messages[{index}].channel",
        min_value=1,
        max_value=16,
    )
    control_change = _midi_value(
        None if kind == "pc" else _mapping_value(message, "control_change", "controlChange", "cc", "CC"),
        field_name=f"midi.messages[{index}].controlChange",
        min_value=0,
        max_value=127,
    )
    program_change = _midi_value(
        _mapping_value(message, "program_change", "programChange", "pc", "PC"),
        field_name=f"midi.messages[{index}].programChange",
        min_value=0,
        max_value=127,
    )

    if channel is None or program_change is None:
        return None
    if kind == "cc" and control_change is None:
        return None
    if control_change is None:
        return f"MIDI PC {channel} {program_change}"
    return f"MIDI CC {channel} {control_change} {program_change}"


def _midi_send_command_from_compact(value: Any, *, index: int) -> str | None:
    """Build one command from schema-2 PC or CC comma-separated MIDI values."""
    if isinstance(value, dict):
        return _midi_send_command_from_message(value, index=index)
    if not isinstance(value, str):
        return None
    text = value.strip()
    prefix, separator, remainder = text.partition(":")
    if separator and prefix.strip().upper() in {"PC", "CC"}:
        text = remainder
    parts = [part.strip() for part in text.replace(" ", ",").split(",") if part.strip()]
    if len(parts) not in (2, 3):
        raise ValueError(f"midi.midi_out[{index}] must contain two PC values or three CC values.")
    if separator and prefix.strip().upper() in {"PC", "CC"} and len(parts) != (2 if prefix.strip().upper() == "PC" else 3):
        raise ValueError(f"midi.midi_out[{index}] does not match its explicit message type.")
    message = {
        "type": "cc" if len(parts) == 3 else "pc",
        "channel": parts[0],
        "control_change": parts[1] if len(parts) == 3 else None,
        "program_change": parts[-1],
    }
    return _midi_send_command_from_message(message, index=index)


def midi_send_commands_from_preset(preset: dict[str, Any]) -> list[str]:
    """Build firmware MIDI text commands persisted by the preset editor."""
    midi_send_page, midi = _midi_send_page_from_preset(preset)
    if not midi_send_page and not midi:
        return []

    midi_out = midi.get("midi_out", midi.get("midiOut"))
    if isinstance(midi_out, list):
        commands: list[str] = []
        for index, value in enumerate(midi_out):
            command = _midi_send_command_from_compact(value, index=index)
            if command:
                commands.append(command)
        return commands

    messages = midi_send_page.get("messages")
    if isinstance(messages, list):
        commands: list[str] = []
        for index, message in enumerate(messages):
            if not isinstance(message, dict):
                continue
            command = _midi_send_command_from_message(message, index=index)
            if command:
                commands.append(command)
        return commands

    legacy_message = {
        "type": midi_send_page.get("type", midi.get("type")),
        "channel": midi_send_page.get("channel", midi.get("channel")),
        "control_change": midi_send_page.get(
            "control_change",
            midi_send_page.get("controlChange", midi.get("control_change", midi.get("controlChange"))),
        ),
        "program_change": midi_send_page.get(
            "program_change",
            midi_send_page.get("programChange", midi.get("program_change", midi.get("programChange"))),
        ),
    }
    command = _midi_send_command_from_message(legacy_message, index=0)
    return [command] if command else []


def midi_send_command_from_preset(preset: dict[str, Any]) -> str | None:
    """Build the first firmware MIDI text command persisted by the preset editor."""
    commands = midi_send_commands_from_preset(preset)
    return commands[0] if commands else None


def send_preset_midi(
    preset: dict[str, Any],
    *,
    source: str = "Preset MIDI Send",
    group: str = "preset",
    port: str | None = None,
    baudrate: int | None = None,
    timeout: float | None = None,
    retries: int | None = None,
    fw_root: str | Path | None = None,
    dry_run: bool | None = None,
) -> dict[str, Any]:
    commands = midi_send_commands_from_preset(preset)
    if not commands:
        return {
            "group": group,
            "skipped": True,
            "reason": "Preset MIDI send is not fully configured.",
            "command": "",
            "commands": [],
            "dryRun": _env_flag("HOUSTON_FIRMWARE_DRY_RUN") if dry_run is None else bool(dry_run),
        }
    result = execute_text_commands(
        commands,
        source=source,
        group=group,
        port=port,
        baudrate=baudrate,
        timeout=timeout,
        retries=retries,
        fw_root=fw_root,
        dry_run=dry_run,
    )
    return {
        **result,
        "skipped": False,
    }


def set_midi_receive_mode(
    mode: Any,
    *,
    source: str = "MIDI Receive Mode",
    port: str | None = None,
    baudrate: int | None = None,
    timeout: float | None = None,
    retries: int | None = None,
    fw_root: str | Path | None = None,
    dry_run: bool | None = None,
) -> dict[str, Any]:
    """Set firmware MIDI input monitoring/passthrough mode."""

    normalised_mode = normalise_midi_receive_mode(mode)
    firmware_mode = _firmware_midi_receive_mode(normalised_mode)
    resolved_port = firmware_serial_port(port)
    resolved_baudrate = firmware_baudrate(baudrate)
    resolved_timeout = firmware_timeout(timeout)
    resolved_retries = firmware_retries(retries)
    use_dry_run = _env_flag("HOUSTON_FIRMWARE_DRY_RUN") if dry_run is None else bool(dry_run)
    history_payload = {
        "source": source,
        "mode": normalised_mode,
        "firmwareMode": firmware_mode,
        "port": resolved_port,
        "baudrate": resolved_baudrate,
        "timeout": resolved_timeout,
        "retries": resolved_retries,
    }
    append_uart_history("midi_receive_mode.begin", **history_payload)

    output = ""
    truncated = False
    if use_dry_run:
        append_uart_history("midi_receive_mode.dry_run", **history_payload)
    else:
        try:
            with _firmware_rpc_lock:
                with _client(
                    fw_root=fw_root,
                    port=resolved_port,
                    baudrate=resolved_baudrate,
                    timeout=resolved_timeout,
                    retries=resolved_retries,
                ) as client:
                    result = client.set_midi_receive_mode(firmware_mode)
            output = str(getattr(result, "output", ""))
            truncated = bool(getattr(result, "truncated", False))
        except Exception as exc:
            append_uart_history("midi_receive_mode.error", **history_payload, error=str(exc))
            raise
        append_uart_history("midi_receive_mode.success", **history_payload, output=output, truncated=truncated)

    return {
        "mode": normalised_mode,
        "firmwareMode": firmware_mode,
        "port": resolved_port,
        "baudrate": resolved_baudrate,
        "dryRun": use_dry_run,
        "output": output,
        "truncated": truncated,
    }


def set_led_colors(
    leds: list[dict[str, Any]],
    *,
    source: str = "Runtime LED Colors",
    group: str = "led",
    port: str | None = None,
    baudrate: int | None = None,
    timeout: float | None = None,
    retries: int | None = None,
    fw_root: str | Path | None = None,
    dry_run: bool | None = None,
) -> dict[str, Any]:
    """Set one or more logical LED RGB values through ACP LED_SET."""

    normalised_leds = _normalise_led_color_entries(leds)
    if not normalised_leds:
        raise ValueError("At least one LED color is required.")

    resolved_port = firmware_serial_port(port)
    resolved_baudrate = firmware_baudrate(baudrate)
    resolved_timeout = firmware_timeout(timeout)
    resolved_retries = firmware_retries(retries)
    group_name = _clean_text(group).lower() or "led"
    use_dry_run = _env_flag("HOUSTON_FIRMWARE_DRY_RUN") if dry_run is None else bool(dry_run)
    history_leds = [
        {"led": entry["led"], "rgb": list(entry["rgb"])}
        for entry in normalised_leds
    ]
    history_payload = {
        "source": source,
        "group": group_name,
        "leds": history_leds,
        "commandCount": len(history_leds),
        "port": resolved_port,
        "baudrate": resolved_baudrate,
        "timeout": resolved_timeout,
        "retries": resolved_retries,
    }
    append_uart_history("firmware_led.begin", **history_payload)

    applied: list[dict[str, Any]] = []
    if use_dry_run:
        applied = [{"led": entry["led"], "op": entry["led"], "rgb": list(entry["rgb"])} for entry in normalised_leds]
        append_uart_history("firmware_led.dry_run", **history_payload, applied=applied)
    else:
        try:
            with _firmware_rpc_lock:
                with _client(
                    fw_root=fw_root,
                    port=resolved_port,
                    baudrate=resolved_baudrate,
                    timeout=resolved_timeout,
                    retries=resolved_retries,
                ) as client:
                    for entry in normalised_leds:
                        op = int(client.led_set(entry["led"], entry["rgb"]))
                        applied.append({"led": entry["led"], "op": op, "rgb": list(entry["rgb"])})
        except Exception as exc:
            append_uart_history("firmware_led.error", **history_payload, error=str(exc))
            raise
        append_uart_history("firmware_led.success", **history_payload, applied=applied)

    return {
        "group": group_name,
        "leds": history_leds,
        "applied": applied,
        "port": resolved_port,
        "baudrate": resolved_baudrate,
        "dryRun": use_dry_run,
    }


def set_led_brightness(
    brightness: Any,
    *,
    source: str = "Runtime LED Brightness",
    group: str = "led",
    port: str | None = None,
    baudrate: int | None = None,
    timeout: float | None = None,
    retries: int | None = None,
    fw_root: str | Path | None = None,
    dry_run: bool | None = None,
) -> dict[str, Any]:
    """Set global LED PWM brightness through ACP LED_SET op 0x0B."""

    brightness_value = _coerce_byte(brightness, field_name="brightness")
    resolved_port = firmware_serial_port(port)
    resolved_baudrate = firmware_baudrate(baudrate)
    resolved_timeout = firmware_timeout(timeout)
    resolved_retries = firmware_retries(retries)
    group_name = _clean_text(group).lower() or "led"
    use_dry_run = _env_flag("HOUSTON_FIRMWARE_DRY_RUN") if dry_run is None else bool(dry_run)
    history_payload = {
        "source": source,
        "group": group_name,
        "ledOp": 0x0B,
        "brightness": brightness_value,
        "port": resolved_port,
        "baudrate": resolved_baudrate,
        "timeout": resolved_timeout,
        "retries": resolved_retries,
    }
    append_uart_history("firmware_led.begin", **history_payload)

    if use_dry_run:
        applied_op = 0x0B
        append_uart_history("firmware_led.dry_run", **history_payload, appliedOp=applied_op)
    else:
        try:
            with _firmware_rpc_lock:
                with _client(
                    fw_root=fw_root,
                    port=resolved_port,
                    baudrate=resolved_baudrate,
                    timeout=resolved_timeout,
                    retries=resolved_retries,
                ) as client:
                    applied_op = int(client.led_brightness(brightness_value))
        except Exception as exc:
            append_uart_history("firmware_led.error", **history_payload, error=str(exc))
            raise
        append_uart_history("firmware_led.success", **history_payload, appliedOp=applied_op)

    return {
        "group": group_name,
        "ledOp": 0x0B,
        "brightness": brightness_value,
        "appliedOp": applied_op,
        "port": resolved_port,
        "baudrate": resolved_baudrate,
        "dryRun": use_dry_run,
    }


def set_led_white_balance(
    red: Any,
    green: Any,
    blue: Any,
    *,
    source: str = "Runtime LED White Balance",
    group: str = "led",
    port: str | None = None,
    baudrate: int | None = None,
    timeout: float | None = None,
    retries: int | None = None,
    fw_root: str | Path | None = None,
    dry_run: bool | None = None,
) -> dict[str, Any]:
    """Set the firmware RGB current limits through ACP LED_SET op 0x08."""

    white_balance = (
        _coerce_byte(red, field_name="red"),
        _coerce_byte(green, field_name="green"),
        _coerce_byte(blue, field_name="blue"),
    )
    resolved_port = firmware_serial_port(port)
    resolved_baudrate = firmware_baudrate(baudrate)
    resolved_timeout = firmware_timeout(timeout)
    resolved_retries = firmware_retries(retries)
    group_name = _clean_text(group).lower() or "led"
    use_dry_run = _env_flag("HOUSTON_FIRMWARE_DRY_RUN") if dry_run is None else bool(dry_run)
    history_payload = {
        "source": source,
        "group": group_name,
        "ledOp": 0x08,
        "whiteBalance": list(white_balance),
        "port": resolved_port,
        "baudrate": resolved_baudrate,
        "timeout": resolved_timeout,
        "retries": resolved_retries,
    }
    append_uart_history("firmware_led.begin", **history_payload)

    if use_dry_run:
        applied_op = 0x08
        append_uart_history("firmware_led.dry_run", **history_payload, appliedOp=applied_op)
    else:
        try:
            with _firmware_rpc_lock:
                with _client(
                    fw_root=fw_root,
                    port=resolved_port,
                    baudrate=resolved_baudrate,
                    timeout=resolved_timeout,
                    retries=resolved_retries,
                ) as client:
                    applied_op = int(client.led_white_balance(*white_balance))
        except Exception as exc:
            append_uart_history("firmware_led.error", **history_payload, error=str(exc))
            raise
        append_uart_history("firmware_led.success", **history_payload, appliedOp=applied_op)

    return {
        "group": group_name,
        "ledOp": 0x08,
        "whiteBalance": list(white_balance),
        "appliedOp": applied_op,
        "port": resolved_port,
        "baudrate": resolved_baudrate,
        "dryRun": use_dry_run,
    }


def run_led_operation(
    operation: Any,
    *,
    source: str = "Runtime LED Operation",
    group: str = "led",
    port: str | None = None,
    baudrate: int | None = None,
    timeout: float | None = None,
    retries: int | None = None,
    fw_root: str | Path | None = None,
    dry_run: bool | None = None,
) -> dict[str, Any]:
    """Run one shared LED operation such as save animation, chaser, or off."""

    led_op = _coerce_led_operation(operation, field_name="operation")
    resolved_port = firmware_serial_port(port)
    resolved_baudrate = firmware_baudrate(baudrate)
    resolved_timeout = firmware_timeout(timeout)
    resolved_retries = firmware_retries(retries)
    group_name = _clean_text(group).lower() or "led"
    use_dry_run = _env_flag("HOUSTON_FIRMWARE_DRY_RUN") if dry_run is None else bool(dry_run)
    history_payload = {
        "source": source,
        "group": group_name,
        "ledOp": led_op,
        "operation": _clean_text(operation) or f"0x{led_op:02X}",
        "port": resolved_port,
        "baudrate": resolved_baudrate,
        "timeout": resolved_timeout,
        "retries": resolved_retries,
    }
    append_uart_history("firmware_led.begin", **history_payload)

    if use_dry_run:
        applied_op = led_op
        append_uart_history("firmware_led.dry_run", **history_payload, appliedOp=applied_op)
    else:
        try:
            with _firmware_rpc_lock:
                with _client(
                    fw_root=fw_root,
                    port=resolved_port,
                    baudrate=resolved_baudrate,
                    timeout=resolved_timeout,
                    retries=resolved_retries,
                ) as client:
                    if led_op == 0x0A and callable(getattr(client, "led_save_animation", None)):
                        applied_op = int(client.led_save_animation())
                    else:
                        applied_op = int(client.led_set(led_op))
        except Exception as exc:
            append_uart_history("firmware_led.error", **history_payload, error=str(exc))
            raise
        append_uart_history("firmware_led.success", **history_payload, appliedOp=applied_op)

    return {
        "group": group_name,
        "ledOp": led_op,
        "operation": history_payload["operation"],
        "appliedOp": applied_op,
        "port": resolved_port,
        "baudrate": resolved_baudrate,
        "dryRun": use_dry_run,
    }


def preset_firmware_settings(
    settings: dict[str, bool] | None = None,
    *,
    dry_run: bool | None = None,
) -> dict[str, Any]:
    """Read or apply typed preset settings using the shared UART owner."""
    requested = None if settings is None else normalise_preset_settings(settings)
    use_dry_run = _env_flag("HOUSTON_FIRMWARE_DRY_RUN") if dry_run is None else bool(dry_run)
    if use_dry_run:
        return {"inputBuffersDisabled": None, "dryRun": True}
    try:
        with _client() as client:
            if not _client_feature_bits(client) & FEATURE_PRESET_SETTINGS:
                raise RuntimeError("Artemis firmware does not support preset settings; update the firmware.")
            if requested is None or not requested:
                result = client.preset_settings_get()
            else:
                result = client.preset_settings_set(
                    input_buffers_disabled=requested.get("inputBuffersDisabled"),
                )
            disabled = result.get("input_buffers_disabled")
            if not isinstance(disabled, bool):
                raise RuntimeError("Firmware returned an invalid input buffer state.")
            if requested and disabled != requested["inputBuffersDisabled"]:
                raise RuntimeError("Firmware did not confirm the requested input buffer state.")
    except Exception as exc:
        append_uart_history("firmware_preset_settings.error", requested=requested, error=str(exc))
        raise
    append_uart_history("firmware_preset_settings.success", requested=requested, inputBuffersDisabled=disabled)
    return {"inputBuffersDisabled": disabled, "dryRun": False}


def _ctrl_output_result(ctrl1_closed: Any, ctrl2_closed: Any) -> dict[str, Any]:
    ctrl1 = _coerce_bool(ctrl1_closed)
    ctrl2 = _coerce_bool(ctrl2_closed)
    return {
        "ctrl1Closed": ctrl1,
        "ctrl2Closed": ctrl2,
        "states": {"1": ctrl1, "2": ctrl2},
        "stateByte": (0x01 if ctrl1 else 0) | (0x02 if ctrl2 else 0),
    }


def set_ctrl_outputs(
    ctrl1_closed: Any,
    ctrl2_closed: Any,
    *,
    source: str = "Runtime CTRL Outputs",
    group: str = "ctrl",
    port: str | None = None,
    baudrate: int | None = None,
    timeout: float | None = None,
    retries: int | None = None,
    fw_root: str | Path | None = None,
    dry_run: bool | None = None,
) -> dict[str, Any]:
    """Atomically apply both normally-open CTRL relay states through ACP."""

    requested = _ctrl_output_result(ctrl1_closed, ctrl2_closed)
    resolved_port = firmware_serial_port(port)
    resolved_baudrate = firmware_baudrate(baudrate)
    resolved_timeout = firmware_timeout(timeout)
    resolved_retries = firmware_retries(retries)
    group_name = _clean_text(group).lower() or "ctrl"
    use_dry_run = _env_flag("HOUSTON_FIRMWARE_DRY_RUN") if dry_run is None else bool(dry_run)
    history_payload = {
        "source": source,
        "group": group_name,
        **requested,
        "port": resolved_port,
        "baudrate": resolved_baudrate,
        "timeout": resolved_timeout,
        "retries": resolved_retries,
    }
    append_uart_history("firmware_ctrl.begin", operation="set", **history_payload)

    if use_dry_run:
        applied = requested
        append_uart_history("firmware_ctrl.dry_run", operation="set", **history_payload, applied=applied)
    else:
        try:
            with _firmware_rpc_lock:
                with _client(
                    fw_root=fw_root,
                    port=resolved_port,
                    baudrate=resolved_baudrate,
                    timeout=resolved_timeout,
                    retries=resolved_retries,
                ) as client:
                    result = client.ctrl_set(requested["ctrl1Closed"], requested["ctrl2Closed"])
            if not isinstance(result, dict):
                raise RuntimeError("ACP CTRL_SET returned an invalid response.")
            applied = _ctrl_output_result(result["ctrl1_closed"], result["ctrl2_closed"])
        except Exception as exc:
            append_uart_history("firmware_ctrl.error", operation="set", **history_payload, error=str(exc))
            raise
        append_uart_history("firmware_ctrl.success", operation="set", **history_payload, applied=applied)

    return {
        "group": group_name,
        **applied,
        "port": resolved_port,
        "baudrate": resolved_baudrate,
        "dryRun": use_dry_run,
    }


def get_ctrl_outputs(
    *,
    source: str = "Runtime CTRL Outputs",
    group: str = "ctrl",
    port: str | None = None,
    baudrate: int | None = None,
    timeout: float | None = None,
    retries: int | None = None,
    fw_root: str | Path | None = None,
    dry_run: bool | None = None,
) -> dict[str, Any]:
    """Read both CTRL relay states through ACP."""

    resolved_port = firmware_serial_port(port)
    resolved_baudrate = firmware_baudrate(baudrate)
    resolved_timeout = firmware_timeout(timeout)
    resolved_retries = firmware_retries(retries)
    group_name = _clean_text(group).lower() or "ctrl"
    use_dry_run = _env_flag("HOUSTON_FIRMWARE_DRY_RUN") if dry_run is None else bool(dry_run)
    history_payload = {
        "source": source,
        "group": group_name,
        "port": resolved_port,
        "baudrate": resolved_baudrate,
        "timeout": resolved_timeout,
        "retries": resolved_retries,
    }
    append_uart_history("firmware_ctrl.begin", operation="get", **history_payload)

    if use_dry_run:
        state = _ctrl_output_result(False, False)
        append_uart_history("firmware_ctrl.dry_run", operation="get", **history_payload, applied=state)
    else:
        try:
            with _firmware_rpc_lock:
                with _client(
                    fw_root=fw_root,
                    port=resolved_port,
                    baudrate=resolved_baudrate,
                    timeout=resolved_timeout,
                    retries=resolved_retries,
                ) as client:
                    result = client.ctrl_get()
            if not isinstance(result, dict):
                raise RuntimeError("ACP CTRL_GET returned an invalid response.")
            state = _ctrl_output_result(result["ctrl1_closed"], result["ctrl2_closed"])
        except Exception as exc:
            append_uart_history("firmware_ctrl.error", operation="get", **history_payload, error=str(exc))
            raise
        append_uart_history("firmware_ctrl.success", operation="get", **history_payload, applied=state)

    return {
        "group": group_name,
        **state,
        "port": resolved_port,
        "baudrate": resolved_baudrate,
        "dryRun": use_dry_run,
    }


def get_mixer_targets() -> list[dict[str, Any]]:
    """Read the live bus mixer settings in full-route target format."""
    if _env_flag("HOUSTON_FIRMWARE_DRY_RUN"):
        return []
    with _client(route_priority=True) as client:
        mixer = client.mixer_get()
    return [
        {"bus": bus, "attenuationDb": mixer[f"bus_{bus}_atten_db"], "mute": mixer[f"bus_{bus}_muted"]}
        for bus in ("a", "b")
    ]


def mixer_set(
    bus: str,
    *,
    attenuation_db: float | None = None,
    mute: bool | None = None,
    source: str = "Runtime Mixer",
    port: str | None = None,
    baudrate: int | None = None,
    timeout: float | None = None,
    retries: int | None = None,
    fw_root: str | Path | None = None,
    dry_run: bool | None = None,
    preview: bool = False,
    history: bool = True,
    skip_if_unchanged: bool = False,
    _expected_connection: Any = None,
) -> dict[str, Any]:
    bus_name = str(bus or "both").lower()
    resolved_port = firmware_serial_port(port)
    resolved_baudrate = firmware_baudrate(baudrate)
    resolved_timeout = firmware_timeout(timeout)
    resolved_retries = firmware_retries(retries)
    use_dry_run = _env_flag("HOUSTON_FIRMWARE_DRY_RUN") if dry_run is None else bool(dry_run)
    history_payload = {
        "source": source,
        "bus": bus_name,
        "attenuationDb": attenuation_db,
        "mute": mute,
        "port": resolved_port,
        "baudrate": resolved_baudrate,
        "timeout": resolved_timeout,
        "retries": resolved_retries,
    }
    if history:
        append_uart_history_async("firmware_mixer.begin", **history_payload)
    acknowledgement_started_at = monotonic()
    acknowledgement_finished_at: float | None = None
    if use_dry_run:
        applied_flags = 0
        if history:
            append_uart_history_async("firmware_mixer.dry_run", **history_payload)
    else:
        try:
            with _firmware_rpc_lock:
                with _client(
                    fw_root=fw_root,
                    port=resolved_port,
                    baudrate=resolved_baudrate,
                    timeout=resolved_timeout,
                    retries=resolved_retries,
                ) as client:
                    if _expected_connection is not None and client is not _expected_connection:
                        raise RuntimeError("Firmware connection changed before protective mixer update.")
                    targets = normalise_route_mixer_targets({"mixerTargets": [{
                        "bus": bus_name, "attenuationDb": attenuation_db, "mute": mute,
                    }]}) if attenuation_db is not None or mute is not None else []
                    if skip_if_unchanged and targets and _mixer_targets_match(client, targets):
                        if history:
                            append_uart_history_async("firmware_mixer.skipped", **history_payload)
                        return {**history_payload, "skipped": True, "skipReason": "mixer already applied"}
                    applied_flags = int(client.mixer_set(bus_name, attenuation_db=attenuation_db, mute=mute))
                    _remember_mixer_targets(client, targets)
                    # AcpClient returns only after it has validated the
                    # matching MIXER response.  This timestamp therefore
                    # measures a real UART acknowledgement, including any wait
                    # for the single shared UART owner.
                    acknowledgement_finished_at = monotonic()
        except Exception as exc:
            if history:
                append_uart_history_async("firmware_mixer.error", **history_payload, error=str(exc))
            raise
        if history:
            append_uart_history_async("firmware_mixer.success", **history_payload, appliedFlags=applied_flags)
    return {
        "bus": bus_name,
        "attenuationDb": attenuation_db,
        "mute": mute,
        "appliedFlags": applied_flags,
        "port": resolved_port,
        "baudrate": resolved_baudrate,
        "dryRun": use_dry_run,
        "uartAcknowledged": acknowledgement_finished_at is not None,
        "uartAcknowledgementMs": (
            round((acknowledgement_finished_at - acknowledgement_started_at) * 1000.0, 3)
            if acknowledgement_finished_at is not None
            else None
        ),
        "uartAcknowledgedMonotonicSeconds": acknowledgement_finished_at,
    }
