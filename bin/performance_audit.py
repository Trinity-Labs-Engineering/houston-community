#!/usr/bin/env python3
"""Record a low-rate Houston performance trace and enforce soak gates.

Release-gate runs deliberately query the live Houston backend.  A separate
process-local :class:`PerformanceMonitor` has different counters and no access
to the backend's control queues, browser telemetry, or Guitarix sampler cache,
so using it for a production audit could otherwise produce a false PASS.
"""

from __future__ import annotations

import argparse
from collections import defaultdict
import json
import math
import os
import signal
import statistics
import sys
import time
from pathlib import Path
from typing import Any, Callable, Protocol
import urllib.error
import urllib.parse
import urllib.request

# Direct execution places only ``bin/`` on sys.path.  Add the Houston root so
# the shipped ``bin/performance_audit.py`` entry point can import ``backend``
# without relying on a caller-provided PYTHONPATH.
REPO_ROOT = Path(__file__).resolve().parents[1]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from backend.performance import performance_monitor


DEFAULT_DURATION_SECONDS = 30 * 60
MIN_INTERVAL_SECONDS = 1.0
DEFAULT_RPC_TIMEOUT_SECONDS = 1.0
DEFAULT_MAX_CONTROL_PENDING = 64
DEFAULT_EXPECTED_CALLBACK_SOURCES = 2
MAX_RPC_RESPONSE_BYTES = 4 * 1024 * 1024
CALLBACK_P999_PERIOD_FRACTION = 0.60
CALLBACK_MAX_PERIOD_FRACTION = 0.80
MAX_CPU_TEMPERATURE_C = 80.0
MIN_VISUAL_FPS = 30.0
MAX_POINTER_TO_PAINT_P95_MS = 50.0
MAX_FEEDBACK_FRAMES = 2.0
MAX_REPEATED_LONG_TASKS = 1
MAX_GUITARIX_FINAL_DISPATCH_MS = 100.0
MAX_UART_ACKNOWLEDGEMENT_MS = 150.0
_NAM_RUNTIME_PROFILE_BY_CLASS = {
    "none": "none",
    "generic": "non-a2",
    "A2FastModel<3>": "a2-lite",
    "A2FastModel<8>": "a2-full",
}
_NAM_PROFILE_ALIASES = {
    "a2-standard": "a2-full",
    "a2-full": "a2-full",
    "a2-lite": "a2-lite",
}


class SnapshotSource(Protocol):
    def snapshot(self, *, refresh: bool = False) -> dict[str, Any]: ...


def default_output_path() -> Path:
    configured = str(os.environ.get("HOUSTON_PERF_LOG_DIR") or "").strip()
    directory = Path(configured).expanduser() if configured else Path(__file__).resolve().parents[1] / "data" / "logs"
    timestamp = time.strftime("%Y%m%d-%H%M%S")
    return directory / f"performance-audit-{timestamp}.jsonl"


def default_rpc_url() -> str:
    configured = str(os.environ.get("HOUSTON_PERFORMANCE_RPC_URL") or "").strip()
    if configured:
        return configured
    host = str(os.environ.get("HOUSTON_API_HOST") or "127.0.0.1").strip() or "127.0.0.1"
    port = str(os.environ.get("HOUSTON_API_PORT") or "8765").strip() or "8765"
    return f"http://{host}:{port}/rpc"


class BackendPerformanceSource:
    """Fetch ``runtime.performance.status`` from the running Houston process."""

    def __init__(self, url: str, *, timeout_seconds: float = DEFAULT_RPC_TIMEOUT_SECONDS) -> None:
        parsed = urllib.parse.urlparse(str(url or "").strip())
        if parsed.scheme not in {"http", "https"} or not parsed.netloc:
            raise ValueError("Performance RPC URL must be an absolute HTTP(S) URL.")
        timeout = float(timeout_seconds)
        if not math.isfinite(timeout) or timeout <= 0:
            raise ValueError("Performance RPC timeout must be a positive finite number.")
        self.url = parsed.geturl()
        self.timeout_seconds = timeout
        self._request_id = 0

    def snapshot(self, *, refresh: bool = False) -> dict[str, Any]:
        # The backend owns its one-hertz cache.  `refresh` exists only to share
        # the same small source interface as PerformanceMonitor.
        del refresh
        self._request_id += 1
        request_id = f"performance-audit-{self._request_id}"
        body = json.dumps(
            {
                "id": request_id,
                "method": "runtime.performance.status",
                "params": {},
            },
            separators=(",", ":"),
        ).encode("utf-8")
        request = urllib.request.Request(
            self.url,
            data=body,
            method="POST",
            headers={"Content-Type": "application/json", "Accept": "application/json"},
        )
        try:
            with urllib.request.urlopen(request, timeout=self.timeout_seconds) as response:
                raw = response.read(MAX_RPC_RESPONSE_BYTES + 1)
        except urllib.error.HTTPError as exc:
            raise RuntimeError(f"Houston performance RPC returned HTTP {exc.code}.") from exc
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            reason = getattr(exc, "reason", exc)
            raise RuntimeError(f"Houston performance RPC is unavailable: {reason}") from exc
        if len(raw) > MAX_RPC_RESPONSE_BYTES:
            raise RuntimeError("Houston performance RPC response exceeded the 4 MiB limit.")
        try:
            envelope = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as exc:
            raise RuntimeError("Houston performance RPC returned malformed JSON.") from exc
        if not isinstance(envelope, dict):
            raise RuntimeError("Houston performance RPC response must be a JSON object.")
        if envelope.get("id") not in {None, request_id}:
            raise RuntimeError("Houston performance RPC returned a mismatched request id.")
        if envelope.get("ok") is not True:
            error = str(envelope.get("error") or "unknown backend error").strip()
            raise RuntimeError(f"Houston performance RPC failed: {error}")
        result = envelope.get("result")
        if not isinstance(result, dict):
            raise RuntimeError("Houston performance RPC response is missing result.")
        performance = result.get("performance")
        if not isinstance(performance, dict):
            raise RuntimeError("Houston performance RPC response is missing result.performance.")
        return dict(performance)


def _number(value: Any) -> float | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    number = float(value)
    return number if math.isfinite(number) else None


def _integer(value: Any) -> int | None:
    number = _number(value)
    if number is None or not number.is_integer():
        return None
    return int(number)


def _append_once(failures: list[str], message: str) -> None:
    if message not in failures:
        failures.append(message)


def _canonical_nam_profile(value: Any) -> str:
    profile = str(value or "").strip().lower()
    return _NAM_PROFILE_ALIASES.get(profile, profile)


def _same_model_path(left: Any, right: Any) -> bool:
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


def _validate_nam_runtime(row: dict[str, Any]) -> tuple[bool, list[str], dict[str, Any]]:
    """Independently validate instantiated-DSP proof stored in one NAM row."""
    raw = row.get("runtime")
    runtime = dict(raw) if isinstance(raw, dict) else {}
    runtime_class = str(runtime.get("runtimeClass") or "")
    compute_profile = _canonical_nam_profile(runtime.get("computeProfile"))
    expected_profile = _NAM_RUNTIME_PROFILE_BY_CLASS.get(runtime_class)
    generation = _integer(runtime.get("generation"))
    submodel_index = _integer(runtime.get("activeSubmodelIndex"))
    container_class = str(runtime.get("containerClass") or "")
    errors: list[str] = []
    if runtime.get("schemaVersion") != 1:
        errors.append("unsupported-schema")
    if runtime.get("ready") is not True:
        errors.append("not-ready")
    if runtime.get("source") != "instantiated-dsp":
        errors.append("non-authoritative-source")
    if not _same_model_path(row.get("path"), runtime.get("modelPath")):
        errors.append("model-path-mismatch")
    if expected_profile is None or compute_profile != expected_profile:
        errors.append("class-profile-mismatch")
    if generation is None or generation < 1:
        errors.append("invalid-generation")
    if submodel_index is None:
        errors.append("invalid-submodel-index")
    elif container_class == "ContainerModel":
        if submodel_index < 0:
            errors.append("invalid-container-child")
    elif container_class:
        errors.append("unknown-container-class")
    elif submodel_index != -1:
        errors.append("unexpected-submodel-index")
    return not errors, errors, {
        **runtime,
        "computeProfile": compute_profile or None,
        "generation": generation,
        "activeSubmodelIndex": submodel_index,
    }


def nam_runtime_summary_lines(models: list[dict[str, Any]]) -> list[str]:
    """Format concrete per-lane runtime identities for command-line output."""
    lines: list[str] = []
    for row in models:
        if not isinstance(row, dict) or row.get("active") is not True:
            continue
        authoritative, errors, runtime = _validate_nam_runtime(row)
        lane = str(row.get("guitarixInstance") or row.get("stackId") or "NAM")
        plugin_id = str(row.get("pluginId") or "nam")
        configured_fallback = not authoritative and row.get("runtimeEvidenceRequired") is False
        runtime_class = str(
            runtime.get("runtimeClass")
            or (row.get("expectedA2FastRuntimeClass") if configured_fallback else "")
            or "unknown"
        )
        profile = _canonical_nam_profile(
            runtime.get("computeProfile")
            or (row.get("effectiveComputeProfile") if configured_fallback else "")
        )
        label = {
            "a2-lite": "A2 Lite",
            "a2-full": "A2 Full/Standard",
            "non-a2": "Non-A2 generic",
            "none": "No model",
        }.get(profile, profile or "Unknown profile")
        details: list[str] = [runtime_class]
        container = str(runtime.get("containerClass") or "")
        child = _integer(runtime.get("activeSubmodelIndex"))
        if container and child is not None:
            details.append(f"{container} child {child}")
        model_path = str(runtime.get("modelPath") or row.get("path") or "").strip()
        if model_path:
            details.append(Path(model_path).name)
        if authoritative:
            details.append("authoritative")
        elif configured_fallback:
            details.append("configured selection; legacy Guitarix inventory")
        else:
            details.append(f"UNVERIFIED: {', '.join(errors) or 'missing runtime evidence'}")
        lines.append(f"NAM runtime {lane} {plugin_id}: {label} — {', '.join(details)}")
    return lines or ["NAM runtime: no active NAM model was reported."]


def _audio_profile_values(profile: Any) -> tuple[int, int, int] | None:
    if not isinstance(profile, dict):
        return None
    sample_rate = _integer(profile.get("sampleRate"))
    frames = _integer(profile.get("framesPerPeriod"))
    periods = _integer(profile.get("periods"))
    if None in {sample_rate, frames, periods} or sample_rate <= 0 or frames <= 0 or periods <= 0:
        return None
    return sample_rate, frames, periods


def _live_jack_profile_values(sample: dict[str, Any], *, periods: int | None) -> tuple[int, int, int] | None:
    """Return the live JACK rate/buffer/period profile."""

    system = sample.get("system")
    runtime = system.get("jackRuntime") if isinstance(system, dict) else None
    if not isinstance(runtime, dict) or runtime.get("available") is not True:
        return None
    sample_rate = _integer(runtime.get("sampleRate"))
    frames = _integer(runtime.get("framesPerPeriod"))
    live_periods = _integer(runtime.get("periods"))
    if live_periods is None:
        live_periods = periods
    if (
        sample_rate is None
        or frames is None
        or live_periods is None
        or sample_rate <= 0
        or frames <= 0
        or live_periods <= 0
    ):
        return None
    return sample_rate, frames, live_periods


def _value(entry: dict[str, Any], *names: str) -> float | None:
    for name in names:
        value = _number(entry.get(name))
        if value is not None:
            return value
    return None


def _duration_usecs(entry: dict[str, Any], usec_names: tuple[str, ...], ms_names: tuple[str, ...]) -> float | None:
    value = _value(entry, *usec_names)
    if value is not None:
        return value
    milliseconds = _value(entry, *ms_names)
    return milliseconds * 1000.0 if milliseconds is not None else None


def _callback_entries(sample: dict[str, Any]) -> list[dict[str, Any]]:
    """Return canonical callback rows while accepting transitional aliases."""
    candidates: list[dict[str, Any]] = []

    guitarix = sample.get("guitarixPerformance")
    if isinstance(guitarix, list):
        candidates.extend(item for item in guitarix if isinstance(item, dict))
    elif isinstance(guitarix, dict):
        instances = guitarix.get("instances")
        if isinstance(instances, list):
            candidates.extend(item for item in instances if isinstance(item, dict))
        elif any(str(key).lower().startswith("callback") for key in guitarix):
            candidates.append(guitarix)

    for key in ("audioCallbacks", "callbackMetrics"):
        raw = sample.get(key)
        if isinstance(raw, list):
            candidates.extend(item for item in raw if isinstance(item, dict))
        elif isinstance(raw, dict):
            candidates.append(raw)

    jack = sample.get("jack")
    if isinstance(jack, dict):
        callbacks = jack.get("callbacks")
        if isinstance(callbacks, list):
            candidates.extend(item for item in callbacks if isinstance(item, dict))
        elif isinstance(callbacks, dict):
            candidates.append(callbacks)
        callback = jack.get("callback")
        if isinstance(callback, dict):
            candidates.append(callback)
        elif any(str(key).lower().startswith("callbackp") or str(key).lower() == "callbackmaxusecs" for key in jack):
            candidates.append({**jack, "name": jack.get("name") or "jack"})

    # Canonical data can temporarily be repeated through a compatibility key.
    # De-duplicate identical rows without collapsing two unnamed NAM instances.
    result: list[dict[str, Any]] = []
    seen_named: set[tuple[Any, ...]] = set()
    for index, raw in enumerate(candidates):
        item = dict(raw)
        name = str(item.get("name") or item.get("instance") or item.get("client") or "").strip()
        port = item.get("port")
        if name or port is not None:
            identity = (
                name,
                port,
                item.get("callbackCount"),
                item.get("callbackP999Usecs"),
                item.get("callbackMaxUsecs"),
            )
            if identity in seen_named:
                continue
            seen_named.add(identity)
        item["_auditName"] = name or (f"callback-{port}" if port is not None else f"callback-{index + 1}")
        result.append(item)
    return result


def _browser_windows(samples: list[dict[str, Any]]) -> list[dict[str, Any]]:
    windows: list[dict[str, Any]] = []
    seen: set[tuple[Any, ...]] = set()
    audit_start = _number(samples[0].get("monotonicSeconds")) if samples else None
    for sample in samples:
        browser = sample.get("browserPerformance")
        if not isinstance(browser, dict):
            browser = sample.get("browser")
        if not isinstance(browser, dict):
            continue
        raw_windows: list[dict[str, Any]] = []
        recent = browser.get("recentSamples")
        if isinstance(recent, list):
            raw_windows.extend(item for item in recent if isinstance(item, dict))
        last = browser.get("lastSample")
        if not raw_windows and isinstance(last, dict):
            raw_windows.append(last)
        if not raw_windows and all(
            key in browser for key in ("longTasks", "reactCommits", "frameGaps", "interactions")
        ):
            raw_windows.append(browser)
        for window in raw_windows:
            received_at = _number(window.get("receivedMonotonicSeconds"))
            if audit_start is not None and received_at is not None and received_at < audit_start:
                continue
            identity = (
                window.get("browserTimeOriginMs"),
                window.get("browserNowMs"),
                received_at,
            )
            if identity in seen:
                continue
            seen.add(identity)
            windows.append(window)
    return windows


def _counter_delta(values: list[int]) -> tuple[int, bool]:
    increase = 0
    regressed = False
    for previous, current in zip(values, values[1:]):
        if current < previous:
            regressed = True
        else:
            increase += current - previous
    return increase, regressed


def _coherent_shared_xrun_values(
    sources: dict[str, list[int]],
    *,
    expected_sources: int,
    sample_count: int,
) -> list[int] | None:
    """Merge duplicated JACK notifications without requiring cache lockstep."""
    complete = [
        values
        for _, values in sorted(sources.items())
        if len(values) == sample_count and len(values) >= 2
    ]
    if len(complete) < expected_sources:
        return None
    deltas: list[int] = []
    for values in complete:
        delta, regressed = _counter_delta(values)
        if regressed:
            return None
        deltas.append(delta)
    # The two Guitarix caches are sampled independently and can temporarily
    # differ during an XRUN burst. Their endpoints and total notification
    # deltas, rather than every intermediate snapshot, establish coherence.
    if max(values[0] for values in complete) - min(values[0] for values in complete) > 4:
        return None
    if max(values[-1] for values in complete) - min(values[-1] for values in complete) > 4:
        return None
    if max(deltas) - min(deltas) > 4:
        return None
    return [max(values) for values in zip(*complete)]


def summarize_samples(samples: list[dict[str, Any]]) -> dict[str, Any]:
    """Build a compact, machine-readable diagnosis alongside the raw trace."""
    configured_profiles: set[tuple[int, int, int]] = set()
    live_profiles: set[tuple[int, int, int]] = set()
    live_sources: set[str] = set()
    callback_rows: defaultdict[str, list[dict[str, Any]]] = defaultdict(list)
    model_rows: dict[tuple[str, str, str], dict[str, Any]] = {}
    thread_rows: defaultdict[tuple[int, int], list[dict[str, Any]]] = defaultdict(list)
    frequencies: list[int] = []
    temperatures: list[float] = []

    for sample in samples:
        configured = _audio_profile_values(sample.get("audioProfile"))
        if configured is not None:
            configured_profiles.add(configured)
        live = _live_jack_profile_values(sample, periods=configured[2] if configured else None)
        if live is not None:
            live_profiles.add(live)
        system = sample.get("system")
        runtime = system.get("jackRuntime") if isinstance(system, dict) else None
        if isinstance(runtime, dict):
            for key in ("sampleRateSource", "framesPerPeriodSource", "periodsSource"):
                value = str(runtime.get(key) or "").strip()
                if value:
                    live_sources.add(value)
        for row in _callback_entries(sample):
            callback_rows[str(row.get("_auditName") or "callback")].append(row)
        models = sample.get("namModels")
        if isinstance(models, list):
            for row in models:
                if not isinstance(row, dict):
                    continue
                identity = (
                    str(row.get("stackId") or ""),
                    str(row.get("pluginId") or ""),
                    str(row.get("path") or ""),
                )
                model_summary = {
                    key: row.get(key)
                    for key in (
                        "stackId",
                        "guitarixInstance",
                        "pluginId",
                        "modelRole",
                        "path",
                        "active",
                        "architecture",
                        "effectiveComputeProfile",
                        "availableComputeProfiles",
                        "a2FastEligible",
                        "a2FastRuntimeClass",
                        "expectedA2FastRuntimeClass",
                        "slimmableSize",
                        "declaredSampleRate",
                        "resamplingRequired",
                        "runtimeVerified",
                        "runtimeDSPClass",
                        "runtimeComputeProfile",
                        "runtimeContainerClass",
                        "runtimeSubmodelIndex",
                        "runtimeInventoryComplete",
                        "runtimeEvidenceRequired",
                    )
                    if key in row
                }
                runtime = row.get("runtime")
                if isinstance(runtime, dict):
                    model_summary["runtime"] = dict(runtime)
                model_rows[identity] = model_summary
        if isinstance(system, dict):
            frequency = _integer(system.get("cpuFrequencyKHz"))
            temperature = _number(system.get("temperatureC"))
            if frequency is not None:
                frequencies.append(frequency)
            if temperature is not None:
                temperatures.append(temperature)
        threads = system.get("audioThreads") if isinstance(system, dict) else None
        if isinstance(threads, list):
            for row in threads:
                if not isinstance(row, dict):
                    continue
                process = str(row.get("process") or "")
                thread = str(row.get("thread") or "")
                if (
                    process not in {"jackd", "jackdmp", "guitarix", "recorder8"}
                    and not process.startswith("houston_tuner")
                    and not thread.startswith("gx-jack")
                ):
                    continue
                pid = _integer(row.get("pid"))
                tid = _integer(row.get("tid"))
                if pid is not None and tid is not None:
                    thread_rows[(pid, tid)].append(row)

    callbacks: list[dict[str, Any]] = []
    fallback_xruns: list[list[int]] = []
    for source, rows in sorted(callback_rows.items()):
        p99 = [_number(row.get("callbackP99Usecs")) for row in rows]
        p999 = [_number(row.get("callbackP999Usecs")) for row in rows]
        maxima = [_number(row.get("callbackMaxUsecs")) for row in rows]
        xruns = [_integer(row.get("xrunCount")) for row in rows]
        p99_values = [value for value in p99 if value is not None]
        p999_values = [value for value in p999 if value is not None]
        max_values = [value for value in maxima if value is not None]
        xrun_values_for_source = [value for value in xruns if value is not None]
        if len(xrun_values_for_source) == len(samples):
            fallback_xruns.append(xrun_values_for_source)
        callbacks.append({
            "source": source,
            "sampleCount": len(rows),
            "p99MedianUsecs": statistics.median(p99_values) if p99_values else None,
            "p99WorstUsecs": max(p99_values) if p99_values else None,
            "p999MedianUsecs": statistics.median(p999_values) if p999_values else None,
            "p999WorstUsecs": max(p999_values) if p999_values else None,
            "maximumWorstUsecs": max(max_values) if max_values else None,
            "xrunDelta": _counter_delta(xrun_values_for_source)[0] if len(xrun_values_for_source) >= 2 else None,
        })

    native_xruns = [
        _integer(sample.get("jack", {}).get("xrunCount"))
        for sample in samples
        if isinstance(sample.get("jack"), dict)
        and sample["jack"].get("logAvailable") is True
        and _integer(sample["jack"].get("xrunCount")) is not None
    ]
    native_xruns_complete = len(native_xruns) == len(samples) and len(native_xruns) >= 2
    if native_xruns_complete:
        xrun_summary = {"authority": "jack-log", "delta": _counter_delta(native_xruns)[0]}
    else:
        shared = _coherent_shared_xrun_values(
            {str(index): values for index, values in enumerate(fallback_xruns)},
            expected_sources=2,
            sample_count=len(samples),
        )
        xrun_summary = (
            {"authority": "guitarix-jack-notification", "delta": _counter_delta(shared)[0]}
            if shared is not None
            else {"authority": "unavailable", "delta": None}
        )

    thread_deltas: list[dict[str, Any]] = []
    for (pid, tid), rows in sorted(thread_rows.items()):
        first, last = rows[0], rows[-1]
        item: dict[str, Any] = {
            "pid": pid,
            "tid": tid,
            "process": last.get("process"),
            "thread": last.get("thread"),
            "policy": last.get("policy"),
            "realtimePriority": last.get("realtimePriority"),
            "affinity": last.get("affinity"),
            "observedCpus": sorted({
                cpu for row in rows for cpu in [_integer(row.get("currentCpu"))] if cpu is not None
            }),
        }
        for source_key, target_key in (
            ("cpuRuntimeNs", "cpuRuntimeDeltaNs"),
            ("runqueueWaitNs", "runqueueWaitDeltaNs"),
            ("timeslices", "timesliceDelta"),
            ("migrations", "migrationDelta"),
        ):
            first_value = _integer(first.get(source_key))
            last_value = _integer(last.get(source_key))
            item[target_key] = (
                last_value - first_value
                if first_value is not None and last_value is not None and last_value >= first_value
                else None
            )
        thread_deltas.append(item)

    windows = _browser_windows(samples)
    observed_frames = sum(
        _integer(window.get("frameGaps", {}).get("observedFrames")) or 0
        for window in windows
        if isinstance(window.get("frameGaps"), dict)
    )
    interval_ms = sum(_number(window.get("intervalMs")) or 0.0 for window in windows)
    long_tasks = sum(
        _integer(window.get("longTasks", {}).get("count")) or 0
        for window in windows
        if isinstance(window.get("longTasks"), dict)
    )
    return {
        "configuredProfiles": [
            {"sampleRate": rate, "framesPerPeriod": frames, "periods": periods}
            for rate, frames, periods in sorted(configured_profiles)
        ],
        "liveProfiles": [
            {"sampleRate": rate, "framesPerPeriod": frames, "periods": periods}
            for rate, frames, periods in sorted(live_profiles)
        ],
        "liveProfileSources": sorted(live_sources),
        "callbacks": callbacks,
        "sharedXruns": xrun_summary,
        "models": list(model_rows.values()),
        "audioThreadDeltas": thread_deltas,
        "system": {
            "cpuFrequencyMinKHz": min(frequencies) if frequencies else None,
            "cpuFrequencyMaxKHz": max(frequencies) if frequencies else None,
            "temperatureMaxC": max(temperatures) if temperatures else None,
        },
        "browser": {
            "windowCount": len(windows),
            "visualFps": observed_frames * 1000.0 / interval_ms if interval_ms > 0 else None,
            "longTaskCount": long_tasks,
        },
    }


def evaluate_samples(
    samples: list[dict[str, Any]],
    *,
    strict_release_gates: bool = True,
    expected_callback_sources: int = DEFAULT_EXPECTED_CALLBACK_SOURCES,
    max_control_pending: int = DEFAULT_MAX_CONTROL_PENDING,
    required_nam_compute_profile: str = "",
) -> list[str]:
    """Evaluate captured snapshots.

    Developer mode (``strict_release_gates=False``) still fails every gate for
    which data is present, but it does not claim that unavailable target-only
    telemetry was measured.
    """
    if not samples:
        return ["No performance samples were captured."]
    failures: list[str] = []
    expected_callbacks = max(1, int(expected_callback_sources))
    pending_limit = max(1, int(max_control_pending))

    if strict_release_gates and len(samples) < 2:
        _append_once(failures, "Release-gate audit requires at least two performance samples.")

    # JACK log XRUN count is cumulative.  Count every positive transition and
    # reject regressions, because a reset would invalidate the soak baseline.
    xrun_values: list[int] = []
    unavailable_xrun_samples = 0
    unread_xrun_samples = 0
    for sample in samples:
        jack = sample.get("jack")
        if not isinstance(jack, dict):
            unavailable_xrun_samples += 1
            continue
        count = _integer(jack.get("xrunCount"))
        if count is None or count < 0 or (strict_release_gates and jack.get("logAvailable") is not True):
            unavailable_xrun_samples += 1
            continue
        backlog = _integer(jack.get("backlogBytes"))
        if strict_release_gates and (backlog is None or backlog < 0):
            unavailable_xrun_samples += 1
            continue
        if backlog is not None and backlog > 0:
            unread_xrun_samples += 1
        xrun_values.append(count)
    if unread_xrun_samples:
        _append_once(
            failures,
            f"JACK XRUN log had unread backlog in {unread_xrun_samples} sample(s).",
        )
    # Validate a fixed boot profile and use its actual callback deadline.
    profiles: list[tuple[int, int, int]] = []
    authoritative_profiles: list[tuple[int, int, int] | None] = []
    period_deadlines: list[float | None] = []
    snapshot_times: list[float] = []
    for sample in samples:
        sampled_at = _number(sample.get("monotonicSeconds"))
        if sampled_at is not None:
            snapshot_times.append(sampled_at)
        profile = sample.get("audioProfile")
        configured_profile = _audio_profile_values(profile)
        if configured_profile is None:
            period_deadlines.append(None)
            authoritative_profiles.append(None)
            continue
        sample_rate, frames, periods = configured_profile
        live_profile = _live_jack_profile_values(sample, periods=periods)
        if strict_release_gates and live_profile is None:
            _append_once(failures, "Live JACK rate/buffer telemetry is unavailable.")
        if live_profile is not None and live_profile != configured_profile:
            _append_once(
                failures,
                "Configured audio profile "
                f"{sample_rate}/{frames}/{periods} does not match live JACK profile "
                f"{live_profile[0]}/{live_profile[1]}/{live_profile[2]}.",
            )
        authoritative_profile = live_profile or configured_profile
        authoritative_profiles.append(authoritative_profile)
        profiles.append(authoritative_profile)
        period_deadlines.append(authoritative_profile[1] * 1_000_000.0 / authoritative_profile[0])
        if strict_release_gates and profile.get("managed") is not True:
            _append_once(failures, "Release-gate audit requires the managed JACK service profile.")
    if strict_release_gates and len(snapshot_times) != len(samples):
        _append_once(failures, "Performance system-sampler timestamp is missing or invalid.")
    if strict_release_gates and any(
        current <= previous for previous, current in zip(snapshot_times, snapshot_times[1:])
    ):
        _append_once(failures, "Performance system-sampler cache did not advance between audit samples.")
    if strict_release_gates and any(value is None for value in period_deadlines):
        _append_once(failures, "Audio profile/deadline telemetry is missing or invalid.")
    if len(set(profiles)) > 1:
        _append_once(failures, "Audio profile changed during the audit; live JACK profile mutation is forbidden.")
    for sample_rate, frames, periods in set(profiles):
        if sample_rate != 48_000 or (frames, periods) not in {
            (32, 2),
            (64, 2),
            (128, 2),
            (128, 3),
            (256, 2),
        }:
            _append_once(
                failures,
                f"Unsupported audio profile {sample_rate} Hz/{frames}/{periods}; "
                "use 48 kHz with 32/2, 64/2, 128/2, 128/3, or 256/2.",
            )

    missing_governor_samples = 0
    unhealthy_governor_samples = 0
    for sample in samples:
        system = sample.get("system")
        governors = system.get("governors") if isinstance(system, dict) else None
        if not isinstance(governors, list) or not governors:
            missing_governor_samples += 1
        elif any(str(governor) != "performance" for governor in governors):
            unhealthy_governor_samples += 1
    if strict_release_gates and missing_governor_samples:
        _append_once(
            failures,
            f"CPU governor telemetry was unavailable in {missing_governor_samples} sample(s).",
        )
    if unhealthy_governor_samples:
        _append_once(
            failures,
            f"One or more CPUs left the performance governor in {unhealthy_governor_samples} sample(s).",
        )

    # Codec IRQ telemetry is collected passively. ``runqueueWaitNs`` is the
    # cumulative scheduler wait reported by proc schedstat; interrupt counts
    # remain activity evidence and are never presented as latency.
    codec_samples: list[dict[str, Any]] = []
    codec_timestamps: list[float] = []
    codec_topologies: list[tuple[Any, ...]] = []
    codec_configurations: list[tuple[Any, ...]] = []
    irq_counts: defaultdict[str, list[int]] = defaultdict(list)
    irq_thread_counters: defaultdict[str, dict[str, list[int]]] = defaultdict(
        lambda: {"cpuRuntimeNs": [], "runqueueWaitNs": [], "timeslices": []}
    )
    for sample in samples:
        system = sample.get("system")
        codec = system.get("codecIrq") if isinstance(system, dict) else None
        if not isinstance(codec, dict):
            continue
        codec_samples.append(codec)
        if strict_release_gates and codec.get("schemaVersion") != 1:
            _append_once(failures, "Codec IRQ telemetry schema is missing or unsupported.")
        if strict_release_gates and codec.get("managed") is not True:
            _append_once(failures, "Codec IRQ telemetry is not attached to the managed audio profile.")
        sampled_at = _number(codec.get("sampledMonotonicSeconds"))
        if sampled_at is not None:
            codec_timestamps.append(sampled_at)
        if codec.get("policy") != "audit-only" or codec.get("mutation") != "none":
            _append_once(failures, "Codec IRQ runtime audit did not preserve audit-only/no-mutation policy.")
        expected_rt = codec.get("expectedPreemptRt")
        actual_rt = codec.get("preemptRt")
        codec_configurations.append(
            (
                expected_rt,
                actual_rt,
                codec.get("threadIrqs"),
                codec.get("matcherConfigured"),
                codec.get("expectedThreadPolicy"),
                _integer(codec.get("expectedRealtimePriority")),
            )
        )
        if strict_release_gates and (
            not isinstance(expected_rt, bool)
            or not isinstance(actual_rt, bool)
            or expected_rt != actual_rt
        ):
            _append_once(failures, "Codec IRQ PREEMPT_RT state is missing or differs from the configured profile.")
        if strict_release_gates and (
            codec.get("matcherConfigured") is not True
            or codec.get("available") is not True
            or codec.get("topology") != "verified"
        ):
            _append_once(failures, "Codec IRQ matcher/topology evidence is unavailable.")
        errors = codec.get("errors")
        if strict_release_gates and (not isinstance(errors, list) or errors):
            _append_once(failures, "Codec IRQ runtime audit reported incomplete or invalid evidence.")
        rows = codec.get("irqs")
        if not isinstance(rows, list):
            rows = []
        topology: list[Any] = []
        for row in rows:
            if not isinstance(row, dict):
                continue
            irq = _integer(row.get("irq"))
            count = _integer(row.get("interruptCount"))
            per_cpu = row.get("perCpuCounts")
            effective_affinity = row.get("effectiveAffinity")
            per_cpu_values = (
                [_integer(value) for value in per_cpu]
                if isinstance(per_cpu, list)
                else []
            )
            affinity_values = (
                [_integer(value) for value in effective_affinity]
                if isinstance(effective_affinity, list)
                else []
            )
            row_valid = (
                irq is not None
                and count is not None
                and count >= 0
                and isinstance(per_cpu, list)
                and len(per_cpu_values) == len(per_cpu)
                and all(value is not None and value >= 0 for value in per_cpu_values)
                and sum(value for value in per_cpu_values if value is not None) == count
                and isinstance(effective_affinity, list)
                and bool(effective_affinity)
                and len(affinity_values) == len(effective_affinity)
                and all(value is not None and value >= 0 for value in affinity_values)
            )
            if strict_release_gates and not row_valid:
                _append_once(failures, "A codec IRQ row is missing topology or interrupt-count evidence.")
            if not row_valid:
                continue
            irq_name = str(irq if irq is not None else row.get("irq") or "?")
            if count is not None and count >= 0:
                irq_counts[irq_name].append(count)
            threads = row.get("threads")
            if not isinstance(threads, list):
                threads = []
            thread_dicts = [thread for thread in threads if isinstance(thread, dict)]
            thread_topology: list[Any] = []
            for thread in thread_dicts:
                tid = _integer(thread.get("tid"))
                identity = f"{irq_name}:{tid if tid is not None else '?'}"
                thread_affinity = thread.get("affinity")
                if not isinstance(thread_affinity, list):
                    thread_affinity = []
                if strict_release_gates and expected_rt is True and (
                    not thread_affinity
                    or any(_integer(cpu) is None or _integer(cpu) < 0 for cpu in thread_affinity)
                ):
                    _append_once(failures, f"Codec IRQ thread {identity} affinity evidence is unavailable.")
                thread_topology.append(
                    (
                        tid,
                        str(thread.get("name") or ""),
                        str(thread.get("policy") or ""),
                        _integer(thread.get("realtimePriority")),
                        tuple(thread_affinity),
                    )
                )
                for counter_name in ("cpuRuntimeNs", "runqueueWaitNs", "timeslices"):
                    counter = _integer(thread.get(counter_name))
                    if counter is not None and counter >= 0:
                        irq_thread_counters[identity][counter_name].append(counter)
                    elif strict_release_gates and expected_rt is True:
                        _append_once(
                            failures,
                            f"Codec IRQ thread {identity} is missing {counter_name} scheduler evidence.",
                        )
            topology.append(
                (
                    irq,
                    str(row.get("label") or ""),
                    str(row.get("action") or ""),
                    len(per_cpu or ()),
                    tuple(effective_affinity or ()),
                    tuple(sorted(thread_topology, key=repr)),
                )
            )
            if strict_release_gates and expected_rt is True:
                expected_priority = _integer(codec.get("expectedRealtimePriority"))
                if codec.get("expectedThreadPolicy") != "FIFO" or expected_priority != 90:
                    _append_once(failures, "Configured PREEMPT_RT codec IRQ policy is not FIFO priority 90.")
                if codec.get("threadIrqs") is not True or len(thread_dicts) != 1 or len(threads) != 1:
                    _append_once(failures, f"Codec IRQ {irq_name} lacks one threaded-IRQ scheduler row.")
                elif (
                    thread_dicts[0].get("policy") != "FIFO"
                    or expected_priority is None
                    or _integer(thread_dicts[0].get("realtimePriority")) != expected_priority
                ):
                    _append_once(
                        failures,
                        f"Codec IRQ {irq_name} scheduler does not match configured FIFO priority {expected_priority or '?'}.",
                    )
        codec_topologies.append(tuple(sorted(topology, key=repr)))
        latency = codec.get("latency")
        if strict_release_gates and expected_rt is True:
            if (
                not isinstance(latency, dict)
                or latency.get("available") is not True
                or latency.get("kind") != "cumulative-irq-thread-runqueue-wait"
                or latency.get("source") != "proc-schedstat"
            ):
                _append_once(failures, "Codec IRQ scheduler-wait latency telemetry is unavailable.")
        elif strict_release_gates and expected_rt is False:
            if not isinstance(latency, dict) or (
                latency.get("available") is not True
                and latency.get("reason") != "hardirq-not-threaded"
            ):
                _append_once(failures, "Stock-kernel codec IRQ latency availability was not reported truthfully.")
    if strict_release_gates and len(codec_samples) != len(samples):
        _append_once(failures, "Codec IRQ telemetry was unavailable in one or more audit samples.")
    if strict_release_gates and (
        len(codec_timestamps) != len(samples)
        or any(current <= previous for previous, current in zip(codec_timestamps, codec_timestamps[1:]))
    ):
        _append_once(failures, "Codec IRQ sampler timestamp was missing or did not advance.")
    if codec_topologies and any(topology != codec_topologies[0] for topology in codec_topologies[1:]):
        _append_once(failures, "Codec IRQ topology, scheduler, priority, or affinity drifted during the audit.")
    if codec_configurations and any(
        configuration != codec_configurations[0]
        for configuration in codec_configurations[1:]
    ):
        _append_once(failures, "Codec IRQ kernel or scheduler configuration drifted during the audit.")
    for irq_name, values in irq_counts.items():
        if any(current < previous for previous, current in zip(values, values[1:])):
            _append_once(failures, f"Codec IRQ {irq_name} interrupt counter regressed.")
        if strict_release_gates and (len(values) != len(samples) or max(values) <= min(values)):
            _append_once(failures, f"Codec IRQ {irq_name} recorded no interrupt activity during the audit.")
    for identity, counters in irq_thread_counters.items():
        for counter_name, values in counters.items():
            if any(current < previous for previous, current in zip(values, values[1:])):
                _append_once(failures, f"Codec IRQ thread {identity} {counter_name} counter regressed.")
            if strict_release_gates and len(values) != len(samples):
                _append_once(failures, f"Codec IRQ thread {identity} {counter_name} evidence was incomplete.")
        timeslices = counters["timeslices"]
        if strict_release_gates and timeslices and max(timeslices) <= min(timeslices):
            _append_once(failures, f"Codec IRQ thread {identity} recorded no scheduler activity.")

    # Each Guitarix entry represents a JACK client callback.  Enforce every
    # observed instance and require two distinct sources for the Dual-NAM gate.
    callback_counts: defaultdict[str, list[int]] = defaultdict(list)
    callback_xruns: defaultdict[str, list[int]] = defaultdict(list)
    callback_sources: set[str] = set()
    callback_sources_by_sample: list[set[str]] = []
    callback_sample_times: defaultdict[str, list[float]] = defaultdict(list)
    callback_p999_violations: defaultdict[str, list[tuple[float, float, float]]] = defaultdict(list)
    callback_max_violations: defaultdict[str, list[tuple[float, float, float]]] = defaultdict(list)
    callback_samples = 0
    for sample_index, sample in enumerate(samples):
        deadline = period_deadlines[sample_index] if sample_index < len(period_deadlines) else None
        entries = _callback_entries(sample)
        sample_sources: set[str] = set()
        if entries:
            callback_samples += 1
        for entry in entries:
            source = str(entry.get("_auditName") or "callback")
            sample_sources.add(source)
            callback_sources.add(source)
            if strict_release_gates and entry.get("available") is not True:
                _append_once(failures, f"Callback telemetry source {source} reported unavailable.")
            elif entry.get("available") is False:
                _append_once(failures, f"Callback telemetry source {source} reported unavailable.")
            sampled_at = _number(entry.get("sampledMonotonicSeconds"))
            if sampled_at is not None:
                callback_sample_times[source].append(sampled_at)
            elif strict_release_gates:
                _append_once(failures, f"Callback telemetry source {source} is missing its sample timestamp.")
            count = _integer(entry.get("callbackCount"))
            if count is not None and count >= 0:
                callback_counts[source].append(count)
            elif strict_release_gates:
                _append_once(failures, f"Callback telemetry source {source} is missing its callback count.")
            xrun_count = _integer(entry.get("xrunCount"))
            if xrun_count is not None and xrun_count >= 0:
                callback_xruns[source].append(xrun_count)
            elif strict_release_gates:
                _append_once(failures, f"Callback telemetry source {source} is missing its XRUN count.")
            callback_rate = _integer(entry.get("sampleRate"))
            callback_buffer = _integer(entry.get("bufferSize"))
            authoritative_profile = authoritative_profiles[sample_index] if sample_index < len(authoritative_profiles) else None
            expected_rate = authoritative_profile[0] if authoritative_profile is not None else None
            expected_buffer = authoritative_profile[1] if authoritative_profile is not None else None
            if strict_release_gates and (
                callback_rate is None
                or callback_buffer is None
                or callback_rate != expected_rate
                or callback_buffer != expected_buffer
            ):
                _append_once(
                    failures,
                    f"Callback telemetry source {source} rate/buffer does not match the live JACK audio profile.",
                )
            p999_usecs = _duration_usecs(
                entry,
                (
                    "serialP999UpperBoundUsecs",
                    "callbackP999Usecs",
                    "callbackP99_9Usecs",
                    "p999Usecs",
                    "p99_9Usecs",
                ),
                ("callbackP999Ms", "callbackP99_9Ms", "p999Ms", "p99_9Ms"),
            )
            maximum_usecs = _duration_usecs(
                entry,
                ("serialMaxUpperBoundUsecs", "callbackMaxUsecs", "maxUsecs"),
                ("callbackMaxMs", "maxMs"),
            )
            if strict_release_gates and (p999_usecs is None or maximum_usecs is None):
                _append_once(failures, f"Callback telemetry source {source} is missing p99.9 or maximum duration.")
                continue
            if deadline is None:
                continue
            p999_limit = deadline * CALLBACK_P999_PERIOD_FRACTION
            maximum_limit = deadline * CALLBACK_MAX_PERIOD_FRACTION
            if p999_usecs is not None and p999_usecs >= p999_limit:
                callback_p999_violations[source].append((p999_usecs, p999_limit, deadline))
            if maximum_usecs is not None and maximum_usecs >= maximum_limit:
                callback_max_violations[source].append((maximum_usecs, maximum_limit, deadline))
        callback_sources_by_sample.append(sample_sources)
    for source, violations in sorted(callback_p999_violations.items()):
        worst_value, limit, deadline = max(violations, key=lambda item: item[0])
        _append_once(
            failures,
            f"{source} callback p99.9 {worst_value:.1f} us worst-case was not below 60% of the "
            f"{deadline:.1f} us period ({limit:.1f} us) in {len(violations)}/{len(samples)} sample(s).",
        )
    for source, violations in sorted(callback_max_violations.items()):
        worst_value, limit, deadline = max(violations, key=lambda item: item[0])
        _append_once(
            failures,
            f"{source} callback maximum {worst_value:.1f} us worst-case was not below 80% of the "
            f"{deadline:.1f} us period ({limit:.1f} us) in {len(violations)}/{len(samples)} sample(s).",
        )
    if strict_release_gates:
        if callback_samples == 0:
            _append_once(failures, "Guitarix/JACK callback telemetry was not captured.")
        if len(callback_sources) < expected_callbacks:
            _append_once(
                failures,
                f"Expected callback telemetry from {expected_callbacks} Dual-NAM source(s), observed {len(callback_sources)}.",
            )
        if callback_sources_by_sample:
            expected_source_set = callback_sources_by_sample[0]
            for sample_index, sources in enumerate(callback_sources_by_sample, start=1):
                if len(sources) < expected_callbacks or sources != expected_source_set:
                    _append_once(
                        failures,
                        "Every audit sample must contain the same complete Dual-NAM callback source set; "
                        f"sample {sample_index} contained {len(sources)} source(s).",
                    )
        for source in sorted(callback_sources):
            if len(callback_counts[source]) != len(samples) or max(callback_counts[source]) <= 0:
                _append_once(failures, f"Callback telemetry source {source} recorded no callbacks.")
            elif any(
                current <= previous
                for previous, current in zip(callback_counts[source], callback_counts[source][1:])
            ):
                _append_once(failures, f"Callback telemetry source {source} did not advance between samples.")
            if len(callback_sample_times[source]) != len(samples) or any(
                current <= previous
                for previous, current in zip(
                    callback_sample_times[source], callback_sample_times[source][1:]
                )
            ):
                _append_once(failures, f"Callback telemetry source {source} sample cache did not advance.")
    native_xruns_complete = len(xrun_values) == len(samples) and len(xrun_values) >= 2
    if native_xruns_complete:
        new_xruns, regressed = _counter_delta(xrun_values)
        if new_xruns:
            _append_once(failures, f"Observed {new_xruns} new JACK XRUN(s).")
        if regressed:
            _append_once(failures, "JACK XRUN counter regressed; the soak baseline is invalid.")
    else:
        complete_sources = {
            source: values
            for source, values in callback_xruns.items()
            if len(values) == len(samples)
        }
        shared_values = _coherent_shared_xrun_values(
            complete_sources,
            expected_sources=expected_callbacks,
            sample_count=len(samples),
        )
        if shared_values is not None:
            new_xruns, regressed = _counter_delta(shared_values)
            if new_xruns:
                _append_once(
                    failures,
                    f"Observed {new_xruns} new shared JACK XRUN notification(s) via Guitarix fallback telemetry.",
                )
            if regressed:
                _append_once(failures, "Shared Guitarix XRUN counter regressed; the soak baseline is invalid.")
        elif strict_release_gates:
            _append_once(
                failures,
                f"JACK XRUN telemetry was unavailable in {unavailable_xrun_samples} sample(s), and coherent per-client fallback telemetry was unavailable.",
            )
            _append_once(failures, "Insufficient JACK XRUN samples to establish a soak delta.")
        for source, values in complete_sources.items():
            _, regressed = _counter_delta(values)
            if regressed:
                _append_once(failures, f"XRUN counter for callback source {source} regressed.")

    runtime_identity_failures: defaultdict[str, list[str]] = defaultdict(list)
    for sample in samples:
        rows = sample.get("namModels")
        active_rows = [
            row
            for row in rows
            if isinstance(row, dict) and row.get("active") is True
        ] if isinstance(rows, list) else []
        for row in active_rows:
            lane = str(row.get("guitarixInstance") or row.get("stackId") or "NAM")
            authoritative, errors, runtime = _validate_nam_runtime(row)
            if not authoritative:
                if row.get("runtimeEvidenceRequired") is not False:
                    plugin_id = str(row.get("pluginId") or "nam")
                    runtime_identity_failures[f"{lane} {plugin_id}"].extend(
                        errors or ["missing-runtime-evidence"]
                    )
                continue
            predicted_class = str(
                row.get("expectedA2FastRuntimeClass")
                or row.get("a2FastRuntimeClass")
                or ""
            )
            actual_class = str(runtime.get("runtimeClass") or "")
            if predicted_class and actual_class != predicted_class:
                _append_once(
                    failures,
                    f"{lane} instantiated {actual_class or 'unknown'} but model metadata predicted "
                    f"{predicted_class}.",
                )
    if strict_release_gates:
        for lane, errors in sorted(runtime_identity_failures.items()):
            reasons = ", ".join(dict.fromkeys(errors))
            _append_once(
                failures,
                f"Authoritative instantiated-DSP NAM identity was unavailable for {lane} "
                f"({reasons}).",
            )

    required_profile = _canonical_nam_profile(required_nam_compute_profile)
    if required_profile:
        observed_profiles: set[str] = set()
        invalid_samples = 0
        for sample in samples:
            rows = sample.get("namModels")
            active_rows = [
                row
                for row in rows
                if isinstance(row, dict) and row.get("active") is True
            ] if isinstance(rows, list) else []
            matching_lanes: set[str] = set()
            for row in active_rows:
                authoritative, _errors, runtime = _validate_nam_runtime(row)
                configured_fallback = (
                    not authoritative and row.get("runtimeEvidenceRequired") is False
                )
                profile = _canonical_nam_profile(
                    runtime.get("computeProfile")
                    or (row.get("effectiveComputeProfile") if configured_fallback else "")
                ) or "unknown"
                observed_profiles.add(profile)
                if (authoritative or configured_fallback) and profile == required_profile:
                    matching_lanes.add(
                        str(row.get("guitarixInstance") or row.get("stackId") or "NAM")
                    )
            if len(matching_lanes) != expected_callbacks:
                invalid_samples += 1
        if invalid_samples:
            observed = ", ".join(sorted(observed_profiles)) or "none"
            _append_once(
                failures,
                f"Required {expected_callbacks} active {required_profile} NAM model(s), covering every lane; "
                f"observed profiles {observed}, with {invalid_samples}/{len(samples)} invalid sample(s).",
            )

    # Major faults are baselined by PerformanceMonitor after prewarm.
    process_rows = 0
    missing_fault_rows = 0
    for sample in samples:
        processes = sample.get("system", {}).get("audioProcesses") if isinstance(sample.get("system"), dict) else None
        if not isinstance(processes, list):
            continue
        for process in processes:
            if not isinstance(process, dict):
                continue
            process_rows += 1
            delta = _integer(process.get("majorFaultDelta"))
            if delta is None or delta < 0:
                missing_fault_rows += 1
            elif delta > 0:
                _append_once(
                    failures,
                    f"Audio process {process.get('process') or 'unknown'} ({process.get('pid') or '?'}) recorded {delta} new major page fault(s).",
                )
    if strict_release_gates and process_rows == 0:
        _append_once(failures, "Audio-process major-fault telemetry was not captured.")
    if strict_release_gates and missing_fault_rows:
        _append_once(failures, f"Major-fault delta was missing in {missing_fault_rows} audio-process row(s).")

    # Raspberry Pi firmware status is required in release mode; a synthetic
    # zero kernel count alone cannot prove that a CM5 never throttled.
    throttle_rows = 0
    missing_throttle_rows = 0
    for sample in samples:
        system = sample.get("system")
        throttling = system.get("throttling") if isinstance(system, dict) else None
        if not isinstance(throttling, dict):
            missing_throttle_rows += 1
            continue
        throttle_rows += 1
        kernel_delta = _integer(throttling.get("kernelDelta"))
        firmware_mask = _integer(throttling.get("firmwareMask"))
        firmware_new_bits = _integer(throttling.get("firmwareNewBits"))
        detected = throttling.get("detected")
        if strict_release_gates and (
            kernel_delta is None
            or firmware_mask is None
            or firmware_new_bits is None
            or not isinstance(detected, bool)
        ):
            missing_throttle_rows += 1
        if detected is True or (kernel_delta is not None and kernel_delta > 0) or (
            firmware_new_bits is not None and firmware_new_bits > 0
        ):
            _append_once(failures, "CPU or firmware throttling was recorded during the audit.")
    if strict_release_gates and (throttle_rows == 0 or missing_throttle_rows):
        _append_once(
            failures,
            f"Complete CM5 throttling telemetry was unavailable in {missing_throttle_rows or len(samples)} sample(s).",
        )

    temperatures = [
        value
        for sample in samples
        if isinstance(sample.get("system"), dict)
        for value in [_number(sample["system"].get("temperatureC"))]
        if value is not None
    ]
    if strict_release_gates and len(temperatures) != len(samples):
        _append_once(failures, "CPU temperature telemetry was unavailable during the release-gate audit.")
    if temperatures:
        maximum_temperature = max(temperatures)
        if maximum_temperature >= MAX_CPU_TEMPERATURE_C:
            _append_once(
                failures,
                f"Maximum CPU temperature {maximum_temperature:.1f} C exceeded the {MAX_CPU_TEMPERATURE_C:.0f} C gate.",
            )

    # A dispatcher may have one active job and one latest replacement for the
    # same key.  Pending keys themselves must be unique and the total number of
    # independently controlled keys remains bounded.
    observed_queues = 0
    authoritative_seen: set[tuple[Any, ...]] = set()
    guitarix_commit_lanes: set[str] = set()
    uart_commit_count = 0
    audit_started_at = _number(samples[0].get("monotonicSeconds"))
    for sample in samples:
        queues = sample.get("controlQueues")
        if not isinstance(queues, list):
            continue
        for queue in queues:
            if not isinstance(queue, dict):
                continue
            observed_queues += 1
            lane = str(queue.get("lane") or "control")
            pending_count = _integer(queue.get("pendingCount"))
            pending_keys = queue.get("pendingKeys")
            if pending_count is None or pending_count < 0 or not isinstance(pending_keys, list):
                if strict_release_gates:
                    _append_once(failures, f"Control queue {lane} is missing bounded-depth telemetry.")
                continue
            key_names = [str(key) for key in pending_keys]
            if len(set(key_names)) != len(key_names):
                _append_once(failures, f"Control queue {lane} contains more than one replacement for a key.")
            if pending_count != len(key_names):
                _append_once(
                    failures,
                    f"Control queue {lane} pending count {pending_count} disagrees with its {len(key_names)} pending key(s).",
                )
            if pending_count > pending_limit:
                _append_once(
                    failures,
                    f"Control queue {lane} depth {pending_count} exceeded the bounded {pending_limit}-key limit.",
                )
            raw_statuses: list[dict[str, Any]] = []
            recent = queue.get("recentAuthoritative")
            if isinstance(recent, list):
                raw_statuses.extend(item for item in recent if isinstance(item, dict))
            last = queue.get("last")
            if isinstance(last, dict):
                raw_statuses.extend(
                    item
                    for item in last.values()
                    if isinstance(item, dict) and item.get("authoritative") is True
                )
            for status in raw_statuses:
                if status.get("authoritative") is not True:
                    continue
                identity = (
                    str(status.get("lane") or lane),
                    str(status.get("key") or ""),
                    str(status.get("interactionId") or ""),
                    _integer(status.get("sequence")),
                    _number(status.get("monotonicSeconds")),
                )
                if identity in authoritative_seen:
                    continue
                authoritative_seen.add(identity)
                status_lane = str(status.get("lane") or lane)
                state = str(status.get("state") or "")
                completed_at = _number(status.get("monotonicSeconds"))
                total_ms = _number(status.get("totalMs"))
                queue_delay_ms = _number(status.get("queueDelayMs"))
                dispatch_ms = _number(status.get("dispatchMs"))
                if (
                    audit_started_at is not None
                    and completed_at is not None
                    and completed_at < audit_started_at
                ):
                    continue
                timing_valid = (
                    completed_at is not None
                    and total_ms is not None
                    and total_ms >= 0
                    and queue_delay_ms is not None
                    and queue_delay_ms >= 0
                    and dispatch_ms is not None
                    and dispatch_ms >= 0
                    and abs((queue_delay_ms + dispatch_ms) - total_ms) <= 1.0
                )
                if "guitarix-" in status_lane:
                    guitarix_commit_lanes.add(status_lane.rsplit("guitarix-", 1)[-1])
                    if state != "dispatched":
                        _append_once(failures, f"Final Guitarix control on {status_lane} failed to dispatch.")
                    if status.get("deliveryConfirmed") is True:
                        _append_once(
                            failures,
                            f"Final Guitarix control on {status_lane} was incorrectly reported as delivery-confirmed.",
                        )
                    if strict_release_gates and not timing_valid:
                        _append_once(failures, f"Final Guitarix control on {status_lane} lacks dispatch timing evidence.")
                    elif total_ms is not None and total_ms > MAX_GUITARIX_FINAL_DISPATCH_MS:
                        _append_once(
                            failures,
                            f"Final Guitarix control on {status_lane} took {total_ms:.1f} ms; limit is {MAX_GUITARIX_FINAL_DISPATCH_MS:.0f} ms.",
                        )
                if "firmware-mixer" in status_lane:
                    uart_commit_count += 1
                    acknowledgement_ms = _number(status.get("uartAcknowledgementMs"))
                    acknowledged_at = _number(status.get("uartAcknowledgedMonotonicSeconds"))
                    if state != "dispatched":
                        _append_once(failures, "Final firmware mixer control failed before UART acknowledgement.")
                    if strict_release_gates and (
                        status.get("uartAcknowledged") is not True
                        or status.get("deliveryConfirmed") is not True
                        or acknowledgement_ms is None
                        or acknowledgement_ms < 0
                        or acknowledged_at is None
                        or completed_at is None
                        or acknowledged_at > completed_at
                        or not timing_valid
                    ):
                        _append_once(failures, "Final firmware mixer control lacks explicit UART acknowledgement evidence.")
                    elif acknowledgement_ms is not None and acknowledgement_ms > MAX_UART_ACKNOWLEDGEMENT_MS:
                        _append_once(
                            failures,
                            f"Healthy UART acknowledgement took {acknowledgement_ms:.1f} ms; limit is {MAX_UART_ACKNOWLEDGEMENT_MS:.0f} ms.",
                        )
    if strict_release_gates and observed_queues == 0:
        _append_once(failures, "No control-queue telemetry was observed; the interaction workload was not proven.")
    if strict_release_gates and len(guitarix_commit_lanes) < expected_callbacks:
        _append_once(
            failures,
            f"Final Guitarix dispatch timing was not captured for both Dual-NAM lanes; observed {len(guitarix_commit_lanes)}.",
        )
    if strict_release_gates and uart_commit_count == 0:
        _append_once(failures, "No final firmware mixer UART acknowledgement was captured.")

    for sample in samples:
        delivery = sample.get("controlStatusDelivery")
        if not isinstance(delivery, dict):
            continue
        dropped_authoritative = _integer(delivery.get("droppedAuthoritative"))
        if dropped_authoritative is not None and dropped_authoritative > 0:
            _append_once(
                failures,
                f"Control-status delivery dropped {dropped_authoritative} authoritative outcome(s).",
            )

    # Browser samples are one-second aggregates retained in a ring by the live
    # backend.  De-duplicate overlapping rings from consecutive audit samples.
    browser_windows = _browser_windows(samples)
    total_long_tasks = 0
    next_paint_count = 0
    for window in browser_windows:
        interval_ms = _number(window.get("intervalMs"))
        long_tasks = window.get("longTasks")
        react_commits = window.get("reactCommits")
        frame_gaps = window.get("frameGaps")
        interactions = window.get("interactions")
        if (
            not isinstance(long_tasks, dict)
            or not isinstance(react_commits, dict)
            or not isinstance(frame_gaps, dict)
            or not isinstance(interactions, dict)
        ):
            if strict_release_gates:
                _append_once(failures, "A browser telemetry window is missing required aggregate groups.")
            continue
        long_count = _integer(long_tasks.get("count"))
        react_count = _integer(react_commits.get("count"))
        react_total = _number(react_commits.get("totalMs"))
        react_maximum = _number(react_commits.get("maxMs"))
        observed_frames = _integer(frame_gaps.get("observedFrames"))
        paint_count = _integer(interactions.get("nextPaintCount"))
        paint_p95 = _number(interactions.get("nextPaintP95Ms"))
        paint_maximum = _number(interactions.get("nextPaintMaxMs"))
        if long_count is not None and long_count >= 0:
            total_long_tasks += long_count
        elif strict_release_gates:
            _append_once(failures, "Browser long-task count is missing or invalid.")
        react_valid = (
            react_count is not None
            and react_count >= 0
            and react_total is not None
            and react_total >= 0
            and react_maximum is not None
            and react_maximum >= 0
            and react_maximum <= react_total
            and (react_count > 0 or (react_total == 0 and react_maximum == 0))
        )
        if strict_release_gates and not react_valid:
            _append_once(failures, "React commit telemetry is missing or internally inconsistent.")
        observed_fps: float | None = None
        if interval_ms is not None and interval_ms > 0 and observed_frames is not None and observed_frames > 0:
            observed_fps = observed_frames * 1000.0 / interval_ms
            if observed_fps < MIN_VISUAL_FPS:
                _append_once(
                    failures,
                    f"Browser visual rate {observed_fps:.1f} FPS fell below the {MIN_VISUAL_FPS:.0f} FPS gate.",
                )
        elif strict_release_gates:
            _append_once(failures, "Browser frame-rate telemetry is missing or invalid.")
        if paint_count is not None and paint_count >= 0:
            next_paint_count += paint_count
            if paint_count > 0:
                if paint_p95 is None:
                    if strict_release_gates:
                        _append_once(failures, "Pointer-to-paint p95 telemetry is missing.")
                elif paint_p95 >= MAX_POINTER_TO_PAINT_P95_MS:
                    _append_once(
                        failures,
                        f"Pointer-to-paint p95 {paint_p95:.1f} ms is not below {MAX_POINTER_TO_PAINT_P95_MS:.0f} ms.",
                    )
                # The release contract is two frames on the display actually in
                # use, not two frames at the 30-FPS minimum.  A healthy 60-Hz
                # panel therefore gets a ~33.3-ms bound rather than 66.7 ms.
                maximum_feedback_ms = (
                    MAX_FEEDBACK_FRAMES * (1000.0 / observed_fps)
                    if observed_fps is not None
                    else None
                )
                if paint_maximum is None:
                    if strict_release_gates:
                        _append_once(failures, "Pointer-to-paint maximum telemetry is missing.")
                elif maximum_feedback_ms is not None and paint_maximum > maximum_feedback_ms:
                    _append_once(
                        failures,
                        f"Pointer feedback maximum {paint_maximum:.1f} ms exceeded two observed display frames ({maximum_feedback_ms:.1f} ms at {observed_fps:.1f} FPS).",
                    )
        elif strict_release_gates:
            _append_once(failures, "Pointer-to-paint sample count is missing or invalid.")
    if total_long_tasks > MAX_REPEATED_LONG_TASKS:
        _append_once(
            failures,
            f"Observed {total_long_tasks} browser long tasks over 50 ms; repeated long tasks are forbidden.",
        )
    if strict_release_gates and not browser_windows:
        _append_once(failures, "Browser performance telemetry was not captured during the audit.")
    if strict_release_gates and next_paint_count == 0:
        _append_once(failures, "No pointer-to-paint samples were captured; the interaction workload was not proven.")

    health_samples = 0
    for sample in samples:
        health = sample.get("health")
        if not isinstance(health, dict) or not isinstance(health.get("violations"), list):
            continue
        health_samples += 1
        for violation in health["violations"]:
            if str(violation).strip():
                _append_once(failures, str(violation))
    if strict_release_gates and health_samples != len(samples):
        _append_once(failures, "Runtime health telemetry was unavailable during the release-gate audit.")
    return failures


def run_audit(
    monitor: SnapshotSource,
    *,
    duration_seconds: float,
    interval_seconds: float,
    output_path: Path,
    scenario: str,
    strict_release_gates: bool = True,
    expected_callback_sources: int = DEFAULT_EXPECTED_CALLBACK_SOURCES,
    max_control_pending: int = DEFAULT_MAX_CONTROL_PENDING,
    required_nam_compute_profile: str = "",
    source_name: str = "injected",
    clock: Callable[[], float] = time.monotonic,
    wait: Callable[[float], None] = time.sleep,
) -> tuple[list[dict[str, Any]], list[str]]:
    duration = max(0.0, float(duration_seconds))
    interval = max(MIN_INTERVAL_SECONDS, float(interval_seconds))
    output_path.parent.mkdir(parents=True, exist_ok=True)
    samples: list[dict[str, Any]] = []
    collection_failures: list[str] = []
    stop_requested = False

    def request_stop(_signum: int, _frame: Any) -> None:
        nonlocal stop_requested
        stop_requested = True

    previous_handlers: dict[int, Any] = {}
    for signum in (signal.SIGINT, signal.SIGTERM):
        try:
            previous_handlers[signum] = signal.signal(signum, request_stop)
        except (ValueError, OSError):
            pass

    started_at = clock()
    deadline = started_at + duration
    failures: list[str] = []
    try:
        with output_path.open("w", encoding="utf-8") as output:
            header = {
                "recordType": "header",
                "scenario": str(scenario or "dual-nam-interaction"),
                "durationSeconds": duration,
                "intervalSeconds": interval,
                "gateMode": "release" if strict_release_gates else "developer",
                "source": source_name,
                "expectedCallbackSources": max(1, int(expected_callback_sources)),
                "maxControlPending": max(1, int(max_control_pending)),
                "requiredNamComputeProfile": _canonical_nam_profile(required_nam_compute_profile) or None,
                "startedAt": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
            }
            output.write(json.dumps(header, sort_keys=True) + "\n")
            while True:
                try:
                    sample = monitor.snapshot(refresh=True)
                    if not isinstance(sample, dict):
                        raise RuntimeError("snapshot source returned a non-object value")
                except Exception as exc:
                    message = f"Performance sample collection failed: {exc}"
                    collection_failures.append(message)
                    output.write(
                        json.dumps(
                            {
                                "recordType": "collectionError",
                                "elapsedSeconds": max(0.0, clock() - started_at),
                                "error": str(exc),
                            },
                            sort_keys=True,
                        )
                        + "\n"
                    )
                    output.flush()
                    break
                sampled_at = _number(sample.get("monotonicSeconds"))
                previous_sampled_at = _number(samples[-1].get("monotonicSeconds")) if samples else None
                if (
                    source_name == "backend"
                    and sampled_at is not None
                    and previous_sampled_at is not None
                    and sampled_at <= previous_sampled_at
                ):
                    now = clock()
                    if stop_requested or now >= deadline:
                        break
                    wait(min(0.1, max(0.0, deadline - now)))
                    continue
                sample["recordType"] = "sample"
                sample["elapsedSeconds"] = max(0.0, clock() - started_at)
                samples.append(sample)
                output.write(json.dumps(sample, sort_keys=True, default=str) + "\n")
                output.flush()
                now = clock()
                if stop_requested or now >= deadline:
                    break
                wait(min(interval, max(0.0, deadline - now)))
            failures = evaluate_samples(
                samples,
                strict_release_gates=strict_release_gates,
                expected_callback_sources=expected_callback_sources,
                max_control_pending=max_control_pending,
                required_nam_compute_profile=required_nam_compute_profile,
            )
            for failure in collection_failures:
                _append_once(failures, failure)
            footer = {
                "recordType": "result",
                "gateMode": "release" if strict_release_gates else "developer",
                "passed": not failures,
                "failures": failures,
                "sampleCount": len(samples),
                "summary": summarize_samples(samples),
                "finishedAt": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
            }
            output.write(json.dumps(footer, sort_keys=True) + "\n")
    finally:
        for signum, previous in previous_handlers.items():
            try:
                signal.signal(signum, previous)
            except (ValueError, OSError):
                pass
    return samples, failures


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Capture and validate a Houston audio/UI performance soak.")
    parser.add_argument("--duration", type=float, default=DEFAULT_DURATION_SECONDS, help="Soak duration in seconds (default: 1800).")
    parser.add_argument("--interval", type=float, default=MIN_INTERVAL_SECONDS, help="Sampling interval in seconds; minimum 1.")
    parser.add_argument("--scenario", default="dual-nam-interaction", help="Scenario label written to the trace.")
    parser.add_argument("--output", type=Path, default=None, help="JSONL output path.")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument(
        "--release-gates",
        dest="strict_release_gates",
        action="store_true",
        default=True,
        help="Require all target telemetry and enforce release gates (default).",
    )
    mode.add_argument(
        "--developer-mode",
        dest="strict_release_gates",
        action="store_false",
        help="Evaluate available fields without failing solely for unavailable target telemetry.",
    )
    parser.add_argument(
        "--source",
        choices=("backend", "local"),
        default=None,
        help="Snapshot source (default: backend for release gates, local for developer mode).",
    )
    parser.add_argument("--rpc-url", default=None, help="Live Houston /rpc URL (default: http://127.0.0.1:8765/rpc).")
    parser.add_argument("--rpc-timeout", type=float, default=DEFAULT_RPC_TIMEOUT_SECONDS, help="Backend RPC timeout in seconds.")
    parser.add_argument(
        "--expected-callback-sources",
        type=int,
        default=DEFAULT_EXPECTED_CALLBACK_SOURCES,
        help="Required callback metric sources for Dual NAM (default: 2).",
    )
    parser.add_argument(
        "--max-control-pending",
        type=int,
        default=DEFAULT_MAX_CONTROL_PENDING,
        help="Maximum distinct pending control keys per bounded dispatcher (default: 64).",
    )
    parser.add_argument(
        "--required-nam-compute-profile",
        "--require-nam-runtime-profile",
        dest="required_nam_compute_profile",
        choices=("a2-lite", "a2-full", "a2-standard"),
        default="",
        help=(
            "Require every active NAM to prove this instantiated runtime profile; "
            "a2-standard is a legacy alias for a2-full."
        ),
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    if args.expected_callback_sources < 1:
        parser.error("--expected-callback-sources must be at least 1")
    if args.max_control_pending < 1:
        parser.error("--max-control-pending must be at least 1")
    source_name = args.source or ("backend" if args.strict_release_gates else "local")
    try:
        source: SnapshotSource = (
            BackendPerformanceSource(args.rpc_url or default_rpc_url(), timeout_seconds=args.rpc_timeout)
            if source_name == "backend"
            else performance_monitor()
        )
    except ValueError as exc:
        parser.error(str(exc))
    output_path = args.output.expanduser().resolve() if args.output else default_output_path()
    samples, failures = run_audit(
        source,
        duration_seconds=args.duration,
        interval_seconds=args.interval,
        output_path=output_path,
        scenario=args.scenario,
        strict_release_gates=args.strict_release_gates,
        expected_callback_sources=args.expected_callback_sources,
        max_control_pending=args.max_control_pending,
        required_nam_compute_profile=args.required_nam_compute_profile,
        source_name=source_name,
    )
    print(f"Performance trace: {output_path}")
    summary = summarize_samples(samples)
    for line in nam_runtime_summary_lines(summary.get("models", [])):
        print(line)
    if failures:
        for failure in failures:
            print(f"FAIL: {failure}", file=sys.stderr)
        return 1
    mode_name = "release" if args.strict_release_gates else "developer"
    print(f"PASS: {mode_name} performance gates passed.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
