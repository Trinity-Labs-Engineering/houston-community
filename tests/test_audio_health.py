from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest import TestCase, mock

from backend.audio_health import AudioHealth
from backend.audio_session import ResidentAudioSession
from backend.rpc import BackendContext


class Socket:
    def __init__(self):
        self.status = dict(ok=1, active=1, engineReady=1, engineState="bypassed", generation=4,
                           ampCallbackCount=2, fxCallbackCount=2, overloadCount=1, watchdogBypass=True,
                           overloadAgeMs=1500, inputGateRequest=0, inputGateAck=0, outputGateRequest=0,
                           outputGateAck=0)
        self.attempts = []
        self.stalled = False

    def request(self, method, params, **kwargs):
        if method == "jack_status":
            if not self.stalled:
                self.status["ampCallbackCount"] += 1
                self.status["fxCallbackCount"] += 1
            return SimpleNamespace(result=dict(self.status))
        assert method == "recover_overload"
        self.attempts.append(params)
        self.status.update(watchdogBypass=False, engineState="running")
        return SimpleNamespace(result={"recovered": True})


class HealthTests(TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        ctx = self.ctx = BackendContext(Path(temp.name) / "data")
        self.socket = Socket()
        self.session = ctx.audio_session = ResidentAudioSession(ctx)
        self.addCleanup(self.session._executor.shutdown)
        self.session._ports = lambda: {"primary": 7000}
        self.session._can_reuse_active_graph = lambda: True
        self.session._requested_generation = self.session._applied_generation = 2
        self.session._virtual_loop_1_enabled = True
        self.session._analogue_standby = False
        route = {"routeIov": 18, "routeSlots": 242, "routeMisc": 64,
                 "virtualRoute": {"v1": 6, "v2": 0},
                 "physicalOrder": {"A": [1, 2, 3, 4, 5], "B": [3, 2, 1]}}
        self.state = dict(status="known", desired=route, applied=route)
        ctx.firmware_routes._save(self.state.copy())
        connection = ctx.firmware_routes._applied_connection = object()
        for patch in (mock.patch("backend.firmware_route_state.firmware_connection", return_value=connection),
                      mock.patch("backend.audio_health._meter", return_value={"clipped_l": True, "peak_l": 0}),
                      mock.patch("backend.audio_health._open_diagnostic_socket", return_value=self.socket),
                      mock.patch.dict("os.environ", ARTEMIS_STATE_DIR=temp.name)):
            patch.start()
            self.addCleanup(patch.stop)
        self.health = AudioHealth(ctx)

    def test_two_live_repairs_then_manual_retry_and_persistent_evidence(self):
        self.health.sample()
        self.assertEqual(self.socket.attempts, [])
        self.health.sample()
        self.assertEqual(self.health.status()["kind"], "recovered")
        for count in [2, 3]:
            self.socket.status.update(watchdogBypass=True, engineState="bypassed", overloadCount=count)
            self.health.sample()
        self.assertEqual(self.socket.attempts, [[1], [2]])
        self.assertEqual(self.health.status()["kind"], "limited")
        self.health.retry()
        self.health.sample()
        self.assertEqual(self.socket.attempts, [[1], [2], [3]])
        self.assertEqual(self.ctx._active_dispatches, 0)
        incidents = AudioHealth(self.ctx).incidents()
        self.assertEqual(len(incidents), 3)
        self.assertEqual(incidents[0]["before"][-1]["primary"]["engineState"], "bypassed")

    def test_closed_or_pending_gates_are_observed_and_never_forced(self):
        self.socket.status.update(inputGateRequest=3, inputGateAck=3)
        self.health.sample()
        self.health.sample()
        self.assertEqual(self.health.status()["kind"], "gate")
        self.socket.status.update(inputGateRequest=4)
        self.health.retry()
        self.health.sample()
        self.assertEqual(self.socket.attempts, [])

    def test_user_bypass_silence_clip_and_legacy_status_are_not_triggers(self):
        self.socket.status.update(watchdogBypass=False)
        self.health.sample()
        self.health.sample()
        del self.socket.status["watchdogBypass"]
        self.health.sample()
        self.assertEqual(self.socket.attempts, [])
        self.assertFalse(self.health.status())

    def test_do_not_repair_during_capture_tuner_transition_or_stalled_callbacks(self):
        self.health.sample()
        self.ctx._capture_starting = True
        self.health.sample()
        self.ctx._capture_starting = False
        self.ctx.tuner_route_restore_state = {}
        self.health.sample()
        self.ctx.tuner_route_restore_state = None
        self.session._requested_generation += 1
        self.health.sample()
        self.session._requested_generation -= 1
        self.socket.stalled = True
        self.health.sample()
        self.assertEqual(self.socket.attempts, [])

    def test_only_current_unmuted_verified_route_allows_repair(self):
        self.health.sample()
        muted = dict(self.state["desired"], routeMisc=65)
        for override in (dict(status="unknown"), dict(prepared={"phase": "prepared"}),
                         dict(recoverySuppressed=True), dict(applied=muted, desired=muted),
                         dict(desired=muted)):
            self.ctx.firmware_routes._save({**self.state, **override})
            self.health.sample()
        self.ctx.firmware_routes._save(self.state)
        self.ctx.firmware_routes._applied_connection = None
        self.health.sample()
        self.assertEqual(self.socket.attempts, [])

    def test_pcm_restart_is_reportable_without_opening_a_gate_or_showing_a_notice(self):
        self.socket.status.update(watchdogBypass=False, engineState="running")
        before = {"capture": "8.10", "playback": "8.11"}
        after = {"capture": "17.01", "playback": "17.02"}
        with mock.patch("backend.audio_health._pcm_triggers", side_effect=[{}, before, after, after]):
            for _ in range(4):
                self.health.sample()
        snapshot = self.health.snapshot()
        self.assertEqual(snapshot["samples"][-1]["pcmTriggers"], after)
        self.assertEqual([e["kind"] for e in snapshot["events"]], ["pcm-restart"])
        self.assertFalse(self.socket.attempts)
        self.assertFalse(self.health.status())

    def test_native_lane_levels_preserve_quiet_incident_without_http_or_repair(self):
        self.session._output_ready = True
        self.session._ports = lambda: {"primary": 7000, "secondary": 7001}
        other = Socket()
        self.health._sockets = {"primary": self.socket, "secondary": other}
        for sock, level in ((self.socket, 0.0), (other, 0.2)):
            sock.status.update(watchdogBypass=False, engineState="running",
                               meterPre=dict(peak=.05, rms=.03, clipped=False),
                               meterPost=dict(peak=level, rms=level / 2, clipped=bool(level)))
        with mock.patch("backend.audio_health._meter") as http:
            for _ in range(3):
                self.health.sample()
        http.assert_not_called()
        sample = self.health.snapshot()["samples"][-1]
        self.assertEqual(sample["pre"]["peak_l"], .05)
        self.assertEqual(sample["post"]["peak_l"], 0)
        self.assertEqual(sample["post"]["rms_r"], .1)
        self.assertTrue(sample["post"]["clipped_r"])
        self.assertNotIn("meterPost", sample["primary"])
        self.assertEqual(self.health.incidents()[-1]["event"]["kind"], "quiet")
        self.assertFalse(self.health.status())
        self.assertFalse(self.socket.attempts or other.attempts)

    def test_input_with_silent_output_only_collects_evidence(self):
        self.session._output_ready = True
        self.socket.status.update(watchdogBypass=False, engineState="running")
        with mock.patch("backend.audio_health._meter", side_effect=lambda port: {
                "available": True, "peak_l": .05 if port == 7712 else 0, "clipped_l": True}):
            for _ in range(5):
                self.health.sample()
        self.assertFalse(self.health.status())
        self.assertEqual(self.socket.attempts, [])
        self.assertEqual([e["event"]["kind"] for e in self.health.incidents()], ["quiet"])

    def test_recovery_on_one_lane_does_not_hide_the_other_lanes_retry(self):
        self.health._event("primary", "limited", 3, retry=True)
        self.health._event("secondary", "recovered", 1)
        self.assertEqual(self.health.status()["lane"], "primary")
        self.assertTrue(self.health.status()["retry"])
