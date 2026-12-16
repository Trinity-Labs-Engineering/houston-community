from __future__ import annotations

import threading
import unittest
from types import SimpleNamespace
from unittest import mock

from backend.guitarix_performance import (
    GuitarixInstance,
    GuitarixPerformanceSampler,
    production_instances,
    start_guitarix_performance_sampler,
)
from backend.performance import PerformanceMonitor


class _RecordingMonitor(PerformanceMonitor):
    def __init__(self) -> None:
        super().__init__(proc_root="/nonexistent", sys_root="/nonexistent")
        self.published: list[list[dict[str, object]]] = []

    def set_guitarix_performance(self, instances):  # type: ignore[no-untyped-def]
        super().set_guitarix_performance(instances)
        self.published.append([dict(item) for item in instances])


class _Socket:
    def __init__(self, result: dict[str, object]) -> None:
        self.result = result
        self.calls: list[tuple[str, list[object]]] = []
        self.closed = False

    def request(self, method: str, params: list[object]):
        self.calls.append((method, params))
        return SimpleNamespace(result=self.result)

    def close(self) -> None:
        self.closed = True


def _payload(*, xruns: int = 0) -> dict[str, object]:
    return {
        "cpuLoad": 12.5,
        "xrunCount": xruns,
        "lastXrunUsecs": 0,
        "sampleRate": 48000,
        "bufferSize": 64,
        "realtime": 1,
        "callbackCount": 1000,
        "callbackP99Usecs": 300,
        "callbackP999Usecs": 400,
        "callbackMaxUsecs": 500,
        "callbackDeadlineUsecs": 1334,
        "serialP999UpperBoundUsecs": 650,
        "serialMaxUpperBoundUsecs": 800,
        "parallelDispatchFallbackCount": 2,
        "parallelCompletionDeadlineMissCount": 1,
        "ampCallback": {
            "count": 500,
            "sampleCount": 500,
            "p99Usecs": 200,
            "p999Usecs": 250,
            "maxUsecs": 300,
        },
        "fxCallback": {
            "count": 500,
            "sampleCount": 500,
            "p99Usecs": 300,
            "p999Usecs": 400,
            "maxUsecs": 500,
        },
    }


def _nam_runtime(**overrides: object) -> dict[str, object]:
    payload: dict[str, object] = {
        "schemaVersion": 1,
        "ready": 1,
        "source": "instantiated-dsp",
        "modelPath": "/data/models/a2-lite.nam",
        "runtimeClass": "A2FastModel<3>",
        "computeProfile": "a2-lite",
        "containerClass": "",
        "activeSubmodelIndex": -1,
        "generation": 7,
    }
    payload.update(overrides)
    return payload


class GuitarixPerformanceSamplerTests(unittest.TestCase):
    def test_production_instances_default_to_independent_ports(self) -> None:
        with mock.patch.dict(
            "os.environ",
            {
                "HOUSTON_GUITARIX_RPC_PORT": "7000",
                "HOUSTON_GUITARIX_PORT_A": "7000",
                "HOUSTON_GUITARIX_PORT_B": "7001",
            },
            clear=False,
        ):
            self.assertEqual(
                [(item.name, item.port) for item in production_instances()],
                [("VL1", 7000), ("VL2", 7001)],
            )

    def test_sample_once_uses_bulk_rpc_and_publishes_canonical_metrics(self) -> None:
        monitor = _RecordingMonitor()
        socket = _Socket(_payload(xruns=2))
        sampler = GuitarixPerformanceSampler(
            monitor=monitor,
            instances=(GuitarixInstance("VL1", 7000),),
            socket_factory=lambda port, **kwargs: socket,
        )

        sample = sampler.sample_once(GuitarixInstance("VL1", 7000))

        self.assertEqual(socket.calls, [("jack_performance_status", [])])
        self.assertTrue(sample["available"])
        self.assertEqual(sample["xrunCount"], 2)
        self.assertEqual(sample["bufferSize"], 64)
        self.assertEqual(sample["serialP999UpperBoundUsecs"], 650)
        self.assertEqual(sample["parallelCompletionDeadlineMissCount"], 1)
        self.assertEqual(sample["ampCallback"]["p999Usecs"], 250)
        self.assertEqual(sample["fxCallback"]["maxUsecs"], 500)
        self.assertEqual(monitor.snapshot()["guitarixPerformance"][0]["callbackP999Usecs"], 400)

    def test_authoritative_nam_runtime_is_validated_normalised_and_deep_copied(self) -> None:
        monitor = _RecordingMonitor()
        payload = _payload()
        payload["namRuntime"] = _nam_runtime(
            ready=1,
            activeSubmodelIndex=-1.0,
            generation=7.0,
        )
        socket = _Socket(payload)
        sampler = GuitarixPerformanceSampler(
            monitor=monitor,
            instances=(GuitarixInstance("VL1", 7000),),
            socket_factory=lambda port, **kwargs: socket,
        )

        sample = sampler.sample_once(GuitarixInstance("VL1", 7000))
        self.assertIs(sample["namRuntime"]["ready"], True)
        self.assertEqual(sample["namRuntime"]["activeSubmodelIndex"], -1)
        self.assertEqual(sample["namRuntime"]["generation"], 7)

        payload["namRuntime"]["computeProfile"] = "caller-mutation"
        sample["namRuntime"]["runtimeClass"] = "caller-mutation"
        cached = monitor.snapshot(refresh=True)["guitarixPerformance"][0]["namRuntime"]
        self.assertEqual(cached["runtimeClass"], "A2FastModel<3>")
        self.assertEqual(cached["computeProfile"], "a2-lite")

    def test_complete_nam_runtime_inventory_is_validated_and_copied(self) -> None:
        monitor = _RecordingMonitor()
        payload = _payload()
        payload["namRuntimes"] = [
            {"pluginId": "nam", **_nam_runtime()},
            {
                "pluginId": "mnam.a",
                **_nam_runtime(
                    modelPath="/data/models/a2-full.nam",
                    runtimeClass="A2FastModel<8>",
                    computeProfile="a2-full",
                    containerClass="ContainerModel",
                    activeSubmodelIndex=1,
                ),
            },
        ]
        socket = _Socket(payload)
        sampler = GuitarixPerformanceSampler(
            monitor=monitor,
            instances=(GuitarixInstance("VL1", 7000),),
            socket_factory=lambda port, **kwargs: socket,
        )

        sample = sampler.sample_once(GuitarixInstance("VL1", 7000))
        self.assertEqual(
            [(row["pluginId"], row["computeProfile"]) for row in sample["namRuntimes"]],
            [("nam", "a2-lite"), ("mnam.a", "a2-full")],
        )

        payload["namRuntimes"][1]["computeProfile"] = "caller-mutation"
        sample["namRuntimes"][0]["runtimeClass"] = "caller-mutation"
        cached = monitor.snapshot(refresh=True)["guitarixPerformance"][0]["namRuntimes"]
        self.assertEqual(cached[0]["runtimeClass"], "A2FastModel<3>")
        self.assertEqual(cached[1]["computeProfile"], "a2-full")

    def test_malformed_nam_runtime_marks_only_that_instance_unavailable(self) -> None:
        monitor = _RecordingMonitor()
        malformed = _payload()
        malformed["namRuntime"] = _nam_runtime(computeProfile="a2-full")
        sockets = {
            7000: _Socket(malformed),
            7001: _Socket({**_payload(), "namRuntime": _nam_runtime()}),
        }
        sampler = GuitarixPerformanceSampler(
            monitor=monitor,
            instances=(GuitarixInstance("VL1", 7000), GuitarixInstance("VL2", 7001)),
            socket_factory=lambda port, **kwargs: sockets[port],
        )

        first = sampler.sample_once(GuitarixInstance("VL1", 7000))
        second = sampler.sample_once(GuitarixInstance("VL2", 7001))

        self.assertFalse(first["available"])
        self.assertEqual(first["reason"], "ValueError")
        self.assertTrue(second["available"])
        published = monitor.snapshot(refresh=True)["guitarixPerformance"]
        self.assertFalse(published[0]["available"])
        self.assertNotIn("namRuntime", published[0])
        self.assertTrue(published[1]["available"])

    def test_invalid_or_unavailable_instance_does_not_erase_other_instance(self) -> None:
        monitor = _RecordingMonitor()
        sockets = {
            7000: _Socket(_payload()),
            7001: _Socket({"xrunCount": 0}),
        }
        sampler = GuitarixPerformanceSampler(
            monitor=monitor,
            instances=(GuitarixInstance("VL1", 7000), GuitarixInstance("VL2", 7001)),
            socket_factory=lambda port, **kwargs: sockets[port],
        )

        first = sampler.sample_once(GuitarixInstance("VL1", 7000))
        self.assertEqual(monitor.snapshot()["guitarixPerformance"], [])
        second = sampler.sample_once(GuitarixInstance("VL2", 7001))
        published = monitor.snapshot(refresh=True)["guitarixPerformance"]

        self.assertTrue(first["available"])
        self.assertFalse(second["available"])
        self.assertTrue(published[0]["available"])
        self.assertFalse(published[1]["available"])

    def test_each_instance_has_an_independent_background_worker(self) -> None:
        monitor = _RecordingMonitor()
        observed = {7000: threading.Event(), 7001: threading.Event()}

        class EventSocket:
            def __init__(self, port: int) -> None:
                self.port = port

            def request(self, method, params):  # type: ignore[no-untyped-def]
                observed[self.port].set()
                return SimpleNamespace(result=_payload())

        sampler = GuitarixPerformanceSampler(
            monitor=monitor,
            instances=(GuitarixInstance("VL1", 7000), GuitarixInstance("VL2", 7001)),
            interval_seconds=1.0,
            socket_factory=lambda port, **kwargs: EventSocket(port),
        )
        sampler.start()
        try:
            self.assertTrue(observed[7000].wait(0.5))
            self.assertTrue(observed[7001].wait(0.5))
        finally:
            sampler.shutdown_service()

    def test_diagnostic_failure_reconnects_only_its_isolated_socket(self) -> None:
        monitor = _RecordingMonitor()
        created: list[_Socket] = []

        class FailingSocket(_Socket):
            def request(self, method: str, params: list[object]):
                super().request(method, params)
                raise TimeoutError("diagnostic timeout")

        def factory(port: int, **kwargs):  # type: ignore[no-untyped-def]
            del port, kwargs
            socket = FailingSocket(_payload()) if not created else _Socket(_payload())
            created.append(socket)
            return socket

        sampler = GuitarixPerformanceSampler(
            monitor=monitor,
            instances=(GuitarixInstance("VL1", 7000),),
            socket_factory=factory,
        )
        first = sampler.sample_once(GuitarixInstance("VL1", 7000))
        second = sampler.sample_once(GuitarixInstance("VL1", 7000))
        sampler.shutdown_service()

        self.assertFalse(first["available"])
        self.assertTrue(second["available"])
        self.assertEqual(len(created), 2)
        self.assertTrue(created[0].closed)

    def test_registration_is_singleton_and_context_shutdown_compatible(self) -> None:
        services: dict[str, object] = {}
        lock = threading.RLock()
        first = start_guitarix_performance_sampler(services, lock)
        second = start_guitarix_performance_sampler(services, lock)
        try:
            self.assertIs(first, second)
            self.assertIs(services["guitarix-performance"], first)
        finally:
            first.shutdown_service()

    def test_socket_created_during_shutdown_is_closed_without_request(self) -> None:
        monitor = _RecordingMonitor()
        factory_entered = threading.Event()
        allow_factory_return = threading.Event()
        socket = _Socket(_payload())

        def factory(port: int, **kwargs):  # type: ignore[no-untyped-def]
            del port, kwargs
            factory_entered.set()
            allow_factory_return.wait(1.0)
            return socket

        sampler = GuitarixPerformanceSampler(
            monitor=monitor,
            instances=(GuitarixInstance("VL1", 7000),),
            socket_factory=factory,
        )
        sampler.start()
        self.assertTrue(factory_entered.wait(0.5))
        shutdown = threading.Thread(target=sampler.shutdown_service)
        shutdown.start()
        self.assertTrue(sampler._stop.wait(0.5))
        allow_factory_return.set()
        shutdown.join(1.0)

        self.assertFalse(shutdown.is_alive())
        self.assertTrue(socket.closed)
        self.assertEqual(socket.calls, [])


if __name__ == "__main__":
    unittest.main()
