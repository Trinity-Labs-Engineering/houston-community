from __future__ import annotations

import os
import tempfile
import threading
import unittest
from pathlib import Path
from unittest import mock

from backend.performance import (
    _JACK_LOG_READ_BYTES,
    PerformanceMonitor,
    PerformanceSystemSampler,
)
from backend import performance as performance_module


class PerformanceMonitorTests(unittest.TestCase):
    def test_scene_priority_pauses_collection_without_blocking_foreground_metrics(self):
        monitor = PerformanceMonitor(proc_root="/nonexistent", sys_root="/nonexistent")
        sampler = PerformanceSystemSampler(monitor=monitor)
        collecting = threading.Event()
        checkpoint_allowed = threading.Event()
        resumed = threading.Event()
        completed = threading.Event()
        main_thread = threading.current_thread()
        errors = []

        def collect():
            if threading.current_thread() is main_thread:
                performance_module._background_sample_checkpoint()
                return {"foreground": True}
            collecting.set()
            checkpoint_allowed.wait(2)
            performance_module._background_sample_checkpoint()
            resumed.set()
            return {}

        def sample():
            try:
                sampler.sample_once()
                completed.set()
            except BaseException as exc:
                errors.append(exc)

        with mock.patch.object(monitor, "_collect_system_snapshot", side_effect=collect):
            worker = threading.Thread(target=sample)
            worker.start()
            self.assertTrue(collecting.wait(1))
            try:
                with performance_module.prepared_scene_priority():
                    checkpoint_allowed.set()
                    self.assertFalse(resumed.wait(0.05))
                    self.assertEqual(monitor.increment("control.started"), 1)
                    self.assertIn("counters", monitor.cached_snapshot())
                    self.assertTrue(monitor.snapshot(refresh=True)["system"]["foreground"])
                    self.assertFalse(resumed.is_set())
                self.assertTrue(completed.wait(1))
            finally:
                checkpoint_allowed.set()
                worker.join(2)
        self.assertTrue(resumed.is_set())
        self.assertEqual(errors, [])

    def test_scene_priority_handles_nested_exceptions_and_concurrent_activations(self):
        other_scene_active = threading.Event()
        release_other_scene = threading.Event()
        collected = threading.Event()
        monitor = PerformanceMonitor(proc_root="/nonexistent", sys_root="/nonexistent")
        sampler = PerformanceSystemSampler(monitor=monitor)

        def other_scene():
            with performance_module.prepared_scene_priority():
                other_scene_active.set()
                release_other_scene.wait(2)

        other = threading.Thread(target=other_scene)
        with mock.patch.object(monitor, "_collect_system_snapshot", side_effect=lambda: (collected.set(), {})[1]):
            try:
                with performance_module.prepared_scene_priority():
                    other.start()
                    self.assertTrue(other_scene_active.wait(1))
                    with self.assertRaisesRegex(RuntimeError, "scene failed"):
                        with performance_module.prepared_scene_priority():
                            raise RuntimeError("scene failed")
                worker = threading.Thread(target=sampler.sample_once)
                worker.start()
                self.assertFalse(collected.wait(0.05), "another active scene lost priority")
                release_other_scene.set()
                self.assertTrue(collected.wait(1))
            finally:
                release_other_scene.set()
                other.join(2)
                if "worker" in locals():
                    worker.join(2)

    def test_sampler_shutdown_cancels_scene_priority_wait(self):
        monitor = PerformanceMonitor(proc_root="/nonexistent", sys_root="/nonexistent")
        sampler = PerformanceSystemSampler(monitor=monitor)
        with mock.patch.object(monitor, "_collect_system_snapshot") as collect:
            with performance_module.prepared_scene_priority():
                sampler.start()
                worker = sampler._thread
                sampler.shutdown_service()
                self.assertFalse(worker.is_alive())
            collect.assert_not_called()

    def test_slow_log_read_does_not_hold_control_metrics_lock(self):
        monitor = PerformanceMonitor(proc_root="/nonexistent", sys_root="/nonexistent")
        reading_log = threading.Event()
        release_log = threading.Event()
        incremented = threading.Event()

        def read_log():
            reading_log.set()
            release_log.wait(2)
            return {"xrunCount": 0, "logAvailable": False}

        with mock.patch.object(monitor, "_collect_system_snapshot", return_value={}), mock.patch.object(
            monitor, "_sample_jack_log", side_effect=read_log
        ):
            collector = threading.Thread(target=monitor.snapshot, kwargs={"refresh": True})
            collector.start()
            self.assertTrue(reading_log.wait(1))
            producer = threading.Thread(target=lambda: (monitor.increment("control.started"), incremented.set()))
            producer.start()
            try:
                self.assertTrue(incremented.wait(0.5), "diagnostic I/O blocked a control producer")
            finally:
                release_log.set()
                collector.join(2)
                producer.join(2)
        self.assertEqual(monitor.cached_snapshot()["counters"]["control.started"], 1)

    def test_cached_snapshot_copy_does_not_hold_control_metrics_lock(self):
        monitor = PerformanceMonitor(proc_root="/nonexistent", sys_root="/nonexistent")
        monitor._cached_snapshot = {"counters": {}}
        copying = threading.Event()
        release_copy = threading.Event()
        incremented = threading.Event()

        def copy_snapshot(snapshot):
            copying.set()
            release_copy.wait(2)
            return dict(snapshot)

        with mock.patch.object(monitor, "_copy_snapshot", side_effect=copy_snapshot):
            reader = threading.Thread(target=monitor.cached_snapshot)
            reader.start()
            self.assertTrue(copying.wait(1))
            producer = threading.Thread(target=lambda: (monitor.increment("control.started"), incremented.set()))
            producer.start()
            try:
                self.assertTrue(incremented.wait(0.5), "copying diagnostics blocked a control producer")
            finally:
                release_copy.set()
                reader.join(2)
                producer.join(2)

    def test_system_sample_shares_process_discovery_and_refreshes_next_sample(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            process = root / "proc/123"
            process.mkdir(parents=True)
            (process / "comm").write_text("jackd\n", encoding="utf-8")
            (process / "cmdline").write_bytes(b"\0".join((b"jackd", b"-d", b"alsa", b"-r", b"48000", b"-p", b"32", b"-n", b"2", b"")))
            monitor = PerformanceMonitor(proc_root=root / "proc", sys_root=root / "sys")
            with mock.patch("backend.performance.shutil.which", return_value=None), mock.patch(
                "backend.performance._read_text", wraps=performance_module._read_text
            ) as read:
                first = monitor._collect_system_snapshot()
                self.assertEqual(read.call_args_list.count(mock.call(process / "comm")), 1)
                (process / "comm").write_text("ordinary-task\n", encoding="utf-8")
                second = monitor._collect_system_snapshot()
                self.assertEqual(read.call_args_list.count(mock.call(process / "comm")), 2)
            self.assertEqual(first["audioProcesses"][0]["process"], "jackd")
            self.assertEqual(second["audioProcesses"], [])

    def test_thread_stat_supplies_name_policy_and_priority_without_duplicate_reads(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            process = root / "proc/123"
            task = process / "task/124"
            task.mkdir(parents=True)
            (process / "comm").write_text("guitarix\n", encoding="utf-8")
            fields = ["0"] * 50
            fields[0], fields[36], fields[37], fields[38] = "S", "2", "80", str(os.SCHED_FIFO)
            (task / "stat").write_text("124 (worker (audio)) " + " ".join(fields), encoding="utf-8")
            (task / "schedstat").write_text("100 20 3\n", encoding="utf-8")
            (task / "sched").write_text("se.nr_migrations : 7\n", encoding="utf-8")
            monitor = PerformanceMonitor(proc_root=root / "proc", sys_root=root / "sys")
            with mock.patch("backend.performance.os.sched_getscheduler", side_effect=AssertionError("duplicate scheduler read")), mock.patch(
                "backend.performance.os.sched_getparam", side_effect=AssertionError("duplicate priority read")
            ), mock.patch("backend.performance.os.sched_getaffinity", return_value={2}), mock.patch(
                "backend.performance._read_text", wraps=performance_module._read_text
            ) as read:
                threads = monitor._audio_threads()
            self.assertEqual(len(threads), 1)
            self.assertEqual(threads[0]["thread"], "worker (audio)")
            self.assertEqual(threads[0]["policy"], "FIFO")
            self.assertEqual(threads[0]["realtimePriority"], 80)
            self.assertEqual(threads[0]["currentCpu"], 2)
            self.assertEqual(threads[0]["affinity"], [2])
            self.assertEqual(threads[0]["runqueueWaitNs"], 20)
            self.assertNotIn(mock.call(task / "comm"), read.call_args_list)

    @staticmethod
    def _browser_sample(**overrides):
        sample = {
            "schemaVersion": 1,
            "browserTimeOriginMs": 1_700_000_000_000.0,
            "browserNowMs": 12_345.0,
            "intervalMs": 1000.0,
            "longTasks": {"count": 1, "totalMs": 61.0, "maxMs": 61.0},
            "reactCommits": {"count": 2, "totalMs": 12.0, "maxMs": 8.0},
            "frameGaps": {"observedFrames": 52, "count": 2, "totalMs": 45.0, "maxMs": 30.0},
            "interactions": {
                "started": 1,
                "committed": 1,
                "cancelled": 0,
                "nextPaintCount": 1,
                "nextPaintTotalMs": 24.0,
                "nextPaintMaxMs": 24.0,
                "nextPaintP95Ms": 24.0,
                "startToNextPaint": {"count": 1, "totalMs": 18.0, "maxMs": 18.0, "p95Ms": 18.0},
                "endToNextPaint": {"count": 1, "totalMs": 24.0, "maxMs": 24.0, "p95Ms": 24.0},
            },
            "rpc": {
                "requestsSent": 3,
                "notificationsSent": 7,
                "inFlightCurrent": 1,
                "inFlightMax": 2,
                "timeouts": 0,
                "errors": 1,
            },
        }
        sample.update(overrides)
        return sample

    def test_snapshot_is_cached_and_tracks_only_interaction_boundaries(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            monitor = PerformanceMonitor(sample_interval=60, proc_root=root / "proc", sys_root=root / "sys")
            monitor.mark_interaction("start", "mixer", "gesture-1", sequence=1)
            first = monitor.snapshot()
            monitor.increment("control.superseded", 2)
            second = monitor.snapshot()

        self.assertEqual(first["monotonicSeconds"], second["monotonicSeconds"])
        self.assertEqual(first["recentInteractions"][0]["phase"], "start")
        self.assertNotIn("control.superseded", second["counters"])

    def test_unconfigured_jack_ownership_is_not_reported_as_managed(self):
        with mock.patch.dict(os.environ, {}, clear=True):
            profile = PerformanceMonitor._audio_profile()

        self.assertFalse(profile["managed"])

    def test_refresh_reads_profile_thermal_frequency_and_governor(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            thermal = root / "sys/class/thermal/thermal_zone0"
            cpufreq = root / "sys/devices/system/cpu/cpu0/cpufreq"
            thermal.mkdir(parents=True)
            cpufreq.mkdir(parents=True)
            (thermal / "temp").write_text("72500\n", encoding="utf-8")
            (cpufreq / "scaling_cur_freq").write_text("2800000\n", encoding="utf-8")
            (cpufreq / "scaling_governor").write_text("performance\n", encoding="utf-8")
            monitor = PerformanceMonitor(proc_root=root / "proc", sys_root=root / "sys")
            with mock.patch.dict(
                os.environ,
                {
                    "JACK_SAMPLE_RATE": "48000",
                    "JACK_FRAMES_PER_PERIOD": "64",
                    "JACK_PERIODS": "2",
                    "JACK_REALTIME_PRIORITY": "80",
                    "ARTEMIS_JACK_SERVICE_MANAGED": "0",
                },
                clear=False,
            ):
                status = monitor.snapshot(refresh=True)

        self.assertTrue(status["health"]["ok"])
        self.assertEqual(status["system"]["temperatureC"], 72.5)
        self.assertEqual(status["system"]["cpuFrequencyKHz"], 2800000)
        self.assertEqual(status["system"]["governors"], ["performance"])

    def test_cached_profile_and_runtime_report_configured_and_actual_alsa_devices(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            jack_process = root / "proc" / "321"
            jack_process.mkdir(parents=True)
            (jack_process / "comm").write_text("jackd\n", encoding="utf-8")
            (jack_process / "cmdline").write_bytes(
                b"\0".join(
                    (
                        b"jackd", b"-R", b"-P", b"80", b"-d", b"alsa",
                        b"-P", b"hw:PCM3060,0", b"-C", b"hw:PCM3060,1",
                        b"-r", b"48000", b"-p", b"64", b"-n", b"2", b"",
                    )
                )
            )
            monitor = PerformanceMonitor(proc_root=root / "proc", sys_root=root / "sys")
            with mock.patch.dict(
                os.environ,
                {
                    "JACK_PLAYBACK_DEVICE": "hw:PCM3060,0",
                    "JACK_CAPTURE_DEVICE": "hw:PCM3060,1",
                    "ARTEMIS_JACK_SERVICE_MANAGED": "1",
                },
                clear=False,
            ), mock.patch("backend.performance.shutil.which", return_value=None):
                configured = monitor._audio_profile()
                actual = monitor._jack_runtime_profile()

        self.assertEqual(configured["alsaDeviceMode"], "split")
        self.assertEqual(configured["playbackDevice"], "hw:PCM3060,0")
        self.assertEqual(configured["captureDevice"], "hw:PCM3060,1")
        self.assertTrue(actual["deviceEvidenceAvailable"])
        self.assertEqual(actual["pid"], 321)
        self.assertEqual(actual["alsaDeviceMode"], "split")
        self.assertEqual(actual["playbackDevice"], "hw:PCM3060,0")
        self.assertEqual(actual["captureDevice"], "hw:PCM3060,1")

    def test_owned_duplex_pcm_is_live_without_opening_jack_clients(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            monitor = PerformanceMonitor(proc_root=root)
            for direction in ("p", "c"):
                node = root / "asound" / "CS4282P" / f"pcm0{direction}" / "sub0"
                node.mkdir(parents=True)
                (node / "status").write_text("state: RUNNING\nowner_pid   : 123\n")
                (node / "hw_params").write_text("rate: 48000 (48000/1)\nperiod_size: 32\n")
            command = ["jackd", "-d", "alsa", "-d", "hw:CS4282P,0", "-r", "48000", "-p", "32", "-n", "2"]
            with mock.patch.object(monitor, "_jack_process_command_line", return_value=(command, 123)), mock.patch(
                "backend.performance.shutil.which", return_value=None,
            ) as tool:
                actual = monitor._jack_runtime_profile()
                self.assertTrue(actual["liveQueryAvailable"])
                self.assertEqual(actual["sampleRateSource"], "alsa-hw-params")
                self.assertEqual(actual["framesPerPeriod"], 32)
                tool.assert_not_called()
                (node / "hw_params").write_text("rate: 48000\nperiod_size: 64\n")
                self.assertFalse(monitor._jack_runtime_profile()["liveQueryAvailable"])
                (node / "hw_params").write_text("rate: 48000\nperiod_size: 32\n")
                (node / "status").write_text("state: RUNNING\nowner_pid : 456\n")
                self.assertFalse(monitor._jack_runtime_profile()["liveQueryAvailable"])

    def test_live_jack_profile_parses_driver_arguments_without_query_tools(self):
        parsed = PerformanceMonitor._parse_jack_audio_profile(
            ["jackd", "-R", "-d", "alsa", "-r48000", "-p", "128", "-n2"]
        )

        self.assertEqual(parsed["sampleRate"], 48_000)
        self.assertEqual(parsed["framesPerPeriod"], 128)
        self.assertEqual(parsed["periods"], 2)

    def test_performance_health_rejects_live_jack_device_drift(self):
        snapshot = {
            "audioProfile": {
                "sampleRate": 48000,
                "framesPerPeriod": 64,
                "periods": 2,
                "realtimePriority": 80,
                "managed": True,
                "playbackDevice": "hw:CS4282P,0",
                "captureDevice": "hw:CS4282P,0",
            },
            "system": {
                "governors": ["performance"],
                "codecIrq": {},
                "jackRuntime": {
                    "available": True,
                    "sampleRate": 48000,
                    "framesPerPeriod": 64,
                    "deviceEvidenceAvailable": True,
                    "playbackDevice": "hw:Wrong,0",
                    "captureDevice": "hw:Wrong,0",
                },
                "audioThreads": [],
                "audioProcesses": [],
                "throttling": {"detected": False},
            },
            "jack": {"xrunCount": 0},
            "guitarixPerformance": [],
        }

        health = PerformanceMonitor._health(snapshot)

        self.assertIn(
            "Live JACK playback/capture devices differ from the configured boot profile.",
            health["violations"],
        )

    def test_jack_log_counts_incrementally_and_resets_after_rotation(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            log_path = Path(temp_dir) / "jackd.log"
            log_path.write_text("ready\nJack XRun delay\n", encoding="utf-8")
            monitor = PerformanceMonitor(sample_interval=0.1, proc_root=Path(temp_dir) / "proc", sys_root=Path(temp_dir) / "sys")
            with mock.patch.dict(os.environ, {"HOUSTON_JACK_LOG": str(log_path)}, clear=False):
                first = monitor.snapshot(refresh=True)
                with log_path.open("a", encoding="utf-8") as stream:
                    stream.write("xrun callback\nnormal\n")
                second = monitor.snapshot(refresh=True)
                log_path.write_text("new log\n", encoding="utf-8")
                third = monitor.snapshot(refresh=True)

        self.assertEqual(first["jack"]["xrunCount"], 1)
        self.assertEqual(second["jack"]["xrunCount"], 2)
        self.assertEqual(third["jack"]["xrunCount"], 2)

    def test_jack_log_preserves_xrun_split_across_bounded_reads(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            log_path = Path(temp_dir) / "jackd.log"
            log_path.write_bytes(b"a" * (_JACK_LOG_READ_BYTES - 3) + b" xrun\n")
            monitor = PerformanceMonitor(
                proc_root=Path(temp_dir) / "proc",
                sys_root=Path(temp_dir) / "sys",
            )
            with mock.patch.dict(
                os.environ,
                {
                    "HOUSTON_JACK_LOG": str(log_path),
                    "ARTEMIS_JACK_SERVICE_MANAGED": "0",
                },
                clear=False,
            ), mock.patch.object(monitor, "_collect_system_snapshot", return_value={}):
                first = monitor.snapshot(refresh=True)
                second = monitor.snapshot(refresh=True)

        self.assertEqual(first["jack"]["xrunCount"], 0)
        self.assertEqual(first["jack"]["backlogBytes"], 3)
        self.assertEqual(second["jack"]["xrunCount"], 1)
        self.assertEqual(second["jack"]["backlogBytes"], 0)

    def test_invalid_interaction_phase_is_rejected(self):
        monitor = PerformanceMonitor(proc_root="/nonexistent", sys_root="/nonexistent")
        with self.assertRaisesRegex(ValueError, "start, end, or cancel"):
            monitor.mark_interaction("move", "mixer")

    def test_interaction_marker_text_and_nested_fields_are_bounded_and_copied(self):
        monitor = PerformanceMonitor(proc_root="/nonexistent", sys_root="/nonexistent")
        marker = monitor.mark_interaction(
            "start",
            "k" * 1_000,
            "i" * 1_000,
            fields={
                "nested": {"one": {"two": {"three": "too deep"}}},
                "items": list(range(100)),
                **{f"field-{index}": "v" * 1_000 for index in range(40)},
            },
        )
        marker["fields"]["field-0"] = "caller mutation"
        with mock.patch.object(monitor, "_collect_system_snapshot", return_value={}):
            snapshot = monitor.snapshot(refresh=True)

        stored = snapshot["recentInteractions"][0]
        self.assertEqual(len(stored["kind"]), 64)
        self.assertEqual(len(stored["interactionId"]), 128)
        self.assertLessEqual(len(stored["fields"]), 16)
        self.assertEqual(len(stored["fields"]["field-0"]), 256)
        self.assertEqual(stored["fields"]["nested"]["one"]["two"], "[truncated]")
        self.assertEqual(len(stored["fields"]["items"]), 16)
        self.assertNotEqual(stored["fields"]["field-0"], "caller mutation")
        with self.assertRaisesRegex(ValueError, "safe integer"):
            monitor.mark_interaction("start", "mixer", sequence=-1)

    def test_browser_aggregate_is_validated_rate_limited_and_bounded(self):
        monitor = PerformanceMonitor(sample_interval=60, proc_root="/nonexistent", sys_root="/nonexistent")

        first = monitor.record_browser_sample(self._browser_sample(), received_monotonic=10.0)
        limited = monitor.record_browser_sample(self._browser_sample(), received_monotonic=10.5)
        for index in range(1, 36):
            monitor.record_browser_sample(
                self._browser_sample(browserNowMs=12_345.0 + index * 1000.0),
                received_monotonic=10.0 + index,
            )
        with mock.patch.object(monitor, "_collect_system_snapshot", return_value={}):
            snapshot = monitor.snapshot(refresh=True)

        self.assertTrue(first["accepted"])
        self.assertFalse(limited["accepted"])
        browser = snapshot["browserPerformance"]
        self.assertEqual(browser["acceptedSamples"], 36)
        self.assertEqual(browser["droppedSamples"], 1)
        self.assertEqual(len(browser["recentSamples"]), 32)
        self.assertEqual(browser["lastSample"]["receivedMonotonicSeconds"], 45.0)
        self.assertEqual(snapshot["counters"]["browser.rpc.requestsSent"], 108)
        self.assertEqual(snapshot["counters"]["browser.reactCommits.count"], 72)
        self.assertEqual(snapshot["gauges"]["browser.rpc.inFlightMax"], 2)
        browser["lastSample"]["reactCommits"]["count"] = 999
        self.assertEqual(monitor.cached_snapshot()["browserPerformance"]["lastSample"]["reactCommits"]["count"], 2)

    def test_browser_aggregate_rejects_unbounded_or_inconsistent_values(self):
        monitor = PerformanceMonitor(proc_root="/nonexistent", sys_root="/nonexistent")
        with self.assertRaisesRegex(ValueError, "intervalMs"):
            monitor.record_browser_sample(self._browser_sample(intervalMs=999), received_monotonic=1.0)
        invalid_interactions = dict(self._browser_sample()["interactions"])
        invalid_interactions["nextPaintP95Ms"] = 25.0
        with self.assertRaisesRegex(ValueError, "nextPaintP95Ms"):
            monitor.record_browser_sample(
                self._browser_sample(interactions=invalid_interactions),
                received_monotonic=2.0,
            )
        invalid_rpc = dict(self._browser_sample()["rpc"])
        invalid_rpc["inFlightCurrent"] = 3
        with self.assertRaisesRegex(ValueError, "inFlightCurrent"):
            monitor.record_browser_sample(self._browser_sample(rpc=invalid_rpc), received_monotonic=3.0)
        missing_react_commits = self._browser_sample()
        missing_react_commits.pop("reactCommits")
        with self.assertRaisesRegex(ValueError, "reactCommits"):
            monitor.record_browser_sample(missing_react_commits, received_monotonic=4.0)

    def test_guitarix_performance_cache_is_bounded_and_copied(self):
        monitor = PerformanceMonitor(proc_root="/nonexistent", sys_root="/nonexistent")
        source = [
            {
                "name": f"VL{index}",
                "port": 7000 + index,
                "available": True,
                "callbackP999Usecs": 123.0 + index,
                "namRuntime": {
                    "schemaVersion": 1,
                    "ready": 1,
                    "source": "instantiated-dsp",
                    "modelPath": f"/data/models/vl{index}.nam",
                    "runtimeClass": "A2FastModel<3>",
                    "computeProfile": "a2-lite",
                    "containerClass": "",
                    "activeSubmodelIndex": -1.0,
                    "generation": float(index),
                },
            }
            for index in range(12)
        ]
        monitor.set_guitarix_performance(source)
        source[0]["name"] = "mutated"
        source[0]["namRuntime"]["runtimeClass"] = "mutated"
        with mock.patch.object(monitor, "_collect_system_snapshot", return_value={}):
            snapshot = monitor.snapshot(refresh=True)
        snapshot["guitarixPerformance"][0]["name"] = "caller mutation"
        snapshot["guitarixPerformance"][0]["namRuntime"]["computeProfile"] = "caller mutation"
        with mock.patch.object(monitor, "_collect_system_snapshot", return_value={}):
            fresh = monitor.snapshot(refresh=True)

        self.assertEqual(len(fresh["guitarixPerformance"]), 8)
        self.assertEqual(fresh["guitarixPerformance"][0]["name"], "VL0")
        runtime = fresh["guitarixPerformance"][0]["namRuntime"]
        self.assertEqual(runtime["runtimeClass"], "A2FastModel<3>")
        self.assertEqual(runtime["computeProfile"], "a2-lite")
        self.assertIs(runtime["ready"], True)
        self.assertEqual(runtime["activeSubmodelIndex"], -1)
        self.assertEqual(runtime["generation"], 0)

    def test_guitarix_performance_cache_marks_malformed_nam_runtime_unavailable(self):
        monitor = PerformanceMonitor(proc_root="/nonexistent", sys_root="/nonexistent")
        monitor.set_guitarix_performance(
            [
                {
                    "name": "VL1",
                    "port": 7000,
                    "available": True,
                    "namRuntime": {
                        "schemaVersion": 1,
                        "ready": 1,
                        "source": "instantiated-dsp",
                        "modelPath": "/data/models/full.nam",
                        "runtimeClass": "A2FastModel<8>",
                        "computeProfile": "a2-lite",
                        "containerClass": "",
                        "activeSubmodelIndex": -1,
                        "generation": 2,
                    },
                }
            ]
        )
        with mock.patch.object(monitor, "_collect_system_snapshot", return_value={}):
            instance = monitor.snapshot(refresh=True)["guitarixPerformance"][0]

        self.assertFalse(instance["available"])
        self.assertEqual(instance["reason"], "InvalidNamRuntime")
        self.assertNotIn("namRuntime", instance)

    def test_profile_uses_managed_service_environment_key(self):
        with mock.patch.dict(os.environ, {"ARTEMIS_JACK_SERVICE_MANAGED": "0"}, clear=True):
            profile = PerformanceMonitor._audio_profile()

        self.assertFalse(profile["managed"])
        self.assertEqual(profile["framesPerPeriod"], 32)

    def test_guitarix_callback_must_remain_below_jack_priority(self):
        snapshot = {
            "audioProfile": {
                "sampleRate": 48000,
                "framesPerPeriod": 64,
                "periods": 2,
                "realtimePriority": 80,
            },
            "system": {
                "audioThreads": [
                    {
                        "pid": 123,
                        "tid": 124,
                        "process": "guitarix",
                        "thread": "jack-client",
                        "policy": "FIFO",
                        "realtimePriority": 80,
                        "mainThread": False,
                    }
                ]
            },
        }

        health = PerformanceMonitor._health(snapshot)

        self.assertFalse(health["ok"])
        self.assertTrue(any("not below JACK priority 80" in item for item in health["violations"]))

    def test_guitarix_requires_named_callback_and_rejects_unrelated_rt_worker(self):
        profile = {
            "sampleRate": 48000,
            "framesPerPeriod": 64,
            "periods": 2,
            "realtimePriority": 80,
        }
        main = {
            "pid": 123,
            "tid": 123,
            "process": "guitarix",
            "thread": "guitarix",
            "policy": "OTHER",
            "realtimePriority": 0,
            "mainThread": True,
        }
        callback = {
            "pid": 123,
            "tid": 124,
            "process": "guitarix",
            "thread": "gx-jack-main",
            "policy": "FIFO",
            "realtimePriority": 75,
            "mainThread": False,
        }
        insert_callback = {
            **callback,
            "tid": 127,
            "thread": "gx-jack-insert",
        }

        missing = PerformanceMonitor._health(
            {"audioProfile": profile, "system": {"audioThreads": [main]}}
        )
        valid = PerformanceMonitor._health(
            {
                "audioProfile": profile,
                "system": {"audioThreads": [main, callback, insert_callback]},
            }
        )
        valid_helper = PerformanceMonitor._health(
            {
                "audioProfile": profile,
                "system": {
                    "audioThreads": [
                        main,
                        callback,
                        insert_callback,
                        {
                            **callback,
                            "tid": 125,
                            "thread": "guitarixRT",
                            "realtimePriority": 75,
                        },
                        {
                            **callback,
                            "tid": 128,
                            "thread": "guitarix",
                            "realtimePriority": 69,
                        },
                    ]
                },
            }
        )
        invalid = PerformanceMonitor._health(
            {
                "audioProfile": profile,
                "system": {
                    "audioThreads": [
                        main,
                        callback,
                        insert_callback,
                        {
                            **callback,
                            "tid": 125,
                            "thread": "model-worker",
                            "realtimePriority": 79,
                        },
                    ]
                },
            }
        )

        self.assertTrue(any("missing verified JACK callback" in item for item in missing["violations"]))
        self.assertTrue(valid["ok"])
        self.assertTrue(valid_helper["ok"])
        self.assertTrue(any("Unexpected realtime Guitarix thread" in item for item in invalid["violations"]))

        drifted_named_helper = PerformanceMonitor._health(
            {
                "audioProfile": profile,
                "system": {
                    "audioThreads": [
                        main,
                        callback,
                        insert_callback,
                        {
                            **callback,
                            "tid": 125,
                            "thread": "guitarixRT",
                            "realtimePriority": 15,
                        },
                        {
                            **callback,
                            "tid": 128,
                            "thread": "guitarix",
                            "realtimePriority": 69,
                        },
                    ]
                },
            }
        )
        self.assertTrue(
            any(
                "Named Guitarix realtime helper topology drift" in item
                for item in drifted_named_helper["violations"]
            )
        )

        legacy_unnamed_rt = PerformanceMonitor._health(
            {
                "audioProfile": profile,
                "system": {
                    "audioThreads": [
                        main,
                        callback,
                        insert_callback,
                        {
                            **callback,
                            "tid": 126,
                            "thread": "guitarix",
                            "realtimePriority": 15,
                        },
                        {
                            **callback,
                            "tid": 128,
                            "thread": "guitarix",
                            "realtimePriority": 69,
                        },
                    ]
                },
            }
        )
        self.assertTrue(legacy_unnamed_rt["ok"])

        incomplete_legacy_rt = PerformanceMonitor._health(
            {
                "audioProfile": profile,
                "system": {
                    "audioThreads": [
                        main,
                        callback,
                        insert_callback,
                        {
                            **callback,
                            "tid": 126,
                            "thread": "guitarix",
                            "realtimePriority": 15,
                        },
                    ]
                },
            }
        )
        self.assertTrue(
            any(
                "Unnamed Guitarix realtime helper topology drift" in item
                for item in incomplete_legacy_rt["violations"]
            )
        )

        priority_drifted_legacy_rt = PerformanceMonitor._health(
            {
                "audioProfile": profile,
                "system": {
                    "audioThreads": [
                        main,
                        callback,
                        insert_callback,
                        {
                            **callback,
                            "tid": 126,
                            "thread": "guitarix",
                            "realtimePriority": 15,
                        },
                        {
                            **callback,
                            "tid": 128,
                            "thread": "guitarix",
                            "realtimePriority": 68,
                        },
                    ]
                },
            }
        )
        self.assertTrue(
            any(
                "Unnamed Guitarix realtime helper topology drift" in item
                for item in priority_drifted_legacy_rt["violations"]
            )
        )

        missing_insert = PerformanceMonitor._health(
            {"audioProfile": profile, "system": {"audioThreads": [main, callback]}}
        )
        single_client = PerformanceMonitor._health(
            {
                "audioProfile": {**profile, "guitarixClientMode": "single-client"},
                "system": {"audioThreads": [main, callback]},
            }
        )
        self.assertTrue(
            any("gx-jack-insert" in item for item in missing_insert["violations"])
        )
        self.assertTrue(single_client["ok"])

    def test_managed_runtime_requires_live_jack_and_two_guitarix_processes(self):
        profile = {
            "sampleRate": 48000,
            "framesPerPeriod": 64,
            "periods": 2,
            "realtimePriority": 80,
            "managed": True,
        }
        absent = PerformanceMonitor._health(
            {
                "audioProfile": profile,
                "system": {
                    "jackRuntime": {"available": False},
                    "audioThreads": [],
                },
            }
        )
        self.assertTrue(any("runtime profile is unavailable" in item for item in absent["violations"]))
        self.assertTrue(any("exactly one JACK" in item for item in absent["violations"]))
        self.assertTrue(any("exactly two Guitarix" in item for item in absent["violations"]))

    def test_managed_runtime_rejects_actual_jack_priority_drift(self):
        profile = {
            "sampleRate": 48000,
            "framesPerPeriod": 64,
            "periods": 2,
            "realtimePriority": 80,
            "managed": True,
        }
        jack = {
            "pid": 10,
            "tid": 11,
            "process": "jackd",
            "thread": "jackd",
            "policy": "FIFO",
            "realtimePriority": 79,
            "mainThread": False,
        }
        health = PerformanceMonitor._health(
            {
                "audioProfile": profile,
                "system": {
                    "jackRuntime": {
                        "available": True,
                        "sampleRate": 48000,
                        "framesPerPeriod": 64,
                    },
                    "audioThreads": [jack],
                },
            }
        )
        self.assertTrue(any("no FIFO server" in item for item in health["violations"]))

    def test_managed_runtime_accepts_one_jack_and_two_complete_guitarix_clients(self):
        profile = {
            "sampleRate": 48000,
            "framesPerPeriod": 64,
            "periods": 2,
            "realtimePriority": 80,
            "managed": True,
        }
        threads = [
            {
                "pid": 10,
                "tid": 11,
                "process": "jackd",
                "thread": "jackd",
                "policy": "FIFO",
                "realtimePriority": 80,
                "mainThread": False,
            }
        ]
        for pid in (20, 30):
            threads.extend(
                [
                    {
                        "pid": pid,
                        "tid": pid,
                        "process": "guitarix",
                        "thread": "guitarix",
                        "policy": "OTHER",
                        "realtimePriority": 0,
                        "mainThread": True,
                    },
                    {
                        "pid": pid,
                        "tid": pid + 1,
                        "process": "guitarix",
                        "thread": "gx-jack-main",
                        "policy": "FIFO",
                        "realtimePriority": 75,
                        "mainThread": False,
                    },
                    {
                        "pid": pid,
                        "tid": pid + 2,
                        "process": "guitarix",
                        "thread": "gx-jack-insert",
                        "policy": "FIFO",
                        "realtimePriority": 75,
                        "mainThread": False,
                    },
                ]
            )
        health = PerformanceMonitor._health(
            {
                "audioProfile": profile,
                "system": {
                    "governors": ["performance"],
                    "jackRuntime": {
                        "available": True,
                        "sampleRate": 48000,
                        "framesPerPeriod": 64,
                    },
                    "audioThreads": threads,
                },
            }
        )
        self.assertTrue(health["ok"], health["violations"])

    def test_cached_status_never_collects_on_caller_thread(self):
        monitor = PerformanceMonitor(proc_root="/nonexistent", sys_root="/nonexistent")
        with mock.patch.object(
            monitor,
            "_collect_system_snapshot",
            side_effect=AssertionError("cached status must not collect"),
        ):
            pending = monitor.cached_snapshot()

        self.assertTrue(pending["system"]["samplePending"])
        self.assertFalse(pending["health"]["ok"])

    def test_system_sampler_is_the_explicit_collection_owner(self):
        monitor = PerformanceMonitor(proc_root="/nonexistent", sys_root="/nonexistent")
        sampler = PerformanceSystemSampler(monitor=monitor, interval_seconds=60)
        with mock.patch.object(
            monitor,
            "_collect_system_snapshot",
            return_value={"audioThreads": [], "audioProcesses": []},
        ) as collect:
            sampler.sample_once()
            cached = monitor.cached_snapshot()

        collect.assert_called_once_with()
        self.assertNotIn("samplePending", cached["system"])

    def test_native_jack_callback_is_audited_outside_kiosk_cgroup(self):
        for in_cgroup in (False, True):
            for policy, priority in (("OTHER", 0), ("FIFO", 75), ("FIFO", 80)):
                with self.subTest(cgroup=in_cgroup, policy=policy, priority=priority):
                    threads = [
                        dict(pid=200, tid=200, process="houston_tuner_s",
                             thread="houston_tuner_s", policy="OTHER",
                             realtimePriority=0, mainThread=True,
                             runtimeCgroup=in_cgroup),
                        dict(pid=200, tid=201, process="houston_tuner_s",
                             thread="houston_tuner_s", policy=policy,
                             realtimePriority=priority, mainThread=False,
                             runtimeCgroup=in_cgroup),
                    ]
                    health = PerformanceMonitor._health({
                        "audioProfile": {"realtimePriority": 80},
                        "system": {"audioThreads": threads},
                    })
                    native = [v for v in health["violations"] if "Native JACK" in v]
                    if policy == "OTHER":
                        self.assertTrue(any("no realtime callback" in v for v in native))
                    elif priority == 80:
                        self.assertTrue(any("not below JACK priority" in v for v in native))
                    else:
                        self.assertEqual(native, [])

    def test_runtime_cgroup_realtime_thread_is_rejected(self):
        health = PerformanceMonitor._health(
            {
                "audioProfile": {
                    "sampleRate": 48000,
                    "framesPerPeriod": 64,
                    "periods": 2,
                    "realtimePriority": 80,
                },
                "system": {
                    "audioThreads": [
                        {
                            "pid": 200,
                            "tid": 201,
                            "process": "chromium",
                            "thread": "model-worker",
                            "policy": "FIFO",
                            "realtimePriority": 20,
                            "mainThread": False,
                            "runtimeCgroup": True,
                        }
                    ]
                },
            }
        )
        self.assertTrue(
            any("Unexpected realtime kiosk thread" in item for item in health["violations"])
        )

    def test_cgroup_parser_never_expands_to_root_scope(self):
        self.assertEqual(
            PerformanceMonitor._parse_cgroup_path(
                "0::/system.slice/artemis-kiosk.service\n"
            ),
            "/system.slice/artemis-kiosk.service",
        )
        self.assertEqual(PerformanceMonitor._parse_cgroup_path("0::/\n"), "")

    def test_only_validated_boot_profile_shapes_are_healthy(self):
        base_system = {"audioThreads": []}
        production = PerformanceMonitor._health(
            {
                "audioProfile": {
                    "sampleRate": 48000,
                    "framesPerPeriod": 32,
                    "periods": 2,
                    "realtimePriority": 80,
                },
                "system": base_system,
            }
        )
        first_fallback = PerformanceMonitor._health(
            {
                "audioProfile": {
                    "sampleRate": 48000,
                    "framesPerPeriod": 64,
                    "periods": 2,
                    "realtimePriority": 80,
                },
                "system": base_system,
            }
        )
        fallback = PerformanceMonitor._health(
            {
                "audioProfile": {
                    "sampleRate": 48000,
                    "framesPerPeriod": 128,
                    "periods": 3,
                    "realtimePriority": 80,
                },
                "system": base_system,
            }
        )
        invalid = PerformanceMonitor._health(
            {
                "audioProfile": {
                    "sampleRate": 48000,
                    "framesPerPeriod": 512,
                    "periods": 2,
                    "realtimePriority": 80,
                },
                "system": base_system,
            }
        )

        self.assertTrue(production["ok"])
        self.assertFalse(any("fallback profile" in item for item in production["warnings"]))
        self.assertTrue(first_fallback["ok"])
        self.assertTrue(any("fallback profile 64/2" in item for item in first_fallback["warnings"]))
        self.assertTrue(fallback["ok"])
        self.assertTrue(any("fallback profile 128/3" in item for item in fallback["warnings"]))
        self.assertFalse(invalid["ok"])
        self.assertTrue(any("Audio profile is unsupported" in item for item in invalid["violations"]))

    def test_post_prewarm_faults_and_new_throttling_fail_health(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            process = root / "proc/123"
            throttle = root / "sys/devices/system/cpu/cpu0/thermal_throttle"
            process.mkdir(parents=True)
            throttle.mkdir(parents=True)
            (process / "comm").write_text("guitarix\n", encoding="utf-8")
            (process / "stat").write_text("123 (guitarix) S 0 0 0 0 0 0 5 0 2\n", encoding="utf-8")
            (process / "status").write_text(
                "voluntary_ctxt_switches:\t4\nnonvoluntary_ctxt_switches:\t2\n",
                encoding="utf-8",
            )
            (throttle / "core_throttle_count").write_text("0\n", encoding="utf-8")
            monitor = PerformanceMonitor(proc_root=root / "proc", sys_root=root / "sys")
            with mock.patch.dict(
                os.environ, {"ARTEMIS_JACK_SERVICE_MANAGED": "0"}, clear=False
            ), mock.patch("backend.performance.shutil.which", return_value=None):
                baseline = monitor.snapshot(refresh=True)
                (process / "stat").write_text("123 (guitarix) S 0 0 0 0 0 0 7 0 3\n", encoding="utf-8")
                (throttle / "core_throttle_count").write_text("1\n", encoding="utf-8")
                regressed = monitor.snapshot(refresh=True)

        self.assertTrue(baseline["health"]["ok"])
        self.assertEqual(regressed["system"]["audioProcesses"][0]["majorFaultDelta"], 1)
        self.assertTrue(regressed["system"]["throttling"]["detected"])
        self.assertFalse(regressed["health"]["ok"])

    def test_native_jack_process_fault_sampling_matches_exact_comm_truncation(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            for pid, name in (("201", "recorder8"), ("202", "houston_tuner_s")):
                process = root / "proc" / pid
                process.mkdir(parents=True)
                (process / "comm").write_text(f"{name}\n", encoding="utf-8")
                (process / "stat").write_text(
                    f"{pid} ({name}) S 0 0 0 0 0 0 5 0 2\n",
                    encoding="utf-8",
                )
                (process / "status").write_text(
                    "voluntary_ctxt_switches:\t4\nnonvoluntary_ctxt_switches:\t2\n",
                    encoding="utf-8",
                )
            monitor = PerformanceMonitor(proc_root=root / "proc", sys_root=root / "sys")
            first = monitor._audio_processes()
            (root / "proc/202/stat").write_text(
                "202 (houston_tuner_s) S 0 0 0 0 0 0 7 0 3\n",
                encoding="utf-8",
            )
            second = monitor._audio_processes()

        self.assertEqual({row["process"] for row in first}, {"recorder8", "houston_tuner_s"})
        tuner = next(row for row in second if row["process"] == "houston_tuner_s")
        self.assertEqual(tuner["majorFaultDelta"], 1)

    def test_codec_irq_sampler_reports_rt_scheduler_wait_without_mutation(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            (root / "proc/irq/42").mkdir(parents=True)
            (root / "proc/402/task/402").mkdir(parents=True)
            (root / "sys/kernel").mkdir(parents=True)
            (root / "proc/interrupts").write_text(
                "           CPU0       CPU1\n"
                " 42:        100        200  GICv3  42 Level  rp1-dma i2s\n",
                encoding="utf-8",
            )
            (root / "proc/cmdline").write_text("quiet threadirqs\n", encoding="utf-8")
            (root / "proc/irq/42/actions").write_text("pcm3060-codec\n", encoding="utf-8")
            (root / "proc/irq/42/effective_affinity_list").write_text("1\n", encoding="utf-8")
            (root / "proc/402/task/402/comm").write_text("irq/42-rp1-dma\n", encoding="utf-8")
            (root / "proc/402/task/402/schedstat").write_text("10000 2500 40\n", encoding="utf-8")
            (root / "sys/kernel/realtime").write_text("1\n", encoding="utf-8")
            monitor = PerformanceMonitor(proc_root=root / "proc", sys_root=root / "sys")
            with mock.patch.dict(
                os.environ,
                {
                    "ARTEMIS_PREEMPT_RT_EXPECTED": "1",
                    "ARTEMIS_AUDIO_IRQ_AUDIT_PATTERN": "pcm3060|i2s",
                    "ARTEMIS_AUDIO_IRQ_EXPECTED_PRIORITY": "90",
                },
                clear=False,
            ), mock.patch("backend.performance.os.sched_getscheduler", return_value=os.SCHED_FIFO), mock.patch(
                "backend.performance.os.sched_getparam",
                return_value=os.sched_param(90),
            ), mock.patch("backend.performance.os.sched_getaffinity", return_value={1}), mock.patch(
                "backend.performance.subprocess.run",
                side_effect=AssertionError("IRQ sampling must not execute commands"),
            ):
                codec = monitor._codec_irq_snapshot()

        self.assertTrue(codec["available"])
        self.assertEqual(codec["policy"], "audit-only")
        self.assertEqual(codec["mutation"], "none")
        self.assertEqual(codec["irqs"][0]["interruptCount"], 300)
        self.assertEqual(codec["irqs"][0]["threads"][0]["runqueueWaitNs"], 2_500)
        self.assertTrue(codec["latency"]["available"])

    def test_stock_codec_irq_reports_unthreaded_latency_explicitly(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            (root / "proc/irq/7").mkdir(parents=True)
            (root / "sys/kernel").mkdir(parents=True)
            (root / "proc/interrupts").write_text(
                "           CPU0\n  7:         12  GIC  i2s codec\n",
                encoding="utf-8",
            )
            (root / "proc/cmdline").write_text("quiet\n", encoding="utf-8")
            (root / "proc/irq/7/actions").write_text("pcm3060\n", encoding="utf-8")
            (root / "proc/irq/7/effective_affinity_list").write_text("0\n", encoding="utf-8")
            (root / "sys/kernel/realtime").write_text("0\n", encoding="utf-8")
            monitor = PerformanceMonitor(proc_root=root / "proc", sys_root=root / "sys")
            with mock.patch.dict(
                os.environ,
                {
                    "ARTEMIS_PREEMPT_RT_EXPECTED": "0",
                    "ARTEMIS_AUDIO_IRQ_AUDIT_PATTERN": "pcm3060|i2s",
                },
                clear=False,
            ):
                codec = monitor._codec_irq_snapshot()

        self.assertTrue(codec["available"])
        self.assertFalse(codec["latency"]["available"])
        self.assertEqual(codec["latency"]["reason"], "hardirq-not-threaded")

    def test_managed_rt_codec_irq_scheduler_drift_fails_runtime_health(self):
        health = PerformanceMonitor._health(
            {
                "audioProfile": {
                    "sampleRate": 48_000,
                    "framesPerPeriod": 64,
                    "periods": 2,
                    "realtimePriority": 80,
                    "managed": True,
                },
                "system": {
                    "governors": ["performance"],
                    "codecIrq": {
                        "policy": "audit-only",
                        "mutation": "none",
                        "matcherConfigured": True,
                        "available": True,
                        "errors": [],
                        "expectedPreemptRt": True,
                        "preemptRt": True,
                        "threadIrqs": True,
                        "expectedRealtimePriority": 90,
                        "latency": {"available": True},
                        "irqs": [{
                            "irq": 42,
                            "threads": [{
                                "tid": 402,
                                "policy": "FIFO",
                                "realtimePriority": 89,
                                "affinity": [1],
                            }],
                        }],
                    },
                    "jackRuntime": {"available": False},
                    "audioThreads": [],
                },
            }
        )

        self.assertTrue(any("configured priority 90" in item for item in health["violations"]))


if __name__ == "__main__":
    unittest.main()
