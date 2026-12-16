from __future__ import annotations

from pathlib import Path
import tempfile
import threading
import unittest
from unittest import mock

from backend.rpc import BackendContext, RpcError, dispatch
from backend.boot_audio_guard import boot_audio_guard_active, write_boot_audio_guard
from backend.server import restore_startup_firmware_route
from plugins.recorder8 import Recorder8Bridge


class FakeSession:
    def __init__(self) -> None:
        self.activations = []
        self.deactivations = []

    def activate(self, route, *, primary, secondary, group, stack_pool=None, prepare_output=None):
        self.activations.append((route, primary, secondary, group, stack_pool, prepare_output))
        return {
            "state": "running",
            "ready": True,
            "firmware": {"routeIov": 0x02},
            "virtualStacks": {
                "primary": list(primary),
                "secondary": list(secondary),
            },
            "superseded": False,
        }

    def deactivate(self, *, group):
        self.deactivations.append(group)
        return {
            "state": "running",
            "ready": True,
            "callbacksActive": True,
            "firmware": {"routeIov": 0x0A},
            "superseded": False,
        }

    def status(self):
        return {
            "state": "running",
            "ready": True,
            "resident": True,
            "callbacksActive": True,
        }


class ResidentAudioSessionRpcTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp_dir = tempfile.TemporaryDirectory()
        self.context = BackendContext(data_root=Path(self.temp_dir.name))
        self.session = FakeSession()
        self.patch = mock.patch(
            "backend.rpc.resident_audio_session",
            return_value=self.session,
        )
        self.patch.start()

    def tearDown(self) -> None:
        self.context.shutdown_runtime_services()
        self.patch.stop()
        self.temp_dir.cleanup()

    def test_scene_activation_forwards_both_stacks_as_one_transition(self) -> None:
        route = {"routeIov": 0x02, "routeSlots": 1, "routeMisc": 0}
        result = dispatch(
            "runtime.presetScene.activate",
            {
                "route": route,
                "virtualStacks": {
                    "primary": [{"id": "drive"}],
                    "secondary": [{"id": "delay"}],
                },
                "group": "preset",
            },
            self.context,
        )

        self.assertEqual(
            self.session.activations,
            [
                (
                    route,
                    [{"id": "drive"}],
                    [{"id": "delay"}],
                    "preset",
                    None,
                    None,
                )
            ],
        )
        self.assertEqual(result["audioSession"]["state"], "running")
        self.assertEqual(result["firmware"]["routeIov"], 0x02)

    @mock.patch("backend.rpc.preset_firmware_settings")
    def test_preset_settings_apply_inside_output_preparation_and_propagate_failure(self, apply):
        params = {
            "route": {"routeIov": 0x5A, "routeSlots": 1, "routeMisc": 0},
            "presetSettings": {"inputBuffersDisabled": True},
        }
        dispatch("runtime.presetScene.activate", params, self.context)
        apply.assert_not_called()
        prepare_output = self.session.activations[-1][-1]
        prepare_output(externally_muted=True)
        apply.assert_called_once_with(params["presetSettings"])
        apply.side_effect = RuntimeError("unconfirmed firmware setting")

        def activate(route, **kwargs):
            kwargs["prepare_output"](externally_muted=True)
            self.fail("activation must not commit after settings fail")

        self.session.activate = activate
        with self.assertRaisesRegex(RpcError, "unconfirmed firmware setting"):
            dispatch("runtime.presetScene.activate", params, self.context)

    def test_invalid_preset_settings_fail_before_scene_activation(self):
        with self.assertRaisesRegex(RpcError, "boolean"):
            dispatch("runtime.presetScene.activate", {
                "route": {}, "presetSettings": {"inputBuffersDisabled": "false"},
            }, self.context)
        self.assertEqual(self.session.activations, [])

    def test_background_recorder_start_does_not_add_routing_work_to_preset_switches(self) -> None:
        recorder = object.__new__(Recorder8Bridge)
        recorder._lock = threading.RLock()
        recorder._routing_applied = False
        recorder._input_routing_applied = False
        recorder._routing_source = "post"
        recorder.ensure_service = mock.Mock(return_value={"health": {"ok": True}})
        recorder.state = mock.Mock(return_value={"transport": {"session_frames": 0}})
        recorder.configure_routing = mock.Mock()
        recorder._recorder_ports = mock.Mock()
        recorder.shutdown_service = mock.Mock()
        self.context.runtime_services["recorder8"] = recorder

        with mock.patch("backend.rpc._prepare_recorder8_runtime"):
            response = dispatch("plugins.recorder8.ensure", {"configureRouting": False}, self.context)
            self.assertEqual(response["recorder8"]["state"]["transport"]["session_frames"], 0)
            recorder.ensure_service.assert_called_once()
            recorder.configure_routing.assert_not_called()

            for route in ({"routeIov": 0x0A}, {"routeIov": 0x02}, {"routeIov": 0x0A}):
                dispatch("runtime.presetScene.activate", {"route": route}, self.context)
            self.assertEqual(len(self.session.activations), 3)
            recorder.configure_routing.assert_not_called()
            recorder._recorder_ports.assert_not_called()

            # Opening the recorder explicitly retains its routed startup.
            dispatch("plugins.recorder8.ensure", {}, self.context)
            recorder.configure_routing.assert_called_once_with("post", mono_input_channel=None)

    def test_scene_activation_detaches_recorder_capture_without_releasing_loop_output(self) -> None:
        recorder = object.__new__(Recorder8Bridge)
        recorder._lock = threading.RLock()
        recorder._routing_applied = True
        recorder._input_routing_applied = True
        recorder._routing_source = "post"
        recorder._recorder_ports = mock.Mock(return_value=(["input-left", "input-right"], ["output-left", "output-right"]))
        recorder._disconnect_recorder_inputs = mock.Mock()
        recorder.configure_routing = mock.Mock()
        recorder.shutdown_service = mock.Mock()
        self.context.runtime_services["recorder8"] = recorder

        dispatch(
            "runtime.presetScene.activate",
            {
                "route": {"routeIov": 0x02},
                "virtualStacks": {"primary": [], "secondary": []},
            },
            self.context,
        )

        recorder._disconnect_recorder_inputs.assert_called_once_with(["input-left", "input-right"])
        recorder.configure_routing.assert_called_once()
        self.assertEqual(len(self.session.activations), 1)

    def test_scene_activation_does_not_enter_guard_when_capture_detach_fails(self) -> None:
        recorder = object.__new__(Recorder8Bridge)
        recorder._lock = threading.RLock()
        recorder._routing_applied = True
        recorder._input_routing_applied = True
        recorder._recorder_ports = mock.Mock(return_value=(["input-left", "input-right"], ["output-left", "output-right"]))
        recorder._disconnect_recorder_inputs = mock.Mock(side_effect=RuntimeError("JACK disconnect failed"))
        recorder.shutdown_service = mock.Mock()
        self.context.runtime_services["recorder8"] = recorder

        with self.assertRaisesRegex(RpcError, "JACK disconnect failed"):
            dispatch(
                "runtime.presetScene.activate",
                {
                    "route": {"routeIov": 0x02},
                    "virtualStacks": {"primary": [], "secondary": []},
                },
                self.context,
            )

        self.assertEqual(self.session.activations, [])

    def test_first_successful_scene_activation_releases_boot_audio_guard(self) -> None:
        write_boot_audio_guard(
            self.context.root,
            target={"routeIov": 0x02, "routeSlots": 1, "routeMisc": 0},
            applied={"routeIov": 0x02, "routeSlots": 1, "routeMisc": 1},
        )

        result = dispatch(
            "runtime.presetScene.activate",
            {
                "route": {"routeIov": 0x02, "routeSlots": 1, "routeMisc": 0},
                "virtualStacks": {"primary": [], "secondary": []},
            },
            self.context,
        )

        self.assertFalse(result["superseded"])
        self.assertFalse(boot_audio_guard_active(self.context.root))

    def test_backend_startup_does_not_restore_an_unmuted_route_over_boot_guard(self) -> None:
        write_boot_audio_guard(
            self.context.root,
            target={"routeIov": 0x5A, "routeSlots": 1, "routeMisc": 0xC0},
            applied={"routeIov": 0x5A, "routeSlots": 1, "routeMisc": 0xC1},
        )
        self.context.firmware_routes.restore = mock.Mock()

        result = restore_startup_firmware_route(self.context)

        self.assertTrue(result["skipped"])
        self.assertIn("boot audio guard", result["skipReason"])
        self.context.firmware_routes.restore.assert_not_called()

    def test_scene_activation_forwards_song_scoped_virtual_stack_pool(self) -> None:
        pool = {
            "primary": [[{"id": "drive"}], [{"id": "delay"}]],
            "secondary": [[], [{"id": "reverb"}]],
        }
        dispatch(
            "runtime.presetScene.activate",
            {
                "route": {"routeIov": 0x02},
                "virtualStacks": {"primary": [{"id": "drive"}], "secondary": []},
                "virtualStackPool": pool,
            },
            self.context,
        )

        self.assertEqual(self.session.activations[0][-2], pool)

    def test_scene_activation_stages_virtual_mixer_levels_before_unmute(self) -> None:
        with mock.patch("backend.rpc.set_mixer_strip_level") as set_level:
            dispatch(
                "runtime.presetScene.activate",
                {
                    "route": {"routeIov": 0x02},
                    "virtualStacks": {"primary": [], "secondary": []},
                    "mixerLevels": [
                        {"stripId": "virtual-loop-in-1", "level": 72},
                        {"stripId": "virtual-loop-out-1", "level": 65},
                    ],
                },
                self.context,
            )

            prepare_output = self.session.activations[0][-1]
            self.assertTrue(callable(prepare_output))
            prepare_output()

        self.assertEqual(set_level.call_count, 2)
        self.assertTrue(set_level.call_args_list[0].kwargs["skip_if_unchanged"])
        self.assertTrue(set_level.call_args_list[1].kwargs["skip_if_unchanged"])
        self.assertTrue(set_level.call_args_list[0].kwargs["externally_muted"])
        self.assertTrue(set_level.call_args_list[1].kwargs["externally_muted"])
        with mock.patch("backend.rpc.set_mixer_strip_level") as set_level:
            prepare_output(externally_muted=False)
            self.assertEqual(set_level.call_count, 2)
            self.assertFalse(set_level.call_args.kwargs["externally_muted"])

    def test_deactivate_bypasses_relays_but_exposes_active_clients(self) -> None:
        deactivated = dispatch(
            "runtime.presetScene.deactivate",
            {"group": "preset"},
            self.context,
        )
        status = dispatch(
            "runtime.audioSession.status",
            {},
            self.context,
        )

        self.assertEqual(self.session.deactivations, ["preset"])
        self.assertEqual(deactivated["audioSession"]["state"], "running")
        self.assertTrue(deactivated["audioSession"]["callbacksActive"])
        self.assertTrue(status["audioSession"]["resident"])

    def test_deactivate_does_not_release_passthrough_while_boot_guard_is_active(self) -> None:
        write_boot_audio_guard(
            self.context.root,
            target={"routeIov": 0x02, "routeSlots": 1, "routeMisc": 0},
            applied={"routeIov": 0x02, "routeSlots": 1, "routeMisc": 1},
        )

        result = dispatch(
            "runtime.presetScene.deactivate",
            {"group": "preset"},
            self.context,
        )

        self.assertEqual(self.session.deactivations, [])
        self.assertTrue(result["bootAudioGuardHeld"])
        self.assertTrue(boot_audio_guard_active(self.context.root))


if __name__ == "__main__":
    unittest.main()
