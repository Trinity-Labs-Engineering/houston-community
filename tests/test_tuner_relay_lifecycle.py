from __future__ import annotations

from pathlib import Path
import tempfile
import threading
import unittest
from unittest import mock

from backend.rpc import BackendContext, dispatch
from models.objects.base.route_contract import normalise_full_route


class FakeSession:
    def __init__(self, virtual_loop_1_enabled: bool, virtual_loop_2_enabled: bool) -> None:
        self.virtual_loop_1_enabled = virtual_loop_1_enabled
        self.virtual_loop_2_enabled = virtual_loop_2_enabled
        self.updates: list[dict[str, object]] = []
        self.generation = 0
        self.applied = {"routeIov": 0x58, "routeSlots": 242, "routeMisc": 0}

    def status(self) -> dict[str, object]:
        return {
            "virtualLoop1Enabled": self.virtual_loop_1_enabled,
            "virtualLoop2Enabled": self.virtual_loop_2_enabled,
            "generation": self.generation,
        }

    def update_virtual_loops(self, **kwargs: object) -> dict[str, object]:
        if kwargs.get("expected_generation", self.generation) != self.generation:
            return {**self.status(), "superseded": True}
        self.updates.append(kwargs)
        self.generation += 1
        route = kwargs["route_override"]
        canonical = normalise_full_route(route["routeIov"], route["routeSlots"], route["routeMisc"], virtual_route=route.get("virtualRoute"))
        self.applied = {"routeIov": canonical.route_iov, "routeSlots": canonical.route_slots, "routeMisc": canonical.route_misc}
        if canonical.virtual_route is not None:
            self.applied["virtualRoute"] = dict(zip(("v1", "v2"), canonical.virtual_route))
        self.virtual_loop_1_enabled = not bool(canonical.route_iov & 0x08)
        self.virtual_loop_2_enabled = not bool(canonical.route_iov & 0x02)
        return self.status()


class FakeTunerService:
    def __init__(self) -> None:
        self.shutdown_count = 0

    def ensure_service(self) -> dict[str, object]:
        return {"apiUrl": "http://127.0.0.1:7714"}

    def configure_routing(self) -> dict[str, object]:
        return {"topology": "side-tap"}

    def shutdown_service(self) -> None:
        self.shutdown_count += 1


class TunerRelayLifecycleTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp_dir = tempfile.TemporaryDirectory()
        self.context = BackendContext(data_root=Path(self.temp_dir.name))
        self.session = FakeSession(False, True)
        self.context.firmware_routes.status = mock.Mock(side_effect=lambda: {"status": "known", "applied": dict(self.session.applied)})
        self.service = FakeTunerService()

        def tuner_service(context: BackendContext) -> FakeTunerService:
            context.runtime_services["tuner"] = self.service
            return self.service

        self.patches = (
            mock.patch("backend.rpc.resident_audio_session", return_value=self.session),
            mock.patch("backend.rpc._tuner_service", side_effect=tuner_service),
            mock.patch("backend.rpc.TunerServiceBridge", FakeTunerService),
            mock.patch("backend.artemis_acp_runtime.firmware_route_capabilities", return_value={"independentVirtualRouting": False}),
        )
        for patcher in self.patches:
            patcher.start()

    def tearDown(self) -> None:
        for patcher in reversed(self.patches):
            patcher.stop()
        self.temp_dir.cleanup()

    def test_tuner_enables_both_virtual_loops_and_restores_opening_state(self) -> None:
        dispatch("plugins.tuner.ensure", {}, self.context)

        self.assertEqual(
            self.session.updates,
            [{
                "route_override": {"routeIov": 0x50, "routeSlots": 242, "routeMisc": 0xC0},
                "group": "tuner",
                "expected_generation": 0,
            }],
        )

        # Repeated discovery must not replace the original relay snapshot.
        dispatch("plugins.tuner.ensure", {}, self.context)
        self.assertEqual(len(self.session.updates), 1)

        stopped = dispatch("plugins.tuner.stop", {}, self.context)

        self.assertTrue(stopped["tuner"]["virtualLoopsRestored"])
        self.assertEqual(self.service.shutdown_count, 1)
        self.assertEqual(
            self.session.updates[-1],
            {
                "route_override": {"routeIov": 0x58, "routeSlots": 242, "routeMisc": 0},
                "group": "tuner",
                "expected_generation": 1,
            },
        )

    def test_tuner_captures_when_a_setlist_preset_has_no_virtual_loop_anchors(self) -> None:
        # An analogue setlist preset assigns only L3. Merely requesting VL1/2
        # leaves them bypassed after the real firmware contract normalises it.
        opening = {"routeIov": 0x5A, "routeSlots": 233, "routeMisc": 0xC0}
        self.session.applied = dict(opening)
        ineffective = normalise_full_route(0x50, 233, 0xC0)
        self.assertEqual(ineffective.route_iov & 0x0A, 0x0A)

        dispatch("plugins.tuner.ensure", {}, self.context)
        self.assertTrue(self.session.virtual_loop_1_enabled)
        self.assertTrue(self.session.virtual_loop_2_enabled)
        self.assertEqual(self.session.applied["routeSlots"], 242)
        dispatch("plugins.tuner.stop", {}, self.context)
        self.assertEqual(self.session.applied, opening)

    def test_stopping_tuner_does_not_overwrite_a_newer_preset_route(self) -> None:
        dispatch("plugins.tuner.ensure", {}, self.context)
        newer = {"routeIov": 0x12, "routeSlots": 11, "routeMisc": 0xC0}
        self.session.applied = dict(newer)
        stopped = dispatch("plugins.tuner.stop", {}, self.context)
        self.assertFalse(stopped["tuner"]["virtualLoopsRestored"])
        self.assertEqual(self.session.applied, newer)
        self.assertEqual(len(self.session.updates), 1)

    def test_independent_tuner_capture_restores_empty_and_bypassed_positions(self) -> None:
        for positions in ({"v1": 0, "v2": 0}, {"v1": 2, "v2": 6}):
            with self.subTest(positions=positions):
                opening = {"routeIov": 0x5A, "routeSlots": 233, "routeMisc": 0xC0, "virtualRoute": positions}
                self.session.applied = dict(opening)
                dispatch("plugins.tuner.ensure", {}, self.context)
                self.assertEqual(self.session.applied["virtualRoute"], {"v1": 1, "v2": 4})
                self.assertEqual(self.session.applied["routeSlots"], opening["routeSlots"])
                self.assertTrue(self.session.virtual_loop_1_enabled)
                self.assertTrue(self.session.virtual_loop_2_enabled)
                dispatch("plugins.tuner.stop", {}, self.context)
                self.assertEqual(self.session.applied, opening)

    def test_tuner_detects_rev_e_for_a_legacy_physical_only_route(self) -> None:
        with mock.patch("backend.artemis_acp_runtime.firmware_route_capabilities", return_value={"independentVirtualRouting": True}):
            opening = {"routeIov": 0x5A, "routeSlots": 233, "routeMisc": 0xC0}
            self.session.applied = dict(opening)
            dispatch("plugins.tuner.ensure", {}, self.context)
            self.assertEqual(self.session.applied["virtualRoute"], {"v1": 1, "v2": 4})
            dispatch("plugins.tuner.stop", {}, self.context)
            self.assertEqual(self.session.applied, opening)

    def test_tuner_does_not_restore_over_changed_virtual_positions(self) -> None:
        self.session.applied["virtualRoute"] = {"v1": 0, "v2": 0}
        dispatch("plugins.tuner.ensure", {}, self.context)
        self.session.applied["virtualRoute"] = {"v1": 3, "v2": 5}
        stopped = dispatch("plugins.tuner.stop", {}, self.context)
        self.assertFalse(stopped["tuner"]["virtualLoopsRestored"])
        self.assertEqual(self.session.applied["virtualRoute"], {"v1": 3, "v2": 5})

    def test_restoring_topology_releases_tuner_mute_and_retains_phase(self) -> None:
        dispatch("plugins.tuner.ensure", {}, self.context)
        self.session.applied["routeMisc"] |= 0x03
        dispatch("plugins.tuner.stop", {}, self.context)
        self.assertEqual(self.session.applied, {"routeIov": 0x58, "routeSlots": 242, "routeMisc": 2})

    def test_audio_is_restored_before_waiting_for_native_shutdown(self) -> None:
        dispatch("plugins.tuner.ensure", {}, self.context)
        self.session.applied["routeMisc"] |= 0x01
        with mock.patch.object(self.service, "shutdown_service", side_effect=lambda: self.assertEqual(
            self.session.applied, {"routeIov": 0x58, "routeSlots": 242, "routeMisc": 0},
        )):
            dispatch("plugins.tuner.stop", {}, self.context)

    def test_preset_selected_during_native_startup_wins(self) -> None:
        newer = {"routeIov": 0x12, "routeSlots": 11, "routeMisc": 0xC0}

        def start():
            self.session.generation += 1
            self.session.applied = dict(newer)
            return {"apiUrl": "http://127.0.0.1:7714"}

        with mock.patch.object(self.service, "ensure_service", side_effect=start):
            with self.assertRaisesRegex(Exception, "superseded"):
                dispatch("plugins.tuner.ensure", {}, self.context)
        self.assertEqual(self.session.applied, newer)
        self.assertIsNone(self.context.tuner_route_restore_state)

    def test_cleanup_preserves_new_presets_intentional_mute(self) -> None:
        dispatch("plugins.tuner.ensure", {}, self.context)
        self.session.generation += 1
        self.session.applied["routeMisc"] |= 0x01
        newer = dict(self.session.applied)
        dispatch("plugins.tuner.stop", {}, self.context)
        self.assertEqual(self.session.applied, newer)

    def test_open_applies_capture_and_mute_together_then_restores_exact_preset(self) -> None:
        opening = dict(self.session.applied)
        dispatch("plugins.tuner.ensure", {"bypassEnabled": False}, self.context)
        self.assertEqual(len(self.session.updates), 1)
        self.assertEqual(self.session.applied["routeMisc"], 0xC1)
        self.assertEqual(self.context.tuner_route_restore_state, opening)
        dispatch("plugins.tuner.stop", {}, self.context)
        self.assertEqual(self.session.applied, opening)

    def test_exit_preserves_original_presets_intentional_mute(self) -> None:
        self.session.applied["routeMisc"] |= 0x01
        opening = dict(self.session.applied)
        dispatch("plugins.tuner.ensure", {"bypassEnabled": True}, self.context)
        self.assertEqual(self.session.applied["routeMisc"] & 1, 0)
        dispatch("plugins.tuner.stop", {}, self.context)
        self.assertEqual(self.session.applied, opening)

    def test_foreground_release_retains_analyser_for_quick_reentry(self) -> None:
        opening = dict(self.session.applied)
        dispatch("plugins.tuner.ensure", {"bypassEnabled": False}, self.context)
        stopped = dispatch("plugins.tuner.stop", {"keepAlive": True}, self.context)
        self.assertTrue(stopped["tuner"]["retained"])
        self.assertEqual(self.service.shutdown_count, 0)
        self.assertIs(self.context.runtime_services["tuner"], self.service)
        self.assertEqual(self.session.applied, opening)
        self.assertIsNone(self.context.tuner_route_restore_state)
        dispatch("plugins.tuner.ensure", {"bypassEnabled": False}, self.context)
        self.assertEqual(self.context.tuner_route_restore_state, opening)
        dispatch("plugins.tuner.stop", {}, self.context)
        self.assertEqual(self.service.shutdown_count, 1)

    def test_stopping_tuner_does_not_restore_over_a_new_scene_with_identical_routing(self) -> None:
        dispatch("plugins.tuner.ensure", {}, self.context)
        # A newer scene can use exactly the temporary capture topology.
        self.session.generation += 1
        newer = dict(self.session.applied)
        stopped = dispatch("plugins.tuner.stop", {}, self.context)
        self.assertFalse(stopped["tuner"]["virtualLoopsRestored"])
        self.assertEqual(self.session.applied, newer)
        self.assertEqual(len(self.session.updates), 1)

    def test_stopping_inactive_tuner_does_not_move_relays(self) -> None:
        stopped = dispatch("plugins.tuner.stop", {}, self.context)

        self.assertFalse(stopped["tuner"]["wasRunning"])
        self.assertFalse(stopped["tuner"]["virtualLoopsRestored"])
        self.assertEqual(self.session.updates, [])

    def _assert_transition_can_finish_during_tuner(self, method: str) -> None:
        transition_lock = threading.Lock()
        transition_started = threading.Event()
        tuner_waiting = threading.Event()
        errors: list[str] = []
        original_update = self.session.update_virtual_loops

        def prepare_scene() -> None:
            # Preset preparation owns the audio lock before looking up stacks
            # in the service registry. Tuner routing must allow it to finish.
            with transition_lock:
                transition_started.set()
                if not tuner_waiting.wait(2):
                    errors.append("tuner never requested its audio transition")
                    return
                acquired = self.context.runtime_services_lock.acquire(timeout=1)
                if acquired:
                    self.context.runtime_services_lock.release()
                else:
                    errors.append("tuner blocked preset preparation's service lookup")

        def update(**kwargs):
            tuner_waiting.set()
            with transition_lock:
                return original_update(**kwargs)

        preparation = threading.Thread(target=prepare_scene)
        preparation.start()
        try:
            self.assertTrue(transition_started.wait(2))
            with mock.patch.object(self.session, "update_virtual_loops", side_effect=update):
                dispatch(method, {}, self.context)
        finally:
            tuner_waiting.set()
            preparation.join(timeout=3)
        self.assertFalse(preparation.is_alive())
        self.assertEqual(errors, [])

    def test_opening_tuner_during_preset_preparation_does_not_deadlock(self) -> None:
        self._assert_transition_can_finish_during_tuner("plugins.tuner.ensure")

    def test_exiting_tuner_during_preset_preparation_does_not_deadlock(self) -> None:
        dispatch("plugins.tuner.ensure", {}, self.context)
        self._assert_transition_can_finish_during_tuner("plugins.tuner.stop")

    def test_tuner_shutdown_keeps_service_registry_available(self) -> None:
        dispatch("plugins.tuner.ensure", {}, self.context)
        available: list[bool] = []

        def check_registry() -> None:
            acquired = self.context.runtime_services_lock.acquire(timeout=1)
            available.append(acquired)
            if acquired:
                self.context.runtime_services_lock.release()

        def shutdown() -> None:
            probe = threading.Thread(target=check_registry)
            probe.start()
            probe.join(timeout=2)

        with mock.patch.object(self.service, "shutdown_service", side_effect=shutdown):
            dispatch("plugins.tuner.stop", {}, self.context)
        self.assertEqual(available, [True])


if __name__ == "__main__":
    unittest.main()
