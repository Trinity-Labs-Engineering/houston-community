"""Lifecycle, OSC control, persistence, and JACK insertion for recorder8."""

from __future__ import annotations

from datetime import datetime, timezone
import json
import math
import os
from pathlib import Path
import platform
import re
import signal
import shlex
import shutil
import socket
import struct
import subprocess
import tempfile
import threading
import time
from typing import Any, Callable, Iterable


from .mixdown import bounce


DEFAULT_JACK_CLIENT_NAME = "recorder8"
# recorder8's stock/Groovebox port is 17801. Houston uses a distinct default so
# both products can be developed on the same host without stealing commands.
DEFAULT_OSC_PORT = 17808
STATE_STALE_SECONDS = 2.0
IMPORT_AUDIO_EXTENSIONS = {".mp3", ".wav", ".flac"}
TRACK_COUNT = 8
LOOP_STATE_ATTEMPTS = 3
STORAGE_RESERVE_BYTES = 64 * 1024 * 1024
VALID_SIGNATURE_DENOMINATORS = {2, 4, 8, 16, 32, 64, 128}


def _env_int(name: str, default: int) -> int:
    try:
        return int(os.getenv(name, str(default)))
    except (TypeError, ValueError):
        return int(default)


def _osc_string(value: str) -> bytes:
    encoded = value.encode("utf-8") + b"\0"
    return encoded + (b"\0" * ((-len(encoded)) % 4))


def _osc_message(address: str, arguments: Iterable[Any] = ()) -> bytes:
    tags = [","]
    values: list[bytes] = []
    for argument in arguments:
        if isinstance(argument, bool):
            tags.append("i")
            values.append(struct.pack(">i", int(argument)))
        elif isinstance(argument, int):
            tags.append("i")
            values.append(struct.pack(">i", argument))
        elif isinstance(argument, float):
            tags.append("f")
            values.append(struct.pack(">f", argument))
        elif isinstance(argument, str):
            tags.append("s")
            values.append(_osc_string(argument))
        else:
            raise TypeError(f"Unsupported OSC argument: {type(argument).__name__}")
    return b"".join((_osc_string(address), _osc_string("".join(tags)), *values))


def _normalised_machine_name(machine: str) -> str:
    value = str(machine or "").strip().lower()
    return {"amd64": "x86_64", "x86-64": "x86_64", "arm64": "aarch64"}.get(value, value)


def _binary_machine_name(binary_path: Path) -> str | None:
    try:
        with binary_path.open("rb") as binary:
            header = binary.read(20)
    except OSError:
        return None
    if len(header) < 20 or header[:4] != b"\x7fELF":
        return None
    byte_order = "little" if header[5] == 1 else "big"
    machine_id = int.from_bytes(header[18:20], byte_order)
    return {62: "x86_64", 183: "aarch64"}.get(machine_id)


def _iso_now() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def _recording_token(value: Any, fallback: str = "houston-live-loop") -> str:
    token = re.sub(r"[^a-z0-9]+", "-", str(value or "").strip().lower()).strip("-")
    return (token[:80] or fallback)


def _portable_filename_component(value: Any, fallback: str = "Untitled Song") -> str:
    """Keep user-facing names readable on Linux, exFAT, Windows, and macOS."""
    component = re.sub(r'[<>:"/\\|?*\x00-\x1f]+', "-", str(value or "").strip())
    component = re.sub(r"\s+", " ", component).strip(" .-")[:96].rstrip(" .-")
    if not component:
        component = fallback
    if component.split(".", 1)[0].upper() in {
        "CON", "PRN", "AUX", "NUL", *(f"COM{index}" for index in range(1, 10)), *(f"LPT{index}" for index in range(1, 10)),
    }:
        component = f"Song-{component}"
    return component


def _timing_value(value: Any, minimum: int, maximum: int, label: str) -> int:
    try:
        parsed = int(value)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"{label} must be an integer between {minimum} and {maximum}.") from exc
    if parsed < minimum or parsed > maximum:
        raise ValueError(f"{label} must be between {minimum} and {maximum}.")
    return parsed


class Recorder8Bridge:
    """Own one recorder8 process and expose a stable Houston state contract."""

    def __init__(
        self,
        workspace_root: Path,
        plugin_logs_dir: Path,
        recordings_dir: Path,
        imports_dir: Path,
        runtime_dir: Path,
        plugin_startup_timeout_seconds: float,
        *,
        jack_list_ports: Callable[[], list[str]],
        jack_port_exists: Callable[[str], bool],
        jack_connections: Callable[[str], list[str]],
        jack_connect_if_needed: Callable[[str, str], None],
        jack_disconnect_if_needed: Callable[[str, str], None],
        pre_guitarix_entry_ports: Callable[[], list[str]],
        preferred_pre_guitarix_input_sources: Callable[[tuple[str, ...]], list[str]],
        post_guitarix_output_ports: Callable[[], list[str]],
        on_tempo_change: Callable[[float], Any] | None = None,
        prepare_capture_route: Callable[[str], None] | None = None,
        release_capture_route: Callable[[], None] | None = None,
        prepare_click_route: Callable[[], None] | None = None,
        release_click_route: Callable[[], None] | None = None,
        prepare_runtime: Callable[[], None] | None = None,
    ) -> None:
        self._workspace_root = workspace_root.resolve()
        self._plugin_logs_dir = plugin_logs_dir.resolve()
        self._recordings_dir = recordings_dir.resolve()
        self._imports_dir = imports_dir.resolve()
        self._runtime_dir = runtime_dir.resolve()
        self._startup_timeout_seconds = max(1.0, float(plugin_startup_timeout_seconds))
        self._osc_port = max(1, _env_int("HOUSTON_RECORDER8_OSC_PORT", DEFAULT_OSC_PORT))
        explicit_state = os.getenv("HOUSTON_RECORDER8_STATE_FILE", "").strip()
        self._state_path = (
            Path(explicit_state).expanduser().resolve()
            if explicit_state
            else Path(tempfile.gettempdir()) / f"houston-recorder8-{os.getpid()}-{self._osc_port}.json"
        )
        self._log_path = self._plugin_logs_dir / ".recorder8.log"
        self._process: subprocess.Popen[bytes] | None = None
        self._log_handle: Any | None = None
        self._lock = threading.RLock()
        self._sync_sequence = 0
        self._routing_source = "post"
        self._routing_input_channel: int | None = None
        self._track_record_sources: dict[int, str] = {}
        self._tempo_bpm: float | None = None
        self._tempo_source = "unset"
        self._tempo_song_id: str | None = None
        self._on_tempo_change = on_tempo_change
        self._click_enabled = False
        self._prepare_click_route = prepare_click_route
        self._release_click_route = release_click_route
        self._prepare_runtime = prepare_runtime
        self._prepare_capture_route = prepare_capture_route
        self._release_capture_route = release_capture_route
        self._awaiting_tempo_discovery_reset = False
        self._count_in_enabled = False
        self._signature_numerator = 4
        self._signature_denominator = 4
        self._count_in_bars = 1
        self._routing_applied = False
        self._input_routing_applied = False
        self._clean_sources: list[str] = []
        self._entry_ports: list[str] = []
        self._post_outputs: list[str] = []
        self._post_destinations: list[list[str]] = []
        self._last_port_payload: dict[str, str] = {}
        self._jack_list_ports = jack_list_ports
        self._jack_port_exists = jack_port_exists
        self._jack_connections = jack_connections
        self._jack_connect_if_needed = jack_connect_if_needed
        self._jack_disconnect_if_needed = jack_disconnect_if_needed
        self._pre_guitarix_entry_ports = pre_guitarix_entry_ports
        self._preferred_pre_guitarix_input_sources = preferred_pre_guitarix_input_sources
        self._post_guitarix_output_ports = post_guitarix_output_ports

    @property
    def process(self) -> subprocess.Popen[bytes] | None:
        return self._process

    @property
    def recordings_dir(self) -> Path:
        return self._recordings_dir

    @property
    def imports_dir(self) -> Path:
        return self._imports_dir

    @property
    def state_path(self) -> Path:
        return self._state_path

    @property
    def routing_source(self) -> str:
        return self._routing_source

    def _binary_candidates(self) -> list[Path]:
        candidates: list[Path] = []
        explicit = os.getenv("HOUSTON_RECORDER8_BINARY", "").strip()
        if explicit:
            path = Path(explicit).expanduser()
            candidates.append(path.resolve() if path.is_absolute() else (self._workspace_root / path).resolve())

        # plugin.sh stages the target binary here so it is versioned alongside
        # Houston and is available immediately after a pull on the appliance.
        candidates.append(self._workspace_root / "plugins" / "recorder8" / "bin" / "recorder8")

        groovebox_root = (self._workspace_root.parent / "groovebox").resolve()
        bundle_root = self._workspace_root.parents[1]
        for build_name in ("build-arm64", "build-aarch64", "build-native", "build"):
            for configuration in ("Release", "RelWithDebInfo", "Debug"):
                candidates.append(
                    groovebox_root
                    / "plugins"
                    / "recorder8"
                    / build_name
                    / "recorder8_artefacts"
                    / configuration
                    / "Standalone"
                    / "recorder8"
                )
        candidates.extend([bundle_root / "recorder8", Path("/usr/local/bin/recorder8"), Path("/usr/bin/recorder8")])
        return candidates

    def _resolve_binary(self) -> Path:
        host_machine = _normalised_machine_name(platform.machine())
        incompatible: list[tuple[Path, str]] = []
        for candidate in self._binary_candidates():
            if not candidate.is_file():
                continue
            binary_machine = _binary_machine_name(candidate)
            if binary_machine and host_machine and binary_machine != host_machine:
                incompatible.append((candidate, binary_machine))
                continue
            if not os.access(candidate, os.X_OK):
                candidate.chmod(candidate.stat().st_mode | 0o111)
            return candidate
        if incompatible:
            details = ", ".join(f"{path} ({machine})" for path, machine in incompatible)
            raise RuntimeError(
                f"recorder8 is not available for this {host_machine or 'unknown'} host. "
                f"Incompatible candidates: {details}"
            )
        raise RuntimeError(
            "Could not find recorder8. Run ./plugin.sh recorder to populate "
            "plugins/recorder8/bin/recorder8, or set HOUSTON_RECORDER8_BINARY."
        )

    def _launch_command(self, binary: Path) -> list[str]:
        direct = [str(binary)]
        headless = os.getenv("HOUSTON_RECORDER8_HEADLESS", "1").strip().lower() not in {"0", "false", "no", "off"}
        xvfb_run = shutil.which("xvfb-run")
        if headless and xvfb_run:
            return [xvfb_run, "--auto-servernum", "--server-args=-screen 0 1280x720x24", *direct]
        return direct

    def _close_log(self) -> None:
        if self._log_handle is None:
            return
        try:
            self._log_handle.close()
        except Exception:
            pass
        self._log_handle = None

    def _read_log_tail(self) -> str:
        try:
            lines = self._log_path.read_text(encoding="utf-8", errors="ignore").splitlines()
            return lines[-1].strip() if lines else ""
        except OSError:
            return ""

    def _reap(self) -> None:
        if self._process is not None and self._process.poll() is not None:
            self._process = None
            self._clear_click_route()
            self._close_log()

    @staticmethod
    def _terminate_process(process: subprocess.Popen[bytes]) -> None:
        if process.poll() is not None:
            return
        try:
            process_group = os.getpgid(process.pid)
            if process_group != process.pid:
                raise RuntimeError("recorder8 process group is not isolated")
            os.killpg(process_group, signal.SIGTERM)
        except (OSError, RuntimeError):
            process.terminate()
        try:
            process.wait(timeout=3.0)
            return
        except subprocess.TimeoutExpired:
            pass
        try:
            process_group = os.getpgid(process.pid)
            if process_group == process.pid:
                os.killpg(process_group, signal.SIGKILL)
            else:
                process.kill()
        except OSError:
            process.kill()
        process.wait(timeout=2.0)

    def _read_raw_state(self, *, require_fresh: bool = True) -> dict[str, Any] | None:
        try:
            stat = self._state_path.stat()
            if require_fresh and time.time() - stat.st_mtime > STATE_STALE_SECONDS:
                return None
            payload = json.loads(self._state_path.read_text(encoding="utf-8"))
        except (OSError, ValueError, TypeError):
            return None
        return payload if isinstance(payload, dict) and payload.get("ready") is True else None

    def _state_mtime(self) -> int:
        try:
            return self._state_path.stat().st_mtime_ns
        except OSError:
            return 0

    def _wait_for_state(
        self,
        previous_mtime: int = 0,
        timeout_seconds: float = 1.0,
        predicate: Callable[[dict[str, Any]], bool] | None = None,
    ) -> dict[str, Any]:
        deadline = time.monotonic() + max(0.1, timeout_seconds)
        latest: dict[str, Any] | None = None
        while time.monotonic() < deadline:
            latest = self._read_raw_state()
            if (
                latest is not None
                and self._state_mtime() > previous_mtime
                and (predicate is None or predicate(latest))
            ):
                return latest
            time.sleep(0.025)
        raise RuntimeError("recorder8 did not publish the requested state update.")

    @classmethod
    def _raw_track(cls, raw: dict[str, Any], index: int) -> dict[str, Any]:
        for track in cls._track_array(raw):
            try:
                if int(track.get("index", -1)) == index:
                    return track
            except (TypeError, ValueError):
                continue
        return {}

    def _send(self, address: str, arguments: Iterable[Any] = ()) -> None:
        packet = _osc_message(address, arguments)
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as transport:
            transport.sendto(packet, ("127.0.0.1", self._osc_port))

    @staticmethod
    def _track_index(value: Any, fallback: int = 0) -> int:
        if isinstance(value, str):
            match = re.search(r"(\d+)$", value)
            if match:
                value = int(match.group(1)) - 1
        try:
            return max(0, min(7, int(value)))
        except (TypeError, ValueError):
            return fallback

    @staticmethod
    def _track_array(raw: dict[str, Any]) -> list[dict[str, Any]]:
        tracks = raw.get("tracks")
        return [track for track in tracks if isinstance(track, dict)] if isinstance(tracks, list) else []

    @classmethod
    def _loop_state_matches(cls, raw: dict[str, Any], enabled: bool) -> bool:
        """Return true only for a complete, uniform eight-track loop state.

        recorder8's OSC endpoint is UDP, so a command is not an acknowledgement.
        In particular, treating a single looping track as global loop mode made
        a partially-applied command appear successful in Jam mode.
        """
        tracks = cls._track_array(raw)
        if len(tracks) != TRACK_COUNT:
            return False
        try:
            indexes = {int(track.get("index", -1)) for track in tracks}
        except (TypeError, ValueError):
            return False
        return indexes == set(range(TRACK_COUNT)) and all(
            bool(track.get("looping")) == enabled for track in tracks
        )

    def _set_loop_mode(self, enabled: bool) -> dict[str, Any]:
        """Set and acknowledge the recorder-wide loop mode.

        Retry the idempotent OSC request if its state-file acknowledgement does
        not arrive.  This keeps the Jam control truthful and avoids requiring a
        user to toggle away from, then back to, their intended mode.
        """
        for _attempt in range(LOOP_STATE_ATTEMPTS):
            previous_mtime = self._state_mtime()
            self._send("/recorder8/loop-all", (1 if enabled else 0,))
            try:
                return self._wait_for_state(
                    previous_mtime,
                    1.0,
                    lambda raw: self._loop_state_matches(raw, enabled),
                )
            except RuntimeError:
                continue
        mode = "loop" if enabled else "one-shot"
        raise RuntimeError(f"recorder8 did not confirm {mode} mode on every track.")

    def tempo_status(self) -> dict[str, Any]:
        """Read tempo without starting the recorder or changing audio routing."""
        with self._lock:
            if self._click_enabled:
                self._reap()
            if self._process is not None:
                raw = self._read_raw_state()
                if raw is not None:
                    self._normalise_state(raw)
            return {
                "clickEnabled": self._click_enabled,
                "bpm": self._tempo_bpm,
                "effectiveBpm": self._tempo_bpm if self._tempo_bpm is not None else 120.0,
                "source": self._tempo_source,
                "songId": self._tempo_song_id,
            }

    def set_tempo(self, bpm: Any, *, source: str = "manual", **context: Any) -> dict[str, Any]:
        """Share song tempo with the recorder and clock, including while stopped."""
        with self._lock:
            if bpm in (None, "", "-"):
                resolved = None
            else:
                resolved = float(bpm)
                if not math.isfinite(resolved):
                    raise ValueError("Tempo must be between 20 and 360 BPM.")
                resolved = round(max(20.0, min(360.0, resolved)), 1)
            self._tempo_bpm = resolved
            self._tempo_source = "unset" if resolved is None else "auto" if source == "auto" else "manual"
            if "song_id" in context:
                self._tempo_song_id = context["song_id"]
            self._awaiting_tempo_discovery_reset = resolved is None
            effective = resolved if resolved is not None else 120.0
            if self._process is not None:
                if resolved is None:
                    self._send("/recorder8/tempo-discovery-reset")
                self._send("/recorder8/tempo", (effective,))
            if self._on_tempo_change is not None:
                self._on_tempo_change(effective)
            return {"clickEnabled": self._click_enabled, "bpm": resolved, "effectiveBpm": effective, "source": self._tempo_source, "songId": self._tempo_song_id}

    def _normalise_state(self, raw: dict[str, Any]) -> dict[str, Any]:
        sample_rate = max(1.0, float(raw.get("sampleRate", 48000.0)))
        discovered_tempo = float(raw.get("discoveredTempo", 0.0) or 0.0)
        if self._awaiting_tempo_discovery_reset:
            if discovered_tempo <= 0.0:
                self._awaiting_tempo_discovery_reset = False
        elif self._tempo_source == "unset" and 20.0 <= discovered_tempo <= 360.0:
            self._tempo_bpm = round(discovered_tempo, 1)
            self._tempo_source = "auto"
            self._send("/recorder8/tempo", (float(self._tempo_bpm),))
            if self._on_tempo_change is not None:
                self._on_tempo_change(self._tempo_bpm)
        effective_tempo = self._tempo_bpm if self._tempo_bpm is not None else 120.0
        if "signatureNumerator" in raw:
            self._signature_numerator = max(2, min(128, int(raw.get("signatureNumerator", 4))))
        if int(raw.get("signatureDenominator", 0) or 0) in VALID_SIGNATURE_DENOMINATORS:
            self._signature_denominator = int(raw["signatureDenominator"])
        if "countInBars" in raw:
            self._count_in_bars = max(1, min(4, int(raw.get("countInBars", 1))))
        selected_index = self._track_index(raw.get("selectedTrack", 0))
        waveform = raw.get("waveform") if isinstance(raw.get("waveform"), dict) else {}
        waveform_track = self._track_index(waveform.get("track", selected_index), selected_index)
        waveform_points = waveform.get("points") if isinstance(waveform.get("points"), list) else []

        left_envelope: list[list[float]] = []
        right_envelope: list[list[float]] = []
        preview: list[float] = []
        if waveform_track == selected_index:
            for point in waveform_points:
                if not isinstance(point, list) or len(point) < 4:
                    continue
                values = [max(-1.5, min(1.5, float(value))) for value in point[:4]]
                left_envelope.append(values[:2])
                right_envelope.append(values[2:4])
                preview.append(min(1.5, max(abs(value) for value in values)))

        tracks: list[dict[str, Any]] = []
        session_frames = 0
        estimated_bytes = 0
        for index in range(8):
            source = self._raw_track(raw, index)
            length = max(0, int(source.get("length", 0)))
            playhead = max(0, int(source.get("playhead", 0)))
            session_frames = max(session_frames, length)
            estimated_bytes += length * 2 * 4
            tracks.append(
                {
                    "id": f"track-{index + 1}",
                    "index": index,
                    "name": f"Track {index + 1}",
                    "frames": length,
                    "duration_seconds": length / sample_rate,
                    "selected": index == selected_index,
                    "has_audio": length > 0,
                    "playing": bool(source.get("playing")),
                    "muted": bool(source.get("muted")),
                    "recording": bool(source.get("recording")),
                    "overdubbing": bool(source.get("overdubbing")),
                    "looping": bool(source.get("looping")),
                    "record_source": self._track_record_sources.get(index),
                    "playhead_frame": playhead,
                    "playhead_ratio": min(1.0, playhead / length) if length else 0.0,
                    "trim_start": max(0, int(source.get("trimStart", 0))),
                    "trim_end": max(0, int(source.get("trimEnd", length))),
                    "estimated_memory_bytes": length * 2 * 4,
                    "waveform_left": left_envelope if index == selected_index else [],
                    "waveform_right": right_envelope if index == selected_index else [],
                    "waveform_preview": preview if index == selected_index else [],
                }
            )

        active = any(track["playing"] or track["recording"] or track["overdubbing"] for track in tracks)
        capturing = any(track["recording"] or track["overdubbing"] for track in tracks)
        # `/recorder8/loop-all` applies a single recorder-wide mode.  Do not
        # present it as enabled until every track confirms that same mode.
        loop_enabled = self._loop_state_matches(raw, True)
        playhead_frame = tracks[selected_index]["playhead_frame"]
        storage_free_bytes, recording_seconds_remaining = self._recording_capacity(sample_rate)
        return {
            "service": {
                "ready": True,
                "backend": "recorder8",
                "snapshot_ms": raw.get("updatedAtMs", 0),
                "pid": self._process.pid if self._process else None,
                "lock_misses": raw.get("lockMisses"),
                "callback_overruns": raw.get("callbackOverruns"),
                "recordings_dir": str(self._recordings_dir),
            },
            "jack": {
                "client_name": DEFAULT_JACK_CLIENT_NAME,
                "sample_rate": sample_rate,
                "ports": dict(self._last_port_payload),
            },
            "transport": {
                "playing": active,
                "recording": capturing,
                "loop_enabled": loop_enabled,
                "record_source": self._routing_source,
                "input_mode": "mono" if self._routing_input_channel is not None else "stereo",
                "input_virtual_loop": (
                    self._routing_input_channel + 1
                    if self._routing_input_channel is not None
                    else None
                ),
                "playhead_frame": playhead_frame,
                "playhead_seconds": playhead_frame / sample_rate,
                "session_frames": session_frames,
                "session_seconds": session_frames / sample_rate,
                "max_session_seconds": min(300.0, recording_seconds_remaining),
                "selected_track_id": f"track-{selected_index + 1}",
                "selected_track_index": selected_index,
                "tempo_bpm": effective_tempo,
                "tempo_display": self._tempo_bpm,
                "tempo_source": self._tempo_source,
                "beat_index": max(0, int(raw.get("beat", 0))),
                "beat_phase": max(0.0, min(1.0, float(raw.get("beatPhase", 0.0)))),
                "beat_sequence": max(0, int(raw.get("beatSequence", 0))),
                "count_in_enabled": self._count_in_enabled,
                "click_enabled": bool(raw.get("clickEnabled", False)),
                "count_in_remaining_beats": max(0, int(raw.get("countInRemainingBeats", 0))),
                "signature_numerator": self._signature_numerator,
                "signature_denominator": self._signature_denominator,
                "count_in_bars": self._count_in_bars,
            },
            "tracks": tracks,
            "limits": {
                "max_tracks": 8,
                "can_add_track": False,
                "estimated_memory_bytes": estimated_bytes,
                "estimated_memory_mib": estimated_bytes / (1024 * 1024),
                "storage_free_bytes": storage_free_bytes,
                "recording_seconds_remaining": recording_seconds_remaining,
            },
        }

    def _recording_capacity(self, sample_rate: float) -> tuple[int, float]:
        """Return free bytes and safe stereo-float recording time."""
        probe = self._recordings_dir
        while not probe.exists() and probe != probe.parent:
            probe = probe.parent
        try:
            free_bytes = max(0, int(shutil.disk_usage(probe).free) - STORAGE_RESERVE_BYTES)
        except OSError:
            free_bytes = 0
        seconds = free_bytes / max(1.0, float(sample_rate) * 2 * 4)
        return free_bytes, seconds

    def state(self) -> dict[str, Any]:
        with self._lock:
            self._reap()
            raw = self._read_raw_state()
            if self._process is None or raw is None:
                raise RuntimeError("recorder8 is not running or its state stream is stale.")
            return self._normalise_state(raw)

    def ensure_service(self) -> dict[str, Any]:
        with self._lock:
            self._reap()
            raw = self._read_raw_state()
            if self._process is not None and raw is not None:
                return self.service_info(raw)

            if self._process is not None:
                self.shutdown_service()

            if self._prepare_runtime:
                self._prepare_runtime()
            binary = self._resolve_binary()
            self._recordings_dir.mkdir(parents=True, exist_ok=True)
            self._runtime_dir.mkdir(parents=True, exist_ok=True)
            self._plugin_logs_dir.mkdir(parents=True, exist_ok=True)
            self._state_path.parent.mkdir(parents=True, exist_ok=True)
            self._state_path.unlink(missing_ok=True)
            self._log_handle = self._log_path.open("ab")
            command = self._launch_command(binary)
            environment = {
                **os.environ,
                "JACK_NO_START_SERVER": "1",
                "GROOVEBOX_RECORDER8_OSC_PORT": str(self._osc_port),
                "RECORDER8_STATE_FILE": str(self._state_path),
                "RECORDER8_ALLOW_MULTIPLE_INSTANCES": "1",
                # JACK runs its driver at FIFO 80. Give recorder8's tiny loop
                # callback precedence over FIFO-75 effect clients without ever
                # allowing it to outrank the driver.
                "RECORDER8_AUDIO_PRIORITY": str(
                    max(0, min(79, _env_int("HOUSTON_RECORDER8_AUDIO_PRIORITY", 78)))
                ),
                "HOME": str(self._runtime_dir),
                "XDG_CONFIG_HOME": str(self._runtime_dir / ".config"),
                "XDG_CACHE_HOME": str(self._runtime_dir / ".cache"),
                "XDG_STATE_HOME": str(self._runtime_dir / ".local" / "state"),
                "PIPEWIRE_PROPS": '{ node.name = recorder8 node.description = "recorder8" }',
            }
            for name in ("XDG_CONFIG_HOME", "XDG_CACHE_HOME", "XDG_STATE_HOME"):
                Path(environment[name]).mkdir(parents=True, exist_ok=True)
            self._log_handle.write(("[host] Launching recorder8: " + " ".join(shlex.quote(part) for part in command) + "\n").encode())
            self._log_handle.flush()
            try:
                self._process = subprocess.Popen(
                    command,
                    cwd=str(self._workspace_root),
                    env=environment,
                    stdin=subprocess.DEVNULL,
                    stdout=self._log_handle,
                    stderr=subprocess.STDOUT,
                    start_new_session=True,
                )
            except Exception:
                self._close_log()
                raise

            deadline = time.monotonic() + self._startup_timeout_seconds
            while time.monotonic() < deadline:
                process = self._process
                self._reap()
                raw = self._read_raw_state()
                if self._process is not None and raw is not None:
                    # Recorder8 itself starts in one-shot mode. Houston is a
                    # live looper, so initialise each fresh service in loop
                    # mode before exposing it to the UI.
                    raw = self._set_loop_mode(True)
                    # Houston keeps Guitarix connected directly to playback and
                    # mixes recorder8's loop-only output alongside it. This
                    # prevents a second copy of the live signal and lets loop
                    # playback survive preset graph transactions unchanged.
                    self._send("/recorder8/input-monitor", (0,))
                    self._send("/recorder8/tempo", (self._tempo_bpm if self._tempo_bpm is not None else 120.0,))
                    return self.service_info(raw)
                if process is not None and process.poll() is not None:
                    detail = self._read_log_tail()
                    raise RuntimeError(f"recorder8 exited during startup{f': {detail}' if detail else '.'}")
                time.sleep(0.05)
            process = self._process
            detail = self._read_log_tail()
            if process is not None:
                self._terminate_process(process)
            self._process = None
            self._close_log()
            self._state_path.unlink(missing_ok=True)
            raise RuntimeError(
                "recorder8 did not publish a ready state. Rebuild the updated recorder8 standalone "
                f"and check {self._log_path}{f': {detail}' if detail else '.'}"
            )

    def service_info(self, raw: dict[str, Any]) -> dict[str, Any]:
        return {
            "recordingsDir": str(self._recordings_dir),
            "stateFile": str(self._state_path),
            "health": {
                "ok": True,
                "backend": "recorder8",
                "pid": self._process.pid if self._process else None,
                "sampleRate": raw.get("sampleRate"),
                "oscPort": self._osc_port,
            },
        }

    @staticmethod
    def _side_score(port: str, left: bool) -> tuple[int, str]:
        lowered = port.lower()
        hints = ("_fl", ":fl", "left", "_l", "_1", "_000") if left else ("_fr", ":fr", "right", "_r", "_2", "_001")
        return (0 if any(lowered.endswith(hint) or hint in lowered for hint in hints) else 1, lowered)

    @classmethod
    def _stereo_pair(cls, ports: list[str]) -> list[str]:
        if len(ports) < 2:
            return []
        left = sorted(ports, key=lambda port: cls._side_score(port, True))[0]
        right = sorted((port for port in ports if port != left), key=lambda port: cls._side_score(port, False))[0]
        return [left, right]

    def _recorder_ports(self) -> tuple[list[str], list[str]]:
        ports = self._jack_list_ports()
        exact = [port for port in ports if port.split(":", 1)[0].lower() == DEFAULT_JACK_CLIENT_NAME]
        inputs = [port for port in exact if any(token in port.lower() for token in ("input", ":in", "in_"))]
        outputs = [port for port in exact if any(token in port.lower() for token in ("output", ":out", "out_"))]
        if len(inputs) >= 2 and len(outputs) >= 2:
            return self._stereo_pair(inputs), self._stereo_pair(outputs)

        input_pattern = re.compile(r"^recorder8\.c\.\d+\.\d+$", re.IGNORECASE)
        output_pattern = re.compile(r"^recorder8\.p\.\d+\.\d+$", re.IGNORECASE)
        native_inputs = [port for port in ports if input_pattern.fullmatch(port.split(":", 1)[0])]
        native_outputs = [port for port in ports if output_pattern.fullmatch(port.split(":", 1)[0])]
        return self._stereo_pair(native_inputs), self._stereo_pair(native_outputs)

    def _port_payload(self, *, allow_missing: bool = False) -> dict[str, str]:
        inputs, outputs = self._recorder_ports()
        if len(inputs) < 2 or len(outputs) < 2:
            if allow_missing:
                return {}
            raise RuntimeError("recorder8 stereo JACK ports are not ready.")
        return {"input_left": inputs[0], "input_right": inputs[1], "output_left": outputs[0], "output_right": outputs[1]}

    @staticmethod
    def _channel(values: list[str], index: int) -> str:
        return values[index] if index < len(values) else values[0]

    def _disconnect_recorder(self, inputs: list[str], outputs: list[str]) -> None:
        self._disconnect_recorder_inputs(inputs)
        for recorder_output in outputs:
            for destination in self._jack_connections(recorder_output):
                self._jack_disconnect_if_needed(recorder_output, destination)

    def _disconnect_recorder_inputs(self, inputs: list[str]) -> None:
        for recorder_input in inputs:
            for source in self._jack_connections(recorder_input):
                if not source.startswith("sequencer8:out_"):
                    self._jack_disconnect_if_needed(source, recorder_input)

    def apply_routing(self, source: str, mono_input_channel: int | None = None) -> dict[str, Any]:
        normalised = str(source or "").strip().lower()
        if normalised not in {"pre", "post"}:
            raise ValueError("Recorder routing source must be 'pre' or 'post'.")
        if mono_input_channel not in {None, 0, 1}:
            raise ValueError("Recorder mono input channel must be 0, 1, or None.")
        # A mono preset is defined by its one active post-FX virtual loop. Keep
        # that source authoritative even if a previous recorder session used
        # the pre-FX option.
        if mono_input_channel is not None:
            normalised = "post"

        port_payload = self._port_payload()
        self._last_port_payload = dict(port_payload)
        recorder_inputs = [port_payload["input_left"], port_payload["input_right"]]
        recorder_outputs = [port_payload["output_left"], port_payload["output_right"]]
        entries = self._pre_guitarix_entry_ports()
        post_outputs = self._post_guitarix_output_ports()
        clean_sources = self._preferred_pre_guitarix_input_sources(
            ("recorder8:", "recorder8.C.", "recorder8.P.")
        )
        if not entries or not clean_sources or not post_outputs:
            raise RuntimeError("The Guitarix input/output graph is not ready for recorder8 insertion.")

        entries = [self._channel(entries, index) for index in range(2)]
        clean_sources = [self._channel(clean_sources, index) for index in range(2)]
        post_outputs = [self._channel(post_outputs, index) for index in range(2)]
        required = [*recorder_inputs, *recorder_outputs, *entries, *clean_sources, *post_outputs]
        missing = [port for port in required if not self._jack_port_exists(port)]
        if missing:
            raise RuntimeError("Recorder routing is waiting for JACK ports: " + ", ".join(missing))

        if not self._post_destinations or self._routing_source != "post":
            destinations = [
                [peer for peer in self._jack_connections(post_output) if peer not in recorder_inputs]
                for post_output in post_outputs
            ]
            if all(destinations):
                self._post_destinations = destinations
        if normalised == "post" and (len(self._post_destinations) < 2 or not all(self._post_destinations)):
            raise RuntimeError("Could not determine Guitarix's current output destinations for post-FX recording.")

        # recorder8 contributes loops as a parallel mixer source. Keep both
        # direct live paths connected, then maintain recorder outputs without
        # disconnecting them during source or preset changes. The corresponding
        # OSC mode removes live input from recorder8's output, so this topology
        # never doubles the guitar signal.
        self._send("/recorder8/input-monitor", (0,))
        for index in range(2):
            self._jack_connect_if_needed(clean_sources[index], entries[index])
            if index < len(self._post_destinations):
                for destination in self._post_destinations[index]:
                    self._jack_connect_if_needed(post_outputs[index], destination)
                playback_destinations = [
                    destination for destination in self._post_destinations[index]
                    if destination.lower().startswith("system:playback_")
                ] or list(self._post_destinations[index])
                for destination in playback_destinations:
                    self._jack_connect_if_needed(recorder_outputs[index], destination)
                # JUCE's standalone may auto-connect each output to the same-
                # numbered physical playback port before Houston sees it. The
                # Artemis virtual-loop lanes are crossed, so retain only the
                # authoritative physical destinations discovered from Guitarix.
                # Do not add recorder8 to post-meter dependencies: Guitarix's
                # direct meter tap remains authoritative, while the extra fan-in
                # measurably reduces 32-frame deadline headroom.
                expected_destinations = set(playback_destinations)
                for destination in self._jack_connections(recorder_outputs[index]):
                    if destination not in expected_destinations:
                        self._jack_disconnect_if_needed(recorder_outputs[index], destination)

        self._disconnect_recorder_inputs(recorder_inputs)
        if normalised == "pre":
            for index in range(2):
                self._jack_connect_if_needed(clean_sources[index], recorder_inputs[index])
        else:
            for index in range(2):
                input_index = mono_input_channel if mono_input_channel is not None else index
                self._jack_connect_if_needed(post_outputs[input_index], recorder_inputs[index])

        # Pads may have been opened before the recorder acquired its JACK ports.
        ports = set(self._jack_list_ports())
        for channel, recorder_input in enumerate(recorder_inputs, start=1):
            pad_output = f"sequencer8:out_{channel}"
            if pad_output in ports:
                self._jack_connect_if_needed(pad_output, recorder_input)

        self._routing_source = normalised
        self._routing_input_channel = mono_input_channel
        self._routing_applied = True
        self._input_routing_applied = True
        self._clean_sources = clean_sources
        self._entry_ports = entries
        self._post_outputs = post_outputs
        return {
            "source": normalised,
            "mode": "mono" if mono_input_channel is not None else "stereo",
            "inputVirtualLoop": mono_input_channel + 1 if mono_input_channel is not None else None,
            "topology": "parallel-loop-mix",
            "ports": port_payload,
            "cleanSources": clean_sources,
            "guitarixInputs": entries,
            "guitarixOutputs": post_outputs,
            "outputDestinations": self._post_destinations,
            "loopOutputDestinations": [
                [
                    destination for destination in destinations
                    if destination.lower().startswith("system:playback_")
                ] or list(destinations)
                for destinations in self._post_destinations
            ],
        }

    def configure_routing(
        self,
        source: str,
        timeout_seconds: float = 5.0,
        *,
        mono_input_channel: int | None | object = ...,
    ) -> dict[str, Any]:
        with self._lock:
            selected_input_channel = (
                self._routing_input_channel
                if mono_input_channel is ...
                else mono_input_channel
            )
            if self._prepare_capture_route:
                self._prepare_capture_route("post" if selected_input_channel is not None else source)
            deadline = time.monotonic() + max(0.25, timeout_seconds)
            last_error = "Recorder routing could not be configured."
            while time.monotonic() < deadline:
                try:
                    return self.apply_routing(source, selected_input_channel)
                except Exception as exc:
                    last_error = str(exc)
                    time.sleep(0.1)
            if self._release_capture_route:
                self._release_capture_route()
            raise RuntimeError(last_error)

    def _clear_click_route(self) -> None:
        self._click_enabled = False
        if self._release_click_route:
            self._release_click_route()

    def refresh_click_return(self) -> None:
        # JACK's physical return ports are resident. Only a newly applied
        # all-analogue scene needs to borrow a firmware return again.
        if not self._click_enabled:
            return
        with self._lock:
            if self._click_enabled and self._prepare_click_route:
                self._prepare_click_route()

    def set_click(self, enabled: bool) -> None:
        with self._lock:
            if not enabled and not self._click_enabled:
                return
            if enabled:
                self.ensure_service()
            try:
                if enabled and not self._click_enabled:
                    if self._prepare_click_route:
                        self._prepare_click_route()
                    if not self._routing_applied:
                        inputs, outputs = self._recorder_ports()
                        post = self._post_guitarix_output_ports()
                        if len(outputs) != 2 or not post:
                            raise RuntimeError("The click is waiting for stereo outputs.")
                        self._disconnect_recorder_inputs(inputs)
                        for channel, output in enumerate(outputs):
                            physical = {p for p in self._jack_connections(self._channel(post, channel))
                                        if p.startswith("system:playback_")}
                            if not physical:
                                raise RuntimeError("The preset has no JACK playback destination.")
                            current = set(self._jack_connections(output))
                            for port in physical - current:
                                self._jack_connect_if_needed(output, port)
                            for port in current - physical:
                                self._jack_disconnect_if_needed(output, port)
                stamp = self._state_mtime()
                self._send("/recorder8/metronome", (int(enabled),))
                self._wait_for_state(stamp, predicate=lambda raw: bool(raw.get("clickEnabled")) == enabled)
            except Exception:
                if enabled and not self._click_enabled:
                    self._send("/recorder8/metronome", (0,))
                    self._clear_click_route()
                raise
            self._click_enabled = enabled
            if not enabled:
                self._clear_click_route()

    def restore_direct_routing(self) -> None:
        if self._release_capture_route:
            self._release_capture_route()
        if not self._routing_applied:
            return
        inputs, outputs = self._recorder_ports()
        if len(inputs) == 2 and len(outputs) == 2:
            if self._click_enabled:
                self._disconnect_recorder_inputs(inputs)
            else:
                self._disconnect_recorder(inputs, outputs)
        for index in range(min(2, len(self._clean_sources), len(self._entry_ports))):
            self._jack_connect_if_needed(self._clean_sources[index], self._entry_ports[index])
        for index in range(min(2, len(self._post_outputs), len(self._post_destinations))):
            for destination in self._post_destinations[index]:
                self._jack_connect_if_needed(self._post_outputs[index], destination)
        self._routing_applied = False
        self._input_routing_applied = False

    def release_routing_if_idle(self) -> bool:
        """Release capture taps on exit while preserving active loop playback."""
        with self._lock:
            if not self._routing_applied:
                return False
            try:
                if self.state()["transport"]["playing"]:
                    inputs, _outputs = self._recorder_ports()
                    if len(inputs) == 2:
                        self._disconnect_recorder_inputs(inputs)
                    self._input_routing_applied = False
                    return True
            except RuntimeError:
                pass
            self.restore_direct_routing()
            return True

    def suspend_routing_for_scene(self, *, stereo: bool = False) -> bool:
        """Detach capture taps for a scene transaction without touching loop output."""
        with self._lock:
            if not self._routing_applied or not self._input_routing_applied:
                return False
            if stereo and self._routing_input_channel is None:
                return False
            inputs, _outputs = self._recorder_ports()
            if len(inputs) == 2:
                self._disconnect_recorder_inputs(inputs)
            self._input_routing_applied = False
            return True

    def resume_routing_after_scene(self, mono_input_channel: int | None = None) -> None:
        """Reconnect capture taps after the scene changes, preserving loop output."""
        with self._lock:
            self.configure_routing(
                self._routing_source,
                mono_input_channel=mono_input_channel,
            )

    def _wait_for_export(self, path: Path, previous_mtime: int, timeout_seconds: float = 8.0) -> None:
        deadline = time.monotonic() + timeout_seconds
        last_size = -1
        stable_polls = 0
        while time.monotonic() < deadline:
            try:
                stat = path.stat()
                with path.open("rb") as audio:
                    header = audio.read(12)
            except OSError:
                time.sleep(0.05)
                continue
            complete_wav = (
                len(header) == 12
                and header[:4] == b"RIFF"
                and header[8:12] == b"WAVE"
                and int.from_bytes(header[4:8], "little") + 8 == stat.st_size
            )
            if stat.st_size > 44 and stat.st_mtime_ns != previous_mtime and complete_wav:
                if stat.st_size == last_size:
                    stable_polls += 1
                    if stable_polls >= 2:
                        return
                else:
                    stable_polls = 0
                    last_size = stat.st_size
            else:
                stable_polls = 0
            time.sleep(0.05)
        raise RuntimeError(f"recorder8 did not finish exporting {path.name}.")

    def _recording_summary(self, metadata: dict[str, Any], folder: Path) -> dict[str, Any]:
        tracks = metadata.get("tracks") if isinstance(metadata.get("tracks"), list) else []
        frames = max((int(track.get("frames", 0)) for track in tracks if isinstance(track, dict)), default=0)
        sample_rate = max(1, int(metadata.get("sample_rate", 48000)))
        return {
            "id": metadata.get("id", folder.name),
            "name": metadata.get("name", folder.name),
            "created_at": metadata.get("created_at", metadata.get("updated_at", "")),
            "updated_at": metadata.get("updated_at", ""),
            "sample_rate": sample_rate,
            "session_frames": frames,
            "session_seconds": frames / sample_rate,
            "track_count": 8,
            "nonempty_track_count": len(tracks),
            "path": str(folder),
            "relative_path": folder.name,
        }

    def _save_recording(self, recording_id: Any, name: Any) -> dict[str, Any] | None:
        raw = self._read_raw_state()
        if raw is None:
            raise RuntimeError("recorder8 state is unavailable for saving.")
        populated = [track for track in self._track_array(raw) if int(track.get("length", 0)) > 0]
        if not populated:
            return None

        token = _recording_token(recording_id)
        folder = self._recordings_dir / token
        folder.mkdir(parents=True, exist_ok=True)
        metadata_path = folder / "recording.json"
        try:
            previous_metadata = json.loads(metadata_path.read_text(encoding="utf-8"))
        except (OSError, ValueError, TypeError):
            previous_metadata = {}
        now = _iso_now()
        track_rows: list[dict[str, Any]] = []
        populated_indices: set[int] = set()
        for track in populated:
            index = self._track_index(track.get("index", 0))
            populated_indices.add(index)
            path = folder / f"track-{index + 1:02d}.wav"
            previous_mtime = path.stat().st_mtime_ns if path.exists() else 0
            # Session persistence exports the full source, not merely the
            # audible trim, so both handles remain reversible after relaunch.
            self._send("/recorder8/export", (index, str(path), 0, 1))
            self._wait_for_export(path, previous_mtime)
            track_rows.append({
                "index": index,
                "file": path.name,
                "frames": int(track.get("length", 0)),
                "record_source": self._track_record_sources.get(index),
                "trim_start": int(track.get("trimStart", 0)),
                "trim_end": int(track.get("trimEnd", int(track.get("length", 0)))),
                "trim_start_ratio": int(track.get("trimStart", 0)) / max(1, int(track.get("length", 0))),
                "trim_end_ratio": int(track.get("trimEnd", int(track.get("length", 0)))) / max(1, int(track.get("length", 0))),
            })
        for index in range(8):
            stale = folder / f"track-{index + 1:02d}.wav"
            if index not in populated_indices:
                stale.unlink(missing_ok=True)

        metadata = {
            "version": 2,
            "id": token,
            "name": str(name or "Houston Live Loop").strip() or "Houston Live Loop",
            "created_at": previous_metadata.get("created_at", now) if isinstance(previous_metadata, dict) else now,
            "updated_at": now,
            "sample_rate": int(float(raw.get("sampleRate", 48000))),
            "selected_track": self._track_index(raw.get("selectedTrack", 0)),
            "loop_enabled": any(bool(track.get("looping")) for track in self._track_array(raw)),
            "record_source": self._routing_source,
            "tempo_bpm": self._tempo_bpm,
            "tempo_source": self._tempo_source,
            "count_in_enabled": self._count_in_enabled,
            "signature_numerator": self._signature_numerator,
            "signature_denominator": self._signature_denominator,
            "count_in_bars": self._count_in_bars,
            "tracks": track_rows,
        }
        temporary = metadata_path.with_suffix(".json.tmp")
        temporary.write_text(json.dumps(metadata, indent=2) + "\n", encoding="utf-8")
        temporary.replace(metadata_path)
        return self._recording_summary(metadata, folder)

    def _list_recordings(self) -> list[dict[str, Any]]:
        recordings: list[dict[str, Any]] = []
        if not self._recordings_dir.exists():
            return recordings
        for metadata_path in self._recordings_dir.glob("*/recording.json"):
            try:
                metadata = json.loads(metadata_path.read_text(encoding="utf-8"))
            except (OSError, ValueError, TypeError):
                continue
            if isinstance(metadata, dict):
                recordings.append(self._recording_summary(metadata, metadata_path.parent))
        recordings.sort(key=lambda item: str(item.get("updated_at", "")), reverse=True)
        return recordings

    def _import_file_entry(self, source: str, root: Path, path: Path) -> dict[str, Any]:
        relative_path = path.relative_to(root).as_posix()
        stat = path.stat()
        return {
            "id": f"{source}:{relative_path}",
            "name": path.stem,
            "extension": path.suffix.lower(),
            "source": source,
            "relative_path": relative_path,
            "size": stat.st_size,
            "modified": stat.st_mtime,
        }

    def _list_import_files(self) -> list[dict[str, Any]]:
        files: list[dict[str, Any]] = []
        for source, root in (("Imports", self._imports_dir), ("Recordings", self._recordings_dir)):
            if not root.is_dir():
                continue
            for path in root.rglob("*"):
                if path.relative_to(root).parts[0].startswith(".export-"):
                    continue
                if not path.is_file() or path.suffix.lower() not in IMPORT_AUDIO_EXTENSIONS:
                    continue
                resolved = path.resolve()
                if not resolved.is_relative_to(root):
                    continue
                files.append(self._import_file_entry(source, root, resolved))
        files.sort(key=lambda item: (str(item["source"]).casefold(), str(item["relative_path"]).casefold()))
        return files

    def _resolve_import_file(self, file_id: Any) -> tuple[str, Path, Path]:
        text = str(file_id or "").strip()
        source, separator, relative_path = text.partition(":")
        roots = {"Imports": self._imports_dir, "Recordings": self._recordings_dir}
        root = roots.get(source)
        if not separator or root is None or not relative_path:
            raise ValueError("Choose an audio file from Imports or Recordings.")
        path = (root / relative_path).resolve()
        if not path.is_relative_to(root) or not path.is_file():
            raise ValueError("The selected recorder8 import no longer exists.")
        if path.suffix.lower() not in IMPORT_AUDIO_EXTENSIONS:
            raise ValueError("Recorder8 imports must be MP3, WAV, or FLAC files.")
        return source, root, path

    def _import_track(self, index: int, file_id: Any) -> dict[str, Any]:
        source, root, path = self._resolve_import_file(file_id)
        previous_mtime = self._state_mtime()
        self._send("/recorder8/import", (index, str(path)))
        self._wait_for_state(
            previous_mtime,
            5.0,
            lambda raw: int(self._raw_track(raw, index).get("length", 0)) > 0,
        )
        return self._import_file_entry(source, root, path)

    def _export_track(self, index: int, raw: dict[str, Any], song_name: Any = None) -> dict[str, Any]:
        track = self._raw_track(raw, index)
        if int(track.get("length", 0)) <= 0:
            raise ValueError("The selected track has no audio to export.")
        if track.get("recording") or track.get("overdubbing"):
            raise ValueError("Stop recording before exporting this track.")

        self._recordings_dir.mkdir(parents=True, exist_ok=True)
        timestamp = datetime.now().astimezone().strftime("%y%m%d-%H%M")
        stem = f"{_portable_filename_component(song_name)}-{index + 1}-{timestamp}"
        path = self._recordings_dir / f"{stem}.wav"
        suffix = 2
        while path.exists():
            path = self._recordings_dir / f"{stem}-{suffix}.wav"
            suffix += 1

        try:
            self._send("/recorder8/export", (index, str(path), 0))
            self._wait_for_export(path, 0, timeout_seconds=20.0)
        except Exception:
            path.unlink(missing_ok=True)
            raise
        return self._import_file_entry("Recordings", self._recordings_dir, path)

    def _export_recording(self, raw: dict[str, Any], song_name: Any) -> str:
        tracks = self._track_array(raw)
        if any(t.get("recording") or t.get("overdubbing") for t in tracks):
            raise ValueError("Finish recording before exporting.")
        populated = [t for t in tracks if int(t.get("length", 0)) > 0]
        if not populated:
            raise ValueError("Record a track before exporting.")
        self._recordings_dir.mkdir(parents=True, exist_ok=True)
        sample_rate = max(1, float(raw.get("sampleRate", 48000)))
        lengths = [math.ceil((int(t.get("trimEnd", t["length"])) - int(t.get("trimStart", 0)))
                             * 48000 / sample_rate) for t in populated]
        if min(lengths) <= 0:
            raise ValueError("Each recorded track needs a nonempty trim region.")
        expected_bytes = (sum(lengths) + max(lengths)) * 6 + (len(lengths) + 1) * 4096
        if shutil.disk_usage(self._recordings_dir).free < expected_bytes:
            raise RuntimeError("There is not enough space in Recordings for the bounce and stems.")
        song = _portable_filename_component(song_name)
        date = datetime.now().astimezone().strftime("%d_%m_%Y")
        with tempfile.TemporaryDirectory(prefix=".export-", dir=self._recordings_dir) as work:
            # Publish only after the final WAV header and all stems are complete.
            folder = Path(work) / "recording"
            stems = folder / "stems"
            stems.mkdir(parents=True)
            files = []
            for track in populated:
                index = int(track["index"])
                path = stems / f"track_{index + 1}.wav"
                self._send("/recorder8/export", (index, str(path), 0))
                self._wait_for_export(path, 0, timeout_seconds=20.0)
                files.append(path)
            bounce(files, [bool(t.get("looping")) for t in populated], folder / f"{song}.wav")
            destination = self._recordings_dir / f"{song}_{date}"
            version = 1
            while os.path.lexists(destination):
                version += 1
                destination = self._recordings_dir / f"{song} ({version})_{date}"
            folder.rename(destination)
            return destination.name

    def _load_recording(self, recording_id: Any) -> dict[str, Any]:
        token = _recording_token(recording_id)
        folder = self._recordings_dir / token
        metadata_path = folder / "recording.json"
        try:
            metadata = json.loads(metadata_path.read_text(encoding="utf-8"))
        except OSError as exc:
            raise RuntimeError(f"Recorder8 session '{token}' does not exist.") from exc
        if not isinstance(metadata, dict):
            raise RuntimeError(f"Recorder8 session '{token}' has invalid metadata.")

        self._send("/recorder8/stop-all")
        self._send("/recorder8/clear-all")
        self._track_record_sources.clear()
        for track in metadata.get("tracks", []):
            if not isinstance(track, dict):
                continue
            index = self._track_index(track.get("index", 0))
            path = (folder / str(track.get("file", ""))).resolve()
            if path.parent != folder.resolve() or not path.is_file():
                raise RuntimeError(f"Recorder8 session track is missing: {path.name}")
            previous_mtime = self._state_mtime()
            self._send("/recorder8/import", (index, str(path)))
            self._wait_for_state(
                previous_mtime,
                2.0,
                lambda raw, target=index: int(self._raw_track(raw, target).get("length", 0)) > 0,
            )
            trim_start = max(0.0, min(1.0, float(track.get("trim_start_ratio", 0.0))))
            trim_end = max(trim_start, min(1.0, float(track.get("trim_end_ratio", 1.0))))
            if trim_start > 0.0 or trim_end < 1.0:
                previous_mtime = self._state_mtime()
                self._send("/recorder8/trim", (index, trim_start, trim_end))
                self._wait_for_state(previous_mtime, 2.0)
            source = str(track.get("record_source", metadata.get("record_source", ""))).lower()
            if source in {"pre", "post"}:
                self._track_record_sources[index] = source
        selected = self._track_index(metadata.get("selected_track", 0))
        loop_enabled = bool(metadata.get("loop_enabled"))
        raw = self._set_loop_mode(loop_enabled)
        previous_mtime = self._state_mtime()
        self._send("/recorder8/track", (selected,))
        self._wait_for_state(
            previous_mtime,
            2.0,
            lambda raw: (
                self._track_index(raw.get("selectedTrack", 0)) == selected
                and self._loop_state_matches(raw, loop_enabled)
            ),
        )
        source = str(metadata.get("record_source", self._routing_source)).lower()
        if source in {"pre", "post"} and source != self._routing_source:
            self.configure_routing(source)
        stored_tempo = metadata.get("tempo_bpm")
        try:
            parsed_tempo = float(stored_tempo) if stored_tempo is not None else None
        except (TypeError, ValueError):
            parsed_tempo = None
        if parsed_tempo is not None and 20.0 <= parsed_tempo <= 360.0:
            self._tempo_bpm = parsed_tempo
            stored_source = str(metadata.get("tempo_source", "auto")).lower()
            self._tempo_source = stored_source if stored_source in {"manual", "auto"} else "auto"
            self.set_tempo(parsed_tempo, source=self._tempo_source)
        self._count_in_enabled = bool(metadata.get("count_in_enabled", False))
        self._send("/recorder8/count-in", (1 if self._count_in_enabled else 0,))
        self._signature_numerator = max(2, min(128, int(metadata.get("signature_numerator", 4))))
        stored_denominator = int(metadata.get("signature_denominator", 4))
        self._signature_denominator = stored_denominator if stored_denominator in VALID_SIGNATURE_DENOMINATORS else 4
        self._count_in_bars = max(1, min(4, int(metadata.get("count_in_bars", 1))))
        self._send("/recorder8/time-signature", (self._signature_numerator, self._signature_denominator))
        self._send("/recorder8/count-in-bars", (self._count_in_bars,))
        return self._recording_summary(metadata, folder)

    def action(self, action: str, params: dict[str, Any] | None = None) -> dict[str, Any]:
        with self._lock:
            self.ensure_service()
            params = params or {}
            name = str(action or "").strip().lower()
            before = self._read_raw_state()
            if before is None:
                raise RuntimeError("recorder8 state is unavailable.")
            selected = self._track_index(before.get("selectedTrack", 0))
            previous_mtime = self._state_mtime()
            result: dict[str, Any] = {}
            should_wait = True

            if name == "capture.perform":
                capturing = next((track for track in self._track_array(before)
                                  if track.get("recording") or track.get("overdubbing")), None)
                if capturing:
                    params = {"track": capturing["index"]}
                    name = "record.stop"
                else:
                    name = "capture.toggle"

            if name == "track.mute.toggle":
                index = self._track_index(params.get("track", selected), selected)
                track = self._raw_track(before, index)
                if track.get("length", 0) and "muted" in track:
                    self._send("/recorder8/mute", (index, int(not track["muted"])))
                else:
                    should_wait = False
            elif name in {"track.select", "tracks.select"}:
                selected = self._track_index(params.get("track", params.get("track_id", selected)), selected)
                self._send("/recorder8/track", (selected,))
            elif name == "track.previous":
                self._send("/recorder8/track", ((selected - 1) % 8,))
            elif name == "track.next":
                self._send("/recorder8/track", ((selected + 1) % 8,))
            elif name in {"capture.toggle", "record.toggle"}:
                track = self._raw_track(before, selected)
                if not (track.get("recording") or track.get("overdubbing")):
                    _free_bytes, capacity_seconds = self._recording_capacity(float(before.get("sampleRate", 48000.0)))
                    if capacity_seconds < 1.0:
                        raise RuntimeError("There is not enough free storage to start a recording.")
                    self._send("/recorder8/record-limit", (float(min(300.0, capacity_seconds)),))
                    self._track_record_sources[selected] = self._routing_source
                self._send("/recorder8/capture-toggle", (selected, 1))
            elif name == "record.start":
                track = self._raw_track(before, selected)
                if not (track.get("recording") or track.get("overdubbing")):
                    _free_bytes, capacity_seconds = self._recording_capacity(float(before.get("sampleRate", 48000.0)))
                    if capacity_seconds < 1.0:
                        raise RuntimeError("There is not enough free storage to start a recording.")
                    self._send("/recorder8/record-limit", (float(min(300.0, capacity_seconds)),))
                    self._track_record_sources[selected] = self._routing_source
                    self._send("/recorder8/capture-toggle", (selected, 1))
            elif name == "record.stop":
                index = self._track_index(params.get("track", params.get("track_id", selected)), selected)
                self._send("/recorder8/capture-stop", (index, 1))
            elif name == "transport.play":
                self._send("/recorder8/play-all")
            elif name == "transport.pause":
                self._send("/recorder8/stop-all")
            elif name == "transport.toggle":
                self._send("/recorder8/play-toggle")
            elif name == "loop.set":
                self._set_loop_mode(bool(params.get("enabled")))
                should_wait = False
            elif name in {"transport.seek", "track.seek"}:
                index = self._track_index(params.get("track", params.get("track_id", selected)), selected)
                try:
                    position = max(0.0, min(1.0, float(params.get("position", 0.0))))
                except (TypeError, ValueError):
                    position = 0.0
                self._send("/recorder8/seek", (index, position))
            elif name in {"tracks.trim", "track.trim"}:
                index = self._track_index(params.get("track", params.get("track_id", selected)), selected)
                track = self._raw_track(before, index)
                length = max(0, int(track.get("length", 0)))
                try:
                    start = max(0.0, min(1.0, float(params.get("start", 0.0))))
                    end = max(start, min(1.0, float(params.get("end", 1.0))))
                except (TypeError, ValueError):
                    start, end = 0.0, 1.0
                if length:
                    sample_rate = max(1.0, float(before.get("sampleRate", 48000.0)))
                    beat_frames = sample_rate * 60.0 / (self._tempo_bpm or 120.0) * 4.0 / self._signature_denominator
                    start = round(start * length / beat_frames) * beat_frames / length
                    end = round(end * length / beat_frames) * beat_frames / length
                    start = max(0.0, min(1.0, start))
                    end = max(start, min(1.0, end))
                self._send("/recorder8/trim", (index, start, end))
                result["trim"] = {"start": start, "end": end}
            elif name == "tracks.clear":
                index = self._track_index(params.get("track", params.get("track_id", selected)), selected)
                self._track_record_sources.pop(index, None)
                self._send("/recorder8/clear", (index,))
            elif name == "imports.list":
                result["files"] = self._list_import_files()
                should_wait = False
            elif name in {"tracks.import", "track.import"}:
                index = self._track_index(params.get("track", params.get("track_id", selected)), selected)
                self._track_record_sources.pop(index, None)
                result["file"] = self._import_track(index, params.get("file_id"))
                should_wait = False
            elif name == "recordings.export":
                result["folder"] = self._export_recording(before, params.get("song_name"))
                should_wait = False
            elif name in {"tracks.export", "track.export"}:
                index = self._track_index(params.get("track", params.get("track_id", selected)), selected)
                result["file"] = self._export_track(index, before, params.get("song_name"))
                should_wait = False
            elif name == "record_source.set":
                source = str(params.get("source", "pre")).strip().lower()
                result["routing"] = self.configure_routing(source)
                should_wait = False
            elif name == "tempo.set":
                tempo = self.set_tempo(params.get("bpm"), source="manual" if params.get("manual", True) else "auto")
                result["tempo"] = {"bpm": tempo["bpm"], "source": tempo["source"]}
            elif name == "click.set":
                self.set_click(bool(params.get("enabled")))
                should_wait = False
            elif name == "count_in.set":
                self._count_in_enabled = bool(params.get("enabled"))
                self._send("/recorder8/count-in", (1 if self._count_in_enabled else 0,))
                result["count_in_enabled"] = self._count_in_enabled
            elif name == "timing.set":
                numerator = _timing_value(params.get("numerator", 4), 2, 128, "Time-signature numerator")
                denominator = _timing_value(params.get("denominator", 4), 2, 128, "Time-signature denominator")
                if denominator not in VALID_SIGNATURE_DENOMINATORS:
                    raise ValueError("Time-signature denominator must be a power of two between 2 and 128.")
                bars = _timing_value(params.get("count_in_bars", 1), 1, 4, "Count-in bars")
                self._signature_numerator = numerator
                self._signature_denominator = denominator
                self._count_in_bars = bars
                self._send("/recorder8/time-signature", (numerator, denominator))
                self._send("/recorder8/count-in-bars", (bars,))
                result["timing"] = {
                    "numerator": numerator,
                    "denominator": denominator,
                    "count_in_bars": bars,
                }
            elif name == "grid.align":
                index = self._track_index(params.get("track", params.get("track_id", selected)), selected)
                try:
                    offset_seconds = float(params.get("offset_seconds", 0.0))
                except (TypeError, ValueError) as exc:
                    raise ValueError("Grid offset must be a finite number of seconds.") from exc
                if not (-3600.0 <= offset_seconds <= 3600.0):
                    raise ValueError("Grid offset must be a finite number of seconds.")
                sample_rate = max(1.0, float(before.get("sampleRate", 48000.0)))
                bar_samples = max(1, round(sample_rate * 60.0 / (self._tempo_bpm or 120.0)
                                           * self._signature_numerator * 4.0 / self._signature_denominator))
                phase_samples = round(offset_seconds * sample_rate) % bar_samples
                leading_samples = 0 if phase_samples == 0 else bar_samples - phase_samples
                track_samples = max(0, int(self._raw_track(before, index).get("length", 0)))
                aligned_samples = ((track_samples + leading_samples + bar_samples - 1) // bar_samples) * bar_samples
                if aligned_samples > round(sample_rate * 300.0):
                    raise ValueError("This grid adjustment would exceed recorder8's five-minute track limit.")
                self._send("/recorder8/grid-align", (index, offset_seconds))
                result["grid_alignment"] = {"track": index, "offset_seconds": offset_seconds}
            elif name == "session.reset":
                self._track_record_sources.clear()
                self._send("/recorder8/stop-all")
                self._send("/recorder8/clear-all")
                self._set_loop_mode(True)
                self._send("/recorder8/track", (0,))
            elif name == "recordings.save":
                summary = self._save_recording(params.get("recording_id"), params.get("name"))
                result["recording"] = summary
                should_wait = False
            elif name == "recordings.list":
                result["recordings"] = self._list_recordings()
                should_wait = False
            elif name == "recordings.load":
                result["recording"] = self._load_recording(params.get("recording_id"))
                should_wait = False
            else:
                raise ValueError(f"Unknown recorder8 action: {action}")

            if should_wait:
                if "syncSequence" in before:
                    # A matching acknowledgement orders rapid actions and avoids
                    # waiting for (or accidentally accepting) an unrelated poll.
                    self._sync_sequence = self._sync_sequence % 2147483647 + 1
                    self._send("/recorder8/sync", (self._sync_sequence,))
                    self._wait_for_state(previous_mtime, 1.0,
                                         lambda raw: raw.get("syncSequence") == self._sync_sequence)
                else:
                    self._wait_for_state(previous_mtime, 1.0)
            state = self.state()
            if name == "transport.pause" and state["transport"]["session_frames"] > 0:
                result["autosave"] = self._save_recording("houston-live-loop", "Houston Live Loop")
            if self._routing_applied and not self._input_routing_applied and not state["transport"]["playing"]:
                self.restore_direct_routing()
            return {"ok": True, "action": name, "result": result, "state": state}

    def shutdown_service(self) -> None:
        with self._lock:
            self._clear_click_route()
            self._reap()
            process = self._process
            if process is None:
                self.restore_direct_routing()
                self._state_path.unlink(missing_ok=True)
                return
            try:
                raw = self._read_raw_state()
                if raw is not None and any(int(track.get("length", 0)) > 0 for track in self._track_array(raw)):
                    self._send("/recorder8/stop-all")
                    self._wait_for_state(self._state_mtime(), 1.0)
                    self._save_recording("houston-live-loop", "Houston Live Loop")
            except Exception:
                pass
            try:
                self.restore_direct_routing()
            except Exception:
                pass
            self._terminate_process(process)
            self._process = None
            self._close_log()
            self._state_path.unlink(missing_ok=True)
