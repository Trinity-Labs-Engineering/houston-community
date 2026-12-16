from __future__ import annotations

from dataclasses import replace
from math import exp
from random import Random
import threading
import time
from types import SimpleNamespace
import unittest
from unittest import mock

from backend.expression_assignments import PresetExpressionAssignmentRuntime
from backend.parameter_modifiers import ModifierState, ModifierTarget, modifier_position, modifier_value, normalise_modifier
from models.objects.base.lib.virtual_pedal import VirtualPedal


def assignment(kind="lfo", **settings):
    return normalise_modifier({"source": "modifier", "kind": kind, "settings": settings})


class Config:
    def __init__(self, instance="delay-1", binding=None, extra=None):
        self._runtime_lock = threading.RLock()
        self.pedal = SimpleNamespace(instance_id=instance, extra=extra or {},
            parameters={"mix": .4}, parameter_defs=[{"key": "mix", "min": 0, "max": 1, "step": .01}],
            metadata={"expression_assignments": {"mix": (binding or assignment()).payload()}})
        self.previews = []

    def __iter__(self):
        return iter([self.pedal])

    def preview_parameter(self, instance, parameter, value):
        self.previews.append((instance, parameter, value))
        return value


def context(configs):
    return SimpleNamespace(runtime_services_lock=threading.RLock(), runtime_virtual_configs=configs)


class ModifierSourceTests(unittest.TestCase):
    def test_waveforms_cover_both_bounds_and_invert(self):
        for wave, positions in (("sine", [0, .5, 1, .5]), ("triangle", [0, .5, 1, .5]),
                                ("square", [0, 0, 1, 1]), ("saw", [0, .25, .5, .75])):
            source = assignment(waveform=wave)
            state = ModifierState(0, 0)
            for timestamp, expected in zip((0, .25, .5, .75), positions):
                self.assertAlmostEqual(modifier_position(source, state, timestamp), expected)
                self.assertAlmostEqual(modifier_position(replace(source, inverted=True), state, timestamp), 1 - expected)

    def test_envelope_has_separate_attack_and_release_and_no_fake_input(self):
        source = assignment("envelope", attack_ms=100, release_ms=1000, sensitivity=2)
        state = ModifierState(0, 0)
        self.assertIsNone(modifier_position(source, state, 0, None))
        value = modifier_position(source, state, .1, {"rms_level": .5})
        self.assertAlmostEqual(value, 1 - exp(-1))
        self.assertAlmostEqual(modifier_position(source, state, .2, {"rms_level": 0}), value * exp(-.1))

    def test_pitch_maps_octaves_and_holds_when_unvoiced(self):
        source = assignment("pitch", low_hz=100, high_hz=400, smoothing_ms=0)
        state = ModifierState(0, 0)
        voiced = {"tracking_confident": True, "detected": True}
        for hz, value in ((50, 0), (100, 0), (200, .5), (400, 1), (800, 1)):
            self.assertEqual(modifier_position(source, state, 1, {**voiced, "frequency_hz": hz}), value)
        self.assertIsNone(modifier_position(source, state, 2, {**voiced, "detected": False}))
        self.assertEqual(state.value, 1)

    def test_random_holds_between_intervals_and_can_smooth(self):
        source = assignment("random", rate_hz=2, smoothing_ms=0)
        state = ModifierState(0, 0, random=Random(17))
        first = modifier_position(source, state, .01)
        self.assertEqual(modifier_position(source, state, .49), first)
        self.assertNotEqual(modifier_position(source, state, .5), first)
        source = assignment("random", smoothing_ms=1000)
        state = ModifierState(0, 0, random=Random(17))
        self.assertLess(modifier_position(source, state, .05), state.random_value)

    def test_bounds_steps_and_invalid_settings(self):
        source = normalise_modifier({"source": "modifier", "kind": "pitch", "minimum": float("nan"),
                                     "settings": {"rate_hz": 100, "low_hz": 5000, "high_hz": -1, "attack_ms": "bad"}})
        self.assertEqual(source.settings["rate_hz"], 5)
        self.assertEqual((source.settings["low_hz"], source.settings["high_hz"]), (1999, 2000))
        self.assertEqual(source.settings["attack_ms"], 20)
        self.assertIsNone(source.minimum)
        target = ModifierTarget("primary", "delay", "mix", .2, .8, .1, 0, source, None)
        self.assertAlmostEqual(modifier_value(target, .51), .5)
        self.assertEqual(modifier_value(target, -1), .2)
        self.assertEqual(modifier_value(target, 2), .8)
        self.assertIsNone(normalise_modifier({"source": "modifier", "kind": "unknown"}))

    def test_preset_round_trip_retains_settings(self):
        payload = assignment("envelope", sensitivity=7).payload()
        pedal = VirtualPedal.from_dict({"id": "delay", "instance_id": "delay-1", "metadata": {
            "expression_assignments": {"mix": payload}}})
        restored = VirtualPedal.from_dict(pedal.to_dict())
        self.assertEqual(normalise_modifier(restored.metadata["expression_assignments"]["mix"]).payload(), payload)


class ModifierRuntimeTests(unittest.TestCase):
    def test_visual_status_reports_only_applied_values_with_saved_scene_identity(self):
        config = Config("resident-1", extra={"_runtime_scene_instance_id": "saved-delay"})
        runtime = PresetExpressionAssignmentRuntime(context({"primary": config}))
        queue = mock.Mock()
        try:
            with mock.patch("backend.parameter_modifiers.Thread"):
                runtime.modifiers._dispatcher = lambda lane: queue
                runtime.install()
                runtime.modifiers.tick()
                self.assertIsNone(runtime.status()["modifiers"]["targets"][0]["value"])
                # The engine may quantize a requested value. Display its result.
                with mock.patch.object(config, "preview_parameter", return_value=.27):
                    queue.submit.call_args.args[1]()
                target = runtime.status()["modifiers"]["targets"][0]
                self.assertEqual(target["value"], .27)
                self.assertEqual(target["instanceId"], "saved-delay")
                self.assertEqual(target["assignment"], assignment().payload())
                runtime.modifiers.tick(time.monotonic() + .2)
                with mock.patch.object(config, "preview_parameter", side_effect=RuntimeError("offline")):
                    with self.assertRaises(RuntimeError):
                        queue.submit.call_args.args[1]()
                self.assertIsNone(runtime.status()["modifiers"]["targets"][0]["value"])
                runtime.clear()
                self.assertEqual(runtime.status()["modifiers"]["targets"], [])
        finally:
            runtime.shutdown_service()

    def test_runs_without_editor_on_both_stacks_and_restores_base_on_pause_and_clear(self):
        configs = {key: Config(key) for key in ("primary", "secondary")}
        runtime = PresetExpressionAssignmentRuntime(context(configs))
        try:
            self.assertTrue(runtime.install()["modifiers"]["active"])
            deadline = time.monotonic() + 1
            while any(len(config.previews) < 2 for config in configs.values()) and time.monotonic() < deadline:
                time.sleep(.01)
            for config in configs.values():
                self.assertGreaterEqual(len(config.previews), 2)
                self.assertEqual(config.pedal.parameters["mix"], .4)
            configs["primary"].pedal.parameters["mix"] = .7
            paused = replace(assignment(), enabled=False).payload()
            runtime.update_virtual_assignments({"primary": [{"instance_id": "primary", "metadata": {
                "expression_assignments": {"mix": paused}}}]})
            self.assertEqual(configs["primary"].previews[-1][2], .7)
            count = len(configs["primary"].previews)
            time.sleep(.12)
            self.assertEqual(len(configs["primary"].previews), count)
            self.assertEqual(len(runtime.status()["modifiers"]["targets"]), 1)
            runtime.clear()
            self.assertEqual(configs["secondary"].previews[-1][2], .4)
            self.assertFalse(runtime.status()["active"])
        finally:
            runtime.shutdown_service()

    def test_queued_writes_cannot_reapply_after_removal_or_scene_replacement(self):
        config = Config()
        ctx = context({"primary": config})
        runtime = PresetExpressionAssignmentRuntime(ctx)
        queue = mock.Mock()
        with mock.patch("backend.parameter_modifiers.Thread"), mock.patch.object(runtime, "_dispatcher", return_value=queue):
            # The worker stores the bound dispatcher at construction.
            runtime.modifiers._dispatcher = runtime._dispatcher
            runtime.install()
            runtime.modifiers.tick()
            pending = queue.submit.call_args.args[1]
            runtime.update_virtual_assignments({"primary": [{"instance_id": "delay-1", "metadata": {}}]})
            count = len(config.previews)
            pending()
            self.assertEqual(len(config.previews), count)
            config.pedal.metadata["expression_assignments"] = {"mix": assignment().payload()}
            runtime.refresh_virtual()
            runtime.modifiers.tick()
            pending = queue.submit.call_args.args[1]
            ctx.runtime_virtual_configs["primary"] = Config()
            pending()
            self.assertEqual(ctx.runtime_virtual_configs["primary"].previews, [])
        runtime.shutdown_service()

    def test_resident_scene_aliases_update_and_inactive_pool_entries_do_not_run(self):
        config = Config("resident-1", extra={"_runtime_scene_instance_id": "saved-delay"})
        inactive = Config("pool-2", extra={"_runtime_resident_only": True})
        runtime = PresetExpressionAssignmentRuntime(context({"primary": config, "secondary": inactive}))
        try:
            with mock.patch("backend.parameter_modifiers.Thread"):
                runtime.install()
                self.assertEqual(len(runtime.status()["modifiers"]["targets"]), 1)
                runtime.update_virtual_assignments({"primary": [{"instance_id": "saved-delay", "metadata": {
                    "expression_assignments": {"mix": assignment("random").payload()}}}]})
                self.assertEqual(runtime.status()["modifiers"]["targets"][0]["kind"], "random")
                self.assertEqual(config.pedal.metadata["expression_assignments"]["mix"]["kind"], "random")
        finally:
            runtime.shutdown_service()

    def test_stale_audio_input_is_not_used(self):
        config = Config(binding=assignment("envelope"))
        runtime = PresetExpressionAssignmentRuntime(context({"primary": config}))
        try:
            with mock.patch("backend.parameter_modifiers.Thread"):
                runtime.install()
                runtime.modifiers._frame = {"rms_level": .5}
                runtime.modifiers._frame_at = time.monotonic() - 1
                runtime.modifiers.tick()
                self.assertEqual(config.previews, [])
                self.assertFalse(runtime.status()["modifiers"]["inputAvailable"])
        finally:
            runtime.shutdown_service()

    def test_analyser_side_tap_does_not_change_firmware_routes(self):
        from backend.rpc import _modifier_input
        service = mock.Mock()
        service._modifier_routed = False
        service.state.return_value = {"service": {"ready": True}, "tuner": {"rms_level": .2}}
        ctx = SimpleNamespace(tuner_lifecycle_lock=threading.RLock(), _runtime_stopping=False)
        with mock.patch("backend.rpc._tuner_service", return_value=service), mock.patch("backend.rpc.resident_audio_session") as session:
            self.assertEqual(_modifier_input(ctx), {"rms_level": .2})
            _modifier_input(ctx)
            service.ensure_service.assert_called_once()
            service.configure_routing.assert_called_once_with(timeout_seconds=.5)
            session.assert_not_called()

    def test_closing_tuner_keeps_analyser_needed_by_a_modifier(self):
        from backend.rpc import _method_plugin_tuner_stop
        config = Config(binding=assignment("pitch"))
        ctx = context({"primary": config})
        ctx.tuner_lifecycle_lock = threading.RLock()
        ctx.tuner_route_restore_state = ctx.tuner_capture_route = ctx.tuner_capture_generation = None
        class Service:
            shutdown_service = mock.Mock()
        service = Service()
        runtime = PresetExpressionAssignmentRuntime(ctx)
        ctx.runtime_services = {"tuner": service, "preset-expression-assignments": runtime}
        try:
            with mock.patch("backend.parameter_modifiers.Thread"), mock.patch("backend.rpc.TunerServiceBridge", Service):
                runtime.install()
                self.assertTrue(_method_plugin_tuner_stop(ctx, {})["tuner"]["retained"])
                service.shutdown_service.assert_not_called()
                runtime.clear()
                self.assertTrue(_method_plugin_tuner_stop(ctx, {})["tuner"]["stopped"])
                service.shutdown_service.assert_called_once()
        finally:
            runtime.shutdown_service()


if __name__ == "__main__":
    unittest.main()
