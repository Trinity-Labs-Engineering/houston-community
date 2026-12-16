"""Background collection of cached Guitarix/JACK callback diagnostics.

The Houston RPC status path must never synchronously query Guitarix.  This
service gives each Guitarix instance its own low-rate worker so an unavailable
VL1 socket cannot delay VL2 sampling (or an unrelated HTTP/WebSocket request).
The workers inherit Houston's normal, non-realtime scheduling policy.
"""

from __future__ import annotations

import math
import os
import threading
import time
from copy import deepcopy
from dataclasses import dataclass
from typing import Any, Callable

from models.objects.base.lib.pytarix.models.pedals.rpc.rpc import RpcSocket

from .performance import (
    PerformanceMonitor,
    _normalise_nam_runtime,
    _normalise_nam_runtimes,
    performance_monitor,
)


_MIN_SAMPLE_INTERVAL_SECONDS = 1.0
_METRIC_FIELDS = (
    "cpuLoad",
    "xrunCount",
    "lastXrunUsecs",
    "sampleRate",
    "bufferSize",
    "realtime",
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


def _env_int(name: str, fallback: int) -> int:
    try:
        return int(os.environ.get(name, str(fallback)))
    except (TypeError, ValueError):
        return int(fallback)


def _env_float(name: str, fallback: float) -> float:
    try:
        value = float(os.environ.get(name, str(fallback)))
    except (TypeError, ValueError):
        return float(fallback)
    return value if math.isfinite(value) else float(fallback)


def _open_diagnostic_socket(port: int, *, start_if_missing: bool = False) -> RpcSocket:
    """Open an isolated read-only connection that cannot reset control ownership."""
    del start_if_missing
    timeout = max(
        0.1,
        _env_float("HOUSTON_GUITARIX_PERFORMANCE_RPC_TIMEOUT_SECONDS", 0.25),
    )
    return RpcSocket(address=("localhost", int(port)), timeout_seconds=timeout)


@dataclass(frozen=True)
class GuitarixInstance:
    name: str
    port: int


def production_instances() -> tuple[GuitarixInstance, GuitarixInstance]:
    """Return the two production instances without opening either socket."""
    primary = _env_int("HOUSTON_GUITARIX_PORT_A", _env_int("HOUSTON_GUITARIX_RPC_PORT", 7000))
    secondary = _env_int("HOUSTON_GUITARIX_PORT_B", 7001)
    return (
        GuitarixInstance("VL1", primary),
        GuitarixInstance("VL2", secondary),
    )


class GuitarixPerformanceSampler:
    """Poll bulk callback metrics on bounded, independent background workers."""

    def __init__(
        self,
        *,
        monitor: PerformanceMonitor | None = None,
        instances: tuple[GuitarixInstance, ...] | None = None,
        interval_seconds: float | None = None,
        socket_factory: Callable[..., Any] = _open_diagnostic_socket,
    ) -> None:
        configured_interval = (
            _env_float("HOUSTON_GUITARIX_PERFORMANCE_INTERVAL_SECONDS", 1.0)
            if interval_seconds is None
            else float(interval_seconds)
        )
        if not math.isfinite(configured_interval):
            configured_interval = _MIN_SAMPLE_INTERVAL_SECONDS
        self._interval_seconds = max(_MIN_SAMPLE_INTERVAL_SECONDS, configured_interval)
        self._monitor = monitor or performance_monitor()
        self._instances = tuple(instances or production_instances())
        self._socket_factory = socket_factory
        self._stop = threading.Event()
        self._state_lock = threading.RLock()
        self._samples: dict[GuitarixInstance, dict[str, Any]] = {}
        self._sockets: dict[GuitarixInstance, Any] = {}
        self._threads: list[threading.Thread] = []

    @staticmethod
    def _unavailable_sample(instance: GuitarixInstance, reason: str) -> dict[str, Any]:
        return {
            "name": instance.name,
            "port": instance.port,
            "available": False,
            "reason": reason,
            "sampledMonotonicSeconds": time.monotonic(),
        }

    @staticmethod
    def _normalise_result(instance: GuitarixInstance, payload: Any) -> dict[str, Any]:
        if not isinstance(payload, dict):
            raise ValueError("Guitarix returned a non-object performance payload")
        sample: dict[str, Any] = {
            "name": instance.name,
            "port": instance.port,
            "available": True,
            "sampledMonotonicSeconds": time.monotonic(),
        }
        for field in _METRIC_FIELDS:
            value = payload.get(field)
            if isinstance(value, bool):
                sample[field] = value
            elif isinstance(value, (int, float)) and math.isfinite(float(value)):
                sample[field] = value
        required = {
            "xrunCount",
            "sampleRate",
            "bufferSize",
            "callbackCount",
            "callbackP99Usecs",
            "callbackP999Usecs",
            "callbackMaxUsecs",
        }
        missing = sorted(required.difference(sample))
        if missing:
            raise ValueError(f"Guitarix performance payload is missing {', '.join(missing)}")
        if "namRuntime" in payload:
            sample["namRuntime"] = _normalise_nam_runtime(payload["namRuntime"])
        if "namRuntimes" in payload:
            sample["namRuntimes"] = _normalise_nam_runtimes(payload["namRuntimes"])
        for stream_name in ("ampCallback", "fxCallback"):
            stream = payload.get(stream_name)
            if not isinstance(stream, dict):
                continue
            normalised_stream: dict[str, int | float] = {}
            for field in ("count", "sampleCount", "p99Usecs", "p999Usecs", "maxUsecs"):
                value = stream.get(field)
                if (
                    not isinstance(value, bool)
                    and isinstance(value, (int, float))
                    and math.isfinite(float(value))
                ):
                    normalised_stream[field] = value
            if normalised_stream:
                sample[stream_name] = normalised_stream
        return sample

    def _publish(self, instance: GuitarixInstance, sample: dict[str, Any]) -> None:
        with self._state_lock:
            if self._stop.is_set():
                return
            self._samples[instance] = deepcopy(sample)
            # Publish a coherent generation.  In particular, do not expose a
            # transient "VL1 sampled, VL2 not sampled" startup state to a
            # release audit that begins while both workers are warming up.
            if any(item not in self._samples for item in self._instances):
                return
            ordered = [deepcopy(self._samples[item]) for item in self._instances]
        self._monitor.set_guitarix_performance(ordered)

    def sample_once(self, instance: GuitarixInstance) -> dict[str, Any]:
        """Collect and publish one instance; useful for deterministic tests."""
        try:
            with self._state_lock:
                socket = self._sockets.get(instance)
            if socket is None:
                created_socket = self._socket_factory(instance.port, start_if_missing=False)
                with self._state_lock:
                    if self._stop.is_set():
                        socket = None
                    else:
                        socket = self._sockets.setdefault(instance, created_socket)
                if socket is not created_socket:
                    self._close_socket(created_socket)
                if socket is None:
                    return self._unavailable_sample(instance, "SamplerStopping")
            response = socket.request("jack_performance_status", [])
            payload = getattr(response, "result", None)
            sample = self._normalise_result(instance, payload)
        except Exception as exc:
            with self._state_lock:
                failed_socket = self._sockets.pop(instance, None)
            self._close_socket(failed_socket)
            sample = self._unavailable_sample(instance, type(exc).__name__)
        self._publish(instance, sample)
        return deepcopy(sample)

    def _run_instance(self, instance: GuitarixInstance) -> None:
        while not self._stop.is_set():
            cycle_started = time.monotonic()
            self.sample_once(instance)
            remaining = self._interval_seconds - (time.monotonic() - cycle_started)
            self._stop.wait(max(0.0, remaining))

    def start(self) -> None:
        with self._state_lock:
            if self._threads:
                return
            self._stop.clear()
            self._samples.clear()
            self._monitor.set_guitarix_performance([])
            for instance in self._instances:
                thread = threading.Thread(
                    target=self._run_instance,
                    args=(instance,),
                    name=f"houston-guitarix-performance-{instance.name.lower()}",
                    daemon=True,
                )
                self._threads.append(thread)
                thread.start()

    def shutdown_service(self) -> None:
        self._stop.set()
        with self._state_lock:
            threads = list(self._threads)
            self._threads.clear()
            sockets = list(self._sockets.values())
            self._sockets.clear()
        # Closing first unblocks any request currently waiting in recv().  A
        # worker that is still inside socket construction observes _stop before
        # publishing/storing it and closes that late socket itself.
        for socket in sockets:
            self._close_socket(socket)
        for thread in threads:
            thread.join(timeout=2.5)
        # Sweep once more for a custom/buggy socket factory that returned after
        # the join deadline.  Keeping this second close makes shutdown robust
        # without placing socket construction under the sampler state lock.
        with self._state_lock:
            late_sockets = list(self._sockets.values())
            self._sockets.clear()
        for socket in late_sockets:
            self._close_socket(socket)

    @staticmethod
    def _close_socket(socket: Any) -> None:
        raw = getattr(socket, "s", None)
        close = getattr(raw if raw is not None else socket, "close", None)
        if callable(close):
            try:
                close()
            except Exception:
                pass


def start_guitarix_performance_sampler(runtime_services: dict[str, Any], lock: Any) -> GuitarixPerformanceSampler:
    """Register and start the singleton sampler owned by a backend context."""
    service_key = "guitarix-performance"
    with lock:
        existing = runtime_services.get(service_key)
        if isinstance(existing, GuitarixPerformanceSampler):
            return existing
        sampler = GuitarixPerformanceSampler()
        runtime_services[service_key] = sampler
    sampler.start()
    return sampler
