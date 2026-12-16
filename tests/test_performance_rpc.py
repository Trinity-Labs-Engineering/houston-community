from __future__ import annotations

import tempfile
import unittest
from pathlib import Path
from unittest import mock

from backend.rpc import BackendContext, RpcError, dispatch


class _Monitor:
    def __init__(self) -> None:
        self.markers: list[dict[str, object]] = []
        self.browser_samples: list[dict[str, object]] = []

    def cached_snapshot(self) -> dict[str, object]:
        return {
            "audioProfile": {
                "sampleRate": 48000,
                "framesPerPeriod": 32,
                "periods": 2,
            },
            "jack": {"xrunCount": 0},
        }

    def mark_interaction(
        self,
        phase: str,
        kind: str,
        interaction_id: str,
        *,
        sequence: int | None = None,
        fields: dict[str, object] | None = None,
    ) -> dict[str, object]:
        if phase not in {"start", "end", "cancel"}:
            raise ValueError("Performance interaction phase must be start, end, or cancel.")
        marker = {
            "phase": phase,
            "kind": kind,
            "interactionId": interaction_id,
            "sequence": sequence,
            "fields": fields,
        }
        self.markers.append(marker)
        return marker

    def record_browser_sample(self, sample: dict[str, object]) -> dict[str, object]:
        self.browser_samples.append(dict(sample))
        return {"accepted": True, "sampleCount": len(self.browser_samples)}


class PerformanceRpcTests(unittest.TestCase):
    def test_status_returns_cached_monitor_data_and_control_queue_state(self) -> None:
        monitor = _Monitor()
        with tempfile.TemporaryDirectory() as temp_dir:
            context = BackendContext(data_root=Path(temp_dir))
            with mock.patch("backend.rpc.performance_monitor", return_value=monitor):
                result = dispatch("runtime.performance.status", context=context)

        performance = result["performance"]
        self.assertEqual(performance["audioProfile"]["framesPerPeriod"], 32)
        self.assertEqual(performance["jack"]["xrunCount"], 0)
        self.assertEqual(performance["controlQueues"], [])
        self.assertEqual(performance["audioRecovery"]["state"], "disabled")

    def test_status_includes_cached_managed_audio_recovery_state(self) -> None:
        monitor = _Monitor()
        recovery = mock.Mock()
        recovery.status.return_value = {
            "state": "recovery-backoff",
            "attempts": 2,
            "lastError": "Guitarix RPC port 7001 is unavailable",
        }
        with tempfile.TemporaryDirectory() as temp_dir:
            context = BackendContext(data_root=Path(temp_dir))
            context.runtime_services["managed-guitarix-recovery"] = recovery
            with mock.patch("backend.rpc.performance_monitor", return_value=monitor):
                result = dispatch("runtime.performance.status", context=context)

        self.assertEqual(result["performance"]["audioRecovery"]["attempts"], 2)
        self.assertTrue(
            any(
                "not settled" in warning
                for warning in result["performance"]["health"]["warnings"]
            )
        )
        recovery.status.assert_called_once_with()

    def test_exhausted_managed_audio_recovery_is_unhealthy(self) -> None:
        monitor = _Monitor()
        recovery = mock.Mock()
        recovery.status.return_value = {
            "state": "recovery-exhausted",
            "attempts": 5,
            "lastError": "dual Guitarix JACK graph did not become ready",
        }
        with tempfile.TemporaryDirectory() as temp_dir:
            context = BackendContext(data_root=Path(temp_dir))
            context.runtime_services["managed-guitarix-recovery"] = recovery
            with mock.patch("backend.rpc.performance_monitor", return_value=monitor):
                result = dispatch("runtime.performance.status", context=context)

        health = result["performance"]["health"]
        self.assertFalse(health["ok"])
        self.assertTrue(any("retry budget" in item for item in health["violations"]))

    def test_status_joins_cached_nam_metadata_and_callback_cost(self) -> None:
        monitor = _Monitor()
        monitor.cached_snapshot = lambda: {
            "audioProfile": {"sampleRate": 48000, "framesPerPeriod": 64, "periods": 2},
            "guitarixPerformance": [
                {
                    "name": "VL1",
                    "available": True,
                    "sampledMonotonicSeconds": 20.0,
                    "callbackCount": 1000,
                    "callbackP999Usecs": 900,
                    "callbackMaxUsecs": 1100,
                    "namRuntime": {
                        "schemaVersion": 1,
                        "ready": True,
                        "source": "instantiated-dsp",
                        "modelPath": "/data/artemis/houston/data/NAM/model.nam",
                        "runtimeClass": "A2FastModel<3>",
                        "computeProfile": "a2-lite",
                        "containerClass": "ContainerModel",
                        "activeSubmodelIndex": 0,
                        "generation": 4,
                    },
                },
            ],
            "health": {"ok": True, "violations": [], "warnings": []},
        }
        config = mock.Mock()
        config.cached_nam_model_metadata.return_value = {
            "path": "/data/artemis/houston/data/NAM/model.nam",
            "enabled": True,
            "available": True,
            "expectedSampleRate": 44100,
            "hostSampleRate": 48000,
            "resamplingRequired": True,
            "a2FastRuntimeClass": "A2FastModel<3>",
        }
        with tempfile.TemporaryDirectory() as temp_dir:
            context = BackendContext(data_root=Path(temp_dir))
            context.runtime_virtual_configs["primary"] = config
            with mock.patch("backend.rpc.performance_monitor", return_value=monitor):
                result = dispatch("runtime.performance.status", context=context)

        model = result["performance"]["namModels"][0]
        self.assertEqual(model["expectedSampleRate"], 44100)
        self.assertEqual(model["measuredCost"]["callbackP999Usecs"], 900)
        self.assertTrue(model["runtimeVerified"])
        self.assertEqual(model["runtimeDSPClass"], "A2FastModel<3>")
        self.assertEqual(model["runtimeComputeProfile"], "a2-lite")
        self.assertEqual(model["runtimeSubmodelIndex"], 0)
        self.assertTrue(model["unsafe"])
        warnings = result["performance"]["health"]["warnings"]
        self.assertTrue(any("will resample" in warning for warning in warnings))
        self.assertTrue(any("unsafe" in warning for warning in warnings))

    def test_status_rejects_stale_or_mismatched_runtime_identity(self) -> None:
        monitor = _Monitor()
        monitor.cached_snapshot = lambda: {
            "audioProfile": {"sampleRate": 48000, "framesPerPeriod": 64, "periods": 2},
            "guitarixPerformance": [
                {
                    "name": "VL1",
                    "available": True,
                    "sampledMonotonicSeconds": 20.0,
                    "callbackP999Usecs": 300,
                    "callbackMaxUsecs": 400,
                    "namRuntime": {
                        "schemaVersion": 1,
                        "ready": True,
                        "source": "instantiated-dsp",
                        "modelPath": "/data/artemis/houston/data/NAM/old-model.nam",
                        "runtimeClass": "A2FastModel<8>",
                        "computeProfile": "a2-full",
                        "containerClass": "ContainerModel",
                        "activeSubmodelIndex": 1,
                        "generation": 8,
                    },
                },
            ],
            "health": {"ok": True, "violations": [], "warnings": []},
        }
        config = mock.Mock()
        config.cached_nam_model_metadata.return_value = {
            "path": "/data/artemis/houston/data/NAM/model.nam",
            "enabled": True,
            "available": True,
            "a2FastRuntimeClass": "A2FastModel<3>",
        }
        with tempfile.TemporaryDirectory() as temp_dir:
            context = BackendContext(data_root=Path(temp_dir))
            context.runtime_virtual_configs["primary"] = config
            with mock.patch("backend.rpc.performance_monitor", return_value=monitor):
                result = dispatch("runtime.performance.status", context=context)

        model = result["performance"]["namModels"][0]
        self.assertFalse(model["runtimeVerified"])
        self.assertIn("model-path-mismatch", model["runtime"]["verificationErrors"])
        warnings = result["performance"]["health"]["warnings"]
        self.assertTrue(any("not authoritative" in item for item in warnings))
        self.assertTrue(any("predicted A2FastModel<3>" in item for item in warnings))

    def test_status_joins_complete_mixed_nam_plugin_inventory(self) -> None:
        paths = {
            "nam": "/data/artemis/houston/data/NAM/Pedals/drive.nam",
            "mnam.a": "/data/artemis/houston/data/NAM/Amps/amp-a.nam",
            "mnam.b": "/data/artemis/houston/data/NAM/Amps/amp-b.nam",
        }

        def runtime(plugin_id: str, *, full: bool) -> dict[str, object]:
            return {
                "pluginId": plugin_id,
                "schemaVersion": 1,
                "ready": True,
                "source": "instantiated-dsp",
                "modelPath": paths[plugin_id],
                "runtimeClass": "A2FastModel<8>" if full else "A2FastModel<3>",
                "computeProfile": "a2-full" if full else "a2-lite",
                "containerClass": "ContainerModel",
                "activeSubmodelIndex": 1 if full else 0,
                "generation": 4,
            }

        monitor = _Monitor()
        monitor.cached_snapshot = lambda: {
            "audioProfile": {"sampleRate": 48000, "framesPerPeriod": 64, "periods": 2},
            "guitarixPerformance": [{
                "name": "VL1",
                "available": True,
                "sampledMonotonicSeconds": 20.0,
                "callbackP999Usecs": 300,
                "callbackMaxUsecs": 400,
                "namRuntimes": [
                    runtime("nam", full=False),
                    runtime("mnam.a", full=True),
                    runtime("mnam.b", full=True),
                ],
            }],
            "health": {"ok": True, "violations": [], "warnings": []},
        }
        config = mock.Mock()
        config.cached_nam_models_metadata.return_value = [
            {
                "pluginId": plugin_id,
                "path": path,
                "available": True,
                "effectiveEnabled": True,
                "effectiveComputeProfile": "a2-standard" if plugin_id.startswith("mnam") else "a2-lite",
                "expectedA2FastRuntimeClass": "A2FastModel<8>" if plugin_id.startswith("mnam") else "A2FastModel<3>",
            }
            for plugin_id, path in paths.items()
        ]
        with tempfile.TemporaryDirectory() as temp_dir:
            context = BackendContext(data_root=Path(temp_dir))
            context.runtime_virtual_configs["primary"] = config
            with mock.patch("backend.rpc.performance_monitor", return_value=monitor):
                result = dispatch("runtime.performance.status", context=context)

        models = result["performance"]["namModels"]
        self.assertEqual([model["pluginId"] for model in models], ["nam", "mnam.a", "mnam.b"])
        self.assertTrue(all(model["runtimeVerified"] for model in models))
        self.assertTrue(all(model["runtimeInventoryComplete"] for model in models))
        self.assertEqual(
            [model["runtimeComputeProfile"] for model in models],
            ["a2-lite", "a2-full", "a2-full"],
        )

    def test_status_maps_legacy_single_runtime_to_nam_and_keeps_mnam_configured(self) -> None:
        pedal_path = "/data/artemis/houston/data/NAM/Pedals/drive.nam"
        amp_path = "/data/artemis/houston/data/NAM/Amps/amp.nam"
        monitor = _Monitor()
        monitor.cached_snapshot = lambda: {
            "audioProfile": {"sampleRate": 48000, "framesPerPeriod": 64, "periods": 2},
            "guitarixPerformance": [{
                "name": "VL1",
                "available": True,
                "sampledMonotonicSeconds": 20.0,
                "namRuntime": {
                    "schemaVersion": 1,
                    "ready": True,
                    "source": "instantiated-dsp",
                    "modelPath": pedal_path,
                    "runtimeClass": "A2FastModel<3>",
                    "computeProfile": "a2-lite",
                    "containerClass": "ContainerModel",
                    "activeSubmodelIndex": 0,
                    "generation": 4,
                },
            }],
            "health": {"ok": True, "violations": [], "warnings": []},
        }
        config = mock.Mock()
        config.cached_nam_models_metadata.return_value = [
            {
                "pluginId": "nam",
                "path": pedal_path,
                "available": True,
                "effectiveEnabled": True,
                "effectiveComputeProfile": "a2-lite",
                "expectedA2FastRuntimeClass": "A2FastModel<3>",
            },
            {
                "pluginId": "mnam.a",
                "path": amp_path,
                "available": True,
                "effectiveEnabled": True,
                "effectiveComputeProfile": "a2-standard",
                "expectedA2FastRuntimeClass": "A2FastModel<8>",
            },
        ]
        with tempfile.TemporaryDirectory() as temp_dir:
            context = BackendContext(data_root=Path(temp_dir))
            context.runtime_virtual_configs["primary"] = config
            with mock.patch("backend.rpc.performance_monitor", return_value=monitor):
                result = dispatch("runtime.performance.status", context=context)

        pedal, amp = result["performance"]["namModels"]
        self.assertTrue(pedal["runtimeVerified"])
        self.assertTrue(pedal["runtimeEvidenceRequired"])
        self.assertFalse(amp["runtimeVerified"])
        self.assertFalse(amp["runtimeEvidenceRequired"])
        self.assertEqual(amp["effectiveComputeProfile"], "a2-standard")

    def test_bypassed_parent_amp_does_not_report_nam_as_active(self) -> None:
        monitor = _Monitor()
        monitor.cached_snapshot = lambda: {
            "audioProfile": {"sampleRate": 48000, "framesPerPeriod": 64, "periods": 2},
            "guitarixPerformance": [
                {
                    "name": "VL1",
                    "available": True,
                    "callbackP999Usecs": 1200,
                    "callbackMaxUsecs": 1300,
                },
            ],
            "health": {"ok": True, "violations": [], "warnings": []},
        }
        config = mock.Mock()
        config.cached_nam_model_metadata.return_value = {
            "path": "/data/artemis/houston/data/NAM/model.nam",
            "enabled": True,
            "pedalEnabled": False,
            "effectiveEnabled": False,
            "available": True,
            "expectedSampleRate": 44100,
            "hostSampleRate": 48000,
            "resamplingRequired": True,
        }
        with tempfile.TemporaryDirectory() as temp_dir:
            context = BackendContext(data_root=Path(temp_dir))
            context.runtime_virtual_configs["primary"] = config
            with mock.patch("backend.rpc.performance_monitor", return_value=monitor):
                result = dispatch("runtime.performance.status", context=context)

        model = result["performance"]["namModels"][0]
        self.assertFalse(model["active"])
        self.assertFalse(model["unsafe"])
        self.assertEqual(result["performance"]["health"]["warnings"], [])

    def test_interaction_mark_accepts_only_boundaries(self) -> None:
        monitor = _Monitor()
        with tempfile.TemporaryDirectory() as temp_dir:
            context = BackendContext(data_root=Path(temp_dir))
            with mock.patch("backend.rpc.performance_monitor", return_value=monitor):
                result = dispatch(
                    "runtime.performance.interaction.mark",
                    {
                        "phase": "start",
                        "kind": "mixer-fader",
                        "interactionId": "drag-7",
                        "sequence": 2,
                        "fields": {"stripId": "bus-a-gain"},
                    },
                    context=context,
                )
                with self.assertRaisesRegex(RpcError, "start, end, or cancel"):
                    dispatch(
                        "runtime.performance.interaction.mark",
                        {"phase": "move", "kind": "mixer-fader"},
                        context=context,
                    )

        self.assertTrue(result["accepted"])
        self.assertEqual(monitor.markers[0]["interactionId"], "drag-7")
        self.assertEqual(monitor.markers[0]["fields"], {"stripId": "bus-a-gain"})

    def test_browser_sample_is_ingested_by_cached_monitor(self) -> None:
        monitor = _Monitor()
        sample = {
            "schemaVersion": 1,
            "browserTimeOriginMs": 1_700_000_000_000.0,
            "browserNowMs": 1000.0,
            "intervalMs": 1000.0,
            "longTasks": {"count": 0, "totalMs": 0.0, "maxMs": 0.0},
            "reactCommits": {"count": 0, "totalMs": 0.0, "maxMs": 0.0},
            "frameGaps": {"observedFrames": 60, "count": 0, "totalMs": 0.0, "maxMs": 0.0},
            "interactions": {
                "started": 0,
                "committed": 0,
                "cancelled": 0,
                "nextPaintCount": 0,
                "nextPaintTotalMs": 0.0,
                "nextPaintMaxMs": 0.0,
                "nextPaintP95Ms": 0.0,
            },
        }
        with tempfile.TemporaryDirectory() as temp_dir:
            context = BackendContext(data_root=Path(temp_dir))
            with mock.patch("backend.rpc.performance_monitor", return_value=monitor):
                result = dispatch("runtime.performance.browser.sample", sample, context=context)

        self.assertTrue(result["accepted"])
        self.assertEqual(monitor.browser_samples, [sample])


if __name__ == "__main__":
    unittest.main()
