"""RPC dispatch and storage helpers for the Houston 0.9 backend."""

from __future__ import annotations

from contextlib import ExitStack, contextmanager
from copy import deepcopy
from dataclasses import dataclass, field
import fcntl
import json
import os
from pathlib import Path
import re
from re import sub
import shutil
import subprocess
import tempfile
import threading
from time import monotonic_ns, perf_counter, sleep, time_ns
from typing import Any
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from uuid import uuid4

from bin.launch import jack_graph
from models.objects.base.lib.pytarix.models import nam_profile
from models.objects.base.lib.pytarix.models.board import Pedalboard
from models.objects.base.lib.pytarix.models._board_engine import WORKSPACE_ROOT as GUITARIX_WORKSPACE_ROOT
from models.objects.base.lib.pytarix.models.nasa import HoustonObject
from models.objects.bank import (
    Bank, Snapshot, DEFAULT_BANK_ROUTE_IOV, FLAME, LANES, STAGES,
    amp_stage_in_use, changed_amp_stages, identity_key, slot_in_use, snapshot_mixer, split_stacks,
)
from models.objects.base.color import normalise_preset_color
from models.objects.base._acp_common import _clean_text
from models.objects.base.lib.pytarix.models.pedals.rpc.gtx import shared_socket_for_port
from models.objects.base.lib.real_library import (
    PEDALBOARD_SCHEMA_VERSION,
    compact_pedalboard_state,
    hydrate_pedalboard_state,
    load_pedalboard_library,
    save_pedalboard_library,
)
from models.objects.base.lib.virtual_config import VirtualConfig
from models.objects.base.route_contract import normalise_route_iov, route_slot_code_map
from plugins.compressor import CompressorServiceBridge
from plugins.recorder8 import Recorder8Bridge
from .asset_grouping import group_loose_assets, is_fallback_collection
from .tone3000 import Tone3000Client, ToneError, model_extension, positive_int
from .capture import CaptureService
from .recorder_routing import RecorderAnalogRouting
from .midi_clock_output import MidiClockOutput
from plugins.spectrum import SpectrumServiceBridge
from plugins.tuner import TunerServiceBridge
from .artemis_acp_runtime import stop_footswitch_listener, preset_firmware_settings
from .preset_firmware import normalise_preset_settings
from models.objects.base.iov import IOV, route_iov_output_bits
from .audio_session import bypass_song_amp_stacks, resident_audio_session, runtime_virtual_config_for_stack
from .boot_audio_guard import (
    boot_audio_guard_active,
    load_boot_audio_guard,
    release_boot_audio_guard,
)
from .control_queue import LatestValueDispatcher
from . import shuttle
from .event_bus import BoundedEventPublisher
from .expression_assignments import (
    PresetExpressionAssignmentRuntime,
    normalise_mixer_expression_assignments,
)
from .firmware_route_state import FirmwareRouteCoordinator, ROUTE_STATE_FILENAME
from .midi_map import load_or_generate_midi_map
from .midi_librarian import MidiLibrarian
from .performance import performance_monitor, prepared_scene_priority
from .harmoniser_status import read_harmoniser_status
from .prepared_scenes import PreparedSongSceneBank

from .registry import ModelRegistration, get_registration, registered_types
from .runtime_controls import (
    DEFAULT_LED_BRIGHTNESS,
    apply_firmware_route,
    apply_mixer_zero,
    connect_wifi,
    get_ctrl_outputs,
    input_buffer_state,
    get_brightness,
    read_led_brightness,
    list_wifi_network_records,
    mixer_runtime_status,
    midi_clock_output_status,
    mixer_strip_dispatch_target,
    run_led_operation,
    set_mixer_bus_b_phase_invert,
    set_mixer_global_mute,
    set_mixer_strip_level,
    set_mixer_strip_solo,
    set_mixer_virtual_loop_mute,
    set_brightness,
    set_ctrl_outputs,
    set_led_brightness,
    set_led_colors,
    set_led_white_balance,
    send_preset_midi,
    send_preset_firmware_commands,
    start_midi_clock_output,
    set_midi_clock_tempo,
    stop_midi_clock_output,
    set_midi_receive_mode,
    set_tuner_hardware_bypass,
)
from .uart_history import append_uart_history_async, transition_history_context


class RpcError(Exception):
    """One expected user/API error."""

_SYSTEM_ACTION_STATUS: dict[str, Any] = {
    "action": "",
    "state": "idle",
    "message": "",
    "details": [],
    "isRunning": False,
}

NAM_ASSET_EXTENSIONS = {".nam"}
IR_ASSET_EXTENSIONS = {".wav", ".wave", ".aif", ".aiff", ".flac"}
IGNORED_AMP_ASSET_DIRS = {".houston-guitarix"}
ASSET_MANIFEST_NAME = "manifest.json"
ASSET_MANIFEST_VERSION = 1
GUITARIX_IR_ASSET_DIR_CANDIDATES = (
    Path.home() / ".config" / "guitarix" / "IR",
    Path("/usr/share/gx_head/sounds"),
    Path("/usr/local/share/gx_head/sounds"),
)
DEFAULT_ARTEMIS_USER_FILES_ROOT = Path("/data/artemis/user-files")
_AMP_ASSET_IMPORT_LOCK = threading.Lock()
NAM_IMPORT_METADATA_SCAN_BYTES = 64 * 1024
NAM_IMPORT_METADATA_CACHE_SIZE = 4096
NAM_GEAR_TYPE_PATTERN = re.compile(rb'"gear_type"\s*:\s*"([^"\\]{1,64})"', re.IGNORECASE)
NAM_LIBRARY_FOLDER_BY_DESTINATION = {
    "amps": "Amps",
    "pedals": "Pedals",
}
_NAM_IMPORT_METADATA_CACHE: dict[str, tuple[int, int, frozenset[str], frozenset[str]]] = {}


STATE_SPECS: dict[str, dict[str, Any]] = {
    "pedalboardState": {
        "name": "Pedalboard State",
        "filename": "pedalboard-state.json",
        "response_field": "pedalboardState",
        "default": {},
    },
    "boardLibrary": {
        "name": "Board Library",
        "filename": "board-library.json",
        "response_field": "boards",
        "default": [],
    },
    "jamState": {
        "name": "Jam State",
        "filename": "jam-state.json",
        "response_field": "jam",
        "default": {},
    },
    "appTheme": {
        "name": "App Theme",
        "filename": "app-theme.json",
        "response_field": "appTheme",
        "default": {},
    },
    "sessionSnapshot": {
        "name": "Session Snapshot",
        "filename": "session-snapshot.json",
        "response_field": "snapshot",
        "default": {},
    },
    "navigationState": {
        "name": "Navigation State",
        "filename": "navigation-state.json",
        "response_field": "navigationState",
        "default": {},
    },
    "midiInState": {
        "name": "MIDI In State",
        "filename": "midi-in-state.json",
        "response_field": "midiIn",
        "default": {"channel": 1, "mode": "thru"},
    },
    "firmwareRouteState": {
        "name": "Firmware Route State",
        "filename": ROUTE_STATE_FILENAME,
        "response_field": "firmwareRouteState",
        "default": {},
    },
}


def _repo_root() -> Path:
    return Path(__file__).resolve().parents[1]


def _slug(value: Any, fallback: str = "object") -> str:
    text = sub(r"[^a-zA-Z0-9]+", "-", str(value or "").strip().lower())
    text = sub(r"-{2,}", "-", text).strip("-")
    return text or fallback


def _token(value: Any) -> str:
    return sub(r"[^a-z0-9]+", "", str(value or "").strip().lower())


def _json_safe(value: Any) -> Any:
    if isinstance(value, Path):
        return str(value)
    if isinstance(value, (bytes, bytearray, memoryview)):
        return bytes(value).hex()
    if isinstance(value, tuple):
        return [_json_safe(item) for item in value]
    if isinstance(value, list):
        return [_json_safe(item) for item in value]
    if isinstance(value, dict):
        return {str(key): _json_safe(item) for key, item in value.items()}
    return value


def _read_json(path: Path) -> dict[str, Any]:
    with open(path, "r", encoding="utf-8") as stream:
        payload = json.load(stream)
    if not isinstance(payload, dict):
        raise RpcError(f"Object file must contain a JSON object: {path}")
    payload.setdefault("path", str(path))
    return payload


@dataclass
class BackendContext:
    """State shared by RPC calls and HTTP handlers."""

    data_root: Path | str | None = None
    allow_external_paths: bool | None = None
    runtime_virtual_configs: dict[str, VirtualConfig] = field(default_factory=dict)
    runtime_services: dict[str, Any] = field(default_factory=dict)
    runtime_services_lock: Any = field(default_factory=threading.RLock)
    tuner_lifecycle_lock: Any = field(default_factory=threading.RLock, repr=False)
    object_collection_lock: Any = field(default_factory=threading.RLock, repr=False)
    tuner_route_restore_state: dict[str, Any] | None = field(
        default=None,
        init=False,
        repr=False,
    )
    tuner_capture_route: dict[str, Any] | None = field(
        default=None,
        init=False,
        repr=False,
    )
    tuner_capture_generation: int | None = field(default=None, init=False, repr=False)
    prepared_song_scenes: PreparedSongSceneBank = field(
        default_factory=PreparedSongSceneBank,
        init=False,
        repr=False,
    )
    audio_session: Any = field(default=None, init=False, repr=False)
    _dispatch_condition: Any = field(default_factory=threading.Condition, init=False, repr=False)
    _capture_starting: bool = field(default=False, init=False, repr=False)
    _capture_conflicts: int = field(default=0, init=False, repr=False)
    _active_dispatches: int = field(default=0, init=False, repr=False)
    _runtime_stopping: bool = field(default=False, init=False, repr=False)
    firmware_routes: FirmwareRouteCoordinator = field(init=False, repr=False)

    def __post_init__(self) -> None:
        env_data_root = os.environ.get("HOUSTON_DATA_DIR")
        root = self.data_root if self.data_root is not None else env_data_root
        if root is None:
            root = _repo_root() / "data"
        self.data_root = Path(root).expanduser().resolve()
        if self.allow_external_paths is None:
            self.allow_external_paths = os.environ.get("HOUSTON_ALLOW_EXTERNAL_PATHS") == "1"
        self.firmware_routes = FirmwareRouteCoordinator(self.data_root)

    @property
    def root(self) -> Path:
        return Path(self.data_root)

    def default_dir(self, registration: ModelRegistration) -> Path:
        return (self.root / registration.storage_folder).resolve()

    @staticmethod
    def _is_preset_registration(registration: ModelRegistration) -> bool:
        return _token(registration.name) == "preset"

    def _normalise_object_path(self, candidate: Path, registration: ModelRegistration) -> Path:
        """Normalise one object path according to model-specific storage rules."""
        resolved = candidate.resolve()

        if self._is_preset_registration(registration):
            if resolved.is_dir():
                return (resolved / "preset.json").resolve()
            if resolved.suffix.lower() == ".json":
                if resolved.name.lower() == "preset.json":
                    return resolved
                return (resolved.with_suffix("") / "preset.json").resolve()
            return (resolved / "preset.json").resolve()

        if resolved.suffix.lower() != ".json":
            resolved = resolved.with_suffix(".json")
        return resolved

    def defaults(self) -> dict[str, str]:
        return {
            "preset": str(self.root / "presets"),
            "songLibrary": str(self.root / "songs"),
            "setlistLibrary": str(self.root / "setlists"),
            "jamState": str(self.root / "objects" / "jam-state.json"),
            "appTheme": str(self.root / "objects" / "app-theme.json"),
            "pedalboardState": str(self.root / "objects" / "pedalboard-state.json"),
            "boardLibrary": str(self.root / "pedalboards"),
            "realPedals": str(self.root / "real-pedals"),
            "sessionSnapshot": str(self.root / "objects" / "session-snapshot.json"),
            "navigationState": str(self.root / "objects" / "navigation-state.json"),
            "midiInState": str(self.root / "objects" / "midi-in-state.json"),
            "midiUtilities": str(self.root / "objects" / "midi-utilities"),
            "midiMap": str(self.root / "midi" / "map.md"),
            "firmwareRouteState": str(self.root / "objects" / ROUTE_STATE_FILENAME),
        }

    def _assert_safe(self, path: Path, *, action: str) -> None:
        if self.allow_external_paths:
            return
        try:
            path.resolve().relative_to(self.root)
        except ValueError as exc:
            raise RpcError(
                f"Refusing to {action} outside data root: {path}. "
                "Set HOUSTON_ALLOW_EXTERNAL_PATHS=1 to allow external paths."
            ) from exc

    def resolve_directory(self, value: Any, registration: ModelRegistration) -> Path:
        if value in (None, ""):
            directory = self.default_dir(registration)
        else:
            candidate = Path(str(value)).expanduser()
            directory = candidate.resolve() if candidate.is_absolute() else (self.root / candidate).resolve()
        self._assert_safe(directory, action="use directory")
        return directory

    def resolve_path(
        self,
        value: Any,
        registration: ModelRegistration,
        *,
        directory: Any = None,
        action: str,
        required: bool = False,
    ) -> Path:
        if value in (None, ""):
            raise RpcError("Object path is required.")

        candidate = Path(str(value)).expanduser()
        if not candidate.is_absolute():
            base = self.resolve_directory(directory, registration) if directory not in (None, "") else self.default_dir(registration)
            candidate = (base / candidate).resolve()
        else:
            candidate = candidate.resolve()

        candidate = self._normalise_object_path(candidate, registration)
        self._assert_safe(candidate, action=action)
        if action == "write" and (candidate.is_relative_to(self.root / "banks") or registration.name in ("Bank", "Snapshot")):
            raise RpcError("Use bank.saveSnapshot to write a Bank or Snapshot.")
        if required and not candidate.exists():
            raise RpcError(f"Object file does not exist: {candidate}")
        return candidate

    def create_path(
        self,
        registration: ModelRegistration,
        *,
        name: Any,
        path: Any = None,
        directory: Any = None,
    ) -> Path:
        if path not in (None, ""):
            return self.resolve_path(path, registration, directory=directory, action="write")

        base = self.resolve_directory(directory, registration)
        stem = _slug(name, fallback=registration.name.lower())
        if self._is_preset_registration(registration):
            candidate_dir = (base / stem).resolve()
            candidate = (candidate_dir / "preset.json").resolve()
            index = 2
            while candidate.exists() or candidate_dir.exists():
                candidate_dir = (base / f"{stem}-{index}").resolve()
                candidate = (candidate_dir / "preset.json").resolve()
                index += 1
        else:
            candidate = (base / f"{stem}.json").resolve()
            index = 2
            while candidate.exists():
                candidate = (base / f"{stem}-{index}.json").resolve()
                index += 1
        self._assert_safe(candidate, action="write")
        if candidate.is_relative_to(self.root / "banks") or registration.name in ("Bank", "Snapshot"):
            raise RpcError("Use bank.saveSnapshot to write a Bank or Snapshot.")
        return candidate

    def state_path(self, spec: dict[str, Any]) -> Path:
        path = (self.root / "objects" / str(spec["filename"])).resolve()
        self._assert_safe(path, action="write state")
        return path

    def shutdown_runtime_services(self) -> None:
        """Stop native helper services owned by this backend context."""
        # Stop admission first and drain calls that may still be creating or
        # using runtime services. The HTTP server has daemon request threads,
        # so transport shutdown alone cannot provide this ownership boundary.
        with self._dispatch_condition:
            self._runtime_stopping = True
            self._dispatch_condition.notify_all()
            while self._active_dispatches:
                self._dispatch_condition.wait()

        for key in ("support-export", "audio-health"):
            with self.runtime_services_lock:
                service = self.runtime_services.pop(key, None)
            if service is not None:
                service.shutdown_service()

        # Restore the pre-capture route before closing JACK and UART services.
        with self.runtime_services_lock:
            capture = self.runtime_services.pop("capture", None)
        if capture is not None:
            capture.shutdown_service()

        # Stop the heartbeat before closing UART producers so it cannot wake
        # during teardown and recreate the shared serial owner.
        with self.runtime_services_lock:
            firmware_heartbeat = self.runtime_services.pop("firmware-heartbeat", None)
        heartbeat_shutdown = getattr(firmware_heartbeat, "shutdown_service", None)
        if callable(heartbeat_shutdown):
            try:
                heartbeat_shutdown()
            except Exception:
                pass

        # Modifiers can borrow the tuner analyser. Stop their workers before
        # native-service teardown, so they cannot recreate an analyser there.
        with self.runtime_services_lock:
            assignments = self.runtime_services.pop("preset-expression-assignments", None)
        if assignments is not None:
            assignments.shutdown_service()

        # Guitarix can outlive the browser and this backend. Restore an
        # auditioning lane before releasing its runtime connection.
        with self.runtime_services_lock:
            configs = list(self.runtime_virtual_configs.values())
        for config in configs:
            close_audition = getattr(config, "close_audition", None)
            if callable(close_audition):
                try:
                    close_audition()
                except Exception:
                    pass

        # Stop clock output while the shared UART owner is still alive so the
        # external transport receives a final MIDI Stop byte.
        try:
            stop_midi_clock_output()
        except Exception:
            pass
        stop_footswitch_listener()
        self.firmware_routes.stop_recovery_worker()
        with self.runtime_services_lock:
            services = list(self.runtime_services.values())
            self.runtime_services.clear()

        for service in reversed(services):
            shutdown = getattr(service, "shutdown_service", None)
            if callable(shutdown):
                try:
                    shutdown()
                except Exception:
                    pass

    def begin_dispatch(self, method: str = "") -> None:
        """Admit one RPC call unless runtime shutdown has begun."""
        with self._dispatch_condition:
            if self._runtime_stopping:
                raise RpcError("Backend is shutting down.")
            if _conflicts_with_capture(method):
                service = self.runtime_services.get("capture")
                if self._capture_starting or (service is not None and service.locked):
                    raise RpcError("Capture is using the audio route. Wait for the sweep to finish.")
                if service is not None and getattr(service, "preview_id", None):
                    raise RpcError("Stop guitar preview to change the audio route.")
                if method in {"capture.start", "capture.preview"}:
                    # Close admission before draining already-admitted audio changes.
                    self._capture_starting = True
                    while self._capture_conflicts and not self._runtime_stopping:
                        self._dispatch_condition.wait()
                    if self._runtime_stopping:
                        self._capture_starting = False
                        raise RpcError("Backend is shutting down.")
                else:
                    self._capture_conflicts += 1
            self._active_dispatches += 1

    def end_dispatch(self, method: str = "") -> None:
        """Release one admitted RPC call and wake a waiting shutdown."""
        with self._dispatch_condition:
            self._active_dispatches = max(0, self._active_dispatches - 1)
            if method in {"capture.start", "capture.preview"}:
                self._capture_starting = False
            elif _conflicts_with_capture(method):
                self._capture_conflicts -= 1
            if self._active_dispatches == 0 or self._capture_starting:
                self._dispatch_condition.notify_all()

    def subscribe_control_status(self, callback: Any) -> Any:
        """Subscribe to terminal control outcomes without blocking producers."""
        return _control_status_publisher(self).subscribe(callback)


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


def _param_bool(value: Any, default: bool = False) -> bool:
    if value is None:
        return default
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        return bool(value)
    return str(value).strip().lower() not in {"", "0", "false", "no", "off"}


def _plugin_startup_timeout_seconds() -> float:
    return max(5.0, _env_float("HOUSTON_PLUGIN_STARTUP_TIMEOUT_SECONDS", 12.0))


def _plugin_logs_dir(context: BackendContext) -> Path:
    raw_plugin_logs_dir = os.getenv("HOUSTON_PLUGIN_LOG_DIR", "").strip()
    if raw_plugin_logs_dir:
        return Path(raw_plugin_logs_dir).expanduser().resolve()
    return (context.root / "logs" / "plugins").resolve()


def _recordings_dir(context: BackendContext) -> Path:
    raw_recordings_dir = os.getenv("HOUSTON_RECORDINGS_DIR", "").strip()
    if raw_recordings_dir:
        path = Path(raw_recordings_dir).expanduser()
        return path.resolve() if path.is_absolute() else (_repo_root() / path).resolve()
    raw_user_files_root = (
        os.environ.get("LAUNCHPAD_USER_FILES_ROOT", "").strip()
        or os.environ.get("ARTEMIS_USER_FILES_ROOT", "").strip()
    )
    user_files_root = Path(raw_user_files_root).expanduser() if raw_user_files_root else DEFAULT_ARTEMIS_USER_FILES_ROOT
    return (user_files_root / "Recordings").resolve()


def _recorder_imports_dir() -> Path:
    raw_imports_dir = os.environ.get("LAUNCHPAD_USER_IMPORTS_DIR", "").strip()
    if raw_imports_dir:
        return Path(raw_imports_dir).expanduser().resolve()
    raw_user_files_root = (
        os.environ.get("LAUNCHPAD_USER_FILES_ROOT", "").strip()
        or os.environ.get("ARTEMIS_USER_FILES_ROOT", "").strip()
    )
    user_files_root = Path(raw_user_files_root).expanduser() if raw_user_files_root else DEFAULT_ARTEMIS_USER_FILES_ROOT
    return (user_files_root / "Imports").resolve()


def _dedupe_ports(port_names: list[str]) -> list[str]:
    unique_ports: list[str] = []
    seen: set[str] = set()
    for port_name in port_names:
        normalised = str(port_name or "").strip()
        if not normalised or normalised in seen:
            continue
        seen.add(normalised)
        unique_ports.append(normalised)
    return unique_ports


def _jack_list_ports() -> list[str]:
    try:
        return jack_graph.list_ports()
    except jack_graph.JackGraphError:
        return []


def _jack_port_exists(port_name: str) -> bool:
    try:
        return jack_graph.port_exists(port_name)
    except jack_graph.JackGraphError:
        return False


def _jack_connections(port_name: str) -> list[str]:
    try:
        mapping = jack_graph.connection_map()
    except jack_graph.JackGraphError:
        return []

    peers = list(mapping.get(port_name, []))
    for source_port, targets in mapping.items():
        if port_name in targets and source_port not in peers:
            peers.append(source_port)
    return _dedupe_ports(peers)


def _jack_connect_if_needed(source_port: str, target_port: str) -> None:
    try:
        jack_graph.connect_if_needed(source_port, target_port)
    except jack_graph.JackGraphError as exc:
        raise RuntimeError(str(exc)) from exc


def _jack_disconnect_if_needed(source_port: str, target_port: str) -> None:
    try:
        jack_graph.disconnect_if_needed(source_port, target_port)
    except jack_graph.JackGraphError as exc:
        raise RuntimeError(str(exc)) from exc


def _env_port_list(name: str) -> list[str]:
    return [
        value.strip()
        for value in os.getenv(name, "").split(",")
        if value.strip()
    ]


def _existing_or_requested_ports(candidates: list[str], available: set[str]) -> list[str]:
    existing = [port for port in candidates if port in available]
    return existing if existing else candidates


def _pre_guitarix_entry_ports() -> list[str]:
    """Return the ordered JACK ports feeding Houston's Guitarix chain heads."""
    ports = _jack_list_ports()
    available = set(ports)
    requested = _env_port_list("HOUSTON_PRE_GUITARIX_ENTRY_PORTS")
    if requested:
        return _existing_or_requested_ports(requested, available)

    chains = jack_graph.discover_guitarix_chains(ports) if ports else []
    entries = [chain.amp_in for chain in chains[:2] if not available or chain.amp_in in available]
    if entries:
        return entries

    return ["gx_head_amp:in_0"]


def _post_guitarix_output_ports(ports: list[str] | None = None) -> list[str]:
    """Return ordered post-Guitarix ports for recorder8 post-record and playback routing."""
    if ports is None:
        ports = _jack_list_ports()
    available = set(ports)
    requested = _env_port_list("HOUSTON_POST_GUITARIX_OUTPUT_PORTS")
    if requested:
        return _existing_or_requested_ports(requested, available)

    chains = jack_graph.discover_guitarix_chains(ports) if ports else []
    if len(chains) >= 2:
        outputs = [chains[0].fx_out_l, chains[1].fx_out_l]
        return _existing_or_requested_ports(outputs, available)
    if len(chains) == 1:
        outputs = [chains[0].fx_out_l, chains[0].fx_out_r]
        return _existing_or_requested_ports(outputs, available)

    return ["gx_head_fx:out_0", "gx_head_fx:out_1"]


def _preferred_pre_guitarix_input_sources(excluded_client_prefixes: tuple[str, ...] = ()) -> list[str]:
    """Derive clean-input sources currently feeding the head of the Guitarix chain."""
    entry_ports = _pre_guitarix_entry_ports()
    sources = [
        port_name
        for entry_port in entry_ports
        for port_name in _jack_connections(entry_port)
        if not any(port_name.startswith(prefix) for prefix in excluded_client_prefixes if prefix)
    ]
    sources = _dedupe_ports(sources)
    if sources:
        return sources

    fallback_candidates = [
        "system:capture_1",
        "system:capture_2",
    ]
    preferred_suffixes = (
        ":capture_FL",
        ":capture_1",
        ":capture_FR",
        ":capture_2",
    )
    all_ports = _jack_list_ports()
    for suffix in preferred_suffixes:
        for port in all_ports:
            if port.endswith(suffix):
                fallback_candidates.append(port)

    return [port for port in _dedupe_ports(fallback_candidates) if _jack_port_exists(port)]


def _jack_buffer_size() -> int | None:
    try:
        env = os.environ.copy()
        env["JACK_NO_START_SERVER"] = "1"
        completed = subprocess.run(
            ["jack_bufsize"],
            check=False,
            capture_output=True,
            text=True,
            timeout=2.0,
            env=env,
        )
    except Exception:
        return None
    if completed.returncode != 0:
        return None
    for token in completed.stdout.replace(":", " ").split():
        if token.isdigit():
            return int(token)
    return None


def _prepare_recorder8_runtime() -> None:
    target_buffer_size = max(
        1,
        _env_int(
            "JACK_FRAMES_PER_PERIOD",
            _env_int(
                "HOUSTON_JACK_FRAMES_PER_PERIOD",
                _env_int("PYTARIX_JACK_FRAMES_PER_PERIOD", 32),
            ),
        ),
    )
    current_buffer_size = _jack_buffer_size()
    if current_buffer_size is None:
        return
    if current_buffer_size != target_buffer_size:
        raise RuntimeError(
            "recorder8 requires the managed JACK session buffer "
            f"({target_buffer_size} frames); current server reports {current_buffer_size}. "
            "Restart the managed audio session instead of resizing JACK live."
        )


def _performance_audio_route(context: BackendContext) -> RecorderAnalogRouting:
    with context.runtime_services_lock:
        route = context.runtime_services.get("performance-audio-route")
        if route is not None:
            return route

        def read_capture_levels() -> dict[str, float]:
            status = mixer_runtime_status(coordinator=context.firmware_routes, virtual_config_getter=_runtime_virtual_config_getter(context))
            levels = {entry["stripId"]: entry["level"] for entry in status["stripStatus"]
                      if entry["stripId"] in {"virtual-loop-in-1", "virtual-loop-in-2", "virtual-loop-out-1", "virtual-loop-out-2"}}
            if len(levels) != 4:
                raise RuntimeError("Recorder requires confirmed virtual-loop codec levels.")
            return levels

        def apply_capture_levels(levels: dict[str, float]) -> None:
            for strip_id, level in levels.items():
                set_mixer_strip_level(strip_id, level, virtual_config_getter=_runtime_virtual_config_getter(context), skip_if_unchanged=True, externally_muted=True)

        capture_route = RecorderAnalogRouting(
            context, lambda: resident_audio_session(context),
            read_levels=read_capture_levels, apply_levels=apply_capture_levels,
        )
        context.runtime_services["performance-audio-route"] = capture_route
        return capture_route


def _recorder8_service(context: BackendContext) -> Recorder8Bridge:
    with context.runtime_services_lock:
        service = context.runtime_services.get("recorder8")
        if isinstance(service, Recorder8Bridge):
            return service

        recordings_dir = _recordings_dir(context)
        recordings_dir.mkdir(parents=True, exist_ok=True)
        capture_route = _performance_audio_route(context)
        service = Recorder8Bridge(
            _repo_root(),
            _plugin_logs_dir(context),
            recordings_dir,
            _recorder_imports_dir(),
            (context.root / "run" / "recorder8").resolve(),
            _plugin_startup_timeout_seconds(),
            jack_list_ports=_jack_list_ports,
            jack_port_exists=_jack_port_exists,
            jack_connections=_jack_connections,
            jack_connect_if_needed=_jack_connect_if_needed,
            jack_disconnect_if_needed=_jack_disconnect_if_needed,
            pre_guitarix_entry_ports=_pre_guitarix_entry_ports,
            preferred_pre_guitarix_input_sources=_preferred_pre_guitarix_input_sources,
            post_guitarix_output_ports=_post_guitarix_output_ports,
            on_tempo_change=set_midi_clock_tempo,
            prepare_capture_route=lambda source: capture_route.acquire("recorder", source),
            release_capture_route=lambda: capture_route.relinquish("recorder"),
            prepare_click_route=lambda: capture_route.acquire("click", "post"),
            release_click_route=lambda: capture_route.relinquish("click"),
            prepare_runtime=_prepare_recorder8_runtime,
        )
        context.runtime_services["recorder8"] = service
        return service


def _recorder8_mono_input_channel(context: BackendContext) -> int | None:
    """Select the sole active virtual-loop channel, or stereo when both are active."""
    status = resident_audio_session(context).status()
    enabled = (
        bool(status.get("virtualLoop1Enabled")),
        bool(status.get("virtualLoop2Enabled")),
    )
    if enabled == (True, False):
        return 0
    if enabled == (False, True):
        return 1
    return None


@contextmanager
def _recorder8_scene_routing(context: BackendContext, route: dict[str, Any]):
    """Let a preset scene own JACK temporarily without losing loop playback."""

    with context.runtime_services_lock:
        candidate = context.runtime_services.get("recorder8")
        service = candidate if isinstance(candidate, Recorder8Bridge) else None
    # Both recorder-capable lanes have resident JACK endpoints. Changing tone
    # within that stereo route needs no detach, codec restore or port discovery.
    positions = route.get("virtualRoute")
    stereo = positions in ({"v1": 3, "v2": 6}, {"v1": 1, "v2": 4}) and not (int(route.get("routeIov", 10)) & 0x0A)
    resume = service.suspend_routing_for_scene(stereo=stereo) if service else False
    try:
        yield
    finally:
        if service and resume:
            service.resume_routing_after_scene(_recorder8_mono_input_channel(context))
        if service and positions == {"v1": 0, "v2": 0}:
            service.refresh_click_return()


def _tuner_service(context: BackendContext) -> TunerServiceBridge:
    with context.runtime_services_lock:
        service = context.runtime_services.get("tuner")
        if isinstance(service, TunerServiceBridge):
            return service

        service = TunerServiceBridge(
            _repo_root(),
            _plugin_logs_dir(context),
            _plugin_startup_timeout_seconds(),
            jack_port_exists=_jack_port_exists,
            jack_connections=_jack_connections,
            jack_connect_if_needed=_jack_connect_if_needed,
            jack_disconnect_if_needed=_jack_disconnect_if_needed,
            pre_guitarix_entry_ports=_pre_guitarix_entry_ports,
            preferred_pre_guitarix_input_sources=_preferred_pre_guitarix_input_sources,
        )
        context.runtime_services["tuner"] = service
        return service


def _spectrum_source_ports(
    context: BackendContext,
    target_stack: str | None = None,
) -> tuple[list[str], str]:
    status = resident_audio_session(context).status()
    if target_stack in {"primary", "secondary"}:
        outputs = _post_guitarix_output_ports()
        target_index = 0 if target_stack == "primary" else 1
        if target_index < len(outputs):
            return [outputs[target_index]], f"post-guitarix-{target_stack}-side-tap"
    virtuals_active = bool(status.get("virtualLoop1Enabled")) or bool(status.get("virtualLoop2Enabled"))
    if virtuals_active:
        outputs = _post_guitarix_output_ports()
        if len(outputs) >= 2:
            active_outputs = [
                output
                for output, enabled in zip(
                    outputs,
                    (bool(status.get("virtualLoop1Enabled")), bool(status.get("virtualLoop2Enabled"))),
                )
                if enabled
            ]
            if active_outputs:
                outputs = active_outputs
        if outputs:
            return outputs, "post-guitarix-side-tap"
    return _preferred_pre_guitarix_input_sources(("Artemis Spectrum:",)), "system-input-side-tap"


def _compressor_source_ports(
    context: BackendContext,
    target_stack: str | None = None,
) -> tuple[list[str], str]:
    """Prefer the selected Guitarix FX-chain input, before compression."""
    ports = _jack_list_ports()
    chains = jack_graph.discover_guitarix_chains(ports) if ports else []
    if target_stack in {"primary", "secondary"}:
        target_index = 0 if target_stack == "primary" else 1
        if target_index < len(chains):
            chain = chains[target_index]
            sources = [
                source
                for source in _jack_connections(chain.fx_in)
                if not source.startswith("Artemis Compressor:")
            ]
            if sources:
                return sources, f"pre-guitarix-fx-{target_stack}-side-tap"
            if chain.amp_out in set(ports):
                return [chain.amp_out], f"pre-guitarix-fx-{target_stack}-side-tap"
    return _spectrum_source_ports(context, target_stack)


def _spectrum_service(context: BackendContext) -> SpectrumServiceBridge:
    with context.runtime_services_lock:
        service = context.runtime_services.get("spectrum")
        if isinstance(service, SpectrumServiceBridge):
            return service
        service = SpectrumServiceBridge(
            _repo_root(),
            _plugin_logs_dir(context),
            _plugin_startup_timeout_seconds(),
            jack_list_ports=_jack_list_ports,
            jack_connections=_jack_connections,
            jack_connect_if_needed=_jack_connect_if_needed,
            jack_disconnect_if_needed=_jack_disconnect_if_needed,
            source_ports=lambda: _spectrum_source_ports(context),
        )
        context.runtime_services["spectrum"] = service
        return service


def _compressor_service(context: BackendContext) -> CompressorServiceBridge:
    with context.runtime_services_lock:
        service = context.runtime_services.get("compressor")
        if isinstance(service, CompressorServiceBridge):
            return service
        service = CompressorServiceBridge(
            _repo_root(),
            _plugin_logs_dir(context),
            _plugin_startup_timeout_seconds(),
            jack_list_ports=_jack_list_ports,
            jack_connections=_jack_connections,
            jack_connect_if_needed=_jack_connect_if_needed,
            jack_disconnect_if_needed=_jack_disconnect_if_needed,
            source_ports=lambda: _compressor_source_ports(context),
        )
        context.runtime_services["compressor"] = service
        return service


def _state_spec(raw_key: Any) -> tuple[str, dict[str, Any]]:
    key = _token(raw_key)
    aliases = {
        _token(canonical): canonical
        for canonical in STATE_SPECS
    }
    aliases.update(
        {
            "pedalboard": "pedalboardState",
            "mypedalboardstate": "pedalboardState",
            "boards": "boardLibrary",
            "jam": "jamState",
            "theme": "appTheme",
            "snapshot": "sessionSnapshot",
            "session": "sessionSnapshot",
            "navigation": "navigationState",
            "midi": "midiInState",
            "midiin": "midiInState",
            "midiinput": "midiInState",
        }
    )
    canonical = aliases.get(key)
    if canonical is None:
        raise RpcError(f"Unknown state key: {raw_key}")
    return canonical, STATE_SPECS[canonical]


def _registration_from_params(params: dict[str, Any], *, payload: dict[str, Any] | None = None) -> ModelRegistration:
    type_name = params.get("type")
    if type_name in (None, "") and payload is not None:
        type_name = payload.get("type")
    if type_name in (None, ""):
        raise RpcError("Object type is required.")
    try:
        return get_registration(type_name)
    except KeyError as exc:
        raise RpcError(f"Unknown object type: {type_name}") from exc


def _instantiate(registration: ModelRegistration, payload: dict[str, Any]):
    source = dict(payload)
    if registration.name in ("Bank", "Snapshot") and source.get("type", registration.name) != registration.name:
        raise RpcError(f"Expected a {registration.name} document.")
    source.setdefault("type", registration.default_payload_type)
    try:
        return registration.cls.from_dict(source)
    except AttributeError:
        return registration.cls(**source)


def _load_object(context: BackendContext, registration: ModelRegistration, path: Any):
    resolved = context.resolve_path(path, registration, action="read", required=True)
    source = _read_json(resolved)
    if registration.name == "Preset" and source.get("type") == "Snapshot":
        return Snapshot.from_dict({**source, "path": str(resolved)})
    return _instantiate(registration, source)


def _load_from_params(context: BackendContext, params: dict[str, Any]):
    payload = params.get("payload")
    if isinstance(payload, dict):
        registration = _registration_from_params(params, payload=payload)
        source = dict(payload)
        if params.get("path") not in (None, ""):
            source["path"] = str(context.resolve_path(params["path"], registration, action="read"))
        return registration, _instantiate(registration, source)

    registration = _registration_from_params(params)
    if params.get("path") in (None, ""):
        raise RpcError("Either path or payload is required.")
    return registration, _load_object(context, registration, params["path"])


def _object_result(registration: ModelRegistration, obj: Any) -> dict[str, Any]:
    if hasattr(obj, "to_library_dict") and callable(obj.to_library_dict):
        payload = obj.to_library_dict()
    else:
        payload = obj.to_dict() if hasattr(obj, "to_dict") else dict(getattr(obj, "__dict__", {}))
    path = str(payload.get("path") or getattr(obj, "path", "") or "")
    return {
        "type": registration.name,
        "path": path,
        "object": _json_safe(payload),
    }


def _state_default(spec: dict[str, Any]) -> Any:
    default = spec.get("default", {})
    if isinstance(default, list):
        return list(default)
    if isinstance(default, dict):
        return dict(default)
    return default


def _state_response(key: str, spec: dict[str, Any], path: Path, payload: Any, *, exists: bool) -> dict[str, Any]:
    response = {
        "key": key,
        "path": str(path),
        "payload": _json_safe(payload),
        "exists": exists,
    }
    response[str(spec["response_field"])] = _json_safe(payload)
    return response


def _should_refresh_midi_map_for_registration(registration: ModelRegistration) -> bool:
    return _token(registration.name) in {"preset", "song", "setlist"}


def _should_refresh_midi_map_for_state(key: str) -> bool:
    return _token(key) in {"boardlibrary", "pedalboardstate", "midiinstate"}


def _refresh_midi_map(context: BackendContext) -> dict[str, Any]:
    return _json_safe(load_or_generate_midi_map(context.root))


def _migrate_legacy_setlists_before_song_mutation(context: BackendContext) -> int:
    """Freeze schema-2 setlists to song paths before MIDI indexes can move.

    Schema 2 stored song entries as generated MIDI-map coordinates.  A song
    insertion or removal changes those coordinates, so migration must happen
    *before* the song filesystem changes.  Refuse the mutation when an old
    setlist cannot be resolved exactly; guessing would silently replace a
    user's setlist with different songs.
    """
    registration = get_registration("Setlist")
    directory = context.resolve_directory(None, registration)
    if not directory.is_dir():
        return 0

    migrated = 0
    for path in directory.rglob("*.json"):
        if not path.is_file():
            continue
        try:
            payload = _read_json(path)
        except (OSError, ValueError, TypeError, RpcError) as exc:
            raise RpcError(f"Cannot read setlist before changing songs: {path}: {exc}") from exc
        if _clean_text(payload.get("type")).lower() != "setlist":
            continue
        source = dict(payload)
        source["path"] = str(path.resolve())
        setlist = _instantiate(registration, source)
        if not getattr(setlist, "needs_reference_migration", False):
            continue

        legacy_addresses = list(getattr(setlist, "_legacy_midi_addresses", []))
        song_paths = list(getattr(setlist, "song_paths", []))
        if len(song_paths) != len(legacy_addresses) or not all(_clean_text(item) for item in song_paths):
            raise RpcError(
                f"Cannot safely migrate legacy setlist '{path.name}': one or more MIDI references no longer resolve. "
                "Restore the intended songs in that setlist before changing the song library."
            )
        setlist.save(path)
        migrated += 1
    return migrated


def _invalidate_prepared_object_change(
    context: BackendContext,
    registration: ModelRegistration,
    obj: Any,
    changed_paths: list[Any],
    *,
    reason: str,
    retain_unchanged_song_layout: bool = False,
) -> bool:
    """Invalidate only when a persisted object contributes to the active bank."""

    if _token(registration.name) == "song":
        song_id = getattr(obj, "song_id", "")
        song_path = getattr(obj, "path", "")
        slot_getter = getattr(obj, "_slot_paths_for_merge", None)
        if retain_unchanged_song_layout and callable(slot_getter):
            # Jam persists non-audio Song metadata during normal operation.
            # An unchanged assignment/deletion layout does not stale a bank
            # whose audio state comes from the referenced Preset documents.
            return context.prepared_song_scenes.reconcile_song_layout(
                song_id=song_id,
                song_path=song_path,
                preset_paths=list(slot_getter()),
                deleted_slots=list(getattr(obj, "deleted_slots", [])),
                reason=reason,
            )
        return context.prepared_song_scenes.invalidate_song(
            song_id=song_id,
            song_path=song_path,
            reason=reason,
        )
    return context.prepared_song_scenes.invalidate_paths(
        changed_paths,
        reason=reason,
    )


def _method_state_save(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    key, spec = _state_spec(params.get("key"))
    payload = params.get("payload", _state_default(spec))
    path = context.state_path(spec)

    if key == "boardLibrary":
        if not isinstance(payload, list):
            raise RpcError("boardLibrary payload must be an array.")
        boards = save_pedalboard_library(context.root, payload)
        # The standalone pedalboard files supersede the old expanded state
        # document.  Remove it only after every replacement file is durable.
        path.unlink(missing_ok=True)
        response = _state_response(key, spec, context.root / "pedalboards", boards, exists=True)
        if _should_refresh_midi_map_for_state(key):
            response["midiMap"] = _refresh_midi_map(context)
        return response

    stored_payload = payload
    if key == "pedalboardState":
        if not isinstance(payload, dict):
            raise RpcError("pedalboardState payload must be an object.")
        stored_payload = compact_pedalboard_state(context.root, path, payload)
    document = HoustonObject.from_dict(
        {
            "name": spec["name"],
            "type": "Generic",
            "path": str(path),
            "state_key": key,
            "schema_version": PEDALBOARD_SCHEMA_VERSION if key == "pedalboardState" else "0.9-state-v1",
            "payload": _json_safe(stored_payload),
        }
    )
    document.save(path)
    response = _state_response(key, spec, path, payload, exists=True)
    if _should_refresh_midi_map_for_state(key):
        response["midiMap"] = _refresh_midi_map(context)
    return response


def _method_state_load(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    key, spec = _state_spec(params.get("key"))
    path = context.state_path(spec)

    if key == "boardLibrary":
        boards = load_pedalboard_library(context.root)
        if boards:
            return _state_response(key, spec, context.root / "pedalboards", boards, exists=True)
        # Unsaved schema-1 libraries remain readable until the first save,
        # which performs the one-way standalone-file migration.
        if not path.exists():
            return _state_response(key, spec, context.root / "pedalboards", [], exists=False)
        legacy_document = _read_json(path)
        legacy = legacy_document.get("payload", []) if isinstance(legacy_document, dict) else []
        return _state_response(key, spec, path, legacy if isinstance(legacy, list) else [], exists=True)

    if not path.exists():
        return _state_response(key, spec, path, _state_default(spec), exists=False)

    payload = _read_json(path)
    value = payload.get("payload", _state_default(spec))
    if key == "pedalboardState":
        value = hydrate_pedalboard_state(path, value)
    return _state_response(key, spec, path, value, exists=True)


def _method_state_delete(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    key, spec = _state_spec(params.get("key"))
    path = context.state_path(spec)
    if key == "boardLibrary":
        deleted = False
        board_dir = context.root / "pedalboards"
        if board_dir.exists():
            for board_path in board_dir.glob("*.json"):
                board_path.unlink()
                deleted = True
        if path.exists():
            path.unlink()
            deleted = True
        response = {"key": key, "path": str(board_dir), "deleted": deleted}
        if deleted and _should_refresh_midi_map_for_state(key):
            response["midiMap"] = _refresh_midi_map(context)
        return response
    deleted = False
    if path.exists():
        path.unlink()
        deleted = True
    response: dict[str, Any] = {"key": key, "path": str(path), "deleted": deleted}
    if deleted and _should_refresh_midi_map_for_state(key):
        response["midiMap"] = _refresh_midi_map(context)
    return response


def _method_bank_list(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    banks = []
    with context.object_collection_lock:
        for path in sorted((context.root / "banks").glob("*/bank.json")):
            if not path.parent.name.startswith("."):
                bank = Bank.load(path)
                banks.append({**bank.summary(), "snapshots": [
                    Snapshot.load(child).to_summary_dict(bank) for child in bank.snapshot_paths()
                ]})
    return {"banks": banks}


def _editor_bank(context, raw_path):
    path = Path(raw_path).resolve()
    if path.parent.parent != context.root / "banks" or path.name != "bank.json":
        raise RpcError("Invalid Bank path.")
    return Bank.load(path)


def _method_bank_editor(context, params):
    with context.object_collection_lock:
        path = Path(params["path"]).resolve() if params.get("path") else None
        return {"bankEditor": _editor_bank(context, params["bankPath"]).editor_info(path)}


def _bank_snapshot_path(bank, raw_path):
    target = Path(raw_path).resolve()
    if target.parent.parent != Path(bank.path).parent or target.name != "preset.json":
        raise RpcError("Snapshot belongs to another Bank.")
    if not target.is_file():
        raise RpcError("Snapshot no longer exists.")
    return target


def _new_snapshot_path(bank_path):
    return bank_path.parent / f"s-{time_ns()}-{uuid4().hex}" / "preset.json"


def _method_bank_duplicate_snapshot(context, params):
    with context.object_collection_lock:
        bank = _editor_bank(context, params["bankPath"])
        snapshot = Snapshot.load(_bank_snapshot_path(bank, params["path"]))
        paths = bank.snapshot_paths()
        snapshots = [Snapshot.load(path) for path in paths]
        _ensure_bank_can_append(bank, snapshots)
        names = {item.name.strip().casefold() for item in snapshots}
        index = len(paths) + 1
        while f"snapshot {index}" in names:
            index += 1
        snapshot.name = f"Snapshot {index}"
        snapshot.values = {lane: {
            key: snapshot.values[lane][key]
            for key in map(identity_key, bank.slots[lane]) if key in snapshot.values[lane]
        } for lane in LANES}
        target = snapshot.save(_new_snapshot_path(Path(bank.path)))
        return {"path": str(target), "bankPath": str(bank.path), "preset": snapshot.merge()}


def _method_bank_update_metadata(context, params):
    name = _clean_text(params.get("name"))
    if not name:
        raise RpcError("Enter a name.")
    with context.object_collection_lock:
        bank = _editor_bank(context, params["bankPath"])
        obj = Snapshot.load(_bank_snapshot_path(bank, params["path"])) if params.get("path") else bank
        obj.name = name
        obj.tag = _clean_text(params.get("tag"))
        obj.color = normalise_preset_color(params.get("color"), obj.color)
        obj.save()
        context.prepared_song_scenes.invalidate_paths([str(obj.path)], reason="Bank or Snapshot settings changed")
        return {"bankEditor": bank.editor_info()}


def _method_bank_save_mixer(context, params):
    with context.object_collection_lock:
        bank = _editor_bank(context, params["bankPath"])
        path = _bank_snapshot_path(bank, params["path"])
        snapshot = Snapshot.load(path)
        if not isinstance(params.get("mixer"), dict):
            raise RpcError("A Snapshot mixer is required.")
        snapshot.mixer = snapshot_mixer(params["mixer"])
        snapshot.save(path)
        context.prepared_song_scenes.invalidate_paths([str(path)], reason="Snapshot mixer saved")
        return {"path": str(path)}


def _method_bank_save_snapshot(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    payload = params.get("payload")
    if not isinstance(payload, dict) or not _clean_text(payload.get("name")):
        raise RpcError("Enter a Snapshot name.")
    # Serialize Bank layout changes with Snapshot validation and publication.
    with context.object_collection_lock:
        return _save_bank_edit(context, params, payload)


def _bank_sibling_updates(bank, slots, target, bypass_removed):
    approved = {(entry["lane"], entry["instanceId"], entry.get("stage")) for entry in bypass_removed}
    updates = []
    for path in bank.snapshot_paths():
        if path != target:
            snapshot = Snapshot.load(path)
            values = _project_bank_values(bank.slots, slots, snapshot, approved, retain_old=True)
            if values != snapshot.values:
                updated = deepcopy(snapshot)
                updated.values = values
                updates.append((snapshot, updated))
    return updates


def _project_bank_values(previous_slots, slots, snapshot, approved, *, retain_old=False):
    projected = deepcopy(snapshot.values) if retain_old else {lane: {} for lane in LANES}
    for lane in LANES:
        replacements = {slot.get("instance_id", slot["id"]): slot for slot in slots[lane]}
        for slot in previous_slots[lane]:
            instance_id = slot.get("instance_id", slot["id"])
            replacement = replacements.get(instance_id)
            key = identity_key(slot)
            next_key = identity_key(replacement) if replacement else None
            state = snapshot.values[lane].get(key)
            if state is None:
                continue
            if key == next_key:
                projected[lane][key] = deepcopy(state)
                continue
            changed_stages = changed_amp_stages(slot, replacement)
            if changed_stages is None:
                active_changes = [None] if slot_in_use(slot, state) else []
            else:
                active_changes = [stage for stage in sorted(changed_stages) if amp_stage_in_use(slot, state, stage)]
            if approved is not None:
                for stage in active_changes:
                    confirmed = (lane, instance_id, stage) in approved or (lane, instance_id, None) in approved
                    if stage is None and slot.get("type") == "amp":
                        active_stages = [active for active in STAGES if amp_stage_in_use(slot, state, active)]
                        confirmed = confirmed or (active_stages and all(
                            (lane, instance_id, active) in approved for active in active_stages
                        ))
                    if not confirmed:
                        raise RpcError(f"{slot.get('name', slot['id'])} is used by {snapshot.name}. Bypass it there before saving.")
            if changed_stages is None:
                if retain_old and active_changes:
                    projected[lane][key]["enabled"] = False
                continue
            new_state = deepcopy(state)
            config = replacement["metadata"]["amp_stage_config"]
            stages = {stage: values for stage, values in new_state.get("stages", {}).items() if stage in config}
            for stage in changed_stages & config.keys():
                stages[stage] = {"enabled": False}
            new_state["stages"] = stages
            if retain_old:
                for stage in active_changes:
                    projected[lane][key].setdefault("stages", {}).setdefault(stage, {})["enabled"] = False
            projected[lane][next_key] = new_state
    return projected


def _align_bank_slots(slots, values, reference):
    for lane in LANES:
        existing = {slot.get("instance_id", slot["id"]): slot for slot in reference[lane]}
        for index, slot in enumerate(slots[lane]):
            original = existing.get(slot.get("instance_id", slot["id"]))
            if original and all(original.get(key) == slot.get(key) for key in ("id", "type", "metadata")):
                state = values[lane].pop(identity_key(slot))
                slots[lane][index] = original
                values[lane][identity_key(original)] = state


def _bank_draft(context, params):
    bank_path = params.get("bankPath")
    original = _editor_bank(context, bank_path) if bank_path else None
    if original and params.get("bankRevision") != original.revision:
        raise RpcError("The Bank changed. Reopen it before editing.")
    saved = {str(path): Snapshot.load(path) for path in original.snapshot_paths()} if original else {}
    drafts = params["drafts"]
    current = params["current"]
    if current not in drafts:
        raise RpcError("The current Snapshot is missing.")
    slots, current_values = split_stacks(drafts[current])
    if original:
        _align_bank_slots(slots, current_values, original.slots)
    metadata = params["bank"]
    name = _clean_text(metadata.get("name"))
    if not name:
        raise RpcError("Enter a Bank name.")
    default_route = original.route_iov if original else DEFAULT_BANK_ROUTE_IOV
    try:
        # Both virtual loops stay enabled, so only the input and output bits are shared.
        route_iov = normalise_route_iov(params.get("routeIov", default_route)) & ~0x0A
    except ValueError as exc:
        raise RpcError(str(exc)) from exc
    bank = Bank(path=original.path if original else "", name=name, slots=slots,
                tag=_clean_text(metadata.get("tag")), color=normalise_preset_color(metadata.get("color"), FLAME),
                route_iov=route_iov)
    approved = {(entry["lane"], entry["instanceId"], entry.get("stage")) for entry in params.get("bypassRemoved", [])}
    snapshots = {}
    for key in dict.fromkeys([*saved, *drafts]):
        previous = saved.get(key)
        if not previous and not key.startswith("draft:"):
            raise RpcError("A saved Snapshot being edited is no longer in this Bank.")
        payload = drafts.get(key)
        if payload is None:
            snapshot = deepcopy(previous)
            previous_slots = original.slots
        else:
            name = _clean_text(payload.get("name"))
            if not name:
                raise RpcError("Enter a Snapshot name.")
            tag = _clean_text(payload.get("tag"))
            if previous and tag == previous.to_summary_dict(original)["tag"]:
                tag = previous.tag
            snapshot = Snapshot(path=previous.path if previous else "", name=name, tag=tag,
                                color=normalise_preset_color(payload.get("color"), previous.color if previous else FLAME))
            snapshot.mixer = snapshot_mixer(payload["mixer"]) if "mixer" in payload else (
                previous.mixer if previous else snapshot.mixer
            )
            if key == current:
                snapshot.values = current_values
                snapshots[key] = snapshot
                continue
            previous_slots, snapshot.values = split_stacks(payload)
            _align_bank_slots(previous_slots, snapshot.values, slots)
        snapshot.values = _project_bank_values(previous_slots, slots, snapshot, approved)
        snapshots[key] = snapshot
    return bank, snapshots, saved


def _ensure_bank_can_append(bank, snapshots):
    seen = []
    for snapshot in snapshots:
        performance = (snapshot.merge_for_bank(bank)["virtual_stacks"], snapshot.mixer)
        if any(performance == other for other in seen):
            raise RpcError("Make changes to the duplicate Snapshot before creating a new one.")
        seen.append(performance)


def _method_bank_preview_draft(context, params):
    with context.object_collection_lock:
        bank, snapshots, _ = _bank_draft(context, params)
        target = params.get("target")
        if params.get("appendName"):
            _ensure_bank_can_append(bank, snapshots.values())
            if target is None:
                index = len(snapshots) + 1
                while f"draft:{index}" in snapshots:
                    index += 1
                target = f"draft:{index}"
            if target in snapshots or not target.startswith("draft:"):
                raise RpcError("Invalid new Snapshot.")
            source = deepcopy(snapshots[params["current"]])
            source.path = ""
            source.name = _clean_text(params["appendName"])
            snapshots[target] = source
        if target not in snapshots:
            raise RpcError("The selected Snapshot is missing from the current Bank draft.")
        preset = {**snapshots[target].merge_for_bank(bank), "path": target}
        return {"path": target, "preset": preset,
                "bankEditor": bank.editor_info(target, snapshots)}


def _method_bank_save_draft(context, params):
    with context.object_collection_lock:
        bank, snapshots, saved = _bank_draft(context, params)
        root = context.root / "banks"
        root.mkdir(parents=True, exist_ok=True)
        if bank.path:
            bank_path = Path(bank.path)
            written = []
            try:
                for key, snapshot in snapshots.items():
                    previous = saved.get(key)
                    if previous and previous.to_dict() == snapshot.to_dict():
                        continue
                    target = Path(key) if previous else _new_snapshot_path(bank_path)
                    snapshot.save(target)
                    written.append((target, previous))
                bank.save(bank_path)
            except OSError:
                for target, previous in reversed(written):
                    if previous:
                        previous.save(target)
                    else:
                        target.unlink(missing_ok=True)
                raise
        else:
            directory = root / uuid4().hex
            bank_path = directory / "bank.json"
            with tempfile.TemporaryDirectory(dir=root, prefix=".creating-") as staging:
                bundle = Path(staging) / "bundle"
                bank.save(bundle / "bank.json")
                for snapshot in snapshots.values():
                    target = _new_snapshot_path(bank_path)
                    snapshot.save(bundle / target.relative_to(directory))
                    snapshot.path = str(target)
                bundle.rename(directory)
            bank.path = str(bank_path)
        active = snapshots[params["current"]]
        context.prepared_song_scenes.invalidate_paths(
            [str(bank_path), *(str(snapshot.path) for snapshot in snapshots.values())], reason="Bank saved",
        )
        return {"path": str(active.path), "bankPath": str(bank_path), "preset": active.merge_for_bank(bank)}


def _save_bank_edit(context, params, payload):
    slots, values = split_stacks(payload)
    root = context.root / "banks"
    root.mkdir(parents=True, exist_ok=True)
    bank_path = params.get("bankPath")
    snapshot = Snapshot(name=_clean_text(payload["name"]), values=values, mixer=snapshot_mixer(payload.get("mixer")))
    if bank_path:
        bank = _editor_bank(context, bank_path)
        bank_path = Path(bank.path)
        target = _bank_snapshot_path(bank, params["path"]) if params.get("path") else _new_snapshot_path(bank_path)
        previous = Snapshot.load(target) if target.exists() else None
        if previous and "mixer" not in payload:
            snapshot.mixer = previous.mixer
        snapshot.tag = previous.tag if previous else None
        snapshot.color = previous.color if previous else FLAME
        if isinstance(payload.get("tag"), str):
            tag = payload["tag"].strip()
            if not previous or tag != previous.to_summary_dict(bank)["tag"]:
                snapshot.tag = tag
        snapshot.color = normalise_preset_color(payload.get("color"), snapshot.color)
        _align_bank_slots(slots, values, bank.slots)
        if slots != bank.slots:
            if params.get("bankRevision") != bank.revision:
                raise RpcError("The Bank changed. Reopen the Snapshot before saving.")
            sibling_updates = _bank_sibling_updates(bank, slots, target, params.get("bypassRemoved") or [])
            # Write the performance values first. Until the Bank publishes the
            # new layout, old slot keys still resolve against the previous rig.
            if previous:
                for lane in LANES:
                    for key, state in previous.values[lane].items():
                        if key not in values[lane] and any(identity_key(s) == key for s in bank.slots[lane]):
                            values[lane][key] = state
            bank.slots = slots
            written = []
            try:
                for original, updated in sibling_updates:
                    updated.save()
                    written.append(original)
                snapshot.save(target)
                written.append(previous)
                bank.save(bank_path)
            except OSError:
                for original in reversed(written):
                    if original:
                        original.save()
                    else:
                        target.unlink(missing_ok=True)
                raise
            context.prepared_song_scenes.invalidate_paths([str(bank_path)], reason="Bank layout changed")
        else:
            snapshot.save(target)
    else:
        bank = Bank(name=_clean_text(params.get("bankName")) or snapshot.name, slots=slots,
                    tag=_clean_text(params.get("bankTag")),
                    color=normalise_preset_color(params.get("bankColor"), FLAME))
        snapshot.tag = payload["tag"].strip() if isinstance(payload.get("tag"), str) else None
        snapshot.color = normalise_preset_color(payload.get("color"), FLAME)
        directory = root / uuid4().hex
        bank_path = directory / "bank.json"
        target = _new_snapshot_path(bank_path)
        # Publish the rig and first snapshot together.
        with tempfile.TemporaryDirectory(dir=root, prefix=".creating-") as staging:
            bundle = Path(staging) / "bundle"
            bank.save(bundle / "bank.json")
            snapshot.save(bundle / target.relative_to(directory))
            bundle.rename(directory)
    context.prepared_song_scenes.invalidate_paths([str(target)], reason="Snapshot saved")
    snapshot.path = str(target)
    return {"path": str(target), "bankPath": str(bank_path), "preset": snapshot.merge()}


def _method_object_create(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    payload = params.get("payload")
    if payload is None:
        payload = {}
    if not isinstance(payload, dict):
        raise RpcError("payload must be an object.")

    registration = _registration_from_params(params, payload=payload)
    if _token(registration.name) == "song":
        _migrate_legacy_setlists_before_song_mutation(context)
    name = params.get("name", payload.get("name", f"New {registration.name}"))
    target = context.create_path(
        registration,
        name=name,
        path=params.get("path", payload.get("path", "")),
        directory=params.get("directory"),
    )
    source = dict(payload)
    source["name"] = str(name or source.get("name") or f"New {registration.name}")
    source["path"] = str(target)
    source.setdefault("type", registration.default_payload_type)
    obj = _instantiate(registration, source)
    saved_path = obj.save(target)
    result = _object_result(registration, obj)
    result["path"] = str(saved_path)
    _invalidate_prepared_object_change(
        context,
        registration,
        obj,
        [saved_path],
        reason=f"{registration.name} created",
    )
    if _should_refresh_midi_map_for_registration(registration):
        result["midiMap"] = _refresh_midi_map(context)
    return result


def _method_object_save(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    payload = params.get("payload")
    if not isinstance(payload, dict):
        raise RpcError("payload must be an object.")

    registration = _registration_from_params(params, payload=payload)
    if _token(registration.name) == "song":
        _migrate_legacy_setlists_before_song_mutation(context)
    target_source = params.get("path", payload.get("path", ""))
    target = (
        context.resolve_path(target_source, registration, action="write")
        if target_source not in (None, "")
        else context.create_path(registration, name=payload.get("name", registration.name), directory=params.get("directory"))
    )
    source = dict(payload)
    # Effect settings are identified by their name and effect context; display
    # metadata from older picker versions is intentionally not persisted.
    if registration.name == "EffectSetting":
        source.pop("tag", None)
        source.pop("color", None)
    source["path"] = str(target)
    source.setdefault("type", registration.default_payload_type)
    obj = _instantiate(registration, source)
    saved_path = obj.save(target)
    result = _object_result(registration, obj)
    result["path"] = str(saved_path)
    _invalidate_prepared_object_change(
        context,
        registration,
        obj,
        [saved_path],
        reason=f"{registration.name} saved",
        retain_unchanged_song_layout=True,
    )
    if _should_refresh_midi_map_for_registration(registration):
        result["midiMap"] = _refresh_midi_map(context)
    return result


def _method_object_load(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    registration = _registration_from_params(params)
    obj = _load_object(context, registration, params.get("path"))
    return _object_result(registration, obj)


def _nested_strings(value: Any) -> list[str]:
    if isinstance(value, str):
        return [value]
    if isinstance(value, list):
        output: list[str] = []
        for item in value:
            output.extend(_nested_strings(item))
        return output
    if isinstance(value, dict):
        output = []
        for item in value.values():
            output.extend(_nested_strings(item))
        return output
    return []


def _preset_bundle_documents(preset_path: Path) -> list[Path]:
    if preset_path.name.lower() == "preset.json":
        return sorted(path for path in preset_path.parent.rglob("*.json") if path.is_file())
    return [preset_path]


def _resolve_preset_asset_reference(context: BackendContext, document: Path, raw_reference: str) -> Path:
    reference = Path(raw_reference).expanduser()
    if reference.is_absolute():
        return reference.resolve()
    candidates = [
        (context.root / reference).resolve(),
        (document.parent / reference).resolve(),
        (context.root / "NAM" / reference.name).resolve(),
    ]
    return next((candidate for candidate in candidates if candidate.is_file()), candidates[0])


def _pedalboard_catalog(context: BackendContext) -> tuple[list[dict[str, str]], str]:
    boards: list[dict[str, str]] = []
    board_dir = context.root / "pedalboards"
    if board_dir.is_dir():
        for path in sorted(board_dir.glob("*.json")):
            try:
                payload = _read_json(path)
            except (OSError, ValueError, TypeError, RpcError):
                continue
            boards.append(
                {
                    "id": str(payload.get("id") or path.stem).strip(),
                    "name": str(payload.get("name") or path.stem).strip(),
                    "path": str(path.resolve()),
                    "relativePath": path.name,
                }
            )

    active_board_id = ""
    state_path = context.root / "objects" / "pedalboard-state.json"
    if state_path.is_file():
        try:
            state_document = _read_json(state_path)
            state = state_document.get("payload", state_document)
            if isinstance(state, dict):
                active_board_id = str(state.get("activeBoardId") or "").strip()
        except (OSError, ValueError, TypeError, RpcError):
            pass
    return boards, active_board_id


def _preset_resource_status(
    context: BackendContext,
    preset_path: Path,
    preset_payload: dict[str, Any],
    boards: list[dict[str, str]],
    active_board_id: str,
) -> dict[str, Any]:
    references: list[dict[str, str]] = []
    issues: list[dict[str, str]] = []
    seen_nam_paths: set[Path] = set()

    for document in _preset_bundle_documents(preset_path):
        try:
            document_payload = _read_json(document)
        except (OSError, ValueError, TypeError, RpcError):
            continue
        for raw_reference in _nested_strings(document_payload):
            reference = raw_reference.strip()
            if not reference.lower().endswith(".nam"):
                continue
            resolved = _resolve_preset_asset_reference(context, document, reference)
            if resolved in seen_nam_paths:
                continue
            seen_nam_paths.add(resolved)
            status = "available" if resolved.is_file() else "missing"
            entry = {
                "kind": "nam",
                "name": resolved.name or Path(reference).name,
                "path": str(resolved),
                "status": status,
            }
            references.append(entry)
            if status == "missing":
                issues.append(entry)

    metadata = preset_payload.get("metadata") if isinstance(preset_payload.get("metadata"), dict) else {}
    board_reference = metadata.get("board_reference") if isinstance(metadata.get("board_reference"), dict) else None
    if board_reference:
        board_id = str(board_reference.get("id") or "").strip()
        relative_path = str(
            board_reference.get("relative_path")
            or board_reference.get("relativePath")
            or ""
        ).strip()
        board = next(
            (
                candidate
                for candidate in boards
                if (board_id and candidate["id"] == board_id)
                or (relative_path and candidate["relativePath"] == Path(relative_path).name)
            ),
            None,
        )
        board_name = str(board_reference.get("name") or (board or {}).get("name") or board_id or relative_path or "Pedalboard").strip()
        if board is None:
            status = "missing"
            board_path = str((context.root / "pedalboards" / Path(relative_path or f"{board_id}.json").name).resolve())
        elif active_board_id and active_board_id != board["id"]:
            status = "inactive"
            board_path = board["path"]
        elif not active_board_id:
            status = "inactive"
            board_path = board["path"]
        else:
            status = "available"
            board_path = board["path"]
        entry = {
            "kind": "pedalboard",
            "name": board_name,
            "path": board_path,
            "status": status,
        }
        references.append(entry)
        if status != "available":
            issues.append(entry)

    return {
        "ok": not issues,
        "references": references,
        "issues": issues,
    }


def _method_object_list(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    registration = _registration_from_params(params)
    directory = context.resolve_directory(params.get("directory"), registration)
    objects: list[dict[str, Any]] = []
    errors: list[dict[str, str]] = []
    preset_only = _token(registration.name) == "preset"
    song_only = _token(registration.name) == "song"
    summary_only = preset_only and params.get("summaryOnly") is True
    preset_summaries: dict[str, dict[str, Any] | None] = {}
    boards, active_board_id = _pedalboard_catalog(context) if preset_only else ([], "")
    if directory.exists():
        for path in sorted(directory.rglob("*.json")):
            if not path.is_file():
                continue
            if preset_only:
                # Preset bundles are self-contained folders; only treat root
                # documents as presets, not sibling dependency JSON files.
                is_bundle_root = path.name.lower() == "preset.json"
                is_legacy_root = path.parent == directory
                if not (is_bundle_root or is_legacy_root):
                    continue
            try:
                source = _read_json(path.resolve())
                if registration.name in ("Bank", "Snapshot") and source.get("type") != registration.name:
                    continue
                obj = _instantiate(registration, source)
                if song_only:
                    payload = _json_safe(obj.to_library_dict(preset_summaries=preset_summaries))
                elif summary_only:
                    payload = _json_safe(obj.to_library_dict(include_route=False))
                else:
                    payload = _object_result(registration, obj)["object"]
                if preset_only and isinstance(payload, dict):
                    if summary_only:
                        payload["managerSummary"] = obj.manager_summary()
                    payload["resourceStatus"] = _preset_resource_status(
                        context,
                        path.resolve(),
                        payload,
                        boards,
                        active_board_id,
                    )
                objects.append(payload)
            except Exception as exc:
                errors.append({"path": str(path), "error": str(exc)})
    return {
        "type": registration.name,
        "directory": str(directory),
        "objects": objects,
        "errors": errors,
    }


def _method_object_delete(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    registration = _registration_from_params(params)
    if _token(registration.name) == "song":
        _migrate_legacy_setlists_before_song_mutation(context)
    obj = _load_object(context, registration, params.get("path"))
    context._assert_safe(Path(str(obj.path)).resolve(), action="delete")
    deleted = bool(obj.delete(remove_empty_parents=False))
    response: dict[str, Any] = {"type": registration.name, "path": str(obj.path), "deleted": deleted}
    if deleted:
        _invalidate_prepared_object_change(
            context,
            registration,
            obj,
            [obj.path],
            reason=f"{registration.name} deleted",
        )
    if deleted and _should_refresh_midi_map_for_registration(registration):
        response["midiMap"] = _refresh_midi_map(context)
    return response


def _document_signature(payload: dict[str, Any]) -> str:
    """Return a stable signature for one on-disk object document."""
    source = dict(payload)
    # ``path`` is injected when reading a document and is not part of Song's
    # compact on-disk schema.
    source.pop("path", None)
    return json.dumps(_json_safe(source), sort_keys=True, separators=(",", ":"))


def _method_object_collection_sync(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    # Song renames and setlist writes share file references. Keep concurrent
    # collection requests from interleaving their read/write/delete phases.
    with context.object_collection_lock:
        return _sync_object_collection(context, params)


def _sync_object_collection(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    """Synchronise a Song/Setlist collection after validating every entry.

    The manager continues to submit a complete desired library, which preserves
    deterministic create/rename/delete semantics.  Unlike replaying that array
    through ``object.save``, this endpoint compares each canonical document,
    performs only required filesystem changes, and refreshes the MIDI map once
    after the whole collection has settled.
    """
    registration = _registration_from_params(params)
    is_song = _token(registration.name) == "song"
    if _token(registration.name) not in {"song", "setlist"}:
        raise RpcError("Collection sync is currently supported for Song and Setlist only.")
    entries = params.get("entries")
    if not isinstance(entries, list):
        raise RpcError("entries must be an array.")

    if is_song:
        _migrate_legacy_setlists_before_song_mutation(context)

    directory = context.resolve_directory(params.get("directory"), registration)
    existing_documents: dict[str, dict[str, Any]] = {}
    if directory.exists():
        for path in directory.rglob("*.json"):
            if not path.is_file():
                continue
            resolved = context.resolve_path(path, registration, action="read")
            existing_documents[str(resolved)] = _read_json(resolved)

    desired_paths: set[str] = set()
    desired_ids: set[str] = set()
    objects: list[tuple[Any, Path, dict[str, Any]]] = []
    for entry in entries:
        if not isinstance(entry, dict):
            raise RpcError("Collection entries must be objects.")
        target_source = (
            entry.get("path")
            or entry.get("relativePath")
            or entry.get("relative_path")
            or f"{_slug(entry.get('name'), registration.name.lower())}.json"
        )
        target = context.resolve_path(target_source, registration, action="write")
        target_key = str(target)
        if target_key in desired_paths:
            raise RpcError(f"{registration.name} collection contains duplicate path: {target}")
        desired_paths.add(target_key)

        source = dict(entry)
        source["path"] = target_key
        source.setdefault("type", registration.default_payload_type)
        obj = _instantiate(registration, source)
        object_id = getattr(obj, "song_id" if is_song else "setlist_id")
        existing = existing_documents.get(target_key)
        if existing is not None:
            existing_obj = _instantiate(registration, {**existing, "path": target_key})
            existing_id = getattr(existing_obj, "song_id" if is_song else "setlist_id")
            if existing_id != object_id:
                raise RpcError(f"{registration.name} path is already owned by another id: {target}")
        if object_id in desired_ids:
            raise RpcError(f"{registration.name} collection contains duplicate id: {object_id}")
        desired_ids.add(object_id)
        if not is_song and obj.song_count and (
            len(obj.song_paths) != obj.song_count or not all(_clean_text(path) for path in obj.song_paths)
        ):
            raise RpcError("Setlist cannot be saved until every song has a file reference.")
        if not is_song and isinstance(source.get("currentSetlistSongs"), list):
            resolved_entries = obj.to_library_dict()["currentSetlistSongs"]
            for requested, resolved in zip(source["currentSetlistSongs"], resolved_entries):
                if not isinstance(requested, dict):
                    raise RpcError("Setlist song entries must be objects.")
                requested_id = _clean_text(requested.get("songId", requested.get("song_id")))
                if requested_id and requested_id != resolved.get("songId"):
                    raise RpcError("Setlist song reference points to a different song id.")
        objects.append((obj, target, obj.to_dict()))

    # Resolve renames by stable Song id before writing or removing any songs.
    # Setlists must move with the song file, even when names or folders change.
    setlist_updates: list[Any] = []
    if is_song:
        destinations = {obj.song_id: str(target) for obj, target, _ in objects}
        renamed_paths: dict[str, str] = {}
        for old_path, document in existing_documents.items():
            source = {**document, "path": old_path}
            old_song = _instantiate(registration, source)
            destination = destinations.get(old_song.song_id)
            if destination and destination != old_path:
                renamed_paths[old_path] = destination
        if renamed_paths:
            setlist_registration = get_registration("Setlist")
            setlist_directory = context.resolve_directory(None, setlist_registration)
            for path in sorted(setlist_directory.rglob("*.json")):
                source = {**_read_json(path), "path": str(path.resolve())}
                setlist = _instantiate(setlist_registration, source)
                updated_paths = [renamed_paths.get(item, item) for item in setlist.song_paths]
                if updated_paths != setlist.song_paths:
                    setlist.song_paths = updated_paths
                    setlist_updates.append(setlist)

    changed_count = 0
    for obj, target, document in objects:
        existing = existing_documents.get(str(target))
        if existing is not None and _document_signature(existing) == _document_signature(document):
            continue
        saved_path = obj.save(target)
        _invalidate_prepared_object_change(
            context,
            registration,
            obj,
            [saved_path],
            reason=f"{registration.name} collection synchronised",
            retain_unchanged_song_layout=True,
        )
        changed_count += 1

    # Each document save is atomic; keep the old songs until their references
    # have been durably updated, so a failed setlist write cannot orphan them.
    for setlist in setlist_updates:
        setlist.save()

    for existing_path, existing_document in existing_documents.items():
        if existing_path in desired_paths:
            continue
        obj = _instantiate(registration, {**existing_document, "path": existing_path})
        deleted_path = Path(existing_path)
        if obj.delete(remove_empty_parents=False):
            _invalidate_prepared_object_change(
                context,
                registration,
                obj,
                [deleted_path],
                reason=f"{registration.name} collection synchronised",
            )
            changed_count += 1

    response: dict[str, Any] = {
        "type": registration.name,
        "objects": [_object_result(registration, obj)["object"] for obj, _, _ in objects],
        "changedCount": changed_count,
    }
    if changed_count:
        response["midiMap"] = _refresh_midi_map(context)
    return response


def _method_object_copy(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    registration = _registration_from_params(params)
    obj = _load_object(context, registration, params.get("path"))
    destination = params.get("destination")
    if destination not in (None, ""):
        destination = context.resolve_path(destination, registration, action="write")
    copied = obj.copy(destination)
    context._assert_safe(Path(str(copied.path)).resolve(), action="write")
    _invalidate_prepared_object_change(
        context,
        registration,
        copied,
        [copied.path],
        reason=f"{registration.name} copied",
    )
    return _object_result(registration, copied)


def _method_object_purge(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    registration = _registration_from_params(params)
    obj = _load_object(context, registration, params.get("path"))
    search_root = params.get("search_root")
    if search_root in (None, ""):
        resolved_root = context.root
    else:
        resolved_root = Path(str(search_root)).expanduser()
        resolved_root = resolved_root.resolve() if resolved_root.is_absolute() else (context.root / resolved_root).resolve()
    context._assert_safe(resolved_root, action="scan")
    result = obj.purge(resolved_root)
    updated_paths = result.get("updated_paths", []) if isinstance(result, dict) else []
    if isinstance(updated_paths, list):
        context.prepared_song_scenes.invalidate_paths(
            updated_paths,
            reason=f"{registration.name} references purged",
        )
    return _json_safe(result)


def _method_object_merge(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    include_missing = bool(params.get("include_missing", True))
    try:
        max_depth = int(params.get("max_depth", 20))
    except (TypeError, ValueError):
        max_depth = 20
    with context.object_collection_lock:
        registration, obj = _load_from_params(context, params)
        if isinstance(obj, Snapshot):
            merged = obj.merge(include_missing=include_missing, max_depth=max_depth)
            return {"type": "Snapshot", "path": obj.path, "object": merged, "merged": merged}
    merged = obj.merge(include_missing=include_missing, max_depth=max_depth)
    result = _object_result(registration, obj)
    result["merged"] = _json_safe(merged)
    return result


def _method_object_packets(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    registration, obj = _load_from_params(context, params)
    options = params.get("options", {})
    if not isinstance(options, dict):
        options = {}

    packet_values: list[bytes]
    packet_method = getattr(obj, "packets", None)
    if callable(packet_method):
        try:
            packet_values = list(packet_method(**options))
        except TypeError:
            packet_values = list(packet_method())
        except Exception as exc:
            raise RpcError(f"Packet generation failed: {exc}") from exc
    else:
        try:
            packet_values = list(obj.firmware.packets())
        except Exception as exc:
            raise RpcError(f"Packet generation failed: {exc}") from exc

    packets = [bytes(packet).hex() for packet in packet_values]
    result = _object_result(registration, obj)
    result["packets"] = packets
    result["packetCount"] = len(packets)
    return result


def _method_catalog_virtual_pedals(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    board = Pedalboard()
    return {"virtualPedals": _json_safe(board.get_virtual_pedal_library())}


def _asset_entry(
    path: Path,
    asset_dir: Path,
    kind: str,
    *,
    source: str = "file",
    loadable: bool = True,
    nam_role: str = "",
    collection: dict[str, Any] | None = None,
) -> dict[str, Any]:
    try:
        relative_path = path.resolve().relative_to(asset_dir.resolve())
    except ValueError:
        relative_path = Path(path.name)
    entry_id = f"{kind}:{relative_path.as_posix()}"
    if source not in {"file", "archive"}:
        entry_id = f"{kind}:{source}:{relative_path.as_posix()}"
    provenance = _asset_provenance(collection)
    entry = {
        "id": entry_id,
        "kind": kind,
        "name": path.stem,
        "path": str(path.resolve()),
        "relativePath": relative_path.as_posix(),
        "extension": path.suffix.lower(),
        "source": source,
        "assetSource": provenance["source"],
        "loadable": bool(loadable),
    }
    origin = provenance.get("origin")
    if origin:
        entry["importOrigin"] = origin
    if nam_role:
        entry["namRole"] = nam_role
    if collection:
        entry["collectionId"] = str(collection.get("id") or "")
        entry["collectionName"] = str(collection.get("name") or "Uncategorised")
        tone = collection.get("tone3000")
        if origin == "api" and isinstance(tone, dict) and tone.get("toneId"):
            entry["collectionId"] = f"tone3000:{tone['toneId']}"
            entry["tone3000"] = tone
        user_collections = collection.get("userCollections")
        label = user_collections.get(relative_path.as_posix()) if isinstance(user_collections, dict) else None
        if isinstance(label, str) and label:
            entry["sourceCollectionName"] = entry["collectionName"]
            entry["collectionId"] = f"user:{label}"
            entry["collectionName"] = label
        source_archive = collection.get("sourceArchive")
        if source_archive:
            entry["sourceArchive"] = str(source_archive)
    return entry


def _asset_provenance(metadata: dict[str, Any] | None) -> dict[str, str]:
    """Explicit download provenance, separate from the catalog's storage source."""
    metadata = metadata or {}
    provenance = {"source": "t3k" if metadata.get("source") == "t3k" else "other"}
    origin = metadata.get("origin")
    if isinstance(origin, str) and origin in {"plugin", "webkiosk", "usb", "api"}:
        provenance["origin"] = origin
    return provenance


def _asset_provenance_path(path: Path) -> Path:
    return path.with_name(f"{path.name}.provenance.json")


def _read_asset_provenance(path: Path) -> dict[str, Any] | None:
    try:
        document = json.loads(_asset_provenance_path(path).read_text(encoding="utf-8"))
    except FileNotFoundError:
        return None
    except (OSError, ValueError, TypeError):
        return {}
    if not isinstance(document, dict) or type(document.get("version")) is not int or document["version"] != 1:
        return {}
    return document


def _empty_asset_manifest() -> dict[str, Any]:
    return {"version": ASSET_MANIFEST_VERSION, "collections": []}


def _read_asset_manifest(asset_dir: Path) -> dict[str, Any]:
    try:
        document = json.loads((asset_dir / ASSET_MANIFEST_NAME).read_text(encoding="utf-8"))
    except (OSError, ValueError, TypeError):
        return _empty_asset_manifest()
    collections = document.get("collections") if isinstance(document, dict) else None
    return {
        "version": ASSET_MANIFEST_VERSION,
        "collections": list(collections) if isinstance(collections, list) else [],
    }


def _write_asset_manifest(asset_dir: Path, document: dict[str, Any]) -> None:
    asset_dir.mkdir(parents=True, exist_ok=True)
    path = asset_dir / ASSET_MANIFEST_NAME
    descriptor, temporary_name = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmp", dir=asset_dir)
    try:
        with os.fdopen(descriptor, "w", encoding="utf-8") as output:
            json.dump(document, output, indent=2, sort_keys=True)
            output.write("\n")
            output.flush()
            os.fsync(output.fileno())
        os.replace(temporary_name, path)
    finally:
        Path(temporary_name).unlink(missing_ok=True)


@contextmanager
def _asset_manifest_lock(asset_dir: Path):
    """Coordinate library file/manifest transactions with Launchpad's manager."""
    asset_dir.mkdir(parents=True, exist_ok=True)
    with (asset_dir / ".manifest.lock").open("a") as guard:
        fcntl.flock(guard.fileno(), fcntl.LOCK_EX)
        try:
            yield
        finally:
            fcntl.flock(guard.fileno(), fcntl.LOCK_UN)


@contextmanager
def _asset_import_locks(context: BackendContext, folder_name: str):
    """Keep staged assets/sidecars and the installed manifest in one transaction."""
    roots = {(context.root / folder_name).resolve()}
    import_dir = _amp_import_asset_dir(folder_name)
    if import_dir.is_dir():
        roots.add(import_dir)
    # Match Launchpad's global order for moves between staging and libraries.
    with ExitStack() as locks:
        for root in sorted(roots, key=str):
            locks.enter_context(_asset_manifest_lock(root))
        yield


def _manifest_assignments(asset_dir: Path) -> dict[str, dict[str, Any]]:
    assignments: dict[str, dict[str, Any]] = {}
    for collection in _read_asset_manifest(asset_dir)["collections"]:
        if not isinstance(collection, dict):
            continue
        files = collection.get("files")
        if not isinstance(files, list):
            continue
        for value in files:
            relative_path = str(value or "").strip()
            if relative_path and relative_path not in assignments:
                assignments[relative_path] = collection
    return assignments


def _ensure_asset_manifest(asset_dir: Path, kind: str, allowed_extensions: set[str]) -> dict[str, dict[str, Any]]:
    with _asset_manifest_lock(asset_dir):
        return _ensure_asset_manifest_unlocked(asset_dir, kind, allowed_extensions)


def _valid_asset_grouping(value: Any) -> bool:
    if not isinstance(value, dict) or value.get("method") != "name-v1":
        return False
    return (isinstance(value.get("tokens"), list)
            and all(isinstance(token, str) for token in value["tokens"])
            and isinstance(value.get("firstSeenAt"), (int, float))
            and isinstance(value.get("lastSeenAt"), (int, float)))


def _ensure_asset_manifest_unlocked(
    asset_dir: Path, kind: str, allowed_extensions: set[str],
    *, arrival_times: dict[str, float] | None = None,
) -> dict[str, dict[str, Any]]:
    asset_dir.mkdir(parents=True, exist_ok=True)
    document = _read_asset_manifest(asset_dir)
    existing_paths = {
        path.relative_to(asset_dir).as_posix()
        for path in asset_dir.rglob("*")
        if path.is_file()
        and path.suffix.lower() in allowed_extensions
        and not _is_amp_asset_metadata(path)
        and not any(part in IGNORED_AMP_ASSET_DIRS for part in path.relative_to(asset_dir).parts)
    }
    clean_collections: list[dict[str, Any]] = []
    tracked: set[str] = set()
    fallback_paths: dict[tuple[str, str], list[str]] = {}
    for raw_collection in document["collections"]:
        if not isinstance(raw_collection, dict):
            continue
        collection_id = str(raw_collection.get("id") or "").strip()
        name = str(raw_collection.get("name") or "").strip()
        if not collection_id or not name:
            continue
        files = []
        raw_files = raw_collection.get("files")
        if not isinstance(raw_files, list):
            continue
        for value in raw_files:
            relative_path = str(value or "").strip()
            if relative_path in existing_paths and relative_path not in tracked:
                files.append(relative_path)
                tracked.add(relative_path)
        if files and is_fallback_collection(raw_collection, kind):
            provenance = _asset_provenance(raw_collection)
            fallback_paths.setdefault((provenance["source"], provenance.get("origin", "")), []).extend(files)
        elif files:
            labels = raw_collection.get("userCollections")
            user_collections = {
                path: labels[path] for path in files
                if isinstance(labels, dict) and isinstance(labels.get(path), str) and labels[path].strip()
            }
            clean_collections.append({
                "id": collection_id,
                "name": name,
                "sourceArchive": raw_collection.get("sourceArchive") or None,
                **_asset_provenance(raw_collection),
                **({"tone3000": raw_collection["tone3000"]}
                   if isinstance(raw_collection.get("tone3000"), dict)
                   and isinstance(raw_collection["tone3000"].get("toneId"), int) else {}),
                "files": sorted(files, key=str.lower),
                **({"userCollections": user_collections} if user_collections else {}),
                **({"grouping": raw_collection["grouping"]}
                   if _valid_asset_grouping(raw_collection.get("grouping")) else {}),
            })

    untracked = sorted(existing_paths - tracked, key=str.lower)
    fallback_paths.setdefault(("other", ""), []).extend(untracked)
    for (source, origin), paths in fallback_paths.items():
        provenance = {"source": source, **({"origin": origin} if origin else {})}
        group_loose_assets(asset_dir, kind, paths, clean_collections, provenance, arrival_times)
    clean_collections.sort(key=lambda item: str(item["name"]).lower())
    normalised = {"version": ASSET_MANIFEST_VERSION, "collections": clean_collections}
    if normalised != document or not (asset_dir / ASSET_MANIFEST_NAME).exists():
        _write_asset_manifest(asset_dir, normalised)
    return _manifest_assignments(asset_dir)


def _transfer_asset_manifest_entries(
    import_dir: Path,
    asset_dir: Path,
    transfers: list[tuple[Path, Path]],
    *, arrival_times: dict[str, float] | None = None,
) -> None:
    """Transfer provenance while the caller holds staging and library locks."""
    if not transfers:
        return
    import_document = _read_asset_manifest(import_dir)
    local_document = _read_asset_manifest(asset_dir)
    import_assignments = _manifest_assignments(import_dir)
    transferred_import_paths: set[str] = set()
    transferred_sidecars: list[Path] = []
    local_by_id = {
        str(item.get("id")): item
        for item in local_document["collections"]
        if isinstance(item, dict) and item.get("id")
    }
    for source, destination in transfers:
        try:
            source_relative = source.resolve().relative_to(import_dir.resolve()).as_posix()
            destination_relative = destination.resolve().relative_to(asset_dir.resolve()).as_posix()
        except ValueError:
            continue
        transferred_import_paths.add(source_relative)
        source_collection = import_assignments.get(source_relative)
        sidecar = _read_asset_provenance(source)
        if _asset_provenance_path(source).exists():
            transferred_sidecars.append(_asset_provenance_path(source))
        if sidecar is not None:
            provenance = _asset_provenance(sidecar)
            source_collection = {
                **(source_collection or {}),
                **provenance,
            }
            # A sidecar with no origin must not inherit a different producer.
            if "origin" not in provenance:
                source_collection.pop("origin", None)
            for sidecar_key, collection_key in (
                ("collectionId", "id"), ("collectionName", "name"), ("sourceArchive", "sourceArchive"),
            ):
                if isinstance(sidecar.get(sidecar_key), str) and sidecar[sidecar_key].strip():
                    source_collection[collection_key] = sidecar[sidecar_key].strip()
            kind = asset_dir.name.lower()
            source_collection.setdefault("id", f"imports:{kind}:{provenance['source']}:{provenance.get('origin', 'unknown')}")
            source_collection.setdefault("name", (
                "TONE3000 Downloads" if provenance["source"] == "t3k"
                else f"Imported {asset_dir.name}s"
            ))
        if not source_collection:
            continue
        collection_id = str(source_collection.get("id") or "").strip()
        if not collection_id:
            continue
        local_collection = local_by_id.get(collection_id)
        provenance = _asset_provenance(source_collection)
        if local_collection is not None and _asset_provenance(local_collection) != provenance:
            # Reused archive ids must never rebrand an older or unrelated file.
            collection_id += f":{provenance['source']}:{provenance.get('origin', 'unknown')}"
            local_collection = local_by_id.get(collection_id)
        if local_collection is None:
            local_collection = {
                "id": collection_id,
                "name": str(source_collection.get("name") or "Imported Files"),
                "sourceArchive": source_collection.get("sourceArchive") or None,
                **provenance,
                "files": [],
            }
            local_document["collections"].append(local_collection)
            local_by_id[collection_id] = local_collection
        files = local_collection.setdefault("files", [])
        if isinstance(files, list) and destination_relative not in files:
            files.append(destination_relative)

    for collection in import_document["collections"]:
        if not isinstance(collection, dict) or not isinstance(collection.get("files"), list):
            continue
        collection["files"] = [
            value for value in collection["files"]
            if str(value or "") not in transferred_import_paths
        ]
    import_document["collections"] = [
        collection for collection in import_document["collections"]
        if isinstance(collection, dict) and collection.get("files")
    ]
    _write_asset_manifest(asset_dir, local_document)
    # Infer while source arrival times are still available. Copying every file
    # at Houston startup must not make old, unrelated imports look co-created.
    _ensure_asset_manifest_unlocked(
        asset_dir, asset_dir.name.lower(),
        NAM_ASSET_EXTENSIONS if asset_dir.name == "NAM" else IR_ASSET_EXTENSIONS,
        arrival_times=arrival_times,
    )
    _write_asset_manifest(import_dir, import_document)
    for sidecar_path in transferred_sidecars:
        sidecar_path.unlink(missing_ok=True)


def _rename_asset_manifest_entry(asset_dir: Path, old_path: Path, new_path: Path) -> None:
    try:
        old_relative = old_path.resolve().relative_to(asset_dir.resolve()).as_posix()
        new_relative = new_path.resolve().relative_to(asset_dir.resolve()).as_posix()
    except ValueError:
        return
    document = _read_asset_manifest(asset_dir)
    changed = False
    for collection in document["collections"]:
        if not isinstance(collection, dict) or not isinstance(collection.get("files"), list):
            continue
        next_files = [new_relative if str(value) == old_relative else value for value in collection["files"]]
        if next_files != collection["files"]:
            collection["files"] = next_files
            labels = collection.get("userCollections")
            if isinstance(labels, dict) and old_relative in labels:
                labels[new_relative] = labels.pop(old_relative)
            changed = True
    if changed:
        _write_asset_manifest(asset_dir, document)


def _rename_amp_asset(context: BackendContext, kind: str, raw_path: Any, raw_name: Any) -> dict[str, Any]:
    folder_name = {"nam": "NAM", "ir": "IR"}.get(str(kind or "").strip().lower())
    if folder_name is None:
        raise RpcError("kind must be one of: nam, ir.")
    with _asset_manifest_lock(context.root / folder_name):
        return _rename_amp_asset_unlocked(context, kind, raw_path, raw_name)


def _rename_amp_asset_unlocked(context: BackendContext, kind: str, raw_path: Any, raw_name: Any) -> dict[str, Any]:
    normalised_kind = str(kind or "").strip().lower()
    if normalised_kind == "nam":
        folder_name = "NAM"
        allowed_extensions = NAM_ASSET_EXTENSIONS
    elif normalised_kind == "ir":
        folder_name = "IR"
        allowed_extensions = IR_ASSET_EXTENSIONS
    else:
        raise RpcError("kind must be one of: nam, ir.")

    asset_dir = (context.root / folder_name).resolve()
    source_path = Path(str(raw_path or "")).expanduser()
    if not source_path.is_absolute():
        source_path = (asset_dir / source_path).resolve()
    else:
        source_path = source_path.resolve()

    try:
        relative_path = source_path.relative_to(asset_dir)
    except ValueError as exc:
        raise RpcError("Only local data/NAM and data/IR assets can be renamed.") from exc
    if not source_path.exists() or not source_path.is_file():
        raise RpcError("Asset file does not exist.")
    if source_path.suffix.lower() not in allowed_extensions:
        raise RpcError("Asset file type is not renameable.")

    requested_name = str(raw_name or "").strip()
    if not requested_name:
        raise RpcError("name is required.")
    if "/" in requested_name or "\\" in requested_name:
        raise RpcError("name must not contain path separators.")

    requested_path = Path(requested_name)
    requested_suffix = requested_path.suffix.lower()
    if requested_suffix and requested_suffix not in allowed_extensions:
        raise RpcError(f"Unsupported {normalised_kind.upper()} file extension: {requested_suffix}")
    target_suffix = requested_suffix or source_path.suffix
    target_stem = requested_path.stem if requested_suffix else requested_name
    target_stem = target_stem.strip()
    if not target_stem:
        raise RpcError("name must include a file stem.")

    target_path = (source_path.parent / f"{target_stem}{target_suffix}").resolve()
    try:
        target_path.relative_to(asset_dir)
    except ValueError as exc:
        raise RpcError("Renamed asset must remain inside the local asset directory.") from exc
    if target_path.exists() and target_path != source_path:
        raise RpcError("An asset with that name already exists.")

    _ensure_asset_manifest_unlocked(asset_dir, normalised_kind, allowed_extensions)
    if target_path != source_path:
        source_path.rename(target_path)
        _rename_asset_manifest_entry(asset_dir, source_path, target_path)
    collection = _manifest_assignments(asset_dir).get(target_path.relative_to(asset_dir).as_posix())
    return _asset_entry(target_path, asset_dir, normalised_kind, source="file", loadable=True, collection=collection)


def _guitarix_ir_asset_dirs() -> list[Path]:
    raw_override = os.environ.get("HOUSTON_GUITARIX_IR_DIRS", "").strip()
    candidates: list[Path] = []
    if raw_override:
        candidates.extend(Path(item).expanduser() for item in raw_override.split(os.pathsep) if item.strip())
    candidates.extend(GUITARIX_IR_ASSET_DIR_CANDIDATES)

    output: list[Path] = []
    seen: set[Path] = set()
    for candidate in candidates:
        resolved = candidate.expanduser().resolve()
        if resolved in seen or not resolved.exists() or not resolved.is_dir():
            continue
        seen.add(resolved)
        output.append(resolved)
    return output


def _amp_import_asset_dir(folder_name: str) -> Path:
    raw_imports_dir = os.environ.get("HOUSTON_AMP_IMPORTS_DIR", "").strip()
    if not raw_imports_dir:
        raw_imports_dir = os.environ.get("LAUNCHPAD_USER_IMPORTS_DIR", "").strip()
    if raw_imports_dir:
        imports_dir = Path(raw_imports_dir).expanduser()
    else:
        raw_user_files_root = (
            os.environ.get("LAUNCHPAD_USER_FILES_ROOT", "").strip()
            or os.environ.get("ARTEMIS_USER_FILES_ROOT", "").strip()
        )
        user_files_root = Path(raw_user_files_root).expanduser() if raw_user_files_root else DEFAULT_ARTEMIS_USER_FILES_ROOT
        imports_dir = user_files_root / "Imports"
    return (imports_dir / folder_name).resolve()


def _unique_amp_asset_path(path: Path) -> Path:
    if not path.exists():
        return path
    for index in range(1, 1000):
        candidate = path.with_name(f"{path.stem} ({index}){path.suffix}")
        if not candidate.exists():
            return candidate
    raise OSError(f"Could not find an available filename for {path.name}")


def _is_amp_asset_metadata(path: Path) -> bool:
    return path.name == ".DS_Store" or path.name.startswith("._") or "__MACOSX" in path.parts


def _nam_destination_for_gear_type(raw_value: bytes) -> str:
    token = raw_value.decode("utf-8", errors="ignore").strip().lower().replace("-", "_").replace(" ", "_")
    if token == "pedal" or token.startswith("pedal_"):
        return "pedals"
    if token.startswith("amp") or token in {"amplifier", "combo", "preamp", "pre_amp"}:
        return "amps"
    return ""


def _nam_metadata_destinations(path: Path) -> tuple[set[str], set[str]]:
    """Read bounded NAM header/tail metadata and return destinations and raw gear types."""
    try:
        stat_result = path.stat()
        file_size = stat_result.st_size
        cache_key = str(path.resolve())
        cached = _NAM_IMPORT_METADATA_CACHE.get(cache_key)
        if cached is not None and cached[0] == stat_result.st_mtime_ns and cached[1] == file_size:
            return set(cached[2]), set(cached[3])
        with path.open("rb") as stream:
            header = stream.read(NAM_IMPORT_METADATA_SCAN_BYTES)
            tail = b""
            if file_size > len(header):
                stream.seek(max(len(header), file_size - NAM_IMPORT_METADATA_SCAN_BYTES))
                tail = stream.read(NAM_IMPORT_METADATA_SCAN_BYTES)
    except OSError:
        return set(), set()

    gear_types: set[str] = set()
    destinations: set[str] = set()
    for match in NAM_GEAR_TYPE_PATTERN.finditer(header + tail):
        raw_gear_type = match.group(1)
        gear_type = raw_gear_type.decode("utf-8", errors="replace").strip().lower()
        if gear_type:
            gear_types.add(gear_type)
        destination = _nam_destination_for_gear_type(raw_gear_type)
        if destination:
            destinations.add(destination)
    _NAM_IMPORT_METADATA_CACHE[cache_key] = (
        stat_result.st_mtime_ns,
        file_size,
        frozenset(destinations),
        frozenset(gear_types),
    )
    while len(_NAM_IMPORT_METADATA_CACHE) > NAM_IMPORT_METADATA_CACHE_SIZE:
        _NAM_IMPORT_METADATA_CACHE.pop(next(iter(_NAM_IMPORT_METADATA_CACHE)))
    return destinations, gear_types


def _pending_nam_import_records() -> list[tuple[dict[str, Any], Path, list[Path]]]:
    import_dir = _amp_import_asset_dir("NAM")
    if not import_dir.is_dir():
        return []

    records: list[tuple[dict[str, Any], Path, list[Path]]] = []
    for pack_path in sorted(import_dir.iterdir(), key=lambda path: path.name.lower()):
        if pack_path.name.startswith(".") or pack_path.is_symlink():
            continue
        if pack_path.is_file():
            if _is_amp_asset_metadata(pack_path):
                pack_path.unlink(missing_ok=True)
                continue
            sources = [pack_path] if pack_path.suffix.lower() in NAM_ASSET_EXTENSIONS else []
        elif pack_path.is_dir():
            sources = []
            for source in sorted(pack_path.rglob("*")):
                if any(part.startswith(".") and not part.startswith("._")
                       for part in source.relative_to(pack_path).parts):
                    continue
                if source.is_file() and _is_amp_asset_metadata(source):
                    source.unlink(missing_ok=True)
                    continue
                if source.is_symlink() or not source.is_file() or source.suffix.lower() not in NAM_ASSET_EXTENSIONS:
                    continue
                sources.append(source)
        else:
            sources = []
        if not sources:
            continue

        destinations: set[str] = set()
        gear_types: set[str] = set()
        unknown_files = 0
        files: list[dict[str, Any]] = []
        for source in sources:
            source_destinations, source_gear_types = _nam_metadata_destinations(source)
            destinations.update(source_destinations)
            gear_types.update(source_gear_types)
            if len(source_destinations) != 1:
                unknown_files += 1
            try:
                relative_path = source.relative_to(pack_path if pack_path.is_dir() else pack_path.parent)
            except ValueError:
                relative_path = Path(source.name)
            files.append({
                "name": source.stem,
                "relativePath": relative_path.as_posix(),
                "sizeBytes": max(0, int(source.stat().st_size)),
            })

        detected_destination = next(iter(destinations)) if len(destinations) == 1 and unknown_files == 0 else ""
        classification = (
            "metadata"
            if detected_destination
            else "mixed" if len(destinations) > 1
            else "partial" if destinations
            else "unknown"
        )
        records.append(({
            "id": pack_path.name,
            "name": pack_path.stem if pack_path.is_file() else pack_path.name,
            "fileCount": len(sources),
            "files": files,
            "gearTypes": sorted(gear_types),
            "detectedDestination": detected_destination,
            "classification": classification,
        }, pack_path, sources))
    return records


def _commit_nam_import_record(
    context: BackendContext,
    record: tuple[dict[str, Any], Path, list[Path]],
    destination: str,
) -> list[dict[str, Any]]:
    with _asset_import_locks(context, "NAM"):
        return _commit_nam_import_record_unlocked(context, record, destination)


def _commit_nam_import_record_unlocked(
    context: BackendContext,
    record: tuple[dict[str, Any], Path, list[Path]],
    destination: str,
) -> list[dict[str, Any]]:
    folder_name = NAM_LIBRARY_FOLDER_BY_DESTINATION[destination]
    nam_root = (context.root / "NAM").resolve()
    destination_dir = (nam_root / folder_name).resolve()
    destination_dir.mkdir(parents=True, exist_ok=True)
    _public, pack_path, sources = record
    installed: list[Path] = []
    transfers: list[tuple[Path, Path]] = []
    arrival_times: dict[str, float] = {}
    temporary_paths: list[Path] = []
    try:
        for source in sources:
            target = _unique_amp_asset_path(destination_dir / source.name)
            source_stat = source.stat()
            arrival_times[target.relative_to(nam_root).as_posix()] = getattr(source_stat, "st_birthtime", source_stat.st_ctime)
            descriptor, temporary_name = tempfile.mkstemp(
                prefix=f".{target.name}.",
                suffix=".importing",
                dir=destination_dir,
            )
            temporary = Path(temporary_name)
            temporary_paths.append(temporary)
            with os.fdopen(descriptor, "wb") as output, source.open("rb") as input_file:
                shutil.copyfileobj(input_file, output, length=1024 * 1024)
                output.flush()
                os.fsync(output.fileno())
            os.replace(temporary, target)
            temporary_paths.remove(temporary)
            installed.append(target)
            transfers.append((source, target))
    except OSError:
        for temporary in temporary_paths:
            temporary.unlink(missing_ok=True)
        for target in installed:
            target.unlink(missing_ok=True)
        raise

    for source in sources:
        source.unlink(missing_ok=True)
    try:
        _transfer_asset_manifest_entries(_amp_import_asset_dir("NAM"), nam_root, transfers, arrival_times=arrival_times)
    except OSError:
        # The catalog backfill below still keeps every installed file reachable
        # if removable storage disappears while provenance is being committed.
        pass
    if pack_path.is_dir():
        for directory in sorted((path for path in pack_path.rglob("*") if path.is_dir()), reverse=True):
            try:
                directory.rmdir()
            except OSError:
                continue
        try:
            pack_path.rmdir()
        except OSError:
            pass
    assignments = _ensure_asset_manifest_unlocked(nam_root, "nam", NAM_ASSET_EXTENSIONS)
    return [
        _asset_entry(path, nam_root, "nam", source="file", loadable=True, nam_role=destination,
                     collection=assignments.get(path.relative_to(nam_root).as_posix()))
        for path in installed
    ]


def _process_detected_nam_imports(context: BackendContext) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    imported: list[dict[str, Any]] = []
    for record in _pending_nam_import_records():
        detected_destination = str(record[0].get("detectedDestination") or "")
        if detected_destination not in NAM_LIBRARY_FOLDER_BY_DESTINATION:
            continue
        try:
            imported.extend(_commit_nam_import_record(context, record, detected_destination))
        except OSError:
            continue
    pending = [record[0] for record in _pending_nam_import_records()]
    return imported, pending


def _import_amp_assets(context: BackendContext, folder_name: str, allowed_extensions: set[str]) -> Path:
    import_dir = _amp_import_asset_dir(folder_name)
    if not import_dir.is_dir():
        return import_dir
    with _asset_import_locks(context, folder_name):
        return _import_amp_assets_unlocked(context, folder_name, allowed_extensions)


def _import_amp_assets_unlocked(context: BackendContext, folder_name: str, allowed_extensions: set[str]) -> Path:
    import_dir = _amp_import_asset_dir(folder_name)
    if not import_dir.is_dir():
        return import_dir

    asset_dir = (context.root / folder_name).resolve()
    asset_dir.mkdir(parents=True, exist_ok=True)
    transfers: list[tuple[Path, Path]] = []
    arrival_times: dict[str, float] = {}
    for source_path in sorted(import_dir.rglob("*")):
        if any(part.startswith(".") and not part.startswith("._")
               for part in source_path.relative_to(import_dir).parts):
            continue
        if source_path.is_file() and _is_amp_asset_metadata(source_path):
            source_path.unlink(missing_ok=True)
            continue
        if source_path.is_symlink() or not source_path.is_file() or source_path.suffix.lower() not in allowed_extensions:
            continue

        destination: Path | None = None
        descriptor = -1
        temporary_path: Path | None = None
        destination_installed = False
        try:
            destination = _unique_amp_asset_path(asset_dir / source_path.name)
            source_stat = source_path.stat()
            arrival_times[destination.relative_to(asset_dir).as_posix()] = getattr(source_stat, "st_birthtime", source_stat.st_ctime)
            descriptor, temporary_name = tempfile.mkstemp(
                prefix=f".{destination.name}.",
                suffix=".importing",
                dir=asset_dir,
            )
            temporary_path = Path(temporary_name)
            with os.fdopen(descriptor, "wb") as output, source_path.open("rb") as source:
                descriptor = -1
                shutil.copyfileobj(source, output, length=1024 * 1024)
                output.flush()
                os.fsync(output.fileno())
            os.replace(temporary_path, destination)
            temporary_path = None
            destination_installed = True
            source_path.unlink()
            transfers.append((source_path, destination))
        except OSError:
            if descriptor >= 0:
                os.close(descriptor)
            if temporary_path is not None:
                temporary_path.unlink(missing_ok=True)
            if destination_installed and destination is not None:
                destination.unlink(missing_ok=True)

    try:
        _transfer_asset_manifest_entries(import_dir, asset_dir, transfers, arrival_times=arrival_times)
    except OSError:
        pass

    for directory in sorted((path for path in import_dir.rglob("*") if path.is_dir()), reverse=True):
        try:
            directory.rmdir()
        except OSError:
            continue
    return import_dir


def _list_amp_assets(
    context: BackendContext,
    folder_name: str,
    kind: str,
    allowed_extensions: set[str],
    *,
    extra_readonly_dirs: list[Path] | None = None,
    recursive: bool = False,
) -> list[dict[str, Any]]:
    """List local assets plus supported files from read-only external libraries."""
    asset_dir = (context.root / folder_name).resolve()
    asset_dir.mkdir(parents=True, exist_ok=True)
    manifest_assignments = _ensure_asset_manifest(asset_dir, kind, allowed_extensions)

    entries: list[dict[str, Any]] = []
    seen: set[Path] = set()
    local_paths = asset_dir.rglob("*") if recursive else asset_dir.iterdir()
    for path in sorted(local_paths):
        try:
            relative_parts = path.relative_to(asset_dir).parts
        except ValueError:
            relative_parts = ()
        if any(part in IGNORED_AMP_ASSET_DIRS for part in relative_parts):
            continue
        if path.is_file() and _is_amp_asset_metadata(path):
            path.unlink(missing_ok=True)
            continue
        if not path.is_file():
            continue
        resolved = path.resolve()
        if resolved in seen:
            continue
        seen.add(resolved)
        suffix = path.suffix.lower()
        if suffix in allowed_extensions:
            relative_path = path.relative_to(asset_dir).as_posix()
            entries.append(_asset_entry(
                path,
                asset_dir,
                kind,
                source="file",
                loadable=True,
                collection=manifest_assignments.get(relative_path),
            ))

    for readonly_dir in extra_readonly_dirs or []:
        for path in sorted(readonly_dir.rglob("*")):
            if not path.is_file() or path.suffix.lower() not in allowed_extensions:
                continue
            resolved = path.resolve()
            if resolved in seen:
                continue
            seen.add(resolved)
            entries.append(_asset_entry(
                path,
                readonly_dir,
                kind,
                source="guitarix",
                loadable=True,
                collection={
                    "id": f"guitarix:{readonly_dir.as_posix()}",
                    "name": "Guitarix Library",
                    "sourceArchive": None,
                },
            ))
    entries.sort(key=lambda item: (not bool(item.get("loadable")), str(item.get("name", "")).lower(), str(item.get("relativePath", "")).lower()))
    return entries


def _method_catalog_amp_assets(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    with _AMP_ASSET_IMPORT_LOCK:
        ir_import_dir = _import_amp_assets(context, "IR", IR_ASSET_EXTENSIONS)
        _auto_imported, pending_nam_imports = _process_detected_nam_imports(context)
    nam_import_dir = _amp_import_asset_dir("NAM")
    nam_root = (context.root / "NAM").resolve()
    (nam_root / "Amps").mkdir(parents=True, exist_ok=True)
    (nam_root / "Pedals").mkdir(parents=True, exist_ok=True)
    nam_files = _list_amp_assets(context, "NAM", "nam", NAM_ASSET_EXTENSIONS, recursive=True)
    amp_nam_files: list[dict[str, Any]] = []
    pedal_nam_files: list[dict[str, Any]] = []
    unassigned_nam_files: list[dict[str, Any]] = []
    for entry in nam_files:
        relative_parts = Path(str(entry.get("relativePath") or "")).parts
        top_folder = relative_parts[0].lower() if len(relative_parts) > 1 else ""
        if top_folder == "amps":
            entry["namRole"] = "amps"
            amp_nam_files.append(entry)
        elif top_folder == "pedals":
            entry["namRole"] = "pedals"
            pedal_nam_files.append(entry)
        else:
            detected_destinations, _gear_types = _nam_metadata_destinations(Path(str(entry.get("path") or "")))
            if detected_destinations == {"amps"}:
                entry["namRole"] = "amps"
                amp_nam_files.append(entry)
            elif detected_destinations == {"pedals"}:
                entry["namRole"] = "pedals"
                pedal_nam_files.append(entry)
            else:
                entry["namRole"] = "unassigned"
                unassigned_nam_files.append(entry)
                # Unknown flat libraries predate role folders. Keep those files
                # in both selectors so existing presets remain backwards compatible.
                amp_nam_files.append(entry)
                pedal_nam_files.append(entry)
    for entry in (nam_files if nam_profile.MODE == "lite" else pedal_nam_files):
        entry["liteCompatible"] = nam_profile.has_lite(entry["path"])
    guitarix_ir_dirs = _guitarix_ir_asset_dirs()
    ir_files = _list_amp_assets(
        context,
        "IR",
        "ir",
        IR_ASSET_EXTENSIONS,
        extra_readonly_dirs=guitarix_ir_dirs,
    )
    culled_nam_paths: list[str] = []
    with context.runtime_services_lock:
        runtime_configs = list(context.runtime_virtual_configs.values())
    for config in runtime_configs:
        invalidator = getattr(config, "invalidate_missing_nam_assets", None)
        if not callable(invalidator):
            continue
        try:
            culled_nam_paths.extend(str(path) for path in invalidator())
        except Exception:
            continue
    return {
        "namMode": nam_profile.MODE,
        "namFiles": _json_safe(nam_files),
        "ampNamFiles": _json_safe(amp_nam_files),
        "pedalNamFiles": _json_safe(pedal_nam_files),
        "unassignedNamFiles": _json_safe(unassigned_nam_files),
        "irFiles": _json_safe(ir_files),
        "pendingNamImports": _json_safe(pending_nam_imports),
        "culledNamPaths": sorted(set(culled_nam_paths)),
        "directories": {
            "nam": str((context.root / "NAM").resolve()),
            "namAmps": str((context.root / "NAM" / "Amps").resolve()),
            "namPedals": str((context.root / "NAM" / "Pedals").resolve()),
            "ir": str((context.root / "IR").resolve()),
            "namImports": str(nam_import_dir),
            "irImports": str(ir_import_dir),
            "irSources": [str(path) for path in guitarix_ir_dirs],
        },
    }


def _method_catalog_nam_imports(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    with _AMP_ASSET_IMPORT_LOCK:
        _import_amp_assets(context, "IR", IR_ASSET_EXTENSIONS)
        imported, pending = _process_detected_nam_imports(context)
    return {
        "importedAssets": _json_safe(imported),
        "pendingNamImports": _json_safe(pending),
    }


def _method_catalog_nam_import_commit(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    import_id = str(params.get("importId", params.get("import_id", ""))).strip()
    if not import_id:
        raise RpcError("importId is required.")
    raw_destination = str(params.get("destination", "")).strip().lower()
    destination = {
        "amp": "amps",
        "amps": "amps",
        "pedal": "pedals",
        "pedals": "pedals",
    }.get(raw_destination, "")
    if not destination:
        raise RpcError("destination must be one of: amps, pedals.")

    with _AMP_ASSET_IMPORT_LOCK:
        record = next((item for item in _pending_nam_import_records() if item[0]["id"] == import_id), None)
        if record is None:
            raise RpcError("NAM import pack no longer exists.")
        try:
            imported = _commit_nam_import_record(context, record, destination)
        except OSError as exc:
            raise RpcError(f"Could not import NAM pack: {exc}") from exc
        auto_imported, pending = _process_detected_nam_imports(context)
    return {
        "destination": destination,
        "importedAssets": _json_safe([*imported, *auto_imported]),
        "pendingNamImports": _json_safe(pending),
    }


def _method_catalog_tone_collection(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    """Assign a display collection without moving the files referenced by presets."""
    kind = params.get("kind")
    if kind not in ("nam", "ir"):
        raise RpcError("Choose NAMs or IRs to organise.")
    paths = params.get("relativePaths")
    if not isinstance(paths, list) or not paths or not all(isinstance(path, str) and path for path in paths):
        raise RpcError("Select at least one file.")
    label = params.get("collectionName", "")
    if label is not None:
        if not isinstance(label, str) or not label.strip() or len(label.strip()) > 64:
            raise RpcError("Enter a collection name of up to 64 characters.")
        label = label.strip()
    asset_dir = (context.root / kind.upper()).resolve()
    allowed_extensions = NAM_ASSET_EXTENSIONS if kind == "nam" else IR_ASSET_EXTENSIONS
    remaining = set(paths)
    updated = []
    with _asset_manifest_lock(asset_dir):
        document = _read_asset_manifest(asset_dir)
        for collection in document["collections"]:
            if not isinstance(collection, dict) or collection.get("source") != "t3k":
                continue
            files = collection.get("files")
            if not isinstance(files, list):
                continue
            selected = remaining.intersection(path for path in files if isinstance(path, str))
            for relative in sorted(selected):
                path = (asset_dir / relative).resolve()
                if (not path.is_relative_to(asset_dir) or path.relative_to(asset_dir).as_posix() != relative
                        or path.suffix.lower() not in allowed_extensions or not path.is_file()):
                    raise RpcError("A selected file is no longer in this library. Refresh and try again.")
                labels = collection.setdefault("userCollections", {})
                if label is None:
                    labels.pop(relative, None)
                    if not labels:
                        collection.pop("userCollections")
                else:
                    labels[relative] = label
                updated.append(_asset_entry(path, asset_dir, kind, collection=collection))
            remaining.difference_update(selected)
        if remaining:
            raise RpcError("A selected file is no longer in this library. Refresh and try again.")
        _write_asset_manifest(asset_dir, document)
    return {"updatedAssets": updated}


def _method_catalog_amp_asset_rename(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    asset = _rename_amp_asset(
        context,
        str(params.get("kind", "")),
        params.get("path", params.get("assetPath", params.get("asset_path", ""))),
        params.get("name", params.get("newName", params.get("new_name", ""))),
    )
    # Asset paths are embedded below several amp/pedal metadata shapes rather
    # than represented as model dependencies. Conservatively rebuild the
    # current song bank after a successful rename so a prepared scene cannot
    # select a path which no longer exists.
    context.prepared_song_scenes.clear(reason="Amp asset renamed")
    return {"asset": _json_safe(asset)}


def _installed_tone_model(asset_dir: Path, identity: str) -> dict[str, Any] | None:
    kind = asset_dir.name.lower()
    for record in _read_asset_manifest(asset_dir)["collections"]:
        if not isinstance(record, dict) or record.get("id") != identity or record.get("origin") != "api":
            continue
        files = record.get("files")
        if not isinstance(files, list):
            continue
        for relative in files:
            if not isinstance(relative, str):
                continue
            path = (asset_dir / relative).resolve()
            extensions = NAM_ASSET_EXTENSIONS if kind == "nam" else IR_ASSET_EXTENSIONS
            if path.is_relative_to(asset_dir) and path.suffix.lower() in extensions and path.is_file():
                role = path.relative_to(asset_dir).parts[0].lower() if kind == "nam" else ""
                return _asset_entry(path, asset_dir, kind, nam_role=role, collection=record)
    return None


def _download_tone_model(context: BackendContext, client: Tone3000Client, params: dict) -> dict:
    tone_id = positive_int(params.get("toneId"), "tone ID")
    model_id = positive_int(params.get("modelId"), "model ID")
    identity = f"tone3000:{tone_id}:{model_id}"
    with client.download_lock:
        # The saved copy remains available offline and after a library rename.
        for folder in ("NAM", "IR"):
            asset_dir = context.root / folder
            if not asset_dir.resolve().is_relative_to(context.root):
                raise RpcError("The download directory must be inside the Houston library.")
            with _asset_manifest_lock(asset_dir):
                installed = _installed_tone_model(asset_dir, identity)
            if installed:
                return {"asset": installed, "newlyInstalled": False}

        tone, model = client.download_info(tone_id, model_id)
        kind = tone["kind"]
        asset_dir = context.root / kind.upper()
        role = ("pedals" if tone["gear"] == "pedal" else "amps") if kind == "nam" else ""
        destination = asset_dir / NAM_LIBRARY_FOLDER_BY_DESTINATION[role] if role else asset_dir
        if not destination.resolve().is_relative_to(context.root):
            raise RpcError("The download directory must be inside the Houston library.")
        destination.mkdir(parents=True, exist_ok=True)
        # Network and file validation stay outside the shared manifest lock.
        fd, temporary_name = tempfile.mkstemp(dir=destination, suffix=".downloading")
        staged = Path(temporary_name)
        try:
            with os.fdopen(fd, "wb") as output:
                client.write_model(model, kind, output)
                output.flush()
                os.fsync(output.fileno())
            suffix = model_extension(staged, kind)
            label = re.sub(r"[/\\\x00-\x1f]+", " ", str(model.get("name") or "Model")).strip(" .")
            if Path(label).suffix.lower() in NAM_ASSET_EXTENSIONS | IR_ASSET_EXTENSIONS:
                label = Path(label).stem
            label = label.encode("utf-8")[:160].decode("utf-8", errors="ignore").strip() or f"Model {model_id}"
            with _asset_manifest_lock(asset_dir):
                installed = _installed_tone_model(asset_dir, identity)
                if installed:
                    return {"asset": installed, "newlyInstalled": False}
                path = _unique_amp_asset_path(destination / (label + suffix))
                relative = path.relative_to(asset_dir).as_posix()
                record = {
                    "id": identity, "name": tone["title"], "files": [relative],
                    "source": "t3k", "origin": "api", "sourceArchive": None,
                    "tone3000": {
                        "toneId": tone_id, "modelId": model_id,
                        **{key: tone[key] for key in ("title", "gear", "url", "image", "creator", "license")},
                    },
                }
                document = _read_asset_manifest(asset_dir)
                # Replace a stale record if a model was manually removed.
                collections = [
                    item for item in document["collections"]
                    if not (isinstance(item, dict) and item.get("id") == identity)
                ] + [record]
                # Publish provenance first under the lock. Even after an abrupt
                # restart, a visible asset always has its identity for retry.
                _write_asset_manifest(asset_dir, {**document, "collections": collections})
                try:
                    os.replace(staged, path)
                except OSError:
                    _write_asset_manifest(asset_dir, document)
                    raise
                asset = _asset_entry(path, asset_dir, kind, nam_role=role, collection=record)
                return {"asset": asset, "newlyInstalled": True}
        finally:
            staged.unlink(missing_ok=True)


def _tone3000_rpc(operation: str):
    def handle(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
        with context.runtime_services_lock:
            client = context.runtime_services.get("tone3000")
            if client is None:
                client = context.runtime_services["tone3000"] = Tone3000Client()
        try:
            if operation == "download":
                return _download_tone_model(context, client, params)
            return getattr(client, operation)(params)
        except (ToneError, OSError) as exc:
            raise RpcError(str(exc)) from exc
    return handle


def _capture_rpc(operation: str):
    def handle(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
        def record(loops, source, output, **options):
            from .capture_audio import compare_capture, preview_chain, record_capture
            model_path = options.pop("model_path", None)
            if model_path:
                if nam_profile.MODE == "lite" and not nam_profile.has_lite(model_path):
                    raise ToneError("This capture has no Lite variant. Choose Single NAM mode to compare it.")
                _, config = _runtime_config_for_stack(context, "primary")
                context.prepared_song_scenes.mark_runtime_dirty(resident_pool_dirty=True)
                return compare_capture(context, loops, (config, model_path), **options)
            if "input_channel" in options:
                return preview_chain(context, loops, **options)
            return record_capture(context, loops, source, output, **options)

        try:
            with context.runtime_services_lock:
                service = context.runtime_services.get("capture")
                if service is None:
                    client = context.runtime_services.get("tone3000")
                    if client is None:
                        client = context.runtime_services["tone3000"] = Tone3000Client()
                    service = CaptureService(client, record, lambda ids: _download_tone_model(context, client, ids))
                    context.runtime_services["capture"] = service
            return getattr(service, operation)(params)
        except (ToneError, OSError) as exc:
            raise RpcError(str(exc)) from exc
    return handle


def _normalise_stack_id(raw_value: Any) -> str:
    token = _token(raw_value or "primary")
    aliases = {
        "": "primary",
        "primary": "primary",
        "loop1": "primary",
        "vl1": "primary",
        "virtual1": "primary",
        "virtualloop1": "primary",
        "virtual_loop_1": "primary",
        "1": "primary",
        "secondary": "secondary",
        "loop2": "secondary",
        "vl2": "secondary",
        "virtual2": "secondary",
        "virtualloop2": "secondary",
        "virtual_loop_2": "secondary",
        "2": "secondary",
    }
    canonical = aliases.get(token)
    if canonical is None:
        raise RpcError("stackId must identify primary/VL1 or secondary/VL2.")
    return canonical


def _guitarix_port_for_stack(stack_id: str) -> int:
    if _normalise_stack_id(stack_id) == "secondary":
        return _env_int("HOUSTON_GUITARIX_PORT_B", 7001)
    return _env_int("HOUSTON_GUITARIX_PORT_A", _env_int("HOUSTON_GUITARIX_RPC_PORT", 7000))


def _runtime_config_for_stack(context: BackendContext, stack_id: Any) -> tuple[str, VirtualConfig]:
    canonical_stack_id = _normalise_stack_id(stack_id)
    port = _guitarix_port_for_stack(canonical_stack_id)
    sock = shared_socket_for_port(port, start_if_missing=False)
    config = runtime_virtual_config_for_stack(context, canonical_stack_id, sock)
    return canonical_stack_id, config


def _runtime_virtual_config_getter(context: BackendContext):
    def getter(stack_id: str) -> VirtualConfig:
        return _runtime_config_for_stack(context, stack_id)[1]

    return getter


def _existing_runtime_virtual_config_getter(context: BackendContext):
    """Look up cached stack state without creating or attaching runtime objects."""
    def getter(stack_id: str) -> VirtualConfig:
        canonical_stack_id = _normalise_stack_id(stack_id)
        with context.runtime_services_lock:
            config = context.runtime_virtual_configs.get(canonical_stack_id)
        if config is None:
            raise RuntimeError(f"Runtime virtual stack is not initialised: {canonical_stack_id}")
        return config

    return getter


def _control_status_publisher(context: BackendContext) -> BoundedEventPublisher:
    service_key = "control-status-publisher"
    with context.runtime_services_lock:
        service = context.runtime_services.get(service_key)
        if isinstance(service, BoundedEventPublisher):
            return service
        service = BoundedEventPublisher(service_key, max_pending=128)
        context.runtime_services[service_key] = service
        return service


def _control_dispatcher(context: BackendContext, lane: str) -> LatestValueDispatcher:
    service_key = f"control-preview:{lane}"
    with context.runtime_services_lock:
        service = context.runtime_services.get(service_key)
        if isinstance(service, LatestValueDispatcher):
            return service
        service = LatestValueDispatcher(
            service_key,
            minimum_interval=0.05,
            max_keys=64,
            status_callback=_control_status_publisher(context).publish,
        )
        context.runtime_services[service_key] = service
        return service


def _preset_expression_runtime(context: BackendContext) -> PresetExpressionAssignmentRuntime:
    service_key = "preset-expression-assignments"
    with context.runtime_services_lock:
        service = context.runtime_services.get(service_key)
        if isinstance(service, PresetExpressionAssignmentRuntime):
            return service
        service = PresetExpressionAssignmentRuntime(context, modifier_input_reader=lambda: _modifier_input(context))
        context.runtime_services[service_key] = service
        return service


def _modifier_input(context: BackendContext) -> dict[str, Any] | None:
    """Read the clean-input side tap without opening/muting the tuner UI."""
    with context.tuner_lifecycle_lock:
        if context._runtime_stopping:
            return None
        service = _tuner_service(context)
        # The analyser is shared with the tuner. Its input-only JACK tap never
        # needs a firmware route or mute transaction for modulation.
        if not getattr(service, "_modifier_routed", False):
            service.ensure_service()
            service.configure_routing(timeout_seconds=.5)
            service._modifier_routed = True
        state = service.state(timeout_seconds=.1)
        if not state or not state.get("service", {}).get("ready") or state.get("service", {}).get("shutdown"):
            service._modifier_routed = False
            return None
        tuner = state.get("tuner")
        return tuner if isinstance(tuner, dict) else None


def _run_control_commit(
    context: BackendContext,
    lane: str,
    key: str,
    action: Any,
    params: dict[str, Any],
) -> Any:
    try:
        sequence = int(params.get("sequence", 0))
    except (OverflowError, TypeError, ValueError) as exc:
        raise RpcError("sequence must be an integer.") from exc
    interaction_id = str(params.get("interactionId", params.get("interaction_id", "")))
    try:
        try:
            return _control_dispatcher(context, lane).run_commit(
                key,
                action,
                interaction_id=interaction_id,
                sequence=sequence,
            )
        except RpcError:
            raise
        except Exception as exc:
            raise RpcError(str(exc)) from exc
    finally:
        if interaction_id:
            performance_monitor().mark_interaction(
                "end",
                "continuous-control",
                interaction_id,
                sequence=sequence,
                fields={"lane": lane, "key": key},
            )


def _is_probable_amp_instance_id(instance_id: str) -> bool:
    return "amp" in _token(instance_id)


def _logical_virtual_stack(config: Any) -> list[dict[str, Any]]:
    """Keep song-resident cache entries out of editor-facing responses."""
    getter = getattr(config, "to_logical_list", None)
    return getter() if callable(getter) else config.to_list()


def _method_runtime_virtual_stack_audition(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    session = params.get("session")
    action = params.get("action")
    stack = params.get("virtualStack")
    if not isinstance(session, str) or not session or len(session) > 100:
        raise RpcError("An audition session is required.")
    if action not in ("start", "stop", "keepalive") or (action == "start" and not isinstance(stack, list)):
        raise RpcError("Invalid audition action or virtual stack.")
    stack_id, config = _runtime_config_for_stack(context, params.get("stackId", "primary"))
    if action == "start":
        context.prepared_song_scenes.mark_runtime_dirty(resident_pool_dirty=True)
        stack = bypass_song_amp_stacks(stack, params.get("bypassAmpStacks", False))
    playing = config.audition_stack(session, action, stack)
    return {"stackId": stack_id, "playing": playing}


def _method_runtime_virtual_stack_sync(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    stack = params.get("virtualStack", params.get("virtual_stack", params.get("stack", [])))
    if not isinstance(stack, list):
        raise RpcError("virtualStack must be an array.")
    stack_id, config = _runtime_config_for_stack(context, params.get("stackId", params.get("stack_id", "primary")))
    stack = bypass_song_amp_stacks(stack, params.get("bypassAmpStacks", False))
    virtual_stack = config.sync(stack)
    resident_audio_session(context).stage_stack(stack_id, virtual_stack)
    _preset_expression_runtime(context).refresh_virtual()
    return {
        "stackId": stack_id,
        "port": _guitarix_port_for_stack(stack_id),
        "virtualStack": _json_safe(_logical_virtual_stack(config)),
    }


def _song_scene_source(
    context: BackendContext,
    params: dict[str, Any],
) -> tuple[list[str], list[int], str]:
    """Resolve one prepare request to slot paths without merging presets yet."""

    raw_song_path = params.get("songPath", params.get("song_path"))
    raw_preset_paths = params.get("presetPaths", params.get("preset_paths"))
    if raw_song_path not in (None, "") and raw_preset_paths is not None:
        raise RpcError("Provide either songPath or presetPaths, not both.")

    if raw_song_path not in (None, ""):
        registration = get_registration("Song")
        song = _load_object(context, registration, raw_song_path)
        slot_getter = getattr(song, "_slot_paths_for_merge", None)
        if not callable(slot_getter):
            raise RpcError("Song model does not expose preset slot paths.")
        preset_paths = list(slot_getter())
        deleted_slots = list(getattr(song, "deleted_slots", []))
        return preset_paths, deleted_slots, str(getattr(song, "path", raw_song_path))

    if not isinstance(raw_preset_paths, list):
        raise RpcError("presetPaths must be an array when songPath is not supplied.")
    deleted_slots = params.get("deletedSlots", params.get("deleted_slots", []))
    if not isinstance(deleted_slots, list):
        raise RpcError("deletedSlots must be an array.")
    return list(raw_preset_paths), list(deleted_slots), ""


def _method_runtime_song_scenes_prepare(
    context: BackendContext,
    params: dict[str, Any],
) -> dict[str, Any]:
    """Merge and atomically install the current song's five preset scenes."""

    preset_paths, deleted_slots, song_path = _song_scene_source(context, params)
    # A caller loading by songPath may still explicitly override deleted slots
    # while it is preparing an unsaved UI revision of that song.
    explicit_deleted = params.get("deletedSlots", params.get("deleted_slots"))
    if explicit_deleted is not None:
        if not isinstance(explicit_deleted, list):
            raise RpcError("deletedSlots must be an array.")
        deleted_slots = list(explicit_deleted)
    adjacent_scenes = params.get(
        "adjacentScenes",
        params.get("adjacent_scenes", []),
    )
    if not isinstance(adjacent_scenes, list):
        raise RpcError("adjacentScenes must be an array.")

    preset_registration = get_registration("Preset")

    def load_preset(path: str) -> dict[str, Any]:
        with context.object_collection_lock:
            preset = _load_object(context, preset_registration, path)
            merged = preset.merge(include_missing=True, max_depth=20)
        if not isinstance(merged, dict):
            raise ValueError("Preset.merge() returned a non-object payload.")
        return merged

    def prepare_pool(
        stack_pool: dict[str, list[list[dict[str, Any]]]],
    ) -> dict[str, Any]:
        return resident_audio_session(context).prepare_song_pool(
            stack_pool=stack_pool,
            group=str(params.get("group", "song")),
        )

    try:
        prepared = context.prepared_song_scenes.prepare(
            song_id=params.get("songId", params.get("song_id")),
            revision=params.get("revision"),
            preset_paths=preset_paths,
            deleted_slots=deleted_slots,
            song_path=song_path,
            load_preset=load_preset,
            canonicalise_route=context.firmware_routes.canonicalise,
            adjacent_scenes=adjacent_scenes,
            prepare_pool=prepare_pool,
            compile_scene_stacks=getattr(
                resident_audio_session(context), "compile_scene_stacks", None
            ),
        )
    except (TypeError, ValueError) as exc:
        raise RpcError(str(exc)) from exc
    return {"preparedSongScenes": _json_safe(prepared)}


def _method_runtime_song_scenes_status(
    context: BackendContext,
    params: dict[str, Any],
) -> dict[str, Any]:
    try:
        status = context.prepared_song_scenes.status(
            song_id=params.get("songId", params.get("song_id")),
            revision=params.get("revision"),
        )
    except (TypeError, ValueError) as exc:
        raise RpcError(str(exc)) from exc
    return {"preparedSongScenes": _json_safe(status)}


def _method_runtime_song_scenes_activate(
    context: BackendContext,
    params: dict[str, Any],
) -> dict[str, Any]:
    """Activate one prepared slot through the existing audio-session path."""

    transition_context = {
        "transitionId": uuid4().hex,
        "acceptedMonotonicNs": monotonic_ns(),
        "songId": params.get("songId", params.get("song_id")),
        "revision": params.get("revision"),
        "slot": params.get("slot"),
    }
    with transition_history_context(**transition_context):
        return _activate_prepared_song_scene(context, params, transition_context)


@prepared_scene_priority()
def _activate_prepared_song_scene(
    context: BackendContext,
    params: dict[str, Any],
    transition_context: dict[str, Any],
) -> dict[str, Any]:
    activation_started = perf_counter()
    phase_timings: dict[str, float] = {}
    group = str(params.get("group", "preset"))
    apply_midi = _param_bool(
        params.get("applyMidi", params.get("apply_midi")),
        default=True,
    )
    apply_control_outputs = _param_bool(
        params.get("applyControlOutputs", params.get("apply_control_outputs")),
        default=True,
    )
    master_routing = params.get("masterRouting", params.get("master_routing"))
    if master_routing is not None and not isinstance(master_routing, dict):
        raise RpcError("masterRouting must be an object.")
    bypass_amps = (master_routing or {}).get("bypassAmpStacks", False)
    if master_routing is not None and master_routing.get("enabled") is False:
        master_routing = None

    def route_with_master_routing(route: dict[str, Any]) -> dict[str, Any]:
        if master_routing is None:
            return route
        # Accept settings from clients using the original single/split and mono/stereo selectors.
        input_mode = master_routing.get("input", "split")
        output_mode = master_routing.get("output", "stereo")
        if input_mode not in ("split", "single") or output_mode not in ("mono", "stereo"):
            raise RpcError("Invalid master routing mode.")
        inputs = master_routing.get("inputRouting", {"A": 1, "B": 1 if input_mode == "single" else 2})
        outputs = master_routing.get("outputSources", {"1": "MIX", "2": "MIX"} if output_mode == "mono"
                                     else {"1": "BUSA", "2": "BUSB"})
        if not isinstance(inputs, dict) or any(inputs.get(bus) not in (1, 2) for bus in ("A", "B")):
            raise RpcError("Both master routing inputs must select jack 1 or 2.")
        if not isinstance(outputs, dict) or any(outputs.get(jack) not in ("BUSA", "BUSB", "MIX") for jack in ("1", "2")):
            raise RpcError("Both master routing outputs must select bus A, bus B or MIX.")
        try:
            output_bits = route_iov_output_bits(outputs["1"], outputs["2"])
        except ValueError as exc:
            raise RpcError(str(exc)) from exc
        bits = (int(route["routeIov"]) & 0x0A) | output_bits
        bits |= (0x80 if inputs["A"] == 2 else 0) | (0x40 if inputs["B"] == 2 else 0)
        decoded = IOV.decode_route_iov(bits)
        return {**route, "inputRouting": inputs, "routeIov": bits, "outputBasePair": decoded["output_base_pair"],
                "outputRouting": {"A": decoded["bus_a_output"], "B": decoded["bus_b_output"]}}

    def activate_scene(
        scene: dict[str, Any],
        stack_pool: dict[str, list[list[dict[str, Any]]]],
        prepared_status: dict[str, Any],
    ) -> dict[str, Any]:
        with transition_history_context(
            activationId=scene["activationId"],
            songId=scene["songId"],
            revision=scene["revision"],
            generation=scene["generation"],
            slot=scene["slot"],
            equivalenceSignature=scene["equivalenceSignature"],
        ):
            return apply_scene(scene, stack_pool, prepared_status)

    def apply_scene(
        scene: dict[str, Any],
        stack_pool: dict[str, list[list[dict[str, Any]]]],
        _prepared_status: dict[str, Any],
    ) -> dict[str, Any]:
        phase_timings["lookupMs"] = round(
            (perf_counter() - activation_started) * 1000.0,
            3,
        )
        warnings: list[str] = []
        midi_result: dict[str, Any] | None = None
        ctrl_result: dict[str, Any] | None = None
        control_confirmed = False
        control_failed = False

        midi_started = perf_counter()
        if apply_midi:
            try:
                midi_result = send_preset_midi(scene["midiPreset"], group=group)
            except Exception as exc:
                # Existing Jam behavior treats an external-device MIDI failure
                # as non-fatal to the internal audio scene.
                warnings.append(f"Preset MIDI send failed: {exc}")
        phase_timings["midiMs"] = round(
            (perf_counter() - midi_started) * 1000.0,
            3,
        )

        audio_started = perf_counter()
        activation = _method_runtime_preset_scene_activate(
            context,
            {
                "route": route_with_master_routing(scene["route"]),
                "virtualStacks": scene["virtualStacks"],
                "bypassAmpStacks": bypass_amps,
                "virtualStackPool": stack_pool,
                "mixerLevels": scene["mixerLevels"],
                "expressionAssignments": scene["expressionAssignments"],
                "presetSettings": scene["presetSettings"],
                "reassertResidentState": scene["reassertResidentState"],
                "group": group,
            },
            **({
                "resident_stacks_prepared": True,
                "resident_pool_ordering": scene.get("residentPoolOrdering", {}),
            } if scene.get("residentStacksPrepared") else {}),
        )
        phase_timings["audioSessionMs"] = round(
            (perf_counter() - audio_started) * 1000.0,
            3,
        )
        if activation.get("superseded") is not True:
            phase_timings["audioCommittedMs"] = round(
                (perf_counter() - activation_started) * 1000.0,
                3,
            )

        ctrl_started = perf_counter()
        if activation.get("superseded") is True:
            # The guarded audio transaction deliberately left the output
            # protected for the newer request.  Applying this scene's relay
            # outputs after that point would mix stale non-audio state into the
            # winning activation.
            ctrl_result = {
                "skipped": True,
                "skipReason": "audio scene was superseded",
            }
        elif apply_control_outputs:
            control_outputs = scene["controlOutputs"]
            ctrl1_closed = bool(control_outputs.get(1, False))
            ctrl2_closed = bool(control_outputs.get(2, False))
            if scene.get("controlOutputsUnchanged") is True:
                ctrl_result = {
                    "ctrl1Closed": ctrl1_closed,
                    "ctrl2Closed": ctrl2_closed,
                    "skipped": True,
                    "skipReason": (
                        "CTRL outputs already match the confirmed target for "
                        "this prepared generation"
                    ),
                }
                control_confirmed = True
            else:
                try:
                    applied_ctrl = set_ctrl_outputs(
                        ctrl1_closed,
                        ctrl2_closed,
                        group=group,
                    )
                    ctrl_result = {**applied_ctrl, "skipped": False}
                    control_confirmed = True
                except Exception as exc:
                    control_failed = True
                    warnings.append(f"Preset CTRL output apply failed: {exc}")
        phase_timings["ctrlMs"] = round(
            (perf_counter() - ctrl_started) * 1000.0,
            3,
        )

        return {
            **activation,
            **({"midi": _json_safe(midi_result)} if midi_result is not None else {}),
            **(
                {"ctrlOutputs": _json_safe(ctrl_result)}
                if ctrl_result is not None
                else {}
            ),
            **({"warnings": warnings} if warnings else {}),
            "_preparedControlOutputsConfirmed": control_confirmed,
            "_preparedControlOutputsFailed": control_failed,
        }

    try:
        result, scene, prepared_status, equivalent_noop = context.prepared_song_scenes.run_activation(
            song_id=params.get("songId", params.get("song_id")),
            revision=params.get("revision"),
            slot=params.get("slot"),
            allow_cached_equivalence=master_routing is None and not bypass_amps,
            equivalence_eligible=(
                apply_midi and apply_control_outputs and master_routing is None and not bypass_amps
            ),
            apply_control_outputs=apply_control_outputs,
            action=activate_scene,
        )
    except RpcError:
        raise
    except (TypeError, ValueError) as exc:
        raise RpcError(str(exc)) from exc
    activation_mode = "equivalent-noop" if equivalent_noop else "applied"
    activation_result = result if isinstance(result, dict) else {
        "virtualStacks": {},
        "superseded": False,
    }
    if activation_result.get("superseded") is True:
        activation_mode = "superseded"
    phase_timings.setdefault(
        "lookupMs",
        round((perf_counter() - activation_started) * 1000.0, 3),
    )
    phase_timings.setdefault("midiMs", 0.0)
    phase_timings.setdefault("audioSessionMs", 0.0)
    phase_timings.setdefault("ctrlMs", 0.0)
    phase_timings["totalMs"] = round(
        (perf_counter() - activation_started) * 1000.0,
        3,
    )
    try:
        append_uart_history_async(
            "prepared_scene.activation",
            activationId=scene["activationId"],
            songId=scene["songId"],
            revision=scene["revision"],
            generation=scene["generation"],
            slot=scene["slot"],
            equivalenceSignature=scene["equivalenceSignature"],
            mode=activation_mode,
            skipped=equivalent_noop,
            bankPromoted=bool(scene.get("bankPromoted", False)),
            phaseTimingsMs=phase_timings,
        )
    except Exception:
        pass
    return {
        **activation_result,
        "scene": _json_safe(scene),
        "preparedSongScenes": _json_safe(prepared_status),
        "sceneActivation": {
            "activationId": scene["activationId"],
            "transitionId": transition_context["transitionId"],
            "acceptedMonotonicNs": transition_context["acceptedMonotonicNs"],
            "mode": activation_mode,
            "skipped": equivalent_noop,
            "phaseTimingsMs": phase_timings,
            **(
                {
                    "skipReason": (
                        "prepared scene is exactly equivalent to the last applied "
                        "scene in this generation"
                    )
                }
                if equivalent_noop
                else {}
            ),
        },
    }


def _method_runtime_song_scenes_preset(
    context: BackendContext, params: dict[str, Any],
) -> dict[str, Any]:
    preset = context.prepared_song_scenes.preset_snapshot(
        song_id=params.get("songId"), revision=params.get("revision"),
        generation=params.get("generation"), slot=params.get("slot"), path=params.get("path"),
    )
    return {"preset": _json_safe(preset), "exists": preset is not None}


def _method_runtime_song_scenes_clear(
    context: BackendContext,
    params: dict[str, Any],
) -> dict[str, Any]:
    try:
        cleared, status = context.prepared_song_scenes.clear(
            song_id=params.get("songId", params.get("song_id")),
            revision=params.get("revision"),
            reason=str(params.get("reason") or "explicit clear"),
        )
    except (TypeError, ValueError) as exc:
        raise RpcError(str(exc)) from exc
    return {
        "cleared": cleared,
        "preparedSongScenes": _json_safe(status),
    }


def _method_runtime_preset_scene_activate(
    context: BackendContext,
    params: dict[str, Any],
    *,
    resident_stacks_prepared: bool = False,
    resident_pool_ordering: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Atomically prepare retained Guitarix scenes before engaging a relay."""

    route = params.get("route", params.get("firmwareRoute"))
    if not isinstance(route, dict):
        raise RpcError("route must be an object.")
    try:
        preset_settings = normalise_preset_settings(params.get("presetSettings", {}))
    except ValueError as exc:
        raise RpcError(str(exc)) from exc
    raw_stacks = params.get("virtualStacks", params.get("virtual_stacks", {}))
    if not isinstance(raw_stacks, dict):
        raise RpcError("virtualStacks must be an object.")
    primary = raw_stacks.get(
        "primary",
        params.get("primary", params.get("primaryStack", [])),
    )
    secondary = raw_stacks.get(
        "secondary",
        params.get("secondary", params.get("secondaryStack", [])),
    )
    if not isinstance(primary, list) or not isinstance(secondary, list):
        raise RpcError("primary and secondary virtual stacks must be arrays.")
    primary = bypass_song_amp_stacks(primary, params.get("bypassAmpStacks", False))
    secondary = bypass_song_amp_stacks(secondary, params.get("bypassAmpStacks", False))

    raw_expression_assignments = params.get(
        "expressionAssignments",
        params.get("expression_assignments", {}),
    )
    if raw_expression_assignments is None:
        raw_expression_assignments = {}
    if not isinstance(raw_expression_assignments, dict):
        raise RpcError("expressionAssignments must be an object.")
    mixer_expression_assignments = normalise_mixer_expression_assignments(
        raw_expression_assignments.get(
            "mixer",
            raw_expression_assignments.get("mixerAssignments", {}),
        )
    )

    raw_mixer_levels = params.get("mixerLevels", params.get("mixer_levels", []))
    if not isinstance(raw_mixer_levels, list):
        raise RpcError("mixerLevels must be an array.")
    mixer_levels: list[tuple[str, Any]] = []
    for entry in raw_mixer_levels:
        if not isinstance(entry, dict):
            raise RpcError("mixerLevels entries must be objects.")
        strip_id = str(entry.get("stripId", entry.get("strip_id", ""))).strip()
        if not strip_id or "level" not in entry:
            raise RpcError("mixerLevels entries require stripId and level.")
        lane, _key = mixer_strip_dispatch_target(strip_id)
        if lane != "alsa-codec" and not lane.startswith("guitarix-"):
            raise RpcError("mixerLevels may contain only virtual-loop strips.")
        mixer_levels.append((strip_id, entry["level"]))

    raw_stack_pool = params.get("virtualStackPool", params.get("virtual_stack_pool"))
    stack_pool: dict[str, list[list[Any]]] | None = None
    if raw_stack_pool is not None:
        if not isinstance(raw_stack_pool, dict):
            raise RpcError("virtualStackPool must be an object.")
        stack_pool = {}
        for stack_id in ("primary", "secondary"):
            lane_pool = raw_stack_pool.get(stack_id, [])
            if not isinstance(lane_pool, list) or any(
                not isinstance(candidate, list) for candidate in lane_pool
            ):
                raise RpcError(f"virtualStackPool.{stack_id} must be an array of stacks.")
            stack_pool[stack_id] = lane_pool

    try:
        activation_kwargs: dict[str, Any] = {
            "primary": primary,
            "secondary": secondary,
            "group": str(params.get("group", "preset")),
        }
        if stack_pool is not None:
            activation_kwargs["stack_pool"] = stack_pool
            if (
                "reassertResidentState" in params
                or "reassert_resident_state" in params
            ):
                activation_kwargs["reassert_resident_state"] = _param_bool(
                    params.get(
                        "reassertResidentState",
                        params.get("reassert_resident_state"),
                    ),
                    default=True,
                )
        if resident_stacks_prepared:
            # Only the in-process prepared-bank caller can supply these flags;
            # external RPC payloads still compile/validate their full pool.
            activation_kwargs.update(
                resident_stacks_prepared=True,
                resident_pool_ordering=resident_pool_ordering,
            )
        if mixer_levels or preset_settings:
            virtual_config_getter = _runtime_virtual_config_getter(context)

            def prepare_output(*, externally_muted: bool = True) -> None:
                if preset_settings:
                    preset_firmware_settings(preset_settings)
                for strip_id, level in mixer_levels:
                    set_mixer_strip_level(
                        strip_id,
                        level,
                        virtual_config_getter=virtual_config_getter,
                        skip_if_unchanged=True,
                        externally_muted=externally_muted,
                    )

            activation_kwargs["prepare_output"] = prepare_output
        with _recorder8_scene_routing(context, route):
            result = resident_audio_session(context).activate(route, **activation_kwargs)
    except Exception as exc:
        raise RpcError(str(exc)) from exc
    if not bool(result.get("superseded", False)):
        _preset_expression_runtime(context).install(mixer_expression_assignments)
        released_boot_guard = release_boot_audio_guard(context.root)
        if released_boot_guard:
            context.firmware_routes.start_recovery_worker()
    public_result = _json_safe(result)
    return {
        "audioSession": public_result,
        "firmware": public_result.get("firmware"),
        "virtualStacks": public_result.get("virtualStacks", {}),
        "expressionAssignments": _json_safe(
            _preset_expression_runtime(context).status()
        ),
        "superseded": bool(result.get("superseded", False)),
    }


def _method_runtime_preset_scene_deactivate(
    context: BackendContext,
    params: dict[str, Any],
) -> dict[str, Any]:
    """Enter analogue mode while retaining both loaded Guitarix scenes."""

    # An empty/partially hydrated Jam screen calls deactivate during startup.
    # Do not let that path expose raw analogue passthrough before any preset
    # has completed the scene transaction that owns the audible handoff.
    if boot_audio_guard_active(context.root):
        session = resident_audio_session(context)
        return {
            "audioSession": _json_safe(session.status()),
            "firmware": {
                "bootAudioGuard": _json_safe(load_boot_audio_guard(context.root)),
            },
            "superseded": False,
            "bootAudioGuardHeld": True,
        }

    try:
        result = resident_audio_session(context).deactivate(
            group=str(params.get("group", "preset")),
        )
    except Exception as exc:
        raise RpcError(str(exc)) from exc
    if not bool(result.get("superseded", False)):
        _preset_expression_runtime(context).clear()
    return {
        "audioSession": _json_safe(result),
        "firmware": _json_safe(result.get("firmware")),
        "superseded": bool(result.get("superseded", False)),
    }


def _method_runtime_expression_assignments_set(
    context: BackendContext,
    params: dict[str, Any],
) -> dict[str, Any]:
    """Refresh live preset bindings after an editor-side assignment change."""

    runtime = _preset_expression_runtime(context)
    raw_stacks = params.get("virtualStacks", params.get("virtual_stacks"))
    mixer = None
    if any(key in params for key in ("mixer", "mixerAssignments", "mixer_assignments")):
        raw_mixer = params.get("mixer", params.get("mixerAssignments", params.get("mixer_assignments")))
        mixer = normalise_mixer_expression_assignments(raw_mixer)
    if raw_stacks is not None:
        if not isinstance(raw_stacks, dict):
            raise RpcError("virtualStacks must be an object.")
        runtime.update_virtual_assignments(raw_stacks, mixer_assignments=mixer)
    elif mixer is not None:
        runtime.install(mixer)

    return {"expressionAssignments": _json_safe(runtime.status())}


def _method_runtime_modifiers_status(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    return {"modifiers": _preset_expression_runtime(context).modifiers.status()}


def check_support_origin(method, origin, peer):
    # Arbitrary web pages must not be able to request a support archive
    # through either local transport.
    if method not in ("runtime.support.export", "runtime.audioHealth.retry"):
        return
    port = os.environ.get("HOUSTON_UI_PORT", "5173")
    if (peer not in ("127.0.0.1", "::1")
            or origin not in (f"http://127.0.0.1:{port}", f"http://localhost:{port}")):
        raise RpcError("Use the Houston touchscreen for this action.")


def _support_service(context):
    from .support_export import SupportExport
    with context.runtime_services_lock:
        service = context.runtime_services.get("support-export")
        if service is None:
            service = context.runtime_services["support-export"] = SupportExport(context)
        return service


def _audio_health(context, params):
    from .support_upload import configured
    with context.runtime_services_lock:
        health = context.runtime_services.get("audio-health")
    return {"uploadAvailable": configured(), "audioNotice": health.status() if health else {},
            "supportExport": _support_service(context).status()}


def _retry_audio(context, params):
    with context.runtime_services_lock:
        health = context.runtime_services.get("audio-health")
    if health:
        health.retry()
    return _audio_health(context, params)


def _export_support(context, params):
    from .support_upload import configured
    send = params.get("send", False)
    if type(send) is not bool or (send and not configured()):
        raise RpcError("Support upload is unavailable.")
    if params.get("confirmed") is not True or type(params.get("includeLibrary")) is not bool:
        raise RpcError("Confirm the contents of the support file first.")
    try:
        status = _support_service(context).start(params["includeLibrary"], send, params.get("copyId"))
    except ValueError as exc:
        raise RpcError(str(exc)) from exc
    return {"supportExport": status}


def _method_runtime_audio_session_status(
    context: BackendContext,
    params: dict[str, Any],
) -> dict[str, Any]:
    return {
        "audioSession": _json_safe(resident_audio_session(context).status()),
    }


def _method_runtime_harmoniser_status(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    stack_id = _normalise_stack_id(params.get("stackId"))
    plugin_id = params.get("pluginId")
    if plugin_id not in ("harmoniser", "dual_harmoniser"):
        raise RpcError("pluginId must identify a harmoniser.")
    return {"harmoniserStatus": read_harmoniser_status(_guitarix_port_for_stack(stack_id), plugin_id)}


def _method_runtime_virtual_pedal_parameter_set(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    instance_id = str(params.get("instanceId", params.get("instance_id", ""))).strip()
    param_name = str(params.get("paramName", params.get("param_name", params.get("parameter", "")))).strip()
    if not instance_id:
        raise RpcError("instanceId is required.")
    if not param_name:
        raise RpcError("paramName is required.")
    try:
        value = float(params.get("value"))
    except (TypeError, ValueError) as exc:
        raise RpcError("value must be a number.") from exc

    stack_id, config = _runtime_config_for_stack(context, params.get("stackId", params.get("stack_id", "primary")))

    def apply_commit() -> Any:
        if "shuttleExpected" in params:
            return shuttle.apply_parameter(config, instance_id, param_name, value, params["shuttleExpected"])
        applied = config.set_parameter(instance_id, param_name, value)
        if applied is None and _is_probable_amp_instance_id(instance_id) and config.is_amp_parameter(param_name):
            config.ensure_amp_target(instance_id)
            applied = config.set_parameter(instance_id, param_name, value)
        return applied

    result = _run_control_commit(
        context,
        f"guitarix-{stack_id}",
        f"pedal:{instance_id}:{param_name}",
        apply_commit,
        params,
    )
    if result is None:
        raise RpcError(f"Unknown virtual pedal parameter: {instance_id}.{param_name}")
    resident_audio_session(context).stage_stack(stack_id, config.to_list())
    response = {
        "stackId": stack_id,
        "instanceId": instance_id,
        "paramName": param_name,
        "value": result,
    }
    if str(params.get("responseMode", params.get("response_mode", "full"))).strip().lower() != "delta":
        response["virtualStack"] = _json_safe(_logical_virtual_stack(config))
    if "shuttleExpected" in params:
        _control_status_publisher(context).publish({**response, "kind": "shuttle.parameter", "authoritative": True})
    return response


def _method_runtime_virtual_pedal_parameter_preview(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    instance_id = str(params.get("instanceId", params.get("instance_id", params.get("pedalId", "")))).strip()
    param_name = str(params.get("paramName", params.get("param_name", params.get("parameter", "")))).strip()
    if not instance_id:
        raise RpcError("instanceId is required.")
    if not param_name:
        raise RpcError("paramName is required.")
    try:
        value = float(params.get("value"))
        sequence = int(params.get("sequence", 0))
    except (TypeError, ValueError) as exc:
        raise RpcError("value and sequence must be numeric.") from exc

    requested_stack = params.get(
        "stackId",
        params.get("stack_id", params.get("virtualLoop", params.get("virtual_loop", "primary"))),
    )
    stack_id, config = _runtime_config_for_stack(context, requested_stack)
    interaction_id = str(params.get("interactionId", params.get("interaction_id", "")))
    if interaction_id and sequence <= 1:
        performance_monitor().mark_interaction(
            "start",
            "virtual-parameter",
            interaction_id,
            sequence=sequence,
            fields={"stackId": stack_id, "instanceId": instance_id, "parameter": param_name},
        )

    def apply_preview() -> None:
        preview_setter = getattr(config, "preview_parameter", None)
        if not callable(preview_setter):
            raise RuntimeError("Runtime Guitarix stack does not support engine-only previews.")
        if "shuttleExpected" in params:
            result = shuttle.apply_parameter(config, instance_id, param_name, value, params["shuttleExpected"], preview=True)
        else:
            result = preview_setter(instance_id, param_name, value)
        if result is None:
            raise RuntimeError(f"Unknown virtual pedal parameter: {instance_id}.{param_name}")

    queued = _control_dispatcher(context, f"guitarix-{stack_id}").submit(
        f"pedal:{instance_id}:{param_name}",
        apply_preview,
        interaction_id=interaction_id,
        sequence=sequence,
    )
    return {
        **queued,
        "stackId": stack_id,
        "instanceId": instance_id,
        "pedalId": instance_id,
        "paramName": param_name,
        "value": value,
    }


def _method_runtime_virtual_pedal_enabled_set(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    instance_id = str(params.get("instanceId", params.get("instance_id", ""))).strip()
    if not instance_id:
        raise RpcError("instanceId is required.")
    enabled = bool(params.get("enabled"))

    stack_id, config = _runtime_config_for_stack(context, params.get("stackId", params.get("stack_id", "primary")))
    result = config.set_enabled(instance_id, enabled)
    if result is None:
        raise RpcError(f"Unknown virtual pedal: {instance_id}")
    resident_audio_session(context).stage_stack(stack_id, config.to_list())
    return {
        "stackId": stack_id,
        "instanceId": instance_id,
        "enabled": bool(result),
        "virtualStack": _json_safe(_logical_virtual_stack(config)),
    }


def _method_runtime_virtual_pedal_nam_file_set(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    instance_id = str(params.get("instanceId", params.get("instance_id", ""))).strip()
    if not instance_id:
        raise RpcError("instanceId is required.")
    path = str(params.get("path", params.get("namPath", params.get("nam_path", ""))) or "").strip()
    stack_id, config = _runtime_config_for_stack(context, params.get("stackId", params.get("stack_id", "primary")))
    collection = None
    if path:
        nam_root = (context.root / "NAM").resolve()
        try:
            candidate = Path(path).expanduser()
            if not candidate.is_absolute():
                candidate = GUITARIX_WORKSPACE_ROOT / candidate
            relative_path = candidate.resolve().relative_to(nam_root).as_posix()
        except ValueError:
            pass
        else:
            collection = _manifest_assignments(nam_root).get(relative_path)
    provenance = _asset_provenance(collection)
    origin = provenance.get("origin", "")
    tone = collection.get("tone3000") if collection and origin == "api" else None
    try:
        result = config.set_nam_file(instance_id, path, asset_source=provenance["source"],
                                     import_origin=origin, tone=tone)
    except ValueError as exc:
        raise RpcError(str(exc)) from exc
    if result is None:
        raise RpcError(f"Unknown standalone NAM/SNAM pedal: {instance_id}")
    resident_audio_session(context).stage_stack(stack_id, config.to_list())
    return {
        "stackId": stack_id,
        "instanceId": instance_id,
        "namPath": result,
        "virtualStack": _json_safe(_logical_virtual_stack(config)),
    }


def _method_runtime_virtual_amp_stage_set(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    instance_id = str(params.get("instanceId", params.get("instance_id", ""))).strip()
    stage = str(params.get("stage", "")).strip().lower()
    if stage not in {"head", "nam", "ir"}:
        raise RpcError("stage must be one of: head, nam, ir.")

    values = params.get("values")
    if not isinstance(values, dict):
        values = {}

    for key in ("enabled", "dualMode", "tubeIndex", "modelId", "controls", "fileA", "fileB", "cabFile", "micFile"):
        if key in params:
            values[key] = params[key]

    stack_id, config = _runtime_config_for_stack(context, params.get("stackId", params.get("stack_id", "primary")))
    result = config.set_amp_stage(instance_id, stage, values)
    if result is None and (not instance_id or _is_probable_amp_instance_id(instance_id)):
        config.ensure_amp_target(instance_id)
        result = config.set_amp_stage(instance_id, stage, values)
    if result is None:
        raise RpcError(f"Unknown virtual amp stage target: {instance_id or '<first amp>'}.{stage}")
    resident_audio_session(context).stage_stack(stack_id, config.to_list())
    amp_stage_notice = config.pop_amp_stage_notice() if hasattr(config, "pop_amp_stage_notice") else {}
    return {
        "stackId": stack_id,
        "instanceId": instance_id,
        "stage": stage,
        "ampStageConfig": _json_safe(result),
        "ampStageNotice": str(amp_stage_notice.get("message", "")) if isinstance(amp_stage_notice, dict) else "",
        "ampStageCulledNamPath": str(amp_stage_notice.get("culledNamPath", "")) if isinstance(amp_stage_notice, dict) else "",
        "virtualStack": _json_safe(_logical_virtual_stack(config)),
    }


def _method_runtime_virtual_amp_stage_status(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    instance_id = str(params.get("instanceId", params.get("instance_id", ""))).strip()
    stack_id = _normalise_stack_id(params.get("stackId", params.get("stack_id", "primary")))
    with context.runtime_services_lock:
        config = context.runtime_virtual_configs.get(stack_id)
    if config is None:
        raise RpcError(f"Unknown virtual amp stage target: {instance_id or '<first amp>'}")
    invalidator = getattr(config, "invalidate_missing_nam_assets", None)
    if callable(invalidator):
        invalidator()
    cached_getter = getattr(config, "get_amp_stage_state", None)
    result = cached_getter(instance_id) if callable(cached_getter) else None
    if result is None:
        raise RpcError(f"Unknown virtual amp stage target: {instance_id or '<first amp>'}")
    amp_stage_notice = config.pop_amp_stage_notice() if hasattr(config, "pop_amp_stage_notice") else {}
    return {
        "stackId": stack_id,
        "instanceId": instance_id,
        "ampStageConfig": _json_safe(result),
        "ampStageNotice": str(amp_stage_notice.get("message", "")) if isinstance(amp_stage_notice, dict) else "",
        "ampStageCulledNamPath": str(amp_stage_notice.get("culledNamPath", "")) if isinstance(amp_stage_notice, dict) else "",
        "virtualStack": _json_safe(_logical_virtual_stack(config)),
    }


def _method_loading_screen_dismiss(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    pid_candidates: list[int] = []
    raw_pid = os.environ.get("HOUSTON_LOADING_SCREEN_PID", "").strip()
    if raw_pid.isdigit():
        pid_candidates.append(int(raw_pid))
    pid_file = os.environ.get("HOUSTON_LOADING_SCREEN_PID_FILE", "").strip()
    if pid_file:
        try:
            file_pid = Path(pid_file).read_text(encoding="utf-8").strip()
            if file_pid.isdigit():
                pid_candidates.append(int(file_pid))
        except OSError:
            pass
    dismissed = False
    for pid in dict.fromkeys(pid_candidates):
        try:
            os.kill(pid, 15)
            dismissed = True
        except ProcessLookupError:
            dismissed = True
        except OSError:
            continue
    status_file = os.environ.get("HOUSTON_LOADING_SCREEN_STATUS_FILE", "").strip()
    if status_file:
        target = Path(status_file).expanduser()
        temporary = target.with_name(f".{target.name}.{os.getpid()}.{threading.get_ident()}.tmp")
        try:
            try:
                payload = json.loads(target.read_text(encoding="utf-8"))
            except (OSError, ValueError, json.JSONDecodeError):
                payload = {}
            if not isinstance(payload, dict):
                payload = {}
            payload["dismissed"] = True
            target.parent.mkdir(parents=True, exist_ok=True)
            temporary.write_text(json.dumps(payload), encoding="utf-8")
            os.replace(temporary, target)
            dismissed = True
        except OSError:
            pass
        finally:
            try:
                temporary.unlink()
            except FileNotFoundError:
                pass
    if dismissed:
        sleep(0.05)
    return {"action": "loading.dismiss", "dismissed": dismissed, "snapshot": _json_safe(params)}


def _method_paths_defaults(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    return {"paths": context.defaults()}


def _method_system_health(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    return health(context)


def _method_wifi_list(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    networks, error = list_wifi_network_records()
    if error:
        raise RpcError(error)
    return {"wifiNetworks": networks}


def _method_wifi_connect(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    ssid = str(params.get("ssid", "")).strip()
    password = str(params.get("password", ""))
    try:
        connect_wifi(ssid, password)
    except ValueError as exc:
        raise RpcError(str(exc)) from exc
    except RuntimeError as exc:
        raise RpcError(str(exc)) from exc
    return {"ssid": ssid}


def _method_display_brightness_get(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    try:
        return get_brightness()
    except (FileNotFoundError, RuntimeError) as exc:
        raise RpcError(str(exc)) from exc


def _method_display_brightness_set(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    raw_value = params.get("brightnessPercent", params.get("brightness"))
    try:
        brightness_percent = int(raw_value)
    except (TypeError, ValueError) as exc:
        raise RpcError("brightnessPercent must be a number.") from exc

    try:
        return set_brightness(brightness_percent)
    except (FileNotFoundError, RuntimeError) as exc:
        raise RpcError(str(exc)) from exc


def _method_runtime_led_colors_set(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    raw_leds = params.get("leds", params.get("colors"))
    if not isinstance(raw_leds, list):
        raise RpcError("leds must be an array.")

    try:
        firmware_result = set_led_colors(raw_leds, group=str(params.get("group", "led")))
    except Exception as exc:
        raise RpcError(str(exc)) from exc

    return {
        "firmware": firmware_result,
        "leds": firmware_result.get("leds", raw_leds),
    }


def _method_runtime_led_brightness_set(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    raw_value = params.get("brightness", params.get("value"))
    try:
        firmware_result = set_led_brightness(raw_value, group=str(params.get("group", "led")))
    except Exception as exc:
        raise RpcError(str(exc)) from exc

    return {
        "brightness": firmware_result.get("brightness"),
        "firmware": firmware_result,
    }


def _method_runtime_led_brightness_get(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    brightness = read_led_brightness()
    return {
        "brightness": DEFAULT_LED_BRIGHTNESS if brightness is None else brightness,
        "persisted": brightness is not None,
    }


def _method_runtime_led_white_balance_set(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    source = params.get("whiteBalance")
    values = source if isinstance(source, dict) else params
    try:
        firmware_result = set_led_white_balance(
            values.get("red", values.get("r")),
            values.get("green", values.get("g")),
            values.get("blue", values.get("b")),
            group=str(params.get("group", "led")),
        )
    except Exception as exc:
        raise RpcError(str(exc)) from exc

    return {
        "whiteBalance": firmware_result.get("whiteBalance"),
        "firmware": firmware_result,
    }


def _method_runtime_led_operation_run(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    operation = params.get("operation", params.get("effect", params.get("animation", "save")))
    try:
        firmware_result = run_led_operation(operation, group=str(params.get("group", "led")))
    except Exception as exc:
        raise RpcError(str(exc)) from exc

    return {
        "operation": firmware_result.get("operation"),
        "ledOp": firmware_result.get("ledOp"),
        "firmware": firmware_result,
    }


def _method_runtime_ctrl_outputs_set(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    if "ctrl1Closed" not in params or "ctrl2Closed" not in params:
        raise RpcError("ctrl1Closed and ctrl2Closed are required.")

    try:
        ctrl_result = set_ctrl_outputs(
            _param_bool(params.get("ctrl1Closed")),
            _param_bool(params.get("ctrl2Closed")),
            group=str(params.get("group", "ctrl")),
            port=params.get("port") if isinstance(params.get("port"), str) else None,
            baudrate=int(params["baudrate"]) if "baudrate" in params and params.get("baudrate") is not None else None,
        )
    except Exception as exc:
        raise RpcError(str(exc)) from exc

    return {"ctrlOutputs": _json_safe(ctrl_result)}


def _method_runtime_ctrl_outputs_get(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    try:
        ctrl_result = get_ctrl_outputs(
            group=str(params.get("group", "ctrl")),
            port=params.get("port") if isinstance(params.get("port"), str) else None,
            baudrate=int(params["baudrate"]) if "baudrate" in params and params.get("baudrate") is not None else None,
        )
    except Exception as exc:
        raise RpcError(str(exc)) from exc

    return {"ctrlOutputs": _json_safe(ctrl_result)}


def _method_runtime_tuner_hardware_bypass_set(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    if "bypassEnabled" not in params and "enabled" not in params:
        raise RpcError("bypassEnabled is required.")

    bypass_enabled = _param_bool(params.get("bypassEnabled", params.get("enabled")))
    try:
        firmware_result = set_tuner_hardware_bypass(bypass_enabled, coordinator=context.firmware_routes)
    except Exception as exc:
        raise RpcError(str(exc)) from exc

    return {
        "enabled": bypass_enabled,
        "firmware": firmware_result,
        "tuner": {
            "hardwareBypassEnabled": bypass_enabled,
        },
    }


def _method_runtime_preset_settings_get(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    try:
        return {"presetSettings": preset_firmware_settings()}
    except Exception as exc:
        raise RpcError(str(exc)) from exc


def _method_runtime_preset_settings_set(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    try:
        settings = normalise_preset_settings(params.get("presetSettings"))
        return {"presetSettings": preset_firmware_settings(settings)}
    except Exception as exc:
        raise RpcError(str(exc)) from exc


def _method_runtime_input_buffers_get(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    try:
        return {"inputBuffers": input_buffer_state()}
    except Exception as exc:
        raise RpcError(str(exc)) from exc


def _method_runtime_input_buffers_set(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    disabled = params.get("disabled")
    if not isinstance(disabled, bool):
        raise RpcError("disabled must be a boolean.")
    try:
        return {"inputBuffers": input_buffer_state(disabled)}
    except Exception as exc:
        raise RpcError(str(exc)) from exc


def _method_runtime_firmware_commands_send(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    raw_commands = params.get("commands", params.get("firmwareCommands"))
    if isinstance(raw_commands, str):
        commands = [raw_commands]
    elif isinstance(raw_commands, list):
        commands = [str(command) for command in raw_commands]
    else:
        raise RpcError("commands must be an array.")

    try:
        firmware_result = send_preset_firmware_commands(
            commands,
            group=str(params.get("group", "firmware")),
            coordinator=context.firmware_routes,
            unsafe_route_mutation=_param_bool(params.get("unsafeRouteMutation", params.get("unsafe_route_mutation"))),
            port=params.get("port") if isinstance(params.get("port"), str) else None,
            baudrate=int(params["baudrate"]) if "baudrate" in params and params.get("baudrate") is not None else None,
        )
    except Exception as exc:
        raise RpcError(str(exc)) from exc

    return {
        "firmware": _json_safe(firmware_result),
    }


def _method_runtime_virtual_splits_set(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    try:
        resident_audio_session(context).set_virtual_splits(params["inputs"])
    except Exception as exc:
        raise RpcError(str(exc)) from exc
    return {}


def _method_runtime_firmware_route_apply(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    route = params.get("route", params.get("firmwareRoute"))
    if not isinstance(route, dict):
        raise RpcError("route must be an object.")

    try:
        firmware_result = apply_firmware_route(
            route,
            group=str(params.get("group", "firmware")),
            coordinator=context.firmware_routes,
            port=params.get("port") if isinstance(params.get("port"), str) else None,
            baudrate=int(params["baudrate"]) if "baudrate" in params and params.get("baudrate") is not None else None,
        )
    except Exception as exc:
        raise RpcError(str(exc)) from exc

    return {
        "firmware": _json_safe(firmware_result),
    }


def _method_runtime_firmware_route_capabilities(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    from .artemis_acp_runtime import firmware_route_capabilities
    try:
        capabilities = firmware_route_capabilities()
    except Exception as exc:
        raise RpcError(str(exc)) from exc
    return {"firmwareRouteCapabilities": capabilities}


def _method_runtime_firmware_route_status(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    return {"firmwareRouteState": _json_safe(context.firmware_routes.status())}


def _method_runtime_firmware_route_restore(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    try:
        firmware_result = context.firmware_routes.restore(
            force=True,
            group=str(params.get("group", "recovery")),
            port=params.get("port") if isinstance(params.get("port"), str) else None,
            baudrate=int(params["baudrate"]) if "baudrate" in params and params.get("baudrate") is not None else None,
        )
    except Exception as exc:
        raise RpcError(str(exc)) from exc
    return {"firmware": _json_safe(firmware_result)}


def _method_runtime_preset_midi_send(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    preset = params.get("preset")
    if not isinstance(preset, dict):
        raise RpcError("preset must be an object.")

    try:
        midi_result = send_preset_midi(
            preset,
            group=str(params.get("group", "preset")),
            port=params.get("port") if isinstance(params.get("port"), str) else None,
            baudrate=int(params["baudrate"]) if "baudrate" in params and params.get("baudrate") is not None else None,
        )
    except Exception as exc:
        raise RpcError(str(exc)) from exc

    return {
        "midi": _json_safe(midi_result),
    }


def _method_runtime_midi_receive_mode_set(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    mode = params.get("mode", params.get("receiveMode", params.get("midiReceiveMode")))
    if mode is None:
        raise RpcError("mode is required.")

    try:
        midi_result = set_midi_receive_mode(
            mode,
            port=params.get("port") if isinstance(params.get("port"), str) else None,
            baudrate=int(params["baudrate"]) if "baudrate" in params and params.get("baudrate") is not None else None,
        )
    except Exception as exc:
        raise RpcError(str(exc)) from exc

    return {
        "midi": _json_safe(midi_result),
        "midiIn": {
            "mode": midi_result.get("mode"),
        },
    }


def _method_runtime_tempo_status(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    return {"tempo": _recorder8_service(context).tempo_status()}


def _method_runtime_tempo_set(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    if "bpm" not in params:
        raise RpcError("bpm is required.")
    song_context = {"song_id": params["songId"]} if "songId" in params else {}
    try:
        recorder = _recorder8_service(context)
        tempo = recorder.set_tempo(params["bpm"], source=params.get("source", "manual"), **song_context)
        if "clickEnabled" in params:
            recorder.set_click(_param_bool(params["clickEnabled"], default=False))
            tempo = recorder.tempo_status()
    except (TypeError, ValueError) as exc:
        raise RpcError(str(exc)) from exc
    return {"tempo": tempo}


def _method_runtime_midi_clock_output_status(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    # Observe recorder discovery; its tempo callback updates the clock atomically.
    _recorder8_service(context).tempo_status()
    return {"midiClock": _json_safe(midi_clock_output_status())}


def _method_runtime_midi_clock_output_start(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    if "bpm" not in params:
        raise RpcError("bpm is required.")
    try:
        # Validate before changing either the song or the output transport.
        bpm = MidiClockOutput.normalise_bpm(params["bpm"])
        recorder = _recorder8_service(context)
        current = recorder.tempo_status()
        tempo = current if current.get("bpm") == bpm else recorder.set_tempo(bpm)
        status = start_midi_clock_output(tempo["effectiveBpm"])
    except (TypeError, ValueError) as exc:
        raise RpcError(str(exc)) from exc
    return {"midiClock": _json_safe(status)}


def _method_runtime_midi_clock_output_stop(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    return {"midiClock": _json_safe(stop_midi_clock_output())}


def _method_midi_map_get(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    try:
        midi_map = load_or_generate_midi_map(context.root)
    except Exception as exc:
        raise RpcError(str(exc)) from exc
    return {"midiMap": _json_safe(midi_map)}


def _method_midi_library_list(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    return {"midiDevices": MidiLibrarian(context.root).list()}


def _method_midi_library_get(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    try:
        return {"midiDevice": MidiLibrarian(context.root).get(_clean_text(params.get("id")))}
    except ValueError as exc:
        raise RpcError(str(exc)) from exc


def _method_midi_library_save(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    try:
        return {"midiDevice": MidiLibrarian(context.root).save(params.get("device"))}
    except ValueError as exc:
        raise RpcError(str(exc)) from exc


def _method_midi_library_favourite(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    if not isinstance(params.get("favourite"), bool):
        raise RpcError("favourite must be true or false.")
    try:
        return {"midiDevice": MidiLibrarian(context.root).favourite(_clean_text(params.get("id")), params["favourite"])}
    except ValueError as exc:
        raise RpcError(str(exc)) from exc


def _method_runtime_mixer_control(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    action = str(params.get("action", "")).strip().lower()
    if not action:
        raise RpcError("action is required.")

    try:
        virtual_config_getter = _runtime_virtual_config_getter(context)

        def virtual_loop_transition(
            virtual_loop_1_enabled: bool | None,
            virtual_loop_2_enabled: bool | None,
            _source: str,
        ) -> dict[str, Any]:
            result = resident_audio_session(context).update_virtual_loops(
                virtual_loop_1_enabled=virtual_loop_1_enabled,
                virtual_loop_2_enabled=virtual_loop_2_enabled,
                group="mixer",
            )
            firmware = result.get("firmware")
            if not isinstance(firmware, dict):
                raise RuntimeError(
                    "audio-session virtual-loop transition returned no "
                    "firmware acknowledgement"
                )
            return firmware

        if action == "level":
            if "stripId" not in params and "strip_id" not in params:
                raise RpcError("stripId is required.")
            if "level" not in params:
                raise RpcError("level is required.")
            lane, key = mixer_strip_dispatch_target(params.get("stripId", params.get("strip_id")))
            return _json_safe(
                _run_control_commit(
                    context,
                    lane,
                    key,
                    lambda: set_mixer_strip_level(
                        params.get("stripId", params.get("strip_id")),
                        params.get("level"),
                        virtual_config_getter=virtual_config_getter,
                    ),
                    params,
                )
            )

        if action == "mute":
            if "stripId" not in params and "strip_id" not in params:
                raise RpcError("stripId is required.")
            muted = _param_bool(params.get("muted", params.get("enabled")))
            return _json_safe(
                set_mixer_virtual_loop_mute(
                    params.get("stripId", params.get("strip_id")),
                    muted,
                    coordinator=context.firmware_routes,
                    virtual_loop_transition=virtual_loop_transition,
                )
            )

        if action == "solo":
            if "stripId" not in params and "strip_id" not in params:
                raise RpcError("stripId is required.")
            enabled = _param_bool(params.get("solo", params.get("enabled")))
            return _json_safe(
                set_mixer_strip_solo(
                    params.get("stripId", params.get("strip_id")),
                    enabled,
                    level=params.get("level"),
                    coordinator=context.firmware_routes,
                    virtual_loop_transition=virtual_loop_transition,
                )
            )

        if action == "global_mute":
            muted = _param_bool(params.get("muted", params.get("enabled")))
            return _json_safe(set_mixer_global_mute(muted, coordinator=context.firmware_routes))

        if action == "phase":
            enabled = _param_bool(params.get("enabled", params.get("phase")))
            return _json_safe(set_mixer_bus_b_phase_invert(enabled, coordinator=context.firmware_routes))

        if action == "zero":
            return _json_safe(
                apply_mixer_zero(
                    virtual_config_getter=virtual_config_getter,
                    coordinator=context.firmware_routes,
                    virtual_loop_transition=virtual_loop_transition,
                )
            )

        if action == "status":
            return _json_safe(
                mixer_runtime_status(
                    virtual_config_getter=_existing_runtime_virtual_config_getter(context),
                    coordinator=context.firmware_routes,
                )
            )
    except RpcError:
        raise
    except Exception as exc:
        raise RpcError(str(exc)) from exc

    raise RpcError(f"Unsupported mixer action: {action}")


def _method_runtime_mixer_level_preview(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    strip_id = params.get("stripId", params.get("strip_id"))
    if strip_id is None:
        raise RpcError("stripId is required.")
    try:
        level = max(0, min(100, int(round(float(params.get("level"))))))
        sequence = int(params.get("sequence", 0))
        lane, key = mixer_strip_dispatch_target(strip_id)
    except (TypeError, ValueError) as exc:
        raise RpcError(str(exc)) from exc

    interaction_id = str(params.get("interactionId", params.get("interaction_id", "")))
    if interaction_id and sequence <= 1:
        performance_monitor().mark_interaction(
            "start",
            "mixer-level",
            interaction_id,
            sequence=sequence,
            fields={"stripId": str(strip_id), "lane": lane, "key": key},
        )
    queued = _control_dispatcher(context, lane).submit(
        key,
        lambda: set_mixer_strip_level(
            strip_id,
            level,
            virtual_config_getter=_runtime_virtual_config_getter(context),
            preview=True,
        ),
        interaction_id=interaction_id,
        sequence=sequence,
    )
    return {
        **queued,
        "stripId": str(strip_id),
        "level": level,
    }


def _method_runtime_control_status(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    del params
    with context.runtime_services_lock:
        dispatchers = [
            service
            for service in context.runtime_services.values()
            if isinstance(service, LatestValueDispatcher)
        ]
        publisher = context.runtime_services.get("control-status-publisher")
    return {
        "controls": [dispatcher.status() for dispatcher in dispatchers],
        "statusDelivery": publisher.status() if isinstance(publisher, BoundedEventPublisher) else {
            "pendingCount": 0,
            "subscriberCount": 0,
            "dropped": 0,
        },
    }


_NAM_RUNTIME_PROFILE_BY_CLASS = {
    "none": "none",
    "generic": "non-a2",
    "A2FastModel<3>": "a2-lite",
    "A2FastModel<8>": "a2-full",
}


def _same_resolved_path(left: Any, right: Any) -> bool:
    """Compare absolute model paths lexically without touching the filesystem."""
    left_text = str(left or "").strip()
    right_text = str(right or "").strip()
    if (
        not left_text
        or not right_text
        or not os.path.isabs(left_text)
        or not os.path.isabs(right_text)
    ):
        return False
    return os.path.normcase(os.path.normpath(left_text)) == os.path.normcase(
        os.path.normpath(right_text)
    )


def _verified_nam_runtime(
    configured_path: Any,
    raw_runtime: Any,
    *,
    sampled_monotonic_seconds: Any = None,
) -> dict[str, Any]:
    """Validate the cached Guitarix identity against the configured model."""
    runtime = dict(raw_runtime) if isinstance(raw_runtime, dict) else {}
    schema_version = runtime.get("schemaVersion")
    ready = runtime.get("ready") is True
    source = str(runtime.get("source") or "")
    model_path = str(runtime.get("modelPath") or "")
    runtime_class = str(runtime.get("runtimeClass") or "")
    compute_profile = str(runtime.get("computeProfile") or "")
    container_class = str(runtime.get("containerClass") or "")
    generation = runtime.get("generation")
    submodel_index = runtime.get("activeSubmodelIndex")
    expected_profile = _NAM_RUNTIME_PROFILE_BY_CLASS.get(runtime_class)
    errors: list[str] = []

    if schema_version != 1:
        errors.append("unsupported-schema")
    if not ready:
        errors.append("not-ready")
    if source != "instantiated-dsp":
        errors.append("non-authoritative-source")
    if not _same_resolved_path(configured_path, model_path):
        errors.append("model-path-mismatch")
    if expected_profile is None or compute_profile != expected_profile:
        errors.append("class-profile-mismatch")
    if not isinstance(generation, int) or isinstance(generation, bool) or generation < 1:
        errors.append("invalid-generation")
    if not isinstance(submodel_index, int) or isinstance(submodel_index, bool):
        errors.append("invalid-submodel-index")
    elif container_class == "ContainerModel":
        if submodel_index < 0:
            errors.append("invalid-container-child")
    elif container_class:
        errors.append("unknown-container-class")
    elif submodel_index != -1:
        errors.append("unexpected-submodel-index")

    return {
        "schemaVersion": schema_version,
        "ready": ready,
        "source": source or None,
        "modelPath": model_path or None,
        "runtimeClass": runtime_class or None,
        "computeProfile": compute_profile or None,
        "containerClass": container_class or None,
        "activeSubmodelIndex": submodel_index,
        "generation": generation,
        "sampledMonotonicSeconds": sampled_monotonic_seconds,
        "pathMatchesConfigured": "model-path-mismatch" not in errors,
        "classProfileConsistent": "class-profile-mismatch" not in errors,
        "authoritative": not errors,
        "verificationErrors": errors,
    }


def _cached_nam_performance(
    context: BackendContext,
    performance: dict[str, Any],
) -> tuple[list[dict[str, Any]], list[str]]:
    """Join cached model metadata to cached per-instance callback cost."""
    with context.runtime_services_lock:
        configs = list(context.runtime_virtual_configs.items())
    callback_rows = performance.get("guitarixPerformance")
    callbacks = {
        str(row.get("name") or "").strip().upper(): row
        for row in callback_rows
        if isinstance(row, dict)
    } if isinstance(callback_rows, list) else {}
    profile = performance.get("audioProfile")
    profile = profile if isinstance(profile, dict) else {}
    try:
        sample_rate = int(profile.get("sampleRate", 48000))
        frames = int(profile.get("framesPerPeriod", 32))
    except (TypeError, ValueError):
        sample_rate, frames = 48000, 32
    deadline_usecs = frames * 1_000_000.0 / max(1, sample_rate)

    models: list[dict[str, Any]] = []
    warnings: list[str] = []
    active_costs: dict[str, tuple[float, float]] = {}
    for stack_id, config in sorted(configs):
        source_name = "VL2" if str(stack_id) == "secondary" else "VL1"
        callback = callbacks.get(source_name, {})
        runtime_rows = callback.get("namRuntimes")
        runtime_inventory_complete = isinstance(runtime_rows, list)
        runtimes_by_plugin = {
            str(row.get("pluginId") or "").strip().lower(): row
            for row in runtime_rows
            if isinstance(row, dict)
        } if runtime_inventory_complete else {}
        if not runtime_inventory_complete and isinstance(callback.get("namRuntime"), dict):
            # Guitarix runtime schema v1 exposed only the standalone NAM plugin.
            # Keep accepting it while package revision 5 devices are upgraded.
            runtimes_by_plugin["nam"] = callback["namRuntime"]

        cached_inventory = getattr(config, "cached_nam_models_metadata", None)
        metadata_rows = cached_inventory() if callable(cached_inventory) else None
        if not isinstance(metadata_rows, list):
            cached_metadata = getattr(config, "cached_nam_model_metadata", None)
            metadata = cached_metadata() if callable(cached_metadata) else None
            metadata_rows = [{"pluginId": "nam", **metadata}] if isinstance(metadata, dict) else []

        measured_cost = {
            key: callback[key]
            for key in (
                "name",
                "port",
                "available",
                "sampledMonotonicSeconds",
                "cpuLoad",
                "callbackCount",
                "callbackP99Usecs",
                "callbackP999Usecs",
                "callbackMaxUsecs",
                "callbackDeadlineUsecs",
                "serialP999UpperBoundUsecs",
                "serialMaxUpperBoundUsecs",
                "parallelDispatchFallbackCount",
                "parallelCompletionDeadlineMissCount",
            )
            if key in callback
        }
        # The amp and FX JACK clients are serial stages of one lane. Older
        # Guitarix builds exposed a percentile over the two rings combined,
        # which can understate the end-to-end deadline cost. Prefer the
        # conservative per-stream sum when the newer engine publishes it.
        p999 = measured_cost.get(
            "serialP999UpperBoundUsecs",
            measured_cost.get("callbackP999Usecs"),
        )
        maximum = measured_cost.get(
            "serialMaxUpperBoundUsecs",
            measured_cost.get("callbackMaxUsecs"),
        )
        p999_value = float(p999) if isinstance(p999, (int, float)) else 0.0
        maximum_value = float(maximum) if isinstance(maximum, (int, float)) else 0.0
        lane_has_active_model = False
        for raw_metadata in metadata_rows:
            if not isinstance(raw_metadata, dict):
                continue
            metadata = dict(raw_metadata)
            plugin_id = str(metadata.get("pluginId") or "nam").strip().lower()
            runtime_evidence_required = runtime_inventory_complete or plugin_id == "nam"
            runtime = _verified_nam_runtime(
                metadata.get("path"),
                runtimes_by_plugin.get(plugin_id),
                sampled_monotonic_seconds=callback.get("sampledMonotonicSeconds"),
            )
            # `effectiveEnabled` includes the parent pedal, NAM stage, and MNAM
            # B/dual-mode switches. Do not count configured-but-bypassed files.
            effective_enabled = metadata.get("effectiveEnabled")
            if effective_enabled is None:
                effective_enabled = bool(
                    metadata.get("pedalEnabled", True) and metadata.get("enabled", True)
                )
            active = bool(effective_enabled and metadata.get("path"))
            unsafe = active and (
                p999_value >= deadline_usecs * 0.60
                or maximum_value >= deadline_usecs * 0.80
            )
            row = {
                "stackId": str(stack_id),
                "guitarixInstance": source_name,
                **metadata,
                "pluginId": plugin_id,
                "active": active,
                "measuredCost": measured_cost,
                "runtime": runtime,
                "runtimeInventoryComplete": runtime_inventory_complete,
                "runtimeEvidenceRequired": runtime_evidence_required,
                "runtimeVerified": runtime["authoritative"],
                "runtimeDSPClass": runtime["runtimeClass"],
                "runtimeComputeProfile": runtime["computeProfile"],
                "runtimeContainerClass": runtime["containerClass"],
                "runtimeSubmodelIndex": runtime["activeSubmodelIndex"],
                "unsafe": unsafe,
            }
            models.append(row)
            if not active:
                continue
            lane_has_active_model = True
            model_label = f"{source_name} {plugin_id}"
            if metadata.get("available") is not True:
                warnings.append(f"{model_label} metadata is unavailable for the active model.")
            if runtime_evidence_required and not runtime["authoritative"]:
                reasons = ", ".join(runtime["verificationErrors"]) or "unknown"
                warnings.append(
                    f"{model_label} instantiated NAM identity is not authoritative ({reasons})."
                )
            elif not runtime_evidence_required:
                warnings.append(
                    f"{model_label} uses cached configured selection evidence until Guitarix "
                    "publishes the complete NAM runtime inventory."
                )
            expected_class = (
                metadata.get("expectedA2FastRuntimeClass")
                or metadata.get("a2FastRuntimeClass")
            )
            if (
                expected_class
                and runtime.get("runtimeClass")
                and runtime.get("runtimeClass") != expected_class
            ):
                warnings.append(
                    f"{model_label} instantiated {runtime.get('runtimeClass')} but model metadata "
                    f"predicted {expected_class}."
                )
            if metadata.get("resamplingRequired") is True:
                warnings.append(
                    f"{model_label} expects {metadata.get('expectedSampleRate')} Hz; "
                    f"the {sample_rate} Hz session will resample it."
                )
            if unsafe:
                warnings.append(
                    f"{model_label} shares callback cost that is unsafe for the {frames}-frame deadline."
                )
        if lane_has_active_model and measured_cost:
            active_costs[source_name] = (p999_value, maximum_value)

    if len(active_costs) >= 2:
        combined_p999 = sum(item[0] for item in active_costs.values())
        combined_maximum = sum(item[1] for item in active_costs.values())
        if (
            combined_p999 >= deadline_usecs * 0.60
            or combined_maximum >= deadline_usecs * 0.80
        ):
            warnings.append(
                "Measured Dual-NAM callback cost is unsafe for the fixed session deadline."
            )
    return models, list(dict.fromkeys(warnings))


def _method_runtime_performance_status(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    """Return cached diagnostics without performing live Guitarix reads."""
    del params
    performance = performance_monitor().cached_snapshot()
    control_status = _method_runtime_control_status(context, {})
    performance["controlQueues"] = control_status["controls"]
    performance["controlStatusDelivery"] = control_status["statusDelivery"]
    with context.runtime_services_lock:
        recovery_service = context.runtime_services.get("managed-guitarix-recovery")
    recovery_status = getattr(recovery_service, "status", None)
    performance["audioRecovery"] = (
        recovery_status()
        if callable(recovery_status)
        else {"state": "disabled", "attempts": 0, "lastError": ""}
    )
    nam_models, nam_warnings = _cached_nam_performance(context, performance)
    performance["namModels"] = nam_models
    recovery_state = str(performance["audioRecovery"].get("state") or "unknown")
    recovery_violations: list[str] = []
    recovery_warnings: list[str] = []
    if recovery_state == "recovery-exhausted":
        recovery_violations.append(
            "Managed Guitarix recovery exhausted its bounded retry budget."
        )
    elif recovery_state in {
        "starting",
        "waiting-for-both-instances",
        "debouncing-restart",
        "recovering",
        "recovery-backoff",
    }:
        recovery_warnings.append(
            f"Managed Guitarix recovery is not settled ({recovery_state})."
        )
    if nam_warnings or recovery_violations or recovery_warnings:
        health = dict(performance.get("health") or {})
        existing_violations = health.get("violations")
        violation_list = (
            list(existing_violations) if isinstance(existing_violations, list) else []
        )
        existing_warnings = health.get("warnings")
        warning_list = list(existing_warnings) if isinstance(existing_warnings, list) else []
        health["violations"] = list(
            dict.fromkeys([*violation_list, *recovery_violations])
        )
        health["warnings"] = list(
            dict.fromkeys([*warning_list, *nam_warnings, *recovery_warnings])
        )
        health["ok"] = not health["violations"]
        performance["health"] = health
    return {"performance": performance}


def _method_runtime_performance_interaction_mark(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    """Record one diagnostic gesture boundary, never individual pointer motion."""
    del context
    phase = str(params.get("phase", "")).strip().lower()
    kind = str(params.get("kind", "interaction")).strip() or "interaction"
    interaction_id = str(params.get("interactionId", params.get("interaction_id", ""))).strip()
    sequence_value = params.get("sequence")
    try:
        sequence = int(sequence_value) if sequence_value is not None else None
    except (OverflowError, TypeError, ValueError) as exc:
        raise RpcError("sequence must be an integer.") from exc
    fields = params.get("fields")
    if fields is not None and not isinstance(fields, dict):
        raise RpcError("fields must be an object.")
    try:
        marker = performance_monitor().mark_interaction(
            phase,
            kind,
            interaction_id,
            sequence=sequence,
            fields=fields if isinstance(fields, dict) else None,
        )
    except (OverflowError, TypeError, ValueError) as exc:
        raise RpcError(str(exc)) from exc
    return {
        "accepted": True,
        "phase": marker["phase"],
        "kind": marker["kind"],
        "interactionId": marker["interactionId"],
        **({"sequence": marker["sequence"]} if "sequence" in marker else {}),
    }


def _method_runtime_performance_browser_sample(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    """Ingest one bounded browser aggregate; WebSocket transport requires notification use."""
    del context
    monitor = performance_monitor()
    try:
        return monitor.record_browser_sample(params)
    except (TypeError, ValueError) as exc:
        increment = getattr(monitor, "increment", None)
        if callable(increment):
            increment("browser.samples.invalid")
        raise RpcError(str(exc)) from exc


def _set_system_status(*, action: str, state: str, message: str, details: list[str], is_running: bool) -> None:
    _SYSTEM_ACTION_STATUS.update(
        {
            "action": action,
            "state": state,
            "message": message,
            "details": details,
            "isRunning": is_running,
        }
    )


def _repo_script(name: str) -> Path:
    return (_repo_root() / "bin" / name).resolve()


def _launch_detached_script(script: Path, *script_args: str, delay_seconds: float = 0.2) -> None:
    quoted_args = " ".join(f"'{arg}'" for arg in script_args)
    command = f"sleep {max(0.0, delay_seconds):.2f}; '{script}'"
    if quoted_args:
        command = f"{command} {quoted_args}"
    subprocess.Popen(
        ["bash", "-lc", command],
        cwd=str(_repo_root()),
        start_new_session=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )


def _method_system_shutdown(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    script = _repo_script("return_to_launchpad.sh")
    if not script.exists():
        raise RpcError(f"Missing shutdown script: {script}")

    port = os.environ.get("LAUNCHPAD_PORT", "8764")
    try:
        with urlopen(f"http://127.0.0.1:{port}/api/updates/online", timeout=1) as response:
            if json.load(response).get("online", {}).get("state") == "checking":
                raise RpcError("Wait for the update check to finish before closing Houston.")
    except (OSError, ValueError):
        pass  # Closing Houston can also start an offline Launchpad.

    if "namMode" in params:
        mode = params["namMode"]
        if mode not in ("legacy", "single", "lite"):
            raise RpcError("Choose a supported NAM mode.")
        request = Request(f"http://127.0.0.1:{port}/api/system/nam-mode",
                          data=json.dumps({"mode": mode}).encode(),
                          headers={"Content-Type": "application/json"})
        try:
            with urlopen(request, timeout=5) as response:
                saved = json.load(response)
            if saved.get("mode") != mode or not saved.get("ok"):
                raise RpcError("Launchpad could not save the selected NAM mode.")
        except (OSError, ValueError) as exc:
            raise RpcError("Unable to save NAM mode in Launchpad. Houston is still open.") from exc

    # Return any borrowed virtual loops while Houston still owns the route.
    with context.runtime_services_lock:
        pads = context.runtime_services.get("sample_pads")
    if pads:
        pads.shutdown_service()

    # The managed Guitarix services survive Houston. Clear their live scenes
    # while the backend still owns the RPC sockets and knows the active racks.
    if context.audio_session is not None:
        try:
            context.audio_session.clear_stacks_for_launchpad()
        except Exception as exc:
            raise RpcError(f"Could not clear Guitarix before returning to Launchpad: {exc}") from exc

    # Release the shared UART listener before Launchpad starts polling it.
    stop_footswitch_listener()
    if params.get("page") == "system":
        _launch_detached_script(script, "system")
    else:
        _launch_detached_script(script)
    _set_system_status(
        action="close",
        state="running",
        message="Returning to Launchpad...",
        details=[f"Executing {script.name}"],
        is_running=True,
    )
    return dict(_SYSTEM_ACTION_STATUS)


def _method_system_action(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    action = str(params.get("action", "")).strip().lower()
    if action in ("close", "kill"):
        return _method_system_shutdown(context, params)
    if action in ("shutdown", "restart"):
        if os.environ.get("HOUSTON_POWER_VIA_LAUNCHPAD") == "1":
            # The service serializes power requests with the shared updater.
            port = os.environ.get("LAUNCHPAD_PORT", "8764")
            request = Request(f"http://127.0.0.1:{port}/api/system/power",
                              data=json.dumps({"action": action}).encode(),
                              headers={"Content-Type": "application/json"})
            try:
                with urlopen(request, timeout=5) as response:
                    status = json.load(response)
            except HTTPError as exc:
                raise RpcError(json.load(exc).get("message") or "Device power request failed.") from exc
            except (OSError, ValueError) as exc:
                raise RpcError("Unable to reach device power controls.") from exc
            _set_system_status(action=action, state=status["state"], message=status["message"],
                               details=[], is_running=status["isRunning"])
            return dict(_SYSTEM_ACTION_STATUS)
        script = _repo_script("system_power.sh")
        if not script.exists():
            raise RpcError(f"Missing power script: {script}")
        _launch_detached_script(script, action, delay_seconds=0.15)
        verb = "Shutting down" if action == "shutdown" else "Restarting"
        _set_system_status(
            action=action,
            state="running",
            message=f"{verb} Artemis…",
            details=[f"Executing {script.name} {action}"],
            is_running=True,
        )
        return dict(_SYSTEM_ACTION_STATUS)

    _set_system_status(
        action=action,
        state="error",
        message=f"System action '{action}' is not configured yet.",
        details=[],
        is_running=False,
    )
    return dict(_SYSTEM_ACTION_STATUS)


def _method_system_status(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    return dict(_SYSTEM_ACTION_STATUS)


def _method_sample_pads(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    action = params.get("action", "")
    with context.runtime_services_lock:
        service = context.runtime_services.get("sample_pads")
        if service is None:
            if action == "stop":
                return {"samplePads": {}}
            if action != "prepare":
                raise RpcError("Open Sample Pads before playing.")
            from plugins.sample_pads import SamplePads
            route = _performance_audio_route(context)

            def read_route():
                peers = resident_audio_session(context).jack_connection_map()
                return peers, _post_guitarix_output_ports(list(peers))

            service = SamplePads(
                context.root / "run/sample-pads", jack_graph, _post_guitarix_output_ports,
                read_route=read_route,
                prepare_route=lambda: route.acquire("pads", "post"),
                release_route=lambda: route.relinquish("pads"),
            )
            context.runtime_services["sample_pads"] = service
    try:
        return {"samplePads": service.action(action, params)}
    except (OSError, RuntimeError, ValueError) as exc:
        raise RpcError(str(exc)) from exc


def _method_plugin_recorder8_ensure(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    try:
        service = _recorder8_service(context)
        recorder_info = service.ensure_service()
        # Song saves inspect the recorder even when its controls have never
        # opened. Starting its state stream must not claim capture routing:
        # that would rebuild JACK taps on every subsequent preset switch.
        if _param_bool(params.get("configureRouting"), default=True):
            recorder_info = {
                **recorder_info,
                "routing": service.configure_routing(
                    service.routing_source,
                    mono_input_channel=_recorder8_mono_input_channel(context),
                ),
            }
        return {"recorder8": {**recorder_info, "state": service.state()}}
    except Exception as exc:
        raise RpcError(str(exc)) from exc


def _method_plugin_recorder8_state(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    if params.get("ifRunning"):
        with context.runtime_services_lock:
            recorder = context.runtime_services.get("recorder8")
        if recorder is None or recorder.process is None or recorder.process.poll() is not None:
            return {"recorder8": {"running": False}}
    try:
        service = _recorder8_service(context)
        return {"recorder8": {"state": service.state()}}
    except Exception as exc:
        raise RpcError(str(exc)) from exc


def _method_plugin_recorder8_routing_release(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    try:
        with context.runtime_services_lock:
            candidate = context.runtime_services.get("recorder8")
            service = candidate if isinstance(candidate, Recorder8Bridge) else None
        restored = service.release_routing_if_idle() if service else False
        return {"recorder8": {"routingReleased": restored}}
    except Exception as exc:
        raise RpcError(str(exc)) from exc


def _method_plugin_recorder8_action(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    action = str(params.get("action", "")).strip()
    action_params = params.get("params", {})
    if not isinstance(action_params, dict):
        raise RpcError("recorder8 action params must be an object.")
    try:
        service = _recorder8_service(context)
        return {"recorder8": service.action(action, action_params)}
    except Exception as exc:
        raise RpcError(str(exc)) from exc


def _method_plugin_tuner_ensure(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    # Audio transitions also look up services. Never hold the registry lock
    # while waiting for them; keep tuner discovery/exit serialized separately.
    with context.tuner_lifecycle_lock:
        return _ensure_tuner(context, params)


def _ensure_tuner(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    try:
        audio_session = resident_audio_session(context)
        opening_generation = audio_session.status().get("generation")
        route_state = context.firmware_routes.status()
        service = _tuner_service(context)
        tuner_info = service.ensure_service()
        if context.tuner_route_restore_state is None:
            opening_route = route_state.get("applied")
            if route_state.get("status") != "known" or not isinstance(opening_route, dict):
                raise RpcError("Tuner requires a confirmed firmware route.")
            from .artemis_acp_runtime import firmware_route_capabilities
            independent = "virtualRoute" in opening_route or firmware_route_capabilities()["independentVirtualRouting"]
            if independent:
                # Capture clean inputs at the independent PRE sites without
                # moving the preset's physical pedals or losing saved positions.
                capture_route = {
                    **opening_route,
                    "routeIov": int(opening_route["routeIov"]) & ~0x0A,
                    "virtualRoute": {"v1": 1, "v2": 4},
                }
            else:
                # Legacy firmware requires paired capture anchors first on
                # each bus, with their physical members bypassed.
                capture_slots = next(code for code, slots in route_slot_code_map().items() if slots == "10000200")
                capture_route = {
                    **opening_route,
                    "routeIov": int(opening_route["routeIov"]) & ~0x0A,
                    "routeSlots": capture_slots,
                    "routeMisc": int(opening_route["routeMisc"]) | 0xC0,
                }
            if "bypassEnabled" in params:
                capture_route["routeMisc"] = (
                    int(capture_route["routeMisc"]) & ~0x01
                ) | (0 if _param_bool(params["bypassEnabled"]) else 1)
            result = audio_session.update_virtual_loops(
                route_override=capture_route,
                group="tuner",
                expected_generation=opening_generation,
            )
            if result.get("superseded"):
                raise RpcError("Tuner capture route was superseded; retry opening the tuner.")
            context.tuner_route_restore_state = dict(opening_route)
            context.tuner_capture_route = capture_route
            context.tuner_capture_generation = result["generation"]
    except Exception as exc:
        raise RpcError(str(exc)) from exc

    try:
        routing = service.configure_routing()
        tuner_payload = {**tuner_info, "routing": routing}
    except Exception as exc:
        tuner_payload = {**tuner_info, "routingError": str(exc)}
    return {"tuner": tuner_payload}


def _method_plugin_tuner_stop(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    """Restore direct audio routing and stop the tuner when its UI is dismissed."""
    with context.tuner_lifecycle_lock:
        keep_alive = _param_bool(params.get("keepAlive"), default=False)
        with context.runtime_services_lock:
            assignments = context.runtime_services.get("preset-expression-assignments")
        if isinstance(assignments, PresetExpressionAssignmentRuntime) and assignments.modifiers.needs_input():
            keep_alive = True
        with context.runtime_services_lock:
            service = (
                context.runtime_services.get("tuner")
                if keep_alive else context.runtime_services.pop("tuner", None)
            )
        restore_state = context.tuner_route_restore_state
        capture_route = context.tuner_capture_route
        capture_generation = context.tuner_capture_generation
        errors: list[str] = []
        if restore_state is not None:
            try:
                current = context.firmware_routes.status().get("applied")
                audio_session = resident_audio_session(context)
                # A song/preset switch can supersede the temporary tuner route.
                # Never restore an old preset's topology over that newer scene.
                if isinstance(current, dict) and isinstance(capture_route, dict) and (
                    audio_session.status().get("generation") == capture_generation
                    and current.get("routeIov") == capture_route.get("routeIov")
                    and current.get("routeSlots") == capture_route.get("routeSlots")
                    and current.get("virtualRoute") == capture_route.get("virtualRoute")
                    and current.get("physicalOrder") == capture_route.get("physicalOrder")
                    and (int(current.get("routeMisc", 0)) & ~0x03)
                    == (int(capture_route.get("routeMisc", 0)) & ~0x03)
                ):
                    # Release tuner mute in the same transaction as the saved
                    # topology. A newer preset owns its own mute state and is
                    # never changed by this cleanup.
                    restored_route = {
                        **restore_state,
                        "routeMisc": (int(restore_state["routeMisc"]) & ~0x03)
                        | (int(restore_state["routeMisc"]) & 0x01)
                        | (int(current["routeMisc"]) & 0x02),
                    }
                    result = audio_session.update_virtual_loops(
                        route_override=restored_route,
                        group="tuner",
                        expected_generation=capture_generation,
                    )
                    if result.get("superseded"):
                        restore_state = None
                else:
                    restore_state = None
            except Exception as exc:
                errors.append(f"could not restore virtual-loop relays: {exc}")

        if not errors:
            context.tuner_route_restore_state = None
            context.tuner_capture_route = None
            context.tuner_capture_generation = None

        # Audio must be back on its preset before waiting for the analyser
        # process to exit. The analyser is an input-only JACK side tap.
        if isinstance(service, TunerServiceBridge) and not keep_alive:
            try:
                service.shutdown_service()
            except Exception as exc:
                errors.append(str(exc))

    if errors:
        raise RpcError("; ".join(errors))
    return {
        "tuner": {
            "stopped": not keep_alive,
            "retained": keep_alive and isinstance(service, TunerServiceBridge),
            "wasRunning": isinstance(service, TunerServiceBridge),
            "virtualLoopsRestored": restore_state is not None,
        }
    }


def _method_guitarix_spectrum(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    """Resolve resident telemetry without touching JACK or the preset RPC socket."""
    stack = _normalise_stack_id(params.get("stackId", "primary"))
    port = _guitarix_port_for_stack(stack)
    if not 0 < port <= 55535:
        raise RpcError("Guitarix RPC port cannot provide a spectrum endpoint.")
    return {"spectrum": {"apiUrl": f"http://127.0.0.1:{port + 10000}",
                         "source": "guitarix", "stackId": stack}}


def _method_plugin_spectrum_ensure(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    try:
        service = _spectrum_service(context)
        service_info = service.ensure_service()
    except Exception as exc:
        raise RpcError(str(exc)) from exc
    try:
        requested_stack = params.get("stackId", params.get("stack_id"))
        source_override = None
        if requested_stack is not None:
            stack_id = _normalise_stack_id(requested_stack)
            source_override = _spectrum_source_ports(context, stack_id)
        routing = (
            service.configure_routing(source_override=source_override)
            if source_override is not None
            else service.configure_routing()
        )
        return {
            "spectrum": {
                **service_info,
                "routing": routing,
            }
        }
    except Exception as exc:
        # Telemetry remains usable (and the page should remain online) even
        # while JACK ports are still settling or audio routing needs repair.
        return {"spectrum": {**service_info, "routingError": str(exc)}}


def _method_plugin_spectrum_stop(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    with context.runtime_services_lock:
        service = context.runtime_services.pop("spectrum", None)
    if isinstance(service, SpectrumServiceBridge):
        try:
            service.shutdown_service()
        except Exception as exc:
            raise RpcError(str(exc)) from exc
    return {"spectrum": {"stopped": True, "wasRunning": isinstance(service, SpectrumServiceBridge)}}


def _method_plugin_compressor_ensure(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    try:
        service = _compressor_service(context)
        service_info = service.ensure_service()
    except Exception as exc:
        raise RpcError(str(exc)) from exc
    try:
        requested_stack = params.get("stackId", params.get("stack_id"))
        source_override = None
        if requested_stack is not None:
            stack_id = _normalise_stack_id(requested_stack)
            source_override = _compressor_source_ports(context, stack_id)
        routing = (
            service.configure_routing(source_override=source_override)
            if source_override is not None
            else service.configure_routing()
        )
        return {"compressor": {**service_info, "routing": routing}}
    except Exception as exc:
        return {"compressor": {**service_info, "routingError": str(exc)}}


def _method_plugin_compressor_stop(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    with context.runtime_services_lock:
        service = context.runtime_services.pop("compressor", None)
    if isinstance(service, CompressorServiceBridge):
        try:
            service.shutdown_service()
        except Exception as exc:
            raise RpcError(str(exc)) from exc
    return {"compressor": {"stopped": True, "wasRunning": isinstance(service, CompressorServiceBridge)}}


def _method_plugin_recorder8_routing_configure(context: BackendContext, params: dict[str, Any]) -> dict[str, Any]:
    source = str(params.get("source", "post")).strip().lower()
    try:
        service = _recorder8_service(context)
        service.ensure_service()
        routing = service.configure_routing(
            source,
            mono_input_channel=_recorder8_mono_input_channel(context),
        )
        return {"recorder8": {"routing": routing, "state": service.state()}}
    except Exception as exc:
        raise RpcError(str(exc)) from exc


METHODS = {
    "tone3000.auth.status": _tone3000_rpc("status"),
    "tone3000.auth.start": _tone3000_rpc("start"),
    "tone3000.auth.poll": _tone3000_rpc("poll"),
    "tone3000.auth.cancel": _tone3000_rpc("cancel"),
    "tone3000.auth.logout": _tone3000_rpc("logout"),
    "tone3000.search": _tone3000_rpc("search"),
    "tone3000.models": _tone3000_rpc("models"),
    "tone3000.download": _tone3000_rpc("download"),
    "capture.status": _capture_rpc("status"),
    "capture.start": _capture_rpc("start"),
    "capture.cancel": _capture_rpc("cancel"),
    "capture.retry": _capture_rpc("retry"),
    "capture.remove": _capture_rpc("remove"),
    "capture.train": _capture_rpc("train"),
    "capture.preview": _capture_rpc("preview"),
    "capture.previewTick": _capture_rpc("preview_tick"),
    "capture.endPreview": _capture_rpc("end_preview"),
    "capture.seen": _capture_rpc("seen"),
    "capture.download": _capture_rpc("download"),
    "runtime.harmoniser.status": _method_runtime_harmoniser_status,
    "bank.editor": _method_bank_editor,
    "bank.list": _method_bank_list,
    "bank.saveMixer": _method_bank_save_mixer,
    "bank.saveSnapshot": _method_bank_save_snapshot,
    "bank.duplicateSnapshot": _method_bank_duplicate_snapshot,
    "bank.updateMetadata": _method_bank_update_metadata,
    "bank.previewDraft": _method_bank_preview_draft,
    "bank.saveDraft": _method_bank_save_draft,
    "object.create": _method_object_create,
    "object.save": _method_object_save,
    "object.load": _method_object_load,
    "object.list": _method_object_list,
    "object.delete": _method_object_delete,
    "object.collection.sync": _method_object_collection_sync,
    "object.copy": _method_object_copy,
    "object.purge": _method_object_purge,
    "object.merge": _method_object_merge,
    "object.packets": _method_object_packets,
    "state.save": _method_state_save,
    "state.load": _method_state_load,
    "state.delete": _method_state_delete,
    "catalog.virtualPedals": _method_catalog_virtual_pedals,
    "catalog.ampAssets": _method_catalog_amp_assets,
    "catalog.ampAsset.rename": _method_catalog_amp_asset_rename,
    "catalog.toneCollection.set": _method_catalog_tone_collection,
    "catalog.namImports": _method_catalog_nam_imports,
    "catalog.namImport.commit": _method_catalog_nam_import_commit,
    "runtime.shuttle.rack": shuttle.active_rack,
    "runtime.virtualStack.audition": _method_runtime_virtual_stack_audition,
    "runtime.virtualStack.sync": _method_runtime_virtual_stack_sync,
    "runtime.songScenes.prepare": _method_runtime_song_scenes_prepare,
    "runtime.songScenes.preset": _method_runtime_song_scenes_preset,
    "runtime.songScenes.status": _method_runtime_song_scenes_status,
    "runtime.songScenes.activate": _method_runtime_song_scenes_activate,
    "runtime.songScenes.clear": _method_runtime_song_scenes_clear,
    "runtime.presetScene.activate": _method_runtime_preset_scene_activate,
    "runtime.presetScene.deactivate": _method_runtime_preset_scene_deactivate,
    "runtime.expressionAssignments.set": _method_runtime_expression_assignments_set,
    "runtime.modifiers.status": _method_runtime_modifiers_status,
    "runtime.audioHealth.status": _audio_health,
    "runtime.audioHealth.retry": _retry_audio,
    "runtime.support.export": _export_support,
    "runtime.audioSession.status": _method_runtime_audio_session_status,
    "runtime.virtualPedal.parameter.set": _method_runtime_virtual_pedal_parameter_set,
    "runtime.virtualSplits.set": _method_runtime_virtual_splits_set,
    "runtime.virtualPedal.parameter.preview": _method_runtime_virtual_pedal_parameter_preview,
    "runtime.virtualPedal.enabled.set": _method_runtime_virtual_pedal_enabled_set,
    "runtime.virtualPedal.namFile.set": _method_runtime_virtual_pedal_nam_file_set,
    "runtime.virtualAmp.stage.set": _method_runtime_virtual_amp_stage_set,
    "runtime.virtualAmp.stage.status": _method_runtime_virtual_amp_stage_status,
    "loading.dismiss": _method_loading_screen_dismiss,
    "paths.defaults": _method_paths_defaults,
    "system.health": _method_system_health,
    "wifi.list": _method_wifi_list,
    "wifi.connect": _method_wifi_connect,
    "display.brightness.get": _method_display_brightness_get,
    "display.brightness.set": _method_display_brightness_set,
    "runtime.led.colors.set": _method_runtime_led_colors_set,
    "runtime.led.brightness.get": _method_runtime_led_brightness_get,
    "runtime.led.brightness.set": _method_runtime_led_brightness_set,
    "runtime.led.whiteBalance.set": _method_runtime_led_white_balance_set,
    "runtime.led.operation.run": _method_runtime_led_operation_run,
    "runtime.inputBuffers.get": _method_runtime_input_buffers_get,
    "runtime.inputBuffers.set": _method_runtime_input_buffers_set,
    "runtime.presetSettings.get": _method_runtime_preset_settings_get,
    "runtime.presetSettings.set": _method_runtime_preset_settings_set,
    "runtime.ctrlOutputs.set": _method_runtime_ctrl_outputs_set,
    "runtime.ctrlOutputs.get": _method_runtime_ctrl_outputs_get,
    "runtime.tunerHardwareBypass.set": _method_runtime_tuner_hardware_bypass_set,
    "runtime.firmwareCommands.send": _method_runtime_firmware_commands_send,
    "runtime.firmwareRoute.apply": _method_runtime_firmware_route_apply,
    "runtime.firmwareRoute.status": _method_runtime_firmware_route_status,
    "runtime.firmwareRoute.capabilities": _method_runtime_firmware_route_capabilities,
    "runtime.firmwareRoute.restore": _method_runtime_firmware_route_restore,
    "runtime.presetMidi.send": _method_runtime_preset_midi_send,
    "runtime.midiReceiveMode.set": _method_runtime_midi_receive_mode_set,
    "runtime.tempo.status": _method_runtime_tempo_status,
    "runtime.tempo.set": _method_runtime_tempo_set,
    "runtime.midiClockOutput.status": _method_runtime_midi_clock_output_status,
    "runtime.midiClockOutput.start": _method_runtime_midi_clock_output_start,
    "runtime.midiClockOutput.stop": _method_runtime_midi_clock_output_stop,
    "midi.map.get": _method_midi_map_get,
    "midi.library.list": _method_midi_library_list,
    "midi.library.get": _method_midi_library_get,
    "midi.library.save": _method_midi_library_save,
    "midi.library.favourite": _method_midi_library_favourite,
    "runtime.mixer.control": _method_runtime_mixer_control,
    "runtime.mixer.level.preview": _method_runtime_mixer_level_preview,
    "runtime.control.status": _method_runtime_control_status,
    "runtime.performance.status": _method_runtime_performance_status,
    "runtime.performance.interaction.mark": _method_runtime_performance_interaction_mark,
    "runtime.performance.browser.sample": _method_runtime_performance_browser_sample,
    "system.shutdown": _method_system_shutdown,
    "system.action": _method_system_action,
    "system.status": _method_system_status,
    "plugins.samplePads": _method_sample_pads,
    "plugins.recorder8.ensure": _method_plugin_recorder8_ensure,
    "plugins.recorder8.state": _method_plugin_recorder8_state,
    "plugins.recorder8.action": _method_plugin_recorder8_action,
    "plugins.recorder8.routing.release": _method_plugin_recorder8_routing_release,
    "plugins.tuner.ensure": _method_plugin_tuner_ensure,
    "plugins.tuner.stop": _method_plugin_tuner_stop,
    "plugins.spectrum.guitarix": _method_guitarix_spectrum,
    "plugins.spectrum.ensure": _method_plugin_spectrum_ensure,
    "plugins.spectrum.stop": _method_plugin_spectrum_stop,
    "plugins.compressor.ensure": _method_plugin_compressor_ensure,
    "plugins.compressor.stop": _method_plugin_compressor_stop,
    "plugins.recorder8.routing.configure": _method_plugin_recorder8_routing_configure,
}


# These successful calls can change live audio/control state without replacing
# the immutable prepared-song payload.  Invalidate only the applied-state
# shortcuts so the next prepared selection restores its authoritative scene.
_PREPARED_SCENE_RUNTIME_MUTATIONS = frozenset(
    {
        "runtime.virtualStack.sync",
        "runtime.presetScene.activate",
        "runtime.presetScene.deactivate",
        "runtime.virtualPedal.parameter.set",
        "runtime.virtualSplits.set",
        "runtime.virtualPedal.parameter.preview",
        "runtime.virtualPedal.enabled.set",
        "runtime.virtualPedal.namFile.set",
        "runtime.virtualAmp.stage.set",
        "runtime.ctrlOutputs.set",
        "runtime.inputBuffers.set",
        "runtime.presetSettings.set",
        "runtime.tunerHardwareBypass.set",
        "runtime.firmwareCommands.send",
        "runtime.firmwareRoute.apply",
        "runtime.firmwareRoute.restore",
        "runtime.presetMidi.send",
        "runtime.mixer.control",
        "runtime.mixer.level.preview",
        "plugins.tuner.ensure",
        "plugins.tuner.stop",
        "plugins.recorder8.ensure",
        "plugins.recorder8.routing.configure",
        "plugins.samplePads",
    }
)

_PREPARED_SCENE_RESIDENT_POOL_MUTATIONS = frozenset(
    {
        "runtime.virtualStack.sync",
        "runtime.presetScene.activate",
        "runtime.presetScene.deactivate",
        "runtime.virtualPedal.enabled.set",
        "runtime.virtualPedal.namFile.set",
        "runtime.virtualAmp.stage.set",
    }
)


def _mutates_prepared_scene_runtime(method: str, params: dict[str, Any]) -> bool:
    if method not in _PREPARED_SCENE_RUNTIME_MUTATIONS:
        return False
    if method == "plugins.samplePads":
        return params.get("action") in {"prepare", "stop"}
    if method == "runtime.mixer.control":
        return str(params.get("action", "")).strip().lower() != "status"
    return True


def _conflicts_with_capture(method: str) -> bool:
    if method.endswith((".get", ".status", ".capabilities")):
        return False
    if method.startswith(("runtime.performance.", "runtime.led.")):
        return False
    return method.startswith(("runtime.", "plugins.", "tone3000.auth.")) or method in {
        "capture.start", "capture.preview", "system.action", "system.shutdown",
    }


def dispatch(method: str, params: dict[str, Any] | None = None, context: BackendContext | None = None) -> dict[str, Any]:
    """Dispatch one RPC method and return its result payload."""

    if not isinstance(method, str) or not method.strip():
        raise RpcError("method is required.")
    if params is None:
        params = {}
    if not isinstance(params, dict):
        raise RpcError("params must be an object.")
    handler = METHODS.get(method)
    if handler is None:
        raise RpcError(f"Unknown method: {method}")
    active_context = context or BackendContext()
    active_context.begin_dispatch(method)
    try:
        if method in {"runtime.inputBuffers.set", "runtime.presetSettings.set"}:
            # A lost ACK may still have moved the relay. Do not allow a later
            # recall to skip restoring its saved setting after a failed write.
            active_context.prepared_song_scenes.mark_runtime_dirty(resident_pool_dirty=False)
        result = handler(active_context, params)
        if _mutates_prepared_scene_runtime(method, params):
            active_context.prepared_song_scenes.mark_runtime_dirty(
                resident_pool_dirty=method in _PREPARED_SCENE_RESIDENT_POOL_MUTATIONS
            )
        return result
    finally:
        active_context.end_dispatch(method)


def health(context: BackendContext | None = None) -> dict[str, Any]:
    """Return health metadata for HTTP clients."""

    active_context = context or BackendContext()
    with active_context.runtime_services_lock:
        heartbeat = active_context.runtime_services.get("firmware-heartbeat")
    heartbeat_status = heartbeat.status() if callable(getattr(heartbeat, "status", None)) else None
    return {
        "service": "houston-backend",
        "apiVersion": "0.9-sockets-v1",
        "dataRoot": str(active_context.root),
        "objectTypes": registered_types(),
        "firmwareHeartbeat": heartbeat_status,
    }
