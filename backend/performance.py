"""Low-overhead, cached performance diagnostics for the Houston runtime.

The audio callback must never call this module.  Producers only update small
in-memory counters/markers; the comparatively expensive /proc and sysfs reads
are cached and performed at most once per second by API consumers.
"""

from __future__ import annotations

import math
import os
import re
import shutil
import subprocess
import threading
import time
from collections import deque
from contextlib import contextmanager
from contextvars import ContextVar
from copy import deepcopy
from itertools import islice
from pathlib import Path
from typing import Any, Callable


_AUDIO_PROCESS_NAMES = {"jackd", "jackdmp", "guitarix"}
_NATIVE_JACK_PROCESS_NAMES = {"recorder8", "houston_tuner_service"}
_POLICY_NAMES = {
    getattr(os, "SCHED_OTHER", 0): "OTHER",
    getattr(os, "SCHED_FIFO", 1): "FIFO",
    getattr(os, "SCHED_RR", 2): "RR",
    getattr(os, "SCHED_BATCH", 3): "BATCH",
    getattr(os, "SCHED_IDLE", 5): "IDLE",
    getattr(os, "SCHED_DEADLINE", 6): "DEADLINE",
}
_BROWSER_SAMPLE_SCHEMA_VERSION = 1
_BROWSER_SAMPLE_MIN_INTERVAL_SECONDS = 1.0
_BROWSER_SAMPLE_RING_SIZE = 32
_BROWSER_MAX_COUNT = 100_000
_BROWSER_MAX_DURATION_MS = 10_000_000.0
_BROWSER_MAX_INTERVAL_MS = 300_000.0
_JACK_LOG_READ_BYTES = 256 * 1024
_JACK_LOG_FRAGMENT_BYTES = 4096
_XRUN_BYTES_PATTERN = re.compile(rb"\bxrun\b", re.IGNORECASE)
_INTERACTION_KIND_CHARS = 64
_INTERACTION_ID_CHARS = 128
_INTERACTION_FIELD_COUNT = 16
_INTERACTION_FIELD_KEY_CHARS = 64
_INTERACTION_FIELD_STRING_CHARS = 256
_INTERACTION_FIELD_ITEMS = 16
_INTERACTION_FIELD_DEPTH = 2
_CODEC_IRQ_SCHEMA_VERSION = 1
_CODEC_IRQ_MAX_ROWS = 16
_CODEC_IRQ_MAX_THREADS_PER_IRQ = 4
_NAM_RUNTIME_SCHEMA_VERSION = 1
_NAM_RUNTIME_MODEL_PATH_CHARS = 4096
_NAM_RUNTIME_MAX_SUBMODEL_INDEX = 65_535
_NAM_RUNTIME_MAX_GENERATION = 9_007_199_254_740_991
_NAM_RUNTIME_PLUGIN_IDS = {"nam", "snam", "mnam.a", "mnam.b"}
_SCENE_ACTIVITY_CONDITION = threading.Condition()
_SCENE_ACTIVITY_COUNT = 0
_SCENE_ACTIVITY_PRESENT = threading.Event()
_SAMPLE_CHECKPOINT: ContextVar[Callable[[], None] | None] = ContextVar(
    "performance_sample_checkpoint", default=None
)


@contextmanager
def prepared_scene_priority():
    """Let background diagnostics yield while any prepared scene is active."""
    global _SCENE_ACTIVITY_COUNT
    with _SCENE_ACTIVITY_CONDITION:
        _SCENE_ACTIVITY_COUNT += 1
        _SCENE_ACTIVITY_PRESENT.set()
    try:
        yield
    finally:
        with _SCENE_ACTIVITY_CONDITION:
            _SCENE_ACTIVITY_COUNT -= 1
            if not _SCENE_ACTIVITY_COUNT:
                _SCENE_ACTIVITY_PRESENT.clear()
                _SCENE_ACTIVITY_CONDITION.notify_all()


def _background_sample_checkpoint() -> None:
    checkpoint = _SAMPLE_CHECKPOINT.get()
    if checkpoint is not None:
        checkpoint()


class _SamplerStopped(Exception):
    """Cancel a paused diagnostic collection without publishing partial data."""


def _clean_text(value: Any) -> str:
    return str(value or "").strip()


def _env_enabled(name: str) -> bool:
    """Treat appliance ownership as enabled only when explicitly configured."""

    return _clean_text(os.environ.get(name)).lower() in {"1", "true", "yes", "on", "enabled"}


def _read_text(path: Path) -> str:
    try:
        return path.read_text(encoding="utf-8", errors="replace").strip()
    except (OSError, ValueError):
        return ""


class _ProcSample:
    """Share only this sample's process discovery and repeated comm reads."""

    def __init__(self, root: Path) -> None:
        paths: list[Path] = []
        try:
            for path in root.iterdir():
                _background_sample_checkpoint()
                if path.name.isdigit():
                    paths.append(path)
        except OSError:
            pass
        self.processes = tuple(paths)
        self._names: dict[Path, str] = {}

    def process_name(self, path: Path) -> str:
        if path not in self._names:
            self._names[path] = _read_text(path / "comm")
        return self._names[path]


def _matches_process_comm(process_name: str, canonical_names: set[str]) -> bool:
    """Match a Linux ``comm`` value without broad prefix matching.

    Linux exposes at most 15 visible bytes for a task name.  Comparing only
    against the exact canonical name or its exact 15-character truncation
    includes ``houston_tuner_service`` without accidentally accepting an
    arbitrary process that merely starts with ``houston``.
    """
    name = str(process_name or "")
    return any(name == canonical or name == canonical[:15] for canonical in canonical_names)


def _is_audio_process_comm(process_name: str) -> bool:
    return _matches_process_comm(
        process_name,
        _AUDIO_PROCESS_NAMES | _NATIVE_JACK_PROCESS_NAMES,
    )


def _bounded_interaction_value(value: Any, *, depth: int = 0) -> Any:
    if value is None or isinstance(value, bool):
        return value
    if isinstance(value, int):
        if -9_007_199_254_740_991 <= value <= 9_007_199_254_740_991:
            return value
        return str(value)[:_INTERACTION_FIELD_STRING_CHARS]
    if isinstance(value, float):
        return value if math.isfinite(value) else str(value)[:_INTERACTION_FIELD_STRING_CHARS]
    if isinstance(value, str):
        return value[:_INTERACTION_FIELD_STRING_CHARS]
    if isinstance(value, bytes):
        return value[:_INTERACTION_FIELD_STRING_CHARS].decode("utf-8", errors="replace")
    if depth >= _INTERACTION_FIELD_DEPTH:
        return "[truncated]"
    if isinstance(value, dict):
        result: dict[str, Any] = {}
        for raw_key, raw_value in islice(value.items(), _INTERACTION_FIELD_ITEMS):
            key = str(raw_key)[:_INTERACTION_FIELD_KEY_CHARS]
            if key in result:
                continue
            result[key] = _bounded_interaction_value(raw_value, depth=depth + 1)
        return result
    if isinstance(value, (list, tuple)):
        return [
            _bounded_interaction_value(item, depth=depth + 1)
            for item in value[:_INTERACTION_FIELD_ITEMS]
        ]
    return str(value)[:_INTERACTION_FIELD_STRING_CHARS]


def _bounded_interaction_fields(fields: dict[str, Any]) -> dict[str, Any]:
    result: dict[str, Any] = {}
    for raw_key, value in islice(fields.items(), _INTERACTION_FIELD_COUNT):
        key = str(raw_key)[:_INTERACTION_FIELD_KEY_CHARS]
        if key in result:
            continue
        result[key] = _bounded_interaction_value(value)
    return result


def _normalise_nam_runtime(value: Any) -> dict[str, Any]:
    """Validate one authoritative NAM implementation report from Guitarix."""

    if not isinstance(value, dict):
        raise ValueError("namRuntime must be an object.")

    schema_version = value.get("schemaVersion")
    if isinstance(schema_version, bool) or schema_version != _NAM_RUNTIME_SCHEMA_VERSION:
        raise ValueError(
            f"namRuntime.schemaVersion must be {_NAM_RUNTIME_SCHEMA_VERSION}."
        )

    raw_ready = value.get("ready")
    if isinstance(raw_ready, bool):
        ready = raw_ready
    elif isinstance(raw_ready, int) and raw_ready in {0, 1}:
        ready = bool(raw_ready)
    else:
        raise ValueError("namRuntime.ready must be 0 or 1.")

    source = value.get("source")
    if source != "instantiated-dsp":
        raise ValueError("namRuntime.source must be instantiated-dsp.")

    model_path = value.get("modelPath")
    if not isinstance(model_path, str):
        raise ValueError("namRuntime.modelPath must be a string.")
    if len(model_path) > _NAM_RUNTIME_MODEL_PATH_CHARS:
        raise ValueError(
            f"namRuntime.modelPath must not exceed {_NAM_RUNTIME_MODEL_PATH_CHARS} characters."
        )

    runtime_class = value.get("runtimeClass")
    expected_profiles = {
        "none": "none",
        "generic": "non-a2",
        "A2FastModel<3>": "a2-lite",
        "A2FastModel<8>": "a2-full",
    }
    if not isinstance(runtime_class, str) or runtime_class not in expected_profiles:
        raise ValueError("namRuntime.runtimeClass is not recognised.")

    compute_profile = value.get("computeProfile")
    if compute_profile != expected_profiles[runtime_class]:
        raise ValueError(
            "namRuntime.computeProfile does not match namRuntime.runtimeClass."
        )
    if ready != (runtime_class != "none"):
        raise ValueError("namRuntime.ready does not match namRuntime.runtimeClass.")

    container_class = value.get("containerClass")
    if not isinstance(container_class, str) or container_class not in {
        "",
        "ContainerModel",
    }:
        raise ValueError("namRuntime.containerClass is not recognised.")

    raw_submodel_index = value.get("activeSubmodelIndex")
    if (
        isinstance(raw_submodel_index, bool)
        or not isinstance(raw_submodel_index, (int, float))
        or not math.isfinite(float(raw_submodel_index))
        or not float(raw_submodel_index).is_integer()
    ):
        raise ValueError("namRuntime.activeSubmodelIndex must be an integer.")
    active_submodel_index = int(raw_submodel_index)
    if not -1 <= active_submodel_index <= _NAM_RUNTIME_MAX_SUBMODEL_INDEX:
        raise ValueError(
            "namRuntime.activeSubmodelIndex is outside the supported range."
        )
    if container_class == "ContainerModel":
        if active_submodel_index < 0:
            raise ValueError(
                "namRuntime.activeSubmodelIndex must be non-negative for a container."
            )
    elif active_submodel_index != -1:
        raise ValueError(
            "namRuntime.activeSubmodelIndex must be -1 for a non-container."
        )

    raw_generation = value.get("generation")
    if (
        isinstance(raw_generation, bool)
        or not isinstance(raw_generation, (int, float))
        or not math.isfinite(float(raw_generation))
        or not float(raw_generation).is_integer()
    ):
        raise ValueError("namRuntime.generation must be an integer.")
    generation = int(raw_generation)
    if not 0 <= generation <= _NAM_RUNTIME_MAX_GENERATION:
        raise ValueError("namRuntime.generation is outside the supported range.")

    return {
        "schemaVersion": _NAM_RUNTIME_SCHEMA_VERSION,
        "ready": ready,
        "source": source,
        "modelPath": model_path,
        "runtimeClass": runtime_class,
        "computeProfile": compute_profile,
        "containerClass": container_class,
        "activeSubmodelIndex": active_submodel_index,
        "generation": generation,
    }


def _normalise_nam_runtimes(value: Any) -> list[dict[str, Any]]:
    """Validate the complete per-plugin NAM implementation inventory."""
    if not isinstance(value, list):
        raise ValueError("namRuntimes must be an array.")
    if len(value) > len(_NAM_RUNTIME_PLUGIN_IDS):
        raise ValueError("namRuntimes contains too many entries.")

    result: list[dict[str, Any]] = []
    seen: set[str] = set()
    for raw in value:
        if not isinstance(raw, dict):
            raise ValueError("Every namRuntimes entry must be an object.")
        plugin_id = str(raw.get("pluginId") or "").strip().lower()
        if plugin_id not in _NAM_RUNTIME_PLUGIN_IDS:
            raise ValueError("namRuntimes.pluginId is not recognised.")
        if plugin_id in seen:
            raise ValueError("namRuntimes.pluginId values must be unique.")
        seen.add(plugin_id)
        result.append({"pluginId": plugin_id, **_normalise_nam_runtime(raw)})
    return result


class PerformanceMonitor:
    """Thread-safe counters plus a one-hertz system snapshot cache."""

    def __init__(self, *, sample_interval: float = 1.0, proc_root: Path | str = "/proc", sys_root: Path | str = "/sys"):
        self._sample_interval = max(0.1, float(sample_interval))
        self._proc_root = Path(proc_root)
        self._sys_root = Path(sys_root)
        self._lock = threading.RLock()
        # Filesystem collection can be slow. Serialize collectors separately
        # from the small counters used by the control/WS producer threads.
        self._collection_lock = threading.Lock()
        self._started_at = time.monotonic()
        self._counters: dict[str, float | int] = {}
        self._gauges: dict[str, float | int | str | bool | None] = {}
        self._interactions: deque[dict[str, Any]] = deque(maxlen=128)
        self._browser_samples: deque[dict[str, Any]] = deque(maxlen=_BROWSER_SAMPLE_RING_SIZE)
        self._browser_last_time_origin_ms: float | None = None
        self._browser_last_now_ms: float | None = None
        self._browser_accepted_samples = 0
        self._browser_dropped_samples = 0
        self._guitarix_performance: list[dict[str, Any]] = []
        self._cached_snapshot: dict[str, Any] = {}
        self._cached_at = 0.0
        self._jack_log_path: Path | None = None
        self._jack_log_inode: int | None = None
        self._jack_log_offset = 0
        self._jack_log_xruns = 0
        self._jack_log_fragment = b""
        self._jack_log_fragment_has_xrun = False
        self._major_fault_baseline: dict[int, int] = {}
        self._throttle_kernel_baseline: int | None = None
        self._throttle_firmware_baseline: int | None = None

    def increment(self, name: str, amount: int = 1) -> int:
        key = _clean_text(name)
        if not key:
            return 0
        with self._lock:
            value = self._counters.get(key, 0) + int(amount)
            self._counters[key] = value
            return value

    def set_gauge(self, name: str, value: float | int | str | bool | None) -> None:
        key = _clean_text(name)
        if not key:
            return
        with self._lock:
            self._gauges[key] = value

    def observe_max_gauge(self, name: str, value: float | int) -> None:
        key = _clean_text(name)
        if not key:
            return
        with self._lock:
            current = self._gauges.get(key)
            if not isinstance(current, (int, float)) or value > current:
                self._gauges[key] = value

    def mark_interaction(
        self,
        phase: str,
        kind: str,
        interaction_id: str = "",
        *,
        sequence: int | None = None,
        fields: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        phase_name = _clean_text(phase).lower()
        if phase_name not in {"start", "end", "cancel"}:
            raise ValueError("Performance interaction phase must be start, end, or cancel.")
        marker: dict[str, Any] = {
            "monotonicSeconds": time.monotonic(),
            "phase": phase_name,
            "kind": (_clean_text(kind) or "interaction")[:_INTERACTION_KIND_CHARS],
            "interactionId": _clean_text(interaction_id)[:_INTERACTION_ID_CHARS],
        }
        if sequence is not None:
            safe_sequence = int(sequence)
            if safe_sequence < 0 or safe_sequence > 9_007_199_254_740_991:
                raise ValueError("Performance interaction sequence is outside the safe integer range.")
            marker["sequence"] = safe_sequence
        if fields:
            marker["fields"] = _bounded_interaction_fields(fields)
        with self._lock:
            self._interactions.append(marker)
            self._counters[f"interaction.{phase_name}"] = self._counters.get(f"interaction.{phase_name}", 0) + 1
        return deepcopy(marker)

    @staticmethod
    def _browser_number(
        value: Any,
        name: str,
        *,
        minimum: float = 0.0,
        maximum: float = _BROWSER_MAX_DURATION_MS,
    ) -> float:
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            raise ValueError(f"{name} must be a finite number.")
        number = float(value)
        if not math.isfinite(number) or number < minimum or number > maximum:
            raise ValueError(f"{name} must be between {minimum:g} and {maximum:g}.")
        return number

    @staticmethod
    def _browser_count(value: Any, name: str) -> int:
        if isinstance(value, bool) or not isinstance(value, int):
            raise ValueError(f"{name} must be an integer.")
        if value < 0 or value > _BROWSER_MAX_COUNT:
            raise ValueError(f"{name} must be between 0 and {_BROWSER_MAX_COUNT}.")
        return value

    @classmethod
    def _normalise_browser_sample(cls, sample: dict[str, Any]) -> dict[str, Any]:
        if not isinstance(sample, dict):
            raise ValueError("Browser performance sample must be an object.")
        if sample.get("schemaVersion") != _BROWSER_SAMPLE_SCHEMA_VERSION:
            raise ValueError(
                f"schemaVersion must be {_BROWSER_SAMPLE_SCHEMA_VERSION}."
            )

        interval_ms = cls._browser_number(
            sample.get("intervalMs"),
            "intervalMs",
            minimum=_BROWSER_SAMPLE_MIN_INTERVAL_SECONDS * 1000.0,
            maximum=_BROWSER_MAX_INTERVAL_MS,
        )
        browser_time_origin_ms = cls._browser_number(
            sample.get("browserTimeOriginMs"),
            "browserTimeOriginMs",
            maximum=1_000_000_000_000_000.0,
        )
        browser_now_ms = cls._browser_number(
            sample.get("browserNowMs"),
            "browserNowMs",
            maximum=1_000_000_000_000.0,
        )

        def aggregate(name: str, *, count_names: tuple[str, ...], duration_names: tuple[str, ...]) -> dict[str, Any]:
            raw = sample.get(name)
            if not isinstance(raw, dict):
                raise ValueError(f"{name} must be an object.")
            result: dict[str, Any] = {}
            for field in count_names:
                result[field] = cls._browser_count(raw.get(field), f"{name}.{field}")
            for field in duration_names:
                result[field] = cls._browser_number(raw.get(field), f"{name}.{field}")
            return result

        long_tasks = aggregate(
            "longTasks",
            count_names=("count",),
            duration_names=("totalMs", "maxMs"),
        )
        react_commits = aggregate(
            "reactCommits",
            count_names=("count",),
            duration_names=("totalMs", "maxMs"),
        )
        frame_gaps = aggregate(
            "frameGaps",
            count_names=("observedFrames", "count"),
            duration_names=("totalMs", "maxMs"),
        )
        interactions = aggregate(
            "interactions",
            count_names=("started", "committed", "cancelled", "nextPaintCount"),
            duration_names=("nextPaintTotalMs", "nextPaintMaxMs", "nextPaintP95Ms"),
        )
        raw_interactions = sample.get("interactions")
        assert isinstance(raw_interactions, dict)
        for phase_name in ("startToNextPaint", "endToNextPaint"):
            raw_phase = raw_interactions.get(phase_name)
            if raw_phase is None:
                continue
            if not isinstance(raw_phase, dict):
                raise ValueError(f"interactions.{phase_name} must be an object.")
            phase = {
                "count": cls._browser_count(raw_phase.get("count"), f"interactions.{phase_name}.count"),
                "totalMs": cls._browser_number(
                    raw_phase.get("totalMs"), f"interactions.{phase_name}.totalMs"
                ),
                "maxMs": cls._browser_number(
                    raw_phase.get("maxMs"), f"interactions.{phase_name}.maxMs"
                ),
                "p95Ms": cls._browser_number(
                    raw_phase.get("p95Ms"), f"interactions.{phase_name}.p95Ms"
                ),
            }
            if phase["count"] == 0 and any(phase[field] != 0.0 for field in ("totalMs", "maxMs", "p95Ms")):
                raise ValueError(f"interactions.{phase_name} durations must be zero when count is zero.")
            if phase["maxMs"] > phase["totalMs"]:
                raise ValueError(
                    f"interactions.{phase_name}.maxMs cannot exceed interactions.{phase_name}.totalMs."
                )
            if phase["p95Ms"] > phase["maxMs"]:
                raise ValueError(
                    f"interactions.{phase_name}.p95Ms cannot exceed interactions.{phase_name}.maxMs."
                )
            interactions[phase_name] = phase
        rpc: dict[str, Any] | None = None
        if sample.get("rpc") is not None:
            rpc = aggregate(
                "rpc",
                count_names=(
                    "requestsSent",
                    "notificationsSent",
                    "inFlightCurrent",
                    "inFlightMax",
                    "timeouts",
                    "errors",
                ),
                duration_names=(),
            )
            if int(rpc["inFlightCurrent"]) > int(rpc["inFlightMax"]):
                raise ValueError("rpc.inFlightCurrent cannot exceed rpc.inFlightMax.")

        for name, values, count_name, total_name, max_name in (
            ("longTasks", long_tasks, "count", "totalMs", "maxMs"),
            ("reactCommits", react_commits, "count", "totalMs", "maxMs"),
            ("frameGaps", frame_gaps, "count", "totalMs", "maxMs"),
            ("interactions", interactions, "nextPaintCount", "nextPaintTotalMs", "nextPaintMaxMs"),
        ):
            count = int(values[count_name])
            total = float(values[total_name])
            maximum = float(values[max_name])
            if count == 0 and (total != 0.0 or maximum != 0.0):
                raise ValueError(f"{name} durations must be zero when its count is zero.")
            if maximum > total:
                raise ValueError(f"{name}.{max_name} cannot exceed {name}.{total_name}.")
        if float(interactions["nextPaintP95Ms"]) > float(interactions["nextPaintMaxMs"]):
            raise ValueError("interactions.nextPaintP95Ms cannot exceed interactions.nextPaintMaxMs.")
        if int(interactions["nextPaintCount"]) == 0 and float(interactions["nextPaintP95Ms"]) != 0.0:
            raise ValueError("interactions.nextPaintP95Ms must be zero when nextPaintCount is zero.")

        normalised = {
            "schemaVersion": _BROWSER_SAMPLE_SCHEMA_VERSION,
            "browserTimeOriginMs": browser_time_origin_ms,
            "browserNowMs": browser_now_ms,
            "intervalMs": interval_ms,
            "longTasks": long_tasks,
            "reactCommits": react_commits,
            "frameGaps": frame_gaps,
            "interactions": interactions,
        }
        if rpc is not None:
            normalised["rpc"] = rpc
        return normalised

    def record_browser_sample(
        self,
        sample: dict[str, Any],
        *,
        received_monotonic: float | None = None,
    ) -> dict[str, Any]:
        """Validate and retain one aggregate browser sample at no more than 1 Hz."""
        normalised = self._normalise_browser_sample(sample)
        received_at = time.monotonic() if received_monotonic is None else float(received_monotonic)
        if not math.isfinite(received_at):
            raise ValueError("received monotonic timestamp must be finite.")

        with self._lock:
            browser_time_origin_ms = normalised["browserTimeOriginMs"]
            browser_now_ms = normalised["browserNowMs"]
            if (
                self._browser_last_time_origin_ms == browser_time_origin_ms
                and self._browser_last_now_ms is not None
                and browser_now_ms - self._browser_last_now_ms
                < _BROWSER_SAMPLE_MIN_INTERVAL_SECONDS * 1000.0
            ):
                self._browser_dropped_samples += 1
                self._counters["browser.samples.dropped"] = self._browser_dropped_samples
                return {
                    "accepted": False,
                    "reason": "rate-limited",
                    "minimumIntervalMs": int(_BROWSER_SAMPLE_MIN_INTERVAL_SECONDS * 1000.0),
                }

            stored = {
                **normalised,
                "receivedMonotonicSeconds": received_at,
            }
            self._browser_last_time_origin_ms = browser_time_origin_ms
            self._browser_last_now_ms = browser_now_ms
            self._browser_samples.append(stored)
            self._browser_accepted_samples += 1
            self._counters["browser.samples.accepted"] = self._browser_accepted_samples
            for group_name, field_names in (
                ("longTasks", ("count", "totalMs")),
                ("reactCommits", ("count", "totalMs")),
                ("frameGaps", ("observedFrames", "count", "totalMs")),
                (
                    "interactions",
                    ("started", "committed", "cancelled", "nextPaintCount", "nextPaintTotalMs"),
                ),
                ("rpc", ("requestsSent", "notificationsSent", "timeouts", "errors")),
            ):
                group = normalised.get(group_name)
                if not isinstance(group, dict):
                    continue
                for field_name in field_names:
                    counter_name = f"browser.{group_name}.{field_name}"
                    current = self._counters.get(counter_name, 0)
                    self._counters[counter_name] = current + group[field_name]
            rpc = normalised.get("rpc")
            if isinstance(rpc, dict):
                self._gauges["browser.rpc.inFlightCurrent"] = rpc["inFlightCurrent"]
                current_max = self._gauges.get("browser.rpc.inFlightMax")
                if not isinstance(current_max, (int, float)) or rpc["inFlightMax"] > current_max:
                    self._gauges["browser.rpc.inFlightMax"] = rpc["inFlightMax"]
            interactions = normalised["interactions"]
            for phase_name in ("startToNextPaint", "endToNextPaint"):
                phase = interactions.get(phase_name)
                if not isinstance(phase, dict):
                    continue
                for field_name in ("count", "totalMs"):
                    counter_name = f"browser.interactions.{phase_name}.{field_name}"
                    self._counters[counter_name] = self._counters.get(counter_name, 0) + phase[field_name]
            return {
                "accepted": True,
                "receivedMonotonicSeconds": received_at,
                "sampleCount": self._browser_accepted_samples,
            }

    def _browser_snapshot_locked(self) -> dict[str, Any]:
        samples = [self._copy_browser_sample(item) for item in self._browser_samples]
        return {
            "schemaVersion": _BROWSER_SAMPLE_SCHEMA_VERSION,
            "acceptedSamples": self._browser_accepted_samples,
            "droppedSamples": self._browser_dropped_samples,
            "lastSample": self._copy_browser_sample(self._browser_samples[-1]) if self._browser_samples else None,
            "recentSamples": samples,
        }

    def set_guitarix_performance(self, instances: list[dict[str, Any]]) -> None:
        """Replace cached Guitarix callback metrics supplied by a background sampler."""
        normalised: list[dict[str, Any]] = []
        for raw in list(instances)[:8]:
            if not isinstance(raw, dict):
                continue
            item: dict[str, Any] = {}
            for key, value in raw.items():
                if not isinstance(value, (str, int, float, bool, type(None))):
                    continue
                if isinstance(value, float) and not math.isfinite(value):
                    continue
                item[str(key)] = value
            item.setdefault("name", "")
            item.setdefault("port", None)
            item.setdefault("available", False)
            if "namRuntime" in raw:
                try:
                    item["namRuntime"] = _normalise_nam_runtime(raw["namRuntime"])
                except ValueError:
                    item["available"] = False
                    item["reason"] = "InvalidNamRuntime"
            if "namRuntimes" in raw:
                try:
                    item["namRuntimes"] = _normalise_nam_runtimes(raw["namRuntimes"])
                except ValueError:
                    item["available"] = False
                    item["reason"] = "InvalidNamRuntimes"
            normalised.append(item)
        with self._lock:
            self._guitarix_performance = normalised

    @staticmethod
    def _copy_browser_sample(sample: dict[str, Any]) -> dict[str, Any]:
        interactions = dict(sample.get("interactions", {}))
        for phase_name in ("startToNextPaint", "endToNextPaint"):
            if isinstance(interactions.get(phase_name), dict):
                interactions[phase_name] = dict(interactions[phase_name])
        return {
            **sample,
            "longTasks": dict(sample.get("longTasks", {})),
            "reactCommits": dict(sample.get("reactCommits", {})),
            "frameGaps": dict(sample.get("frameGaps", {})),
            "interactions": interactions,
            **({"rpc": dict(sample.get("rpc", {}))} if "rpc" in sample else {}),
        }

    def snapshot(self, *, refresh: bool = False) -> dict[str, Any]:
        now = time.monotonic()
        with self._lock:
            cached = self._cached_snapshot if (
                not refresh and now - self._cached_at < self._sample_interval
            ) else None
        if cached:
            return self._copy_snapshot(cached)

        # Cooperative collection checkpoints must never own either monitor
        # lock: foreground metric/status callers still need to make progress.
        system = self._collect_system_snapshot()
        _background_sample_checkpoint()
        with self._collection_lock:
            jack = self._sample_jack_log()
            profile = self._audio_profile()
            with self._lock:
                snapshot = {
                    "monotonicSeconds": now,
                    "uptimeSeconds": max(0.0, now - self._started_at),
                    "audioProfile": profile,
                    "jack": jack,
                    "system": system,
                    "counters": dict(self._counters),
                    "gauges": dict(self._gauges),
                    "recentInteractions": [dict(item) for item in self._interactions],
                    "browserPerformance": self._browser_snapshot_locked(),
                    # Publishers replace this owned list; they never mutate it.
                    "guitarixPerformance": self._guitarix_performance,
                }
            snapshot["health"] = self._health(snapshot)
            with self._lock:
                self._cached_snapshot = snapshot
                self._cached_at = now
        return self._copy_snapshot(snapshot)

    def cached_snapshot(self) -> dict[str, Any]:
        """Return diagnostics without filesystem access or child processes."""
        with self._lock:
            if self._cached_snapshot:
                snapshot = self._cached_snapshot
            else:
                snapshot = None
        if snapshot:
            return self._copy_snapshot(snapshot)
        with self._lock:
            now = time.monotonic()
            pending = {
                "monotonicSeconds": now,
                "uptimeSeconds": max(0.0, now - self._started_at),
                "audioProfile": self._audio_profile(),
                "jack": {
                    "xrunCount": self._jack_log_xruns,
                    "logAvailable": False,
                },
                "system": {
                    "temperatureC": None,
                    "cpuFrequencyKHz": None,
                    "governors": [],
                    "jackRuntime": {"available": False},
                    "audioThreads": [],
                    "audioProcesses": [],
                    "codecIrq": {
                        "schemaVersion": _CODEC_IRQ_SCHEMA_VERSION,
                        "available": False,
                        "sampledMonotonicSeconds": None,
                        "policy": "audit-only",
                        "mutation": "none",
                        "irqs": [],
                        "errors": ["sample-pending"],
                    },
                    "throttling": {"detected": False},
                    "samplePending": True,
                },
                "counters": dict(self._counters),
                "gauges": dict(self._gauges),
                "recentInteractions": [dict(item) for item in self._interactions],
                "browserPerformance": self._browser_snapshot_locked(),
                "guitarixPerformance": deepcopy(self._guitarix_performance),
            }
        pending["health"] = self._health(pending)
        pending["health"]["violations"].append(
            "Performance sampler has not published its first system snapshot."
        )
        pending["health"]["ok"] = False
        return self._copy_snapshot(pending)

    @staticmethod
    def _copy_snapshot(snapshot: dict[str, Any]) -> dict[str, Any]:
        # The snapshot contains only JSON-shaped values.  Rebuild mutable
        # containers so API callers cannot modify the cache.
        return {
            **snapshot,
            "audioProfile": dict(snapshot.get("audioProfile", {})),
            "jack": dict(snapshot.get("jack", {})),
            "system": {
                **dict(snapshot.get("system", {})),
                "audioThreads": [dict(item) for item in snapshot.get("system", {}).get("audioThreads", [])],
                "audioProcesses": [dict(item) for item in snapshot.get("system", {}).get("audioProcesses", [])],
                "codecIrq": deepcopy(snapshot.get("system", {}).get("codecIrq", {})),
                "throttling": dict(snapshot.get("system", {}).get("throttling", {})),
                "jackRuntime": dict(snapshot.get("system", {}).get("jackRuntime", {})),
            },
            "counters": dict(snapshot.get("counters", {})),
            "gauges": dict(snapshot.get("gauges", {})),
            "recentInteractions": deepcopy(snapshot.get("recentInteractions", [])),
            "browserPerformance": {
                **dict(snapshot.get("browserPerformance", {})),
                "lastSample": (
                    PerformanceMonitor._copy_browser_sample(snapshot["browserPerformance"]["lastSample"])
                    if isinstance(snapshot.get("browserPerformance", {}).get("lastSample"), dict)
                    else None
                ),
                "recentSamples": [
                    PerformanceMonitor._copy_browser_sample(item)
                    for item in snapshot.get("browserPerformance", {}).get("recentSamples", [])
                ],
            },
            "guitarixPerformance": deepcopy(snapshot.get("guitarixPerformance", [])),
            "health": {
                **dict(snapshot.get("health", {})),
                "violations": list(snapshot.get("health", {}).get("violations", [])),
                "warnings": list(snapshot.get("health", {}).get("warnings", [])),
            },
        }

    @staticmethod
    def _audio_profile() -> dict[str, Any]:
        def env_int(name: str, fallback: int) -> int:
            try:
                return int(os.environ.get(name, str(fallback)))
            except (TypeError, ValueError):
                return fallback

        return {
            "sampleRate": env_int("JACK_SAMPLE_RATE", 48000),
            "framesPerPeriod": env_int("JACK_FRAMES_PER_PERIOD", 32),
            "periods": env_int("JACK_PERIODS", 2),
            "realtimePriority": env_int("JACK_REALTIME_PRIORITY", 80),
            "guitarixClientMode": _clean_text(
                os.environ.get("GUITARIX_JACK_CLIENT_MODE", "multi-client")
            ),
            "codec": _clean_text(os.environ.get("ARTEMIS_AUDIO_CODEC")),
            "alsaDeviceMode": (
                "duplex"
                if _clean_text(os.environ.get("JACK_PLAYBACK_DEVICE"))
                and _clean_text(os.environ.get("JACK_PLAYBACK_DEVICE"))
                == _clean_text(os.environ.get("JACK_CAPTURE_DEVICE"))
                else (
                    "split"
                    if _clean_text(os.environ.get("JACK_PLAYBACK_DEVICE"))
                    and _clean_text(os.environ.get("JACK_CAPTURE_DEVICE"))
                    else "unknown"
                )
            ),
            "playbackDevice": _clean_text(os.environ.get("JACK_PLAYBACK_DEVICE")),
            "captureDevice": _clean_text(os.environ.get("JACK_CAPTURE_DEVICE")),
            "managed": _env_enabled("ARTEMIS_JACK_SERVICE_MANAGED"),
        }

    def _sample_jack_log(self) -> dict[str, Any]:
        configured = _clean_text(os.environ.get("HOUSTON_JACK_LOG"))
        if configured:
            path = Path(configured).expanduser()
        else:
            log_dir = _clean_text(os.environ.get("HOUSTON_AUDIO_LOG_DIR"))
            if _env_enabled("ARTEMIS_JACK_SERVICE_MANAGED"):
                path = Path("/run/artemis-jack.log")
            else:
                path = (
                    Path(log_dir).expanduser() / "jackd.log"
                    if log_dir
                    else Path(__file__).resolve().parents[1] / "data" / "logs" / "jackd.log"
                )

        try:
            stat = path.stat()
        except OSError:
            return {"xrunCount": self._jack_log_xruns, "logAvailable": False, "logPath": str(path)}

        inode = int(stat.st_ino)
        if self._jack_log_path != path or self._jack_log_inode != inode or stat.st_size < self._jack_log_offset:
            if self._jack_log_fragment and self._jack_log_fragment_has_xrun:
                self._jack_log_xruns += 1
            self._jack_log_path = path
            self._jack_log_inode = inode
            self._jack_log_offset = 0
            self._jack_log_fragment = b""
            self._jack_log_fragment_has_xrun = False

        try:
            with path.open("rb") as stream:
                stream.seek(self._jack_log_offset)
                chunk = stream.read(_JACK_LOG_READ_BYTES)
                self._jack_log_offset = stream.tell()
        except OSError:
            chunk = b""
        if chunk:
            data = self._jack_log_fragment + chunk
            lines = data.split(b"\n")
            if len(lines) > 1:
                first_has_xrun = self._jack_log_fragment_has_xrun or bool(
                    _XRUN_BYTES_PATTERN.search(lines[0])
                )
                self._jack_log_xruns += int(first_has_xrun)
                self._jack_log_xruns += sum(
                    1 for line in lines[1:-1] if _XRUN_BYTES_PATTERN.search(line)
                )
                fragment = lines[-1]
                fragment_has_xrun = bool(_XRUN_BYTES_PATTERN.search(fragment))
            else:
                fragment = lines[0]
                fragment_has_xrun = self._jack_log_fragment_has_xrun or bool(
                    _XRUN_BYTES_PATTERN.search(fragment)
                )
            self._jack_log_fragment = fragment[-_JACK_LOG_FRAGMENT_BYTES:]
            self._jack_log_fragment_has_xrun = fragment_has_xrun
        return {
            "xrunCount": self._jack_log_xruns,
            "logAvailable": True,
            "logPath": str(path),
            "backlogBytes": max(0, int(stat.st_size) - self._jack_log_offset),
            "partialLineBytes": len(self._jack_log_fragment),
        }

    def _collect_system_snapshot(self) -> dict[str, Any]:
        processes = _ProcSample(self._proc_root)
        temperatures: list[float] = []
        thermal_root = self._sys_root / "class" / "thermal"
        try:
            thermal_paths = list(thermal_root.glob("thermal_zone*/temp"))
        except OSError:
            thermal_paths = []
        for path in thermal_paths:
            _background_sample_checkpoint()
            raw = _read_text(path)
            try:
                value = float(raw)
            except ValueError:
                continue
            temperatures.append(value / 1000.0 if abs(value) > 500 else value)

        frequencies: list[int] = []
        cpu_root = self._sys_root / "devices" / "system" / "cpu"
        try:
            frequency_paths = list(cpu_root.glob("cpu[0-9]*/cpufreq/scaling_cur_freq"))
        except OSError:
            frequency_paths = []
        for path in frequency_paths:
            _background_sample_checkpoint()
            raw = _read_text(path)
            try:
                frequencies.append(int(raw))
            except ValueError:
                continue

        governors: set[str] = set()
        try:
            governor_paths = list(cpu_root.glob("cpu[0-9]*/cpufreq/scaling_governor"))
        except OSError:
            governor_paths = []
        for path in governor_paths:
            _background_sample_checkpoint()
            value = _read_text(path)
            if value:
                governors.add(value)

        return {
            "temperatureC": max(temperatures) if temperatures else None,
            "cpuFrequencyKHz": max(frequencies) if frequencies else None,
            "governors": sorted(governors),
            "jackRuntime": self._jack_runtime_profile(processes),
            "audioThreads": self._audio_threads(processes),
            "audioProcesses": self._audio_processes(processes),
            "codecIrq": self._codec_irq_snapshot(processes),
            "throttling": self._throttling_status(cpu_root),
        }

    def _jack_runtime_profile(self, processes: _ProcSample | None = None) -> dict[str, Any]:
        values: dict[str, Any] = {
            "available": False,
            "sampleRate": None,
            "framesPerPeriod": None,
            "periods": None,
            "sampleRateSource": "unavailable",
            "framesPerPeriodSource": "unavailable",
            "periodsSource": "unavailable",
            "liveQueryAvailable": False,
            "deviceEvidenceAvailable": False,
            "alsaDeviceMode": "unknown",
            "playbackDevice": "",
            "captureDevice": "",
            "pid": None,
        }
        command, pid = self._jack_process_command_line(processes)
        values["pid"] = pid
        command_profile = self._parse_jack_audio_profile(command)
        for key in ("sampleRate", "framesPerPeriod", "periods"):
            command_value = command_profile.get(key)
            if command_value is not None:
                values[key] = command_value
                values[f"{key}Source"] = "jackd-command-line"

        device_mode, playback, capture = self._parse_jack_alsa_devices(command)
        values["alsaDeviceMode"] = device_mode
        values["playbackDevice"] = playback
        values["captureDevice"] = capture
        values["deviceEvidenceAvailable"] = bool(playback and capture)
        # The sampler runs between footswitch presses too. Opening a JACK
        # client for each query changes the live graph on every sample.
        hw = self._jack_pcm_dimensions(pid, playback, capture)
        if hw is not None and all(values[k] in (None, v) for k, v in hw.items()):
            for key, value in hw.items():
                values[key] = value
                values[f"{key}Source"] = "alsa-hw-params"
            values["liveQueryAvailable"] = True
        else:
            queried_keys: set[str] = set()
            for key, query_command in (("sampleRate", "jack_samplerate"), ("framesPerPeriod", "jack_bufsize")):
                _background_sample_checkpoint()
                executable = shutil.which(query_command)
                if not executable:
                    continue
                try:
                    result = subprocess.run(
                        [executable],
                        capture_output=True,
                        text=True,
                        timeout=0.25,
                        check=False,
                        env={**os.environ, "JACK_NO_START_SERVER": "1"},
                    )
                    numbers = re.findall(r"\b\d+\b", f"{result.stdout} {result.stderr}")
                    if result.returncode == 0 and numbers:
                        values[key] = int(numbers[-1])
                        values[f"{key}Source"] = query_command
                        queried_keys.add(key)
                except (OSError, subprocess.SubprocessError, ValueError):
                    continue
            values["liveQueryAvailable"] = queried_keys == {"sampleRate", "framesPerPeriod"}
        values["available"] = all(
            values[key] is not None
            for key in ("sampleRate", "framesPerPeriod", "periods")
        )
        return values

    def _jack_pcm_dimensions(
        self, pid: int | None, playback: str, capture: str,
    ) -> dict[str, int] | None:
        """Read matching live clocks from the direct ALSA streams JACK owns."""
        dimensions = []
        for device, direction in ((playback, "p"), (capture, "c")):
            match = re.fullmatch(r"hw:([A-Za-z0-9_-]+),(\d+)", device)
            if not pid or match is None:
                return None
            card, index = match.groups()
            card_dir = f"card{card}" if card.isdigit() else card
            stream = self._proc_root / "asound" / card_dir / f"pcm{index}{direction}" / "sub0"
            status = _read_text(stream / "status")
            if (not re.search(r"^state:\s*RUNNING$", status, re.MULTILINE)
                    or not re.search(rf"^owner_pid\s*:\s*{pid}$", status, re.MULTILINE)):
                return None
            params = _read_text(stream / "hw_params")
            rate = re.search(r"^rate:\s*(\d+)\b", params, re.MULTILINE)
            period = re.search(r"^period_size:\s*(\d+)$", params, re.MULTILINE)
            if not rate or not period:
                return None
            dimensions.append((int(rate[1]), int(period[1])))
        if dimensions[0] != dimensions[1] or min(dimensions[0]) <= 0:
            return None
        rate, period = dimensions[0]
        return {"sampleRate": rate, "framesPerPeriod": period}

    @staticmethod
    def _parse_jack_audio_profile(command: list[str]) -> dict[str, int | None]:
        """Read JACK's fixed ALSA rate/period arguments from its live cmdline."""
        result: dict[str, int | None] = {
            "sampleRate": None,
            "framesPerPeriod": None,
            "periods": None,
        }
        option_keys = {
            "-r": "sampleRate",
            "--rate": "sampleRate",
            "-p": "framesPerPeriod",
            "--period": "framesPerPeriod",
            "-n": "periods",
            "--nperiods": "periods",
        }
        driver_index: int | None = None
        for index in range(max(0, len(command) - 1)):
            if command[index] == "-d" and command[index + 1] == "alsa":
                driver_index = index + 2
                break
        if driver_index is None:
            return result

        index = driver_index
        while index < len(command):
            token = command[index]
            key = option_keys.get(token)
            raw_value: str | None = None
            if key is not None and index + 1 < len(command):
                raw_value = command[index + 1]
                index += 2
            else:
                for option, candidate_key in option_keys.items():
                    if token.startswith(option) and token != option:
                        key = candidate_key
                        raw_value = token[len(option):]
                        break
                index += 1
            if key is None or raw_value is None:
                continue
            try:
                value = int(raw_value)
            except ValueError:
                continue
            if value > 0:
                result[key] = value
        return result

    def _jack_process_command_line(self, processes: _ProcSample | None = None) -> tuple[list[str], int | None]:
        inventory = processes if processes is not None else _ProcSample(self._proc_root)
        for process_path in inventory.processes:
            _background_sample_checkpoint()
            if inventory.process_name(process_path) not in {"jackd", "jackdmp"}:
                continue
            try:
                raw = (process_path / "cmdline").read_bytes()
            except OSError:
                continue
            command = [
                field.decode("utf-8", errors="replace")
                for field in raw.split(b"\0")
                if field
            ]
            if command:
                return command, int(process_path.name)
        return [], None

    @staticmethod
    def _parse_jack_alsa_devices(command: list[str]) -> tuple[str, str, str]:
        driver_index: int | None = None
        for index in range(max(0, len(command) - 1)):
            if command[index] == "-d" and command[index + 1] == "alsa":
                driver_index = index
                break
        if driver_index is None:
            return "unknown", "", ""
        device = ""
        playback = ""
        capture = ""
        for index in range(driver_index + 2, max(driver_index + 2, len(command) - 1)):
            option = command[index]
            if option == "-d":
                device = command[index + 1]
            elif option == "-P":
                playback = command[index + 1]
            elif option == "-C":
                capture = command[index + 1]
        if device and not playback and not capture:
            return "duplex", device, device
        if not device and playback and capture:
            return "split", playback, capture
        return "unknown", playback or device, capture or device

    def _audio_processes(self, inventory: _ProcSample | None = None) -> list[dict[str, Any]]:
        processes: list[dict[str, Any]] = []
        inventory = inventory if inventory is not None else _ProcSample(self._proc_root)
        for process_path in inventory.processes:
            _background_sample_checkpoint()
            process_name = inventory.process_name(process_path)
            if not _is_audio_process_comm(process_name):
                continue
            stat = _read_text(process_path / "stat")
            tail = stat.rsplit(")", 1)[-1].strip().split() if ")" in stat else []
            status = _read_text(process_path / "status")

            def status_int(label: str) -> int:
                match = re.search(rf"^{re.escape(label)}:\s+(\d+)", status, re.MULTILINE)
                return int(match.group(1)) if match else 0

            try:
                minor_faults = int(tail[7])
                major_faults = int(tail[9])
            except (IndexError, ValueError):
                minor_faults = major_faults = 0
            pid = int(process_path.name)
            baseline = self._major_fault_baseline.setdefault(pid, major_faults)
            if major_faults < baseline:
                baseline = major_faults
                self._major_fault_baseline[pid] = baseline
            processes.append(
                {
                    "pid": pid,
                    "process": process_name,
                    "minorFaults": minor_faults,
                    "majorFaults": major_faults,
                    "majorFaultDelta": max(0, major_faults - baseline),
                    "voluntaryContextSwitches": status_int("voluntary_ctxt_switches"),
                    "nonvoluntaryContextSwitches": status_int("nonvoluntary_ctxt_switches"),
                }
            )
        return processes

    @staticmethod
    def _parse_cpu_list(raw: str) -> list[int]:
        cpus: set[int] = set()
        for token in str(raw or "").strip().split(","):
            token = token.strip()
            if not token:
                continue
            try:
                if "-" in token:
                    first_text, last_text = token.split("-", 1)
                    first = int(first_text)
                    last = int(last_text)
                    if 0 <= first <= last and last - first <= 1024:
                        cpus.update(range(first, last + 1))
                else:
                    value = int(token)
                    if value >= 0:
                        cpus.add(value)
            except ValueError:
                continue
        return sorted(cpus)

    def _preempt_rt_status(self) -> bool | None:
        realtime_path = self._sys_root / "kernel" / "realtime"
        raw = _read_text(realtime_path)
        if raw in {"0", "1"}:
            return raw == "1"
        configured = _clean_text(os.environ.get("ARTEMIS_BOOT_CONFIG_FILE"))
        boot_config = Path(configured) if configured else Path(f"/boot/config-{os.uname().release}")
        try:
            config = boot_config.read_text(encoding="utf-8", errors="replace")
        except OSError:
            return None
        if re.search(r"^CONFIG_PREEMPT_RT=y$", config, re.MULTILINE):
            return True
        if re.search(r"^# CONFIG_PREEMPT_RT is not set$", config, re.MULTILINE):
            return False
        return None

    def _codec_irq_snapshot(self, processes: _ProcSample | None = None) -> dict[str, Any]:
        """Passively audit codec IRQ scheduling and cumulative runqueue wait.

        ``schedstat`` runqueue wait is aggregate scheduler-latency evidence for
        threaded IRQs.  Interrupt deltas are deliberately reported only as
        activity counters; they are not presented as interrupt latency.
        """
        sampled_at = time.monotonic()
        expected_rt = os.environ.get("ARTEMIS_PREEMPT_RT_EXPECTED", "0").strip() == "1"
        expected_priority_text = os.environ.get("ARTEMIS_AUDIO_IRQ_EXPECTED_PRIORITY", "90")
        try:
            expected_priority = int(expected_priority_text)
        except (TypeError, ValueError):
            expected_priority = 90
        pattern_text = _clean_text(os.environ.get("ARTEMIS_AUDIO_IRQ_AUDIT_PATTERN"))
        errors: list[str] = []
        pattern: re.Pattern[str] | None = None
        if not pattern_text:
            errors.append("matcher-unset")
        elif len(pattern_text) > 256:
            errors.append("matcher-too-long")
        else:
            try:
                pattern = re.compile(pattern_text, re.IGNORECASE)
            except re.error:
                errors.append("matcher-invalid")

        preempt_rt = self._preempt_rt_status()
        cmdline = _read_text(self._proc_root / "cmdline")
        thread_irqs = "threadirqs" in cmdline.split()
        interrupts_path = self._proc_root / "interrupts"
        try:
            interrupt_lines = interrupts_path.read_text(
                encoding="utf-8", errors="replace"
            ).splitlines()
        except OSError:
            interrupt_lines = []
            errors.append("interrupts-unavailable")

        irq_candidates: list[dict[str, Any]] = []
        if pattern is not None:
            for line in interrupt_lines:
                if ":" not in line:
                    continue
                irq_text, payload = line.split(":", 1)
                irq_text = irq_text.strip()
                if not irq_text.isdigit():
                    continue
                irq = int(irq_text)
                tokens = payload.split()
                per_cpu: list[int] = []
                while tokens and tokens[0].isdigit():
                    per_cpu.append(int(tokens.pop(0)))
                label = " ".join(tokens)[:256]
                action = _read_text(self._proc_root / "irq" / str(irq) / "actions")[:256]
                if not pattern.search(f"{label} {action}"):
                    continue
                if len(irq_candidates) >= _CODEC_IRQ_MAX_ROWS:
                    errors.append("irq-row-limit")
                    break
                irq_candidates.append(
                    {
                        "irq": irq,
                        "label": label,
                        "action": action,
                        "perCpuCounts": per_cpu,
                        "interruptCount": sum(per_cpu),
                        "effectiveAffinity": self._parse_cpu_list(
                            _read_text(
                                self._proc_root
                                / "irq"
                                / str(irq)
                                / "effective_affinity_list"
                            )
                        ),
                        "threads": [],
                    }
                )
        if pattern is not None and not irq_candidates:
            errors.append("no-match")

        rows_by_irq = {int(row["irq"]): row for row in irq_candidates}
        if rows_by_irq:
            inventory = processes if processes is not None else _ProcSample(self._proc_root)
            for process_path in inventory.processes:
                _background_sample_checkpoint()
                try:
                    task_paths = list((process_path / "task").iterdir())
                except OSError:
                    continue
                for task_path in task_paths:
                    _background_sample_checkpoint()
                    if not task_path.name.isdigit():
                        continue
                    name = _read_text(task_path / "comm")
                    match = re.fullmatch(r"irq/(\d+)(?:-.*)?", name)
                    if match is None:
                        continue
                    irq = int(match.group(1))
                    row = rows_by_irq.get(irq)
                    if row is None:
                        continue
                    if len(row["threads"]) >= _CODEC_IRQ_MAX_THREADS_PER_IRQ:
                        errors.append("irq-thread-row-limit")
                        continue
                    tid = int(task_path.name)
                    try:
                        policy_number = os.sched_getscheduler(tid)
                        priority = os.sched_getparam(tid).sched_priority
                        affinity = sorted(os.sched_getaffinity(tid))
                    except (OSError, PermissionError, ProcessLookupError):
                        policy_number = -1
                        priority = -1
                        affinity = []
                    schedstat = _read_text(task_path / "schedstat").split()
                    runtime_ns = wait_ns = timeslices = None
                    if len(schedstat) >= 3:
                        try:
                            runtime_ns, wait_ns, timeslices = (
                                max(0, int(schedstat[0])),
                                max(0, int(schedstat[1])),
                                max(0, int(schedstat[2])),
                            )
                        except ValueError:
                            runtime_ns = wait_ns = timeslices = None
                    row["threads"].append(
                        {
                            "tid": tid,
                            "name": name[:64],
                            "policy": _POLICY_NAMES.get(policy_number, str(policy_number)),
                            "realtimePriority": priority,
                            "affinity": affinity,
                            "cpuRuntimeNs": runtime_ns,
                            "runqueueWaitNs": wait_ns,
                            "timeslices": timeslices,
                        }
                    )

        thread_rows = [thread for row in irq_candidates for thread in row["threads"]]
        complete_schedstat = bool(thread_rows) and all(
            all(thread.get(key) is not None for key in ("cpuRuntimeNs", "runqueueWaitNs", "timeslices"))
            for thread in thread_rows
        )
        if expected_rt:
            if any(not row["threads"] for row in irq_candidates):
                errors.append("thread-missing")
            if thread_rows and not complete_schedstat:
                errors.append("schedstat-unavailable")
            latency_available = complete_schedstat and all(row["threads"] for row in irq_candidates)
            latency_reason = "" if latency_available else "threaded-irq-evidence-incomplete"
        else:
            latency_available = complete_schedstat
            latency_reason = "" if latency_available else "hardirq-not-threaded"

        return {
            "schemaVersion": _CODEC_IRQ_SCHEMA_VERSION,
            "sampledMonotonicSeconds": sampled_at,
            "policy": "audit-only",
            "mutation": "none",
            "managed": _env_enabled("ARTEMIS_JACK_SERVICE_MANAGED"),
            "expectedPreemptRt": expected_rt,
            "preemptRt": preempt_rt,
            "threadIrqs": thread_irqs,
            "matcherConfigured": pattern is not None,
            "expectedThreadPolicy": "FIFO" if expected_rt else None,
            "expectedRealtimePriority": expected_priority if expected_rt else None,
            "topology": "verified" if irq_candidates else "unknown",
            "available": bool(irq_candidates),
            "latency": {
                "available": latency_available,
                "kind": "cumulative-irq-thread-runqueue-wait",
                "source": "proc-schedstat",
                "reason": latency_reason,
            },
            "irqs": irq_candidates,
            "errors": list(dict.fromkeys(errors)),
        }

    def _throttling_status(self, cpu_root: Path) -> dict[str, Any]:
        kernel_count = 0
        try:
            paths = list(cpu_root.glob("cpu[0-9]*/thermal_throttle/*_throttle_count"))
        except OSError:
            paths = []
        for path in paths:
            try:
                kernel_count += max(0, int(_read_text(path)))
            except ValueError:
                continue

        firmware_mask: int | None = None
        vcgencmd = shutil.which("vcgencmd")
        if vcgencmd:
            try:
                result = subprocess.run(
                    [vcgencmd, "get_throttled"],
                    capture_output=True,
                    text=True,
                    timeout=0.25,
                    check=False,
                )
                match = re.search(r"0x([0-9a-fA-F]+)", result.stdout)
                if result.returncode == 0 and match:
                    firmware_mask = int(match.group(1), 16)
            except (OSError, subprocess.SubprocessError, ValueError):
                pass
        if self._throttle_kernel_baseline is None or kernel_count < self._throttle_kernel_baseline:
            self._throttle_kernel_baseline = kernel_count
        kernel_delta = max(0, kernel_count - self._throttle_kernel_baseline)
        if firmware_mask is not None and self._throttle_firmware_baseline is None:
            self._throttle_firmware_baseline = firmware_mask
        firmware_new_bits = (
            firmware_mask & ~int(self._throttle_firmware_baseline or 0)
            if firmware_mask is not None
            else 0
        )
        # Raspberry Pi firmware lower bits represent currently active faults;
        # upper bits are sticky history. Baseline sticky history at prewarm,
        # then fail on a new bit or any currently active condition.
        firmware_current_bits = int(firmware_mask or 0) & 0xF
        return {
            "detected": kernel_delta > 0 or firmware_current_bits > 0 or firmware_new_bits > 0,
            "kernelCount": kernel_count,
            "kernelDelta": kernel_delta,
            "firmwareMask": firmware_mask,
            "firmwareNewBits": firmware_new_bits,
        }

    def _audio_threads(self, processes: _ProcSample | None = None) -> list[dict[str, Any]]:
        threads: list[dict[str, Any]] = []
        monitor_cgroup = self._monitor_cgroup_path()
        inventory = processes if processes is not None else _ProcSample(self._proc_root)
        for process_path in inventory.processes:
            _background_sample_checkpoint()
            process_name = inventory.process_name(process_path)
            process_cgroup = self._process_cgroup_path(process_path)
            in_runtime_cgroup = bool(
                monitor_cgroup
                and process_cgroup
                and (
                    process_cgroup == monitor_cgroup
                    or process_cgroup.startswith(f"{monitor_cgroup}/")
                )
            )
            if not _is_audio_process_comm(process_name) and not in_runtime_cgroup:
                continue
            task_root = process_path / "task"
            try:
                tasks = list(task_root.iterdir())
            except OSError:
                continue
            for task_path in tasks:
                _background_sample_checkpoint()
                if not task_path.name.isdigit():
                    continue
                tid = int(task_path.name)
                task_stat = _read_text(task_path / "stat")
                stat_tail = task_stat.rsplit(")", 1)[-1].strip().split() if ")" in task_stat else []
                # Linux stat fields 2, 39, 40 and 41 already provide comm,
                # CPU, RT priority and policy. Reading them together avoids
                # another proc file and two scheduler syscalls per thread.
                task_name = task_stat.partition("(")[2].rpartition(")")[0]
                try:
                    priority = int(stat_tail[37])
                    policy = int(stat_tail[38])
                except (IndexError, ValueError):
                    try:
                        policy = os.sched_getscheduler(tid)
                        priority = os.sched_getparam(tid).sched_priority
                    except (OSError, PermissionError, ProcessLookupError):
                        policy = -1
                        priority = -1
                try:
                    affinity = sorted(os.sched_getaffinity(tid))
                except (OSError, PermissionError, ProcessLookupError):
                    affinity = []
                try:
                    current_cpu = max(0, int(stat_tail[36]))
                except (IndexError, ValueError):
                    current_cpu = None
                schedstat = _read_text(task_path / "schedstat").split()
                cpu_runtime_ns = runqueue_wait_ns = timeslices = None
                if len(schedstat) >= 3:
                    try:
                        cpu_runtime_ns, runqueue_wait_ns, timeslices = (
                            max(0, int(schedstat[0])),
                            max(0, int(schedstat[1])),
                            max(0, int(schedstat[2])),
                        )
                    except ValueError:
                        cpu_runtime_ns = runqueue_wait_ns = timeslices = None
                task_sched = _read_text(task_path / "sched")
                migration_match = re.search(r"^\s*se\.nr_migrations\s*:\s*(\d+)", task_sched, re.MULTILINE)
                threads.append(
                    {
                        "pid": int(process_path.name),
                        "tid": tid,
                        "process": process_name,
                        "thread": task_name or _read_text(task_path / "comm") or process_name,
                        "policy": _POLICY_NAMES.get(policy, str(policy)),
                        "realtimePriority": priority,
                        "affinity": affinity,
                        "currentCpu": current_cpu,
                        "cpuRuntimeNs": cpu_runtime_ns,
                        "runqueueWaitNs": runqueue_wait_ns,
                        "timeslices": timeslices,
                        "migrations": int(migration_match.group(1)) if migration_match else None,
                        "mainThread": task_path.name == process_path.name,
                        "runtimeCgroup": in_runtime_cgroup,
                    }
                )
        return threads

    def _monitor_cgroup_path(self) -> str:
        """Return Houston's cgroup without widening the audit to root '/'."""
        return self._parse_cgroup_path(_read_text(self._proc_root / "self" / "cgroup"))

    @staticmethod
    def _parse_cgroup_path(raw: str) -> str:
        fallback = ""
        for line in raw.splitlines():
            fields = line.split(":", 2)
            if len(fields) != 3:
                continue
            hierarchy, controllers, path = fields
            path = path.strip().rstrip("/") or "/"
            if path == "/":
                continue
            if hierarchy == "0" and not controllers:
                return path
            if "name=systemd" in controllers.split(","):
                fallback = path
        return fallback

    def _process_cgroup_path(self, process_path: Path) -> str:
        return self._parse_cgroup_path(_read_text(process_path / "cgroup"))

    @staticmethod
    def _health(snapshot: dict[str, Any]) -> dict[str, Any]:
        violations: list[str] = []
        warnings: list[str] = []
        profile = snapshot.get("audioProfile", {})
        sample_rate = profile.get("sampleRate")
        profile_shape = (profile.get("framesPerPeriod"), profile.get("periods"))
        supported_shapes = {(32, 2), (64, 2), (128, 2), (128, 3), (256, 2)}
        if sample_rate != 48000 or profile_shape not in supported_shapes:
            violations.append(
                "Audio profile is unsupported; use 48 kHz with 32/2, 64/2, 128/2, 128/3, or 256/2."
            )
        elif profile_shape != (32, 2):
            warnings.append(
                f"Using supported boot-time fallback profile {profile_shape[0]}/{profile_shape[1]}; "
                "48 kHz/32/2 is the production default target."
            )
        if profile.get("realtimePriority") != 80:
            violations.append("JACK realtime priority differs from the production value 80.")
        governors = snapshot.get("system", {}).get("governors", [])
        managed_audio = profile.get("managed") is True
        if managed_audio and not governors:
            violations.append("CPU governor telemetry is unavailable for the managed audio session.")
        elif governors and any(str(governor) != "performance" for governor in governors):
            violations.append("One or more CPUs are not using the performance governor.")
        codec_irq = snapshot.get("system", {}).get("codecIrq")
        if managed_audio and isinstance(codec_irq, dict):
            if codec_irq.get("policy") != "audit-only" or codec_irq.get("mutation") != "none":
                violations.append("Codec IRQ telemetry violated the audit-only/no-mutation policy.")
            if codec_irq.get("matcherConfigured") is not True:
                violations.append("Codec IRQ matcher is not configured.")
            if codec_irq.get("available") is not True:
                violations.append("Codec IRQ topology telemetry is unavailable.")
            codec_errors = codec_irq.get("errors")
            if not isinstance(codec_errors, list) or codec_errors:
                violations.append("Codec IRQ telemetry reported incomplete or invalid evidence.")
            expected_preempt_rt = codec_irq.get("expectedPreemptRt") is True
            if not isinstance(codec_irq.get("preemptRt"), bool):
                violations.append("Running PREEMPT_RT kernel state could not be verified.")
            elif bool(codec_irq.get("preemptRt")) != expected_preempt_rt:
                violations.append("Running PREEMPT_RT kernel state differs from the configured profile.")
            irq_rows = codec_irq.get("irqs")
            if not isinstance(irq_rows, list):
                irq_rows = []
            if expected_preempt_rt:
                if codec_irq.get("threadIrqs") is not True:
                    violations.append("Configured PREEMPT_RT codec profile is missing threadirqs.")
                latency = codec_irq.get("latency")
                if not isinstance(latency, dict) or latency.get("available") is not True:
                    violations.append("Codec IRQ scheduler-wait latency telemetry is unavailable.")
                try:
                    expected_priority = int(codec_irq.get("expectedRealtimePriority"))
                except (TypeError, ValueError):
                    expected_priority = -1
                if codec_irq.get("expectedThreadPolicy") != "FIFO" or expected_priority != 90:
                    violations.append("Configured PREEMPT_RT codec IRQ policy is not FIFO priority 90.")
                for row in irq_rows:
                    threads = row.get("threads") if isinstance(row, dict) else None
                    if not isinstance(row, dict) or not row.get("effectiveAffinity"):
                        violations.append(
                            f"Codec IRQ {row.get('irq') if isinstance(row, dict) else '?'} "
                            "effective affinity is unavailable."
                        )
                    if not isinstance(threads, list) or len(threads) != 1:
                        violations.append(
                            f"Codec IRQ {row.get('irq') if isinstance(row, dict) else '?'} "
                            "does not have exactly one audited IRQ thread."
                        )
                        continue
                    thread = threads[0] if isinstance(threads[0], dict) else {}
                    if (
                        thread.get("policy") != "FIFO"
                        or int(thread.get("realtimePriority") or 0) != expected_priority
                    ):
                        violations.append(
                            f"Codec IRQ thread {thread.get('tid') or '?'} is not FIFO "
                            f"at the configured priority {expected_priority}."
                        )
                    if not thread.get("affinity"):
                        violations.append(
                            f"Codec IRQ thread {thread.get('tid') or '?'} affinity is unavailable."
                        )
        jack_runtime = snapshot.get("system", {}).get("jackRuntime", {})
        if jack_runtime.get("available") and (
            jack_runtime.get("sampleRate") != profile.get("sampleRate")
            or jack_runtime.get("framesPerPeriod") != profile.get("framesPerPeriod")
        ):
            violations.append("Live JACK rate/buffer differs from the configured boot profile.")
        configured_device_evidence = (
            "playbackDevice" in profile or "captureDevice" in profile
        )
        if managed_audio and configured_device_evidence:
            configured_playback = _clean_text(profile.get("playbackDevice"))
            configured_capture = _clean_text(profile.get("captureDevice"))
            if not configured_playback or not configured_capture:
                violations.append("Configured JACK playback/capture device evidence is missing.")
            if "deviceEvidenceAvailable" in jack_runtime:
                if jack_runtime.get("deviceEvidenceAvailable") is not True:
                    violations.append("Live JACK ALSA device evidence is unavailable.")
                elif (
                    _clean_text(jack_runtime.get("playbackDevice")) != configured_playback
                    or _clean_text(jack_runtime.get("captureDevice")) != configured_capture
                ):
                    violations.append(
                        "Live JACK playback/capture devices differ from the configured boot profile."
                    )
        jack_priority = int(profile.get("realtimePriority") or 80)
        jack_pids: set[int] = set()
        jack_priority_pids: set[int] = set()
        native_rt_counts: dict[int, int] = {}
        guitarix_client_mode = str(profile.get("guitarixClientMode") or "multi-client")
        if guitarix_client_mode not in {"multi-client", "single-client"}:
            violations.append("Guitarix JACK client mode is invalid.")
            guitarix_client_mode = "multi-client"
        guitarix_pids: set[int] = set()
        guitarix_other_main_pids: set[int] = set()
        guitarix_callback_names: dict[int, set[str]] = {}
        guitarix_main_callback_priorities: dict[int, list[int]] = {}
        guitarix_named_parallel_helpers: dict[int, list[tuple[int, str, int]]] = {}
        guitarix_legacy_rt_helpers: dict[int, list[tuple[int, str, int]]] = {}

        def thread_pattern(environment_key: str, fallback: str) -> re.Pattern[str]:
            configured = os.environ.get(environment_key, fallback)
            try:
                return re.compile(configured)
            except re.error:
                violations.append(f"Invalid Guitarix scheduler audit regex: {environment_key}.")
                return re.compile(fallback)

        callback_pattern = thread_pattern(
            "ARTEMIS_GUITARIX_CALLBACK_THREAD_REGEX",
            r"^gx-jack-(main|insert)$",
        )
        rt_helper_pattern = thread_pattern(
            "ARTEMIS_GUITARIX_RT_HELPER_THREAD_REGEX",
            r"^(guitarixRT|gx-jack-(main|insert))$",
        )
        for thread in snapshot.get("system", {}).get("audioThreads", []):
            process_name = str(thread.get("process") or "")
            pid = int(thread.get("pid") or 0)
            policy = str(thread.get("policy") or "")
            priority = int(thread.get("realtimePriority") or 0)
            thread_name = str(thread.get("thread") or "")
            is_realtime = policy in {"FIFO", "RR", "DEADLINE"}
            if process_name in {"jackd", "jackdmp"}:
                jack_pids.add(pid)
                if policy == "FIFO" and priority == jack_priority:
                    jack_priority_pids.add(pid)
                if policy == "DEADLINE" or (
                    policy in {"FIFO", "RR"} and priority > jack_priority
                ):
                    violations.append(
                        f"JACK thread {thread.get('tid')} exceeds server priority {jack_priority}."
                    )
                continue
            if _matches_process_comm(process_name, _NATIVE_JACK_PROCESS_NAMES):
                # A service launched from a maintenance shell may be outside
                # the kiosk cgroup and inherit RLIMIT_RTPRIO=0. JACK can still
                # activate it, leaving a normal-priority callback in the graph.
                native_rt_counts.setdefault(pid, 0)
                if not is_realtime:
                    continue
                native_rt_counts[pid] += 1
                if thread.get("mainThread"):
                    violations.append(f"Native JACK service main thread {pid} is realtime.")
                if policy == "DEADLINE" or priority <= 0 or priority >= jack_priority:
                    violations.append(
                        f"Native JACK callback thread {thread.get('tid')} is not below "
                        f"JACK priority {jack_priority}."
                    )
                continue
            if thread.get("runtimeCgroup") and not _matches_process_comm(
                process_name, _AUDIO_PROCESS_NAMES
            ):
                if is_realtime:
                    violations.append(
                        f"Unexpected realtime kiosk thread {thread.get('tid')} "
                        f"({process_name}/{thread_name or 'unnamed'})."
                    )
                continue
            if process_name != "guitarix":
                continue
            guitarix_pids.add(pid)
            if thread.get("mainThread"):
                if is_realtime:
                    violations.append(f"Guitarix main/control thread {pid} is realtime.")
                elif policy == "OTHER":
                    guitarix_other_main_pids.add(pid)
            if is_realtime and callback_pattern.fullmatch(thread_name):
                guitarix_callback_names.setdefault(pid, set()).add(thread_name)
                if thread_name == "gx-jack-main":
                    guitarix_main_callback_priorities.setdefault(pid, []).append(priority)
            if policy == "DEADLINE" or (policy in {"FIFO", "RR"} and priority >= jack_priority):
                violations.append(
                    f"Guitarix thread {thread.get('tid')} is not below JACK priority {jack_priority}."
                )
            legacy_unnamed_helper = (
                is_realtime
                and not thread.get("mainThread")
                and thread_name == "guitarix"
            )
            named_parallel_helper = (
                is_realtime
                and not thread.get("mainThread")
                and thread_name == "guitarixRT"
            )
            if named_parallel_helper:
                guitarix_named_parallel_helpers.setdefault(pid, []).append(
                    (int(thread.get("tid") or 0), policy, priority)
                )
            if legacy_unnamed_helper:
                guitarix_legacy_rt_helpers.setdefault(pid, []).append(
                    (int(thread.get("tid") or 0), policy, priority)
                )
            if (
                is_realtime
                and not legacy_unnamed_helper
                and not rt_helper_pattern.fullmatch(thread_name)
            ):
                violations.append(
                    f"Unexpected realtime Guitarix thread {thread.get('tid')} ({thread_name or 'unnamed'})."
                )
        required_callbacks = {"gx-jack-main"}
        if guitarix_client_mode == "multi-client":
            required_callbacks.add("gx-jack-insert")
        for pid in sorted(guitarix_pids):
            missing_callbacks = required_callbacks.difference(
                guitarix_callback_names.get(pid, set())
            )
            if missing_callbacks:
                violations.append(
                    f"Guitarix process {pid} is missing verified JACK callback thread(s): "
                    f"{', '.join(sorted(missing_callbacks))}."
                )
            named_parallel_helpers = guitarix_named_parallel_helpers.get(pid, [])
            legacy_helpers = guitarix_legacy_rt_helpers.get(pid, [])
            if named_parallel_helpers:
                callback_priorities = guitarix_main_callback_priorities.get(pid, [])
                topology_ok = (
                    pid in guitarix_other_main_pids
                    and len(callback_priorities) == 1
                    and len(named_parallel_helpers) == 1
                    and all(policy == "FIFO" for _, policy, _ in named_parallel_helpers)
                    and len(legacy_helpers) <= 1
                    and all(policy == "FIFO" for _, policy, _ in legacy_helpers)
                )
                if topology_ok:
                    callback_priority = callback_priorities[0]
                    tuner_priority = max(1, callback_priority - 6)
                    topology_ok = (
                        named_parallel_helpers[0][2] == callback_priority
                        and (
                            not legacy_helpers
                            or legacy_helpers[0][2] == tuner_priority
                        )
                    )
                if not topology_ok:
                    observed = ", ".join(
                        f"{tid or '?'}:{policy}/{priority}"
                        for tid, policy, priority in (
                            named_parallel_helpers + legacy_helpers
                        )
                    )
                    violations.append(
                        f"Named Guitarix realtime helper topology drift for process {pid}: "
                        f"{observed or 'none'}."
                    )
            elif legacy_helpers:
                callback_priorities = guitarix_main_callback_priorities.get(pid, [])
                topology_ok = (
                    pid in guitarix_other_main_pids
                    and len(callback_priorities) == 1
                    and all(policy == "FIFO" for _, policy, _ in legacy_helpers)
                )
                if topology_ok:
                    callback_priority = callback_priorities[0]
                    parallel_priority = (
                        callback_priority // 5
                        if callback_priority // 5 > 0
                        else callback_priority
                    )
                    tuner_priority = max(1, callback_priority - 6)
                    topology_ok = sorted(
                        priority for _, _, priority in legacy_helpers
                    ) == sorted((parallel_priority, tuner_priority))
                if not topology_ok:
                    observed = ", ".join(
                        f"{tid or '?'}:{policy}/{priority}"
                        for tid, policy, priority in legacy_helpers
                    )
                    violations.append(
                        f"Unnamed Guitarix realtime helper topology drift for process {pid}: "
                        f"{observed or 'none'}."
                    )
        if managed_audio:
            if not jack_runtime.get("available"):
                violations.append("Managed JACK runtime profile is unavailable.")
            if len(jack_pids) != 1:
                violations.append(
                    f"Managed audio requires exactly one JACK process; found {len(jack_pids)}."
                )
            elif not jack_priority_pids:
                violations.append(
                    f"Managed JACK has no FIFO server thread at priority {jack_priority}."
                )
            if len(guitarix_pids) != 2:
                violations.append(
                    f"Managed Dual-NAM requires exactly two Guitarix processes; "
                    f"found {len(guitarix_pids)}."
                )
        for pid, count in sorted(native_rt_counts.items()):
            if count == 0:
                violations.append(
                    f"Native JACK service {pid} has no realtime callback; "
                    "check its inherited realtime-priority limit."
                )
            if count > 1:
                violations.append(
                    f"Native JACK service {pid} has {count} realtime threads; "
                    "expected at most one callback."
                )
        temperature = snapshot.get("system", {}).get("temperatureC")
        if isinstance(temperature, (int, float)) and temperature >= 80.0:
            violations.append(f"CPU temperature is {temperature:.1f} C, leaving insufficient throttle margin.")
        if snapshot.get("system", {}).get("throttling", {}).get("detected"):
            violations.append("CPU or firmware throttling has been recorded.")
        for process in snapshot.get("system", {}).get("audioProcesses", []):
            if int(process.get("majorFaultDelta") or 0) > 0:
                violations.append(
                    f"Audio process {process.get('process')} ({process.get('pid')}) has major page faults."
                )
        return {"ok": not violations, "violations": violations, "warnings": warnings}


class PerformanceSystemSampler:
    """One low-rate owner for proc/sysfs/JACK runtime collection."""

    def __init__(
        self,
        *,
        monitor: PerformanceMonitor | None = None,
        interval_seconds: float | None = None,
    ) -> None:
        configured = interval_seconds
        if configured is None:
            try:
                configured = float(
                    os.environ.get("HOUSTON_PERFORMANCE_SAMPLE_INTERVAL_SECONDS", "1")
                )
            except (TypeError, ValueError):
                configured = 1.0
        if not math.isfinite(float(configured)):
            configured = 1.0
        self._interval_seconds = max(1.0, float(configured))
        self._monitor = monitor or performance_monitor()
        self._stop = threading.Event()
        self._lock = threading.Lock()
        self._thread: threading.Thread | None = None

    def sample_once(self) -> dict[str, Any]:
        token = _SAMPLE_CHECKPOINT.set(self._checkpoint)
        try:
            self._checkpoint()
            return self._monitor.snapshot(refresh=True)
        finally:
            _SAMPLE_CHECKPOINT.reset(token)

    def _checkpoint(self) -> None:
        if self._stop.is_set():
            raise _SamplerStopped()
        # Avoid a lock on every proc file when no control needs priority.
        if not _SCENE_ACTIVITY_PRESENT.is_set():
            return
        with _SCENE_ACTIVITY_CONDITION:
            while _SCENE_ACTIVITY_COUNT:
                if self._stop.is_set():
                    raise _SamplerStopped()
                _SCENE_ACTIVITY_CONDITION.wait(timeout=0.01)

    def _run(self) -> None:
        while not self._stop.is_set():
            started = time.monotonic()
            try:
                self.sample_once()
                self._monitor.increment("performance.system.samples")
            except _SamplerStopped:
                return
            except Exception:
                self._monitor.increment("performance.system.sampleErrors")
            remaining = self._interval_seconds - (time.monotonic() - started)
            self._stop.wait(max(0.0, remaining))

    def start(self) -> None:
        with self._lock:
            if self._thread is not None and self._thread.is_alive():
                return
            self._stop.clear()
            self._thread = threading.Thread(
                target=self._run,
                name="houston-performance-system",
                daemon=True,
            )
            self._thread.start()

    def shutdown_service(self) -> None:
        self._stop.set()
        with self._lock:
            thread = self._thread
            self._thread = None
        if thread is not None:
            thread.join(timeout=2.0)


_MONITOR: PerformanceMonitor | None = None
_MONITOR_LOCK = threading.Lock()


def performance_monitor() -> PerformanceMonitor:
    global _MONITOR
    with _MONITOR_LOCK:
        if _MONITOR is None:
            _MONITOR = PerformanceMonitor()
        return _MONITOR


def start_performance_system_sampler(
    runtime_services: dict[str, Any], lock: Any
) -> PerformanceSystemSampler:
    """Register the singleton system sampler owned by a backend context."""
    service_key = "performance-system"
    with lock:
        existing = runtime_services.get(service_key)
        if isinstance(existing, PerformanceSystemSampler):
            return existing
        sampler = PerformanceSystemSampler()
        runtime_services[service_key] = sampler
    sampler.start()
    return sampler
