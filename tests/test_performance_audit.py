from __future__ import annotations

from copy import deepcopy
import json
import subprocess
import sys
import tempfile
import unittest
import urllib.error
from pathlib import Path
from typing import Any
from unittest import mock

from bin.performance_audit import (
    BackendPerformanceSource,
    build_parser,
    evaluate_samples,
    nam_runtime_summary_lines,
    run_audit,
    summarize_samples,
)


class FakeMonitor:
    def __init__(self, samples: list[dict[str, Any]]):
        self.samples = list(samples)

    def snapshot(self, *, refresh: bool = False) -> dict[str, Any]:
        del refresh
        if len(self.samples) == 1:
            return deepcopy(self.samples[0])
        return deepcopy(self.samples.pop(0))


class BrokenMonitor:
    def snapshot(self, *, refresh: bool = False) -> dict[str, Any]:
        del refresh
        raise RuntimeError("backend stopped")


class PerformanceAuditEntryPointTests(unittest.TestCase):
    def test_direct_script_entry_point_imports_backend(self) -> None:
        repo_root = Path(__file__).resolve().parents[1]
        completed = subprocess.run(
            [sys.executable, str(repo_root / "bin" / "performance_audit.py"), "--help"],
            cwd=repo_root,
            check=False,
            capture_output=True,
            text=True,
            timeout=5.0,
        )
        self.assertEqual(completed.returncode, 0, completed.stderr)
        self.assertIn("Houston audio/UI performance", completed.stdout)


def browser_window(
    index: int,
    *,
    long_tasks: int = 0,
    observed_frames: int = 60,
    next_paint_count: int = 1,
    next_paint_p95_ms: float = 16.0,
    next_paint_max_ms: float = 20.0,
) -> dict[str, Any]:
    return {
        "schemaVersion": 1,
        "browserTimeOriginMs": 1_000.0,
        "browserNowMs": 2_000.0 + index * 1_000.0,
        "receivedMonotonicSeconds": 100.0 + index,
        "intervalMs": 1_000.0,
        "longTasks": {
            "count": long_tasks,
            "totalMs": float(long_tasks * 55),
            "maxMs": 55.0 if long_tasks else 0.0,
        },
        "reactCommits": {
            "count": 2,
            "totalMs": 12.0,
            "maxMs": 8.0,
        },
        "frameGaps": {
            "observedFrames": observed_frames,
            "count": 0,
            "totalMs": 0.0,
            "maxMs": 0.0,
        },
        "interactions": {
            "started": next_paint_count,
            "committed": next_paint_count,
            "cancelled": 0,
            "nextPaintCount": next_paint_count,
            "nextPaintTotalMs": next_paint_max_ms * next_paint_count,
            "nextPaintMaxMs": next_paint_max_ms,
            "nextPaintP95Ms": next_paint_p95_ms,
        },
    }


def release_sample(index: int, *, xruns: int = 0) -> dict[str, Any]:
    window = browser_window(index)
    return {
        "monotonicSeconds": 100.0 + index,
        "audioProfile": {
            "sampleRate": 48_000,
            "framesPerPeriod": 32,
            "periods": 2,
            "realtimePriority": 80,
            "managed": True,
        },
        "jack": {"xrunCount": xruns, "logAvailable": True, "backlogBytes": 0},
        "guitarixPerformance": [
            {
                "name": "VL1",
                "port": 7000,
                "available": True,
                "sampledMonotonicSeconds": 99.5 + index,
                "sampleRate": 48_000,
                "bufferSize": 32,
                "callbackCount": 1_000 + index,
                "callbackP999Usecs": 300,
                "callbackMaxUsecs": 450,
                "xrunCount": 0,
            },
            {
                "name": "VL2",
                "port": 7001,
                "available": True,
                "sampledMonotonicSeconds": 99.6 + index,
                "sampleRate": 48_000,
                "bufferSize": 32,
                "callbackCount": 1_000 + index,
                "callbackP999Usecs": 350,
                "callbackMaxUsecs": 500,
                "xrunCount": 0,
            },
        ],
        "system": {
            "temperatureC": 65.0,
            "governors": ["performance"],
            "jackRuntime": {
                "available": True,
                "sampleRate": 48_000,
                "framesPerPeriod": 32,
            },
            "codecIrq": {
                "schemaVersion": 1,
                "sampledMonotonicSeconds": 99.75 + index,
                "policy": "audit-only",
                "mutation": "none",
                "managed": True,
                "expectedPreemptRt": False,
                "preemptRt": False,
                "threadIrqs": False,
                "matcherConfigured": True,
                "expectedThreadPolicy": None,
                "expectedRealtimePriority": None,
                "topology": "verified",
                "available": True,
                "latency": {
                    "available": False,
                    "kind": "cumulative-irq-thread-runqueue-wait",
                    "source": "proc-schedstat",
                    "reason": "hardirq-not-threaded",
                },
                "irqs": [
                    {
                        "irq": 42,
                        "label": "i2s codec",
                        "action": "i2s",
                        "perCpuCounts": [500 + index, 500],
                        "interruptCount": 1_000 + index,
                        "effectiveAffinity": [1],
                        "threads": [],
                    }
                ],
                "errors": [],
            },
            "audioProcesses": [
                {"pid": 10, "process": "jackd", "majorFaultDelta": 0},
                {"pid": 11, "process": "guitarix", "majorFaultDelta": 0},
                {"pid": 12, "process": "guitarix", "majorFaultDelta": 0},
            ],
            "throttling": {
                "detected": False,
                "kernelDelta": 0,
                "firmwareMask": 0,
                "firmwareNewBits": 0,
            },
        },
        "controlQueues": [
            {
                "lane": lane,
                "activeKey": "",
                "pendingKeys": [],
                "pendingCount": 0,
                "recentAuthoritative": [
                    {
                        "lane": lane,
                        "key": f"mixer:{lane}",
                        "interactionId": f"gesture-{lane}-{index}",
                        "sequence": index + 1,
                        "state": "dispatched",
                        "authoritative": True,
                        "deliveryConfirmed": lane == "firmware-mixer",
                        "queueDelayMs": 2.0,
                        "dispatchMs": 12.0,
                        "totalMs": 14.0,
                        "uartAcknowledged": lane == "firmware-mixer",
                        "uartAcknowledgementMs": 12.0 if lane == "firmware-mixer" else None,
                        "uartAcknowledgedMonotonicSeconds": (
                            100.04 + index if lane == "firmware-mixer" else None
                        ),
                        "monotonicSeconds": 100.05 + index,
                    }
                ],
            }
            for lane in ("guitarix-primary", "guitarix-secondary", "firmware-mixer")
        ],
        "browserPerformance": {
            "schemaVersion": 1,
            "acceptedSamples": index + 1,
            "droppedSamples": 0,
            "lastSample": window,
            "recentSamples": [window],
        },
        "health": {"ok": True, "violations": [], "warnings": []},
    }


def release_samples() -> list[dict[str, Any]]:
    return [release_sample(0), release_sample(1)]


def nam_model_row(
    lane: str,
    runtime_class: str,
    compute_profile: str,
    *,
    child: int = 0,
    configured_profile: str = "a2-lite",
) -> dict[str, Any]:
    path = f"/data/{lane}.nam"
    return {
        "stackId": "primary" if lane == "VL1" else "secondary",
        "guitarixInstance": lane,
        "path": path,
        "active": True,
        "effectiveComputeProfile": configured_profile,
        "runtime": {
            "schemaVersion": 1,
            "ready": True,
            "source": "instantiated-dsp",
            "modelPath": path,
            "runtimeClass": runtime_class,
            "computeProfile": compute_profile,
            "containerClass": "ContainerModel",
            "activeSubmodelIndex": child,
            "generation": 4,
        },
    }


class PerformanceGateTests(unittest.TestCase):
    def test_complete_dual_nam_release_evidence_passes(self) -> None:
        self.assertEqual(evaluate_samples(release_samples()), [])

    def test_developer_mode_allows_target_only_metrics_to_be_absent(self) -> None:
        samples = [
            {
                "jack": {"xrunCount": 2},
                "system": {"temperatureC": 60.0},
                "health": {"violations": []},
            },
            {
                "jack": {"xrunCount": 2},
                "system": {"temperatureC": 61.0},
                "health": {"violations": []},
            },
        ]

        self.assertEqual(evaluate_samples(samples, strict_release_gates=False), [])
        self.assertTrue(evaluate_samples(samples, strict_release_gates=True))

    def test_new_xruns_and_counter_regression_fail(self) -> None:
        samples = [release_sample(0, xruns=2), release_sample(1, xruns=3), release_sample(2, xruns=2)]

        failures = evaluate_samples(samples)

        self.assertIn("Observed 1 new JACK XRUN(s).", failures)
        self.assertIn("JACK XRUN counter regressed; the soak baseline is invalid.", failures)

    def test_missing_xrun_log_is_not_treated_as_zero(self) -> None:
        samples = release_samples()
        for sample in samples:
            sample["jack"]["logAvailable"] = False
            for callback in sample["guitarixPerformance"]:
                callback.pop("xrunCount")

        failures = evaluate_samples(samples)

        self.assertTrue(any("XRUN telemetry was unavailable" in item for item in failures))
        self.assertTrue(any("Insufficient JACK XRUN samples" in item for item in failures))

    def test_coherent_guitarix_xruns_are_used_when_native_log_is_unavailable(self) -> None:
        samples = release_samples()
        for sample in samples:
            sample["jack"]["logAvailable"] = False
        for callback in samples[1]["guitarixPerformance"]:
            callback["xrunCount"] = 3

        failures = evaluate_samples(samples)

        self.assertIn(
            "Observed 3 new shared JACK XRUN notification(s) via Guitarix fallback telemetry.",
            failures,
        )
        self.assertFalse(any("telemetry was unavailable" in item for item in failures))

    def test_guitarix_xrun_fallback_allows_independent_cache_sampling(self) -> None:
        samples = [release_sample(0), release_sample(1), release_sample(2)]
        for sample in samples:
            sample["jack"]["logAvailable"] = False
        first_values = (0, 30, 100)
        second_values = (0, 0, 100)
        for index, sample in enumerate(samples):
            sample["guitarixPerformance"][0]["xrunCount"] = first_values[index]
            sample["guitarixPerformance"][1]["xrunCount"] = second_values[index]

        failures = evaluate_samples(samples)

        self.assertIn(
            "Observed 100 new shared JACK XRUN notification(s) via Guitarix fallback telemetry.",
            failures,
        )
        self.assertFalse(any("telemetry was unavailable" in item for item in failures))

    def test_live_128_frame_profile_drives_thresholds_and_rejects_stale_configuration(self) -> None:
        samples = release_samples()
        for sample in samples:
            sample["system"]["jackRuntime"]["framesPerPeriod"] = 128
            for callback in sample["guitarixPerformance"]:
                callback["bufferSize"] = 128
        samples[1]["guitarixPerformance"][0]["callbackP999Usecs"] = 1_600
        samples[1]["guitarixPerformance"][1]["callbackMaxUsecs"] = 2_134

        failures = evaluate_samples(samples)

        self.assertTrue(any("Configured audio profile 48000/32/2 does not match live JACK profile 48000/128/2" in item for item in failures))
        self.assertTrue(any("VL1 callback p99.9 1600.0 us" in item for item in failures))
        self.assertTrue(any("VL2 callback maximum 2134.0 us" in item for item in failures))

    def test_callback_metrics_accept_direct_jack_form_in_developer_mode(self) -> None:
        samples = release_samples()
        for sample in samples:
            callback = sample["guitarixPerformance"][0]
            sample["guitarixPerformance"] = []
            sample["jack"].update(callback)

        failures = evaluate_samples(samples, strict_release_gates=False)

        self.assertEqual(failures, [])

    def test_missing_unavailable_and_idle_callback_sources_fail_strict_mode(self) -> None:
        missing = release_samples()
        for sample in missing:
            sample["guitarixPerformance"] = []
        self.assertTrue(any("callback telemetry was not captured" in item for item in evaluate_samples(missing)))

        unavailable = release_samples()
        unavailable[1]["guitarixPerformance"][0]["available"] = False
        unavailable[1]["guitarixPerformance"][1].pop("callbackP999Usecs")
        unavailable[1]["guitarixPerformance"][1].pop("callbackMaxUsecs")
        for sample in unavailable:
            sample["guitarixPerformance"][0]["callbackCount"] = 0
        failures = evaluate_samples(unavailable)
        self.assertTrue(any("VL1 reported unavailable" in item for item in failures))
        self.assertTrue(any("VL2 is missing p99.9" in item for item in failures))
        self.assertTrue(any("VL1 recorded no callbacks" in item for item in failures))

    def test_guitarix_xrun_counter_is_checked_per_source(self) -> None:
        samples = release_samples()
        for sample in samples:
            sample["jack"]["logAvailable"] = False
        samples[1]["guitarixPerformance"][1]["xrunCount"] = 1

        failures = evaluate_samples(samples)

        self.assertIn(
            "Observed 1 new shared JACK XRUN notification(s) via Guitarix fallback telemetry.",
            failures,
        )

    def test_required_nam_compute_profile_rejects_non_a2_model(self) -> None:
        samples = release_samples()
        for sample in samples:
            sample["namModels"] = [
                nam_model_row("VL1", "A2FastModel<3>", "a2-lite"),
                nam_model_row(
                    "VL2",
                    "generic",
                    "non-a2",
                    child=1,
                    configured_profile="legacy-wavenet",
                ),
            ]

        failures = evaluate_samples(samples, required_nam_compute_profile="a2-lite")

        self.assertTrue(any("Required 2 active a2-lite NAM model(s)" in item for item in failures))

    def test_required_profile_uses_authoritative_runtime_and_accepts_full_alias(self) -> None:
        lite_samples = release_samples()
        for sample in lite_samples:
            sample["namModels"] = [
                nam_model_row("VL1", "A2FastModel<3>", "a2-lite"),
                nam_model_row("VL2", "A2FastModel<3>", "a2-lite"),
            ]
        self.assertEqual(
            evaluate_samples(lite_samples, required_nam_compute_profile="a2-lite"),
            [],
        )

        full_samples = release_samples()
        for sample in full_samples:
            sample["namModels"] = [
                nam_model_row(
                    "VL1",
                    "A2FastModel<8>",
                    "a2-full",
                    child=1,
                    configured_profile="a2-standard",
                ),
                nam_model_row(
                    "VL2",
                    "A2FastModel<8>",
                    "a2-full",
                    child=1,
                    configured_profile="a2-standard",
                ),
            ]
        self.assertEqual(
            evaluate_samples(full_samples, required_nam_compute_profile="a2-standard"),
            [],
        )

    def test_inferred_profile_alone_is_not_runtime_proof(self) -> None:
        samples = release_samples()
        for sample in samples:
            sample["namModels"] = [
                {"stackId": "primary", "active": True, "effectiveComputeProfile": "a2-lite"},
                {"stackId": "secondary", "active": True, "effectiveComputeProfile": "a2-lite"},
            ]

        failures = evaluate_samples(samples, required_nam_compute_profile="a2-lite")

        self.assertTrue(any("Authoritative instantiated-DSP NAM identity" in item for item in failures))
        self.assertTrue(any("Required 2 active a2-lite NAM model(s)" in item for item in failures))

    def test_mixed_six_nam_topology_accepts_legacy_configured_mnam_evidence(self) -> None:
        samples = release_samples()
        for sample in samples:
            rows: list[dict[str, Any]] = []
            for lane in ("VL1", "VL2"):
                pedal = nam_model_row(lane, "A2FastModel<3>", "a2-lite")
                pedal["pluginId"] = "nam"
                pedal["path"] = f"/data/{lane}-pedal.nam"
                pedal["runtime"]["modelPath"] = pedal["path"]
                rows.append(pedal)
                for slot in ("a", "b"):
                    rows.append({
                        "stackId": "primary" if lane == "VL1" else "secondary",
                        "guitarixInstance": lane,
                        "pluginId": f"mnam.{slot}",
                        "path": f"/data/{lane}-amp-{slot}.nam",
                        "active": True,
                        "effectiveComputeProfile": "a2-standard",
                        "expectedA2FastRuntimeClass": "A2FastModel<8>",
                        "runtimeEvidenceRequired": False,
                        "runtime": {},
                    })
            sample["namModels"] = rows

        self.assertEqual(evaluate_samples(samples), [])
        self.assertEqual(
            evaluate_samples(samples, required_nam_compute_profile="a2-full"),
            [],
        )
        summary_lines = nam_runtime_summary_lines(summarize_samples(samples)["models"])
        self.assertEqual(len(summary_lines), 6)
        self.assertEqual(sum("A2 Lite" in line for line in summary_lines), 2)
        self.assertEqual(sum("A2 Full/Standard" in line for line in summary_lines), 4)
        self.assertEqual(sum("legacy Guitarix inventory" in line for line in summary_lines), 4)

    def test_summary_preserves_profile_model_and_system_diagnostics(self) -> None:
        samples = release_samples()
        for index, sample in enumerate(samples):
            sample["system"]["cpuFrequencyKHz"] = 2_400_000 + index * 400_000
            row = nam_model_row("VL1", "A2FastModel<3>", "a2-lite")
            row["path"] = "/data/model.nam"
            row["runtime"]["modelPath"] = "/data/model.nam"
            sample["namModels"] = [row]

        summary = summarize_samples(samples)

        self.assertEqual(summary["liveProfiles"][0]["framesPerPeriod"], 32)
        self.assertEqual(summary["models"][0]["effectiveComputeProfile"], "a2-lite")
        self.assertEqual(summary["models"][0]["runtime"]["runtimeClass"], "A2FastModel<3>")
        self.assertIn(
            "A2 Lite",
            nam_runtime_summary_lines(summary["models"])[0],
        )
        self.assertIn(
            "authoritative",
            nam_runtime_summary_lines(summary["models"])[0],
        )
        self.assertEqual(summary["system"]["cpuFrequencyMinKHz"], 2_400_000)
        self.assertEqual(summary["system"]["cpuFrequencyMaxKHz"], 2_800_000)

    def test_frozen_system_and_callback_caches_fail_strict_mode(self) -> None:
        samples = [release_sample(0), release_sample(0)]

        failures = evaluate_samples(samples)

        self.assertTrue(any("system-sampler cache did not advance" in item for item in failures))
        self.assertTrue(any("VL1 did not advance" in item for item in failures))
        self.assertTrue(any("VL2 sample cache did not advance" in item for item in failures))

    def test_every_sample_requires_both_same_callback_sources(self) -> None:
        samples = release_samples()
        samples[0]["guitarixPerformance"] = samples[0]["guitarixPerformance"][:1]
        samples[1]["guitarixPerformance"] = samples[1]["guitarixPerformance"][1:]

        failures = evaluate_samples(samples)

        self.assertTrue(any("same complete Dual-NAM callback source set" in item for item in failures))

    def test_callback_rate_and_buffer_must_match_profile(self) -> None:
        samples = release_samples()
        samples[1]["guitarixPerformance"][0]["sampleRate"] = 44_100
        samples[1]["guitarixPerformance"][1]["bufferSize"] = 128

        failures = evaluate_samples(samples)

        self.assertTrue(any("VL1 rate/buffer" in item for item in failures))
        self.assertTrue(any("VL2 rate/buffer" in item for item in failures))

    def test_profile_change_and_unsupported_profile_fail(self) -> None:
        changed = release_samples()
        changed[1]["audioProfile"].update(framesPerPeriod=128, periods=3)
        changed[1]["system"]["jackRuntime"]["framesPerPeriod"] = 128
        self.assertTrue(any("Audio profile changed" in item for item in evaluate_samples(changed)))

        unsupported = release_samples()
        for sample in unsupported:
            sample["audioProfile"].update(framesPerPeriod=512, periods=2)
            sample["system"]["jackRuntime"]["framesPerPeriod"] = 512
        self.assertTrue(any("Unsupported audio profile" in item for item in evaluate_samples(unsupported)))

    def test_release_requires_managed_audio_and_governor_evidence(self) -> None:
        unmanaged = release_samples()
        for sample in unmanaged:
            sample["audioProfile"]["managed"] = False
        self.assertTrue(any("managed JACK service profile" in item for item in evaluate_samples(unmanaged)))

        missing = release_samples()
        missing[0]["system"]["governors"] = []
        self.assertTrue(any("governor telemetry was unavailable" in item for item in evaluate_samples(missing)))

        unhealthy = release_samples()
        unhealthy[1]["system"]["governors"] = ["powersave", "performance"]
        self.assertTrue(any("left the performance governor" in item for item in evaluate_samples(unhealthy)))

    def test_codec_irq_presence_activity_and_topology_are_strict_gates(self) -> None:
        missing = release_samples()
        missing[0]["system"].pop("codecIrq")
        self.assertTrue(any("Codec IRQ telemetry was unavailable" in item for item in evaluate_samples(missing)))

        frozen = release_samples()
        frozen[1]["system"]["codecIrq"]["sampledMonotonicSeconds"] = frozen[0]["system"]["codecIrq"]["sampledMonotonicSeconds"]
        frozen[1]["system"]["codecIrq"]["irqs"][0]["interruptCount"] = 1_000
        frozen[1]["system"]["codecIrq"]["irqs"][0]["perCpuCounts"] = [500, 500]
        failures = evaluate_samples(frozen)
        self.assertTrue(any("sampler timestamp" in item for item in failures))
        self.assertTrue(any("no interrupt activity" in item for item in failures))

        drift = release_samples()
        drift[1]["system"]["codecIrq"]["irqs"][0]["effectiveAffinity"] = [2]
        self.assertTrue(any("topology" in item and "drifted" in item for item in evaluate_samples(drift)))

    def test_preempt_rt_codec_irq_requires_fifo90_and_nonregressing_schedstat(self) -> None:
        samples = release_samples()
        for index, sample in enumerate(samples):
            codec = sample["system"]["codecIrq"]
            codec.update(
                expectedPreemptRt=True,
                preemptRt=True,
                threadIrqs=True,
                expectedThreadPolicy="FIFO",
                expectedRealtimePriority=90,
                latency={
                    "available": True,
                    "kind": "cumulative-irq-thread-runqueue-wait",
                    "source": "proc-schedstat",
                    "reason": "",
                },
            )
            codec["irqs"][0]["threads"] = [
                {
                    "tid": 402,
                    "name": "irq/42-i2s",
                    "policy": "FIFO",
                    "realtimePriority": 90,
                    "affinity": [1],
                    "cpuRuntimeNs": 10_000 + index,
                    "runqueueWaitNs": 0,
                    "timeslices": 100 + index,
                }
            ]
        self.assertEqual(evaluate_samples(samples), [])

        samples[1]["system"]["codecIrq"]["irqs"][0]["threads"][0]["runqueueWaitNs"] = -1
        failures = evaluate_samples(samples)
        self.assertTrue(any("runqueueWaitNs" in item for item in failures))

        priority_drift = release_samples()
        for index, sample in enumerate(priority_drift):
            codec = sample["system"]["codecIrq"]
            codec.update(
                expectedPreemptRt=True,
                preemptRt=True,
                threadIrqs=True,
                expectedRealtimePriority=90,
                latency={
                    "available": True,
                    "kind": "cumulative-irq-thread-runqueue-wait",
                    "source": "proc-schedstat",
                    "reason": "",
                },
            )
            codec["irqs"][0]["threads"] = [{
                "tid": 402,
                "name": "irq/42-i2s",
                "policy": "FIFO",
                "realtimePriority": 90 if index == 0 else 89,
                "affinity": [1],
                "cpuRuntimeNs": 10_000 + index,
                "runqueueWaitNs": 5 + index,
                "timeslices": 100 + index,
            }]
        failures = evaluate_samples(priority_drift)
        self.assertTrue(any("FIFO priority" in item for item in failures))
        self.assertTrue(any("drifted" in item for item in failures))

    def test_unread_jack_log_backlog_fails_strict_mode(self) -> None:
        samples = release_samples()
        samples[0]["jack"]["backlogBytes"] = 1

        self.assertTrue(any("unread backlog" in item for item in evaluate_samples(samples)))

    def test_major_fault_and_missing_fault_evidence_fail(self) -> None:
        samples = release_samples()
        samples[1]["system"]["audioProcesses"][2]["majorFaultDelta"] = 1
        failures = evaluate_samples(samples)
        self.assertTrue(any("recorded 1 new major page fault" in item for item in failures))

        missing = release_samples()
        for sample in missing:
            sample["system"]["audioProcesses"] = []
        self.assertIn("Audio-process major-fault telemetry was not captured.", evaluate_samples(missing))

    def test_throttling_and_incomplete_cm5_evidence_fail(self) -> None:
        samples = release_samples()
        samples[1]["system"]["throttling"].update(detected=True, firmwareNewBits=1)
        self.assertIn("CPU or firmware throttling was recorded during the audit.", evaluate_samples(samples))

        missing = release_samples()
        missing[0]["system"]["throttling"]["firmwareMask"] = None
        self.assertTrue(any("Complete CM5 throttling telemetry" in item for item in evaluate_samples(missing)))

    def test_temperature_is_required_and_capped(self) -> None:
        samples = release_samples()
        samples[1]["system"]["temperatureC"] = 81.0
        self.assertTrue(any("Maximum CPU temperature 81.0 C" in item for item in evaluate_samples(samples)))

        missing = release_samples()
        missing[0]["system"]["temperatureC"] = None
        self.assertIn(
            "CPU temperature telemetry was unavailable during the release-gate audit.",
            evaluate_samples(missing),
        )

    def test_control_queue_replacement_and_total_depth_are_bounded(self) -> None:
        samples = release_samples()
        queue = samples[1]["controlQueues"][0]
        queue.update(pendingKeys=["gain", "gain"], pendingCount=2)
        failures = evaluate_samples(samples, max_control_pending=1)

        self.assertTrue(any("more than one replacement" in item for item in failures))
        self.assertTrue(any("exceeded the bounded 1-key limit" in item for item in failures))

    def test_missing_control_queue_evidence_fails_release_mode(self) -> None:
        samples = release_samples()
        for sample in samples:
            sample["controlQueues"] = []

        self.assertTrue(any("No control-queue telemetry" in item for item in evaluate_samples(samples)))

    def test_final_guitarix_and_uart_latency_evidence_is_required_and_bounded(self) -> None:
        slow = release_samples()
        slow[1]["controlQueues"][0]["recentAuthoritative"][0]["totalMs"] = 100.1
        slow[1]["controlQueues"][0]["recentAuthoritative"][0]["dispatchMs"] = 98.1
        slow[1]["controlQueues"][2]["recentAuthoritative"][0]["uartAcknowledgementMs"] = 150.1
        failures = evaluate_samples(slow)
        self.assertTrue(any("Final Guitarix control" in item and "100.1 ms" in item for item in failures))
        self.assertTrue(any("UART acknowledgement took 150.1 ms" in item for item in failures))

        missing = release_samples()
        for sample in missing:
            sample["controlQueues"][0]["recentAuthoritative"] = []
            sample["controlQueues"][2]["recentAuthoritative"][0].pop("uartAcknowledgedMonotonicSeconds")
        failures = evaluate_samples(missing)
        self.assertTrue(any("both Dual-NAM lanes" in item for item in failures))
        self.assertTrue(any("lacks explicit UART acknowledgement" in item for item in failures))

        stale = release_samples()
        for sample in stale:
            for queue in sample["controlQueues"]:
                status = queue["recentAuthoritative"][0]
                status["monotonicSeconds"] = 99.0
                if status["lane"] == "firmware-mixer":
                    status["uartAcknowledgedMonotonicSeconds"] = 98.99
        failures = evaluate_samples(stale)
        self.assertTrue(any("both Dual-NAM lanes" in item for item in failures))
        self.assertTrue(any("No final firmware mixer" in item for item in failures))

    def test_authoritative_control_status_drop_fails(self) -> None:
        samples = release_samples()
        samples[1]["controlStatusDelivery"] = {"droppedAuthoritative": 1}

        failures = evaluate_samples(samples)

        self.assertTrue(any("authoritative outcome" in item for item in failures))

    def test_browser_long_task_frame_rate_and_paint_gates(self) -> None:
        samples = release_samples()
        first = samples[0]["browserPerformance"]["recentSamples"][0]
        second = samples[1]["browserPerformance"]["recentSamples"][0]
        first["longTasks"]["count"] = 1
        second["longTasks"]["count"] = 1
        second["frameGaps"]["observedFrames"] = 29
        second["interactions"]["nextPaintP95Ms"] = 50.0
        second["interactions"]["nextPaintMaxMs"] = 70.0

        failures = evaluate_samples(samples)

        self.assertTrue(any("Observed 2 browser long tasks" in item for item in failures))
        self.assertTrue(any("29.0 FPS fell below" in item for item in failures))
        self.assertTrue(any("Pointer-to-paint p95 50.0 ms" in item for item in failures))
        self.assertTrue(any("Pointer feedback maximum 70.0 ms" in item for item in failures))

    def test_pointer_feedback_uses_observed_display_frame_rate(self) -> None:
        samples = release_samples()
        second = samples[1]["browserPerformance"]["recentSamples"][0]
        second["interactions"]["nextPaintP95Ms"] = 30.0
        second["interactions"]["nextPaintMaxMs"] = 40.0

        failures = evaluate_samples(samples)

        self.assertTrue(
            any("33.3 ms at 60.0 FPS" in item for item in failures),
            failures,
        )

    def test_react_commit_aggregate_is_required_and_consistent(self) -> None:
        missing = release_samples()
        missing[0]["browserPerformance"]["recentSamples"][0].pop("reactCommits")
        self.assertTrue(any("missing required aggregate" in item for item in evaluate_samples(missing)))

        invalid = release_samples()
        invalid[1]["browserPerformance"]["recentSamples"][0]["reactCommits"].update(
            count=0,
            totalMs=5.0,
            maxMs=5.0,
        )
        self.assertTrue(any("React commit telemetry" in item for item in evaluate_samples(invalid)))


    def test_browser_windows_are_deduplicated_across_snapshot_rings(self) -> None:
        samples = release_samples()
        duplicated = deepcopy(samples[0]["browserPerformance"]["recentSamples"][0])
        duplicated["longTasks"]["count"] = 1
        samples[0]["browserPerformance"]["recentSamples"] = [duplicated]
        samples[1]["browserPerformance"]["recentSamples"] = [duplicated]

        failures = evaluate_samples(samples)

        self.assertFalse(any("browser long tasks" in item for item in failures))

    def test_missing_browser_and_pointer_evidence_fail_release_mode(self) -> None:
        missing = release_samples()
        for sample in missing:
            sample["browserPerformance"] = {"recentSamples": []}
        failures = evaluate_samples(missing)
        self.assertTrue(any("Browser performance telemetry was not captured" in item for item in failures))
        self.assertTrue(any("No pointer-to-paint samples" in item for item in failures))

        no_pointer = release_samples()
        for sample in no_pointer:
            interaction = sample["browserPerformance"]["recentSamples"][0]["interactions"]
            interaction.update(nextPaintCount=0, nextPaintTotalMs=0, nextPaintMaxMs=0, nextPaintP95Ms=0)
        self.assertTrue(any("No pointer-to-paint samples" in item for item in evaluate_samples(no_pointer)))

    def test_health_violations_are_retained(self) -> None:
        samples = release_samples()
        samples[1]["health"] = {"ok": False, "violations": ["priority drift"], "warnings": []}

        self.assertIn("priority drift", evaluate_samples(samples))


class FakeHttpResponse:
    def __init__(self, payload: bytes):
        self.payload = payload

    def __enter__(self) -> "FakeHttpResponse":
        return self

    def __exit__(self, *_args: Any) -> None:
        return None

    def read(self, _limit: int = -1) -> bytes:
        return self.payload


class BackendPerformanceSourceTests(unittest.TestCase):
    def test_fetches_and_normalises_live_backend_envelope(self) -> None:
        payload = {"audioProfile": {"framesPerPeriod": 64}, "controlQueues": []}
        response = FakeHttpResponse(
            json.dumps(
                {
                    "ok": True,
                    "id": "performance-audit-1",
                    "result": {"performance": payload},
                }
            ).encode("utf-8")
        )
        with mock.patch("urllib.request.urlopen", return_value=response) as urlopen:
            source = BackendPerformanceSource("http://127.0.0.1:8765/rpc", timeout_seconds=0.25)
            snapshot = source.snapshot(refresh=True)

        self.assertEqual(snapshot, payload)
        request = urlopen.call_args.args[0]
        sent = json.loads(request.data.decode("utf-8"))
        self.assertEqual(sent["method"], "runtime.performance.status")
        self.assertEqual(sent["params"], {})
        self.assertEqual(urlopen.call_args.kwargs["timeout"], 0.25)

    def test_rejects_malformed_and_missing_performance_responses(self) -> None:
        cases = [
            (b"not-json", "malformed JSON"),
            (json.dumps({"ok": True, "result": {}}).encode(), "result.performance"),
            (json.dumps({"ok": False, "error": "not ready"}).encode(), "not ready"),
            (json.dumps([]).encode(), "JSON object"),
        ]
        source = BackendPerformanceSource("http://127.0.0.1:8765/rpc")
        for raw, expected in cases:
            with self.subTest(expected=expected):
                with mock.patch("urllib.request.urlopen", return_value=FakeHttpResponse(raw)):
                    with self.assertRaisesRegex(RuntimeError, expected):
                        source.snapshot()

    def test_rejects_mismatched_id_and_network_failure(self) -> None:
        mismatched = json.dumps(
            {"ok": True, "id": "someone-else", "result": {"performance": {}}}
        ).encode()
        source = BackendPerformanceSource("http://127.0.0.1:8765/rpc")
        with mock.patch("urllib.request.urlopen", return_value=FakeHttpResponse(mismatched)):
            with self.assertRaisesRegex(RuntimeError, "mismatched request id"):
                source.snapshot()
        with mock.patch(
            "urllib.request.urlopen",
            side_effect=urllib.error.URLError("connection refused"),
        ):
            with self.assertRaisesRegex(RuntimeError, "connection refused"):
                source.snapshot()

    def test_rejects_non_http_url_and_invalid_timeout(self) -> None:
        with self.assertRaisesRegex(ValueError, "HTTP"):
            BackendPerformanceSource("file:///tmp/status")
        with self.assertRaisesRegex(ValueError, "positive finite"):
            BackendPerformanceSource("http://127.0.0.1/rpc", timeout_seconds=0)


class AuditRunnerTests(unittest.TestCase):
    def test_run_audit_writes_mode_source_and_passing_developer_result(self) -> None:
        moments = iter([0.0, 0.0, 1.0])
        developer_sample = {
            "jack": {"xrunCount": 0},
            "system": {"temperatureC": 60.0},
            "health": {"violations": []},
        }
        with tempfile.TemporaryDirectory() as temp_dir:
            output = Path(temp_dir) / "trace.jsonl"
            samples, failures = run_audit(
                FakeMonitor([developer_sample]),
                duration_seconds=1.0,
                interval_seconds=1.0,
                output_path=output,
                scenario="test",
                strict_release_gates=False,
                source_name="local",
                clock=lambda: next(moments),
                wait=lambda _seconds: None,
            )
            records = [json.loads(line) for line in output.read_text(encoding="utf-8").splitlines()]

        self.assertEqual(len(samples), 1)
        self.assertEqual(failures, [])
        self.assertEqual(records[0]["recordType"], "header")
        self.assertEqual(records[0]["gateMode"], "developer")
        self.assertEqual(records[0]["source"], "local")
        self.assertTrue(records[-1]["passed"])
        self.assertEqual(records[-1]["gateMode"], "developer")
        self.assertIn("summary", records[-1])

    def test_collection_failure_is_written_and_cannot_pass(self) -> None:
        moments = iter([0.0, 0.1])
        with tempfile.TemporaryDirectory() as temp_dir:
            output = Path(temp_dir) / "trace.jsonl"
            samples, failures = run_audit(
                BrokenMonitor(),
                duration_seconds=1.0,
                interval_seconds=1.0,
                output_path=output,
                scenario="broken",
                clock=lambda: next(moments),
                wait=lambda _seconds: None,
            )
            records = [json.loads(line) for line in output.read_text(encoding="utf-8").splitlines()]

        self.assertEqual(samples, [])
        self.assertIn("No performance samples were captured.", failures)
        self.assertTrue(any("backend stopped" in item for item in failures))
        self.assertEqual(records[1]["recordType"], "collectionError")
        self.assertFalse(records[-1]["passed"])

    def test_cli_defaults_to_release_gates_and_backend_source_selection(self) -> None:
        default = build_parser().parse_args([])
        developer = build_parser().parse_args(["--developer-mode"])
        full = build_parser().parse_args(["--require-nam-runtime-profile", "a2-full"])

        self.assertTrue(default.strict_release_gates)
        self.assertIsNone(default.source)
        self.assertEqual(default.required_nam_compute_profile, "")
        self.assertFalse(developer.strict_release_gates)
        self.assertEqual(full.required_nam_compute_profile, "a2-full")


if __name__ == "__main__":
    unittest.main()
