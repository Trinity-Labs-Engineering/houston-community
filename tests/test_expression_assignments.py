from __future__ import annotations

import threading
import time
import unittest
from types import SimpleNamespace
from unittest import mock

from backend import artemis_acp_runtime
from backend.expression_assignments import (
    PresetExpressionAssignmentRuntime,
    normalise_mixer_expression_assignments,
)
from backend.prepared_scenes import _expression_assignments
from models.objects.base.lib.virtual_pedal import VirtualPedal


class _FakeConfig:
    def __init__(self, pedals):
        self._pedals = pedals
        self._runtime_lock = threading.RLock()
        self.parameter_updates = []

    def __iter__(self):
        return iter(self._pedals)

    def set_parameter(self, instance_id, parameter, value):
        self.parameter_updates.append((instance_id, parameter, value))
        return value

    def to_list(self):
        return [{"instance_id": pedal.instance_id} for pedal in self._pedals]


class _FakeAudioSession:
    def __init__(self):
        self.staged = []

    def stage_stack(self, stack_id, stack):
        self.staged.append((stack_id, stack))


class PresetExpressionAssignmentRuntimeTests(unittest.TestCase):
    def test_held_pedals_follow_editor_changes_and_preset_switches(self):
        pedal = SimpleNamespace(
            instance_id="delay-1",
            parameter_defs=[{"key": "mix", "min": 0, "max": 127, "step": 1}],
            metadata={"expression_assignments": {"mix": 1}},
        )
        config = _FakeConfig([pedal])
        context = SimpleNamespace(
            runtime_services_lock=threading.RLock(),
            runtime_virtual_configs={"primary": config},
        )
        runtime = PresetExpressionAssignmentRuntime(context)
        self.addCleanup(artemis_acp_runtime.stop_footswitch_listener)
        self.addCleanup(runtime.shutdown_service)
        client = SimpleNamespace(
            text_exec=mock.Mock(return_value=SimpleNamespace(
                output="EXP1 raw=140 midi=32  |  EXP2 raw=0 midi=0  (cal1 0-500, cal2 0-500)"
            )),
            start_expression_listener=mock.Mock(),
        )
        with (
            mock.patch.object(artemis_acp_runtime, "_open_client_for_config", return_value=client),
            mock.patch("backend.expression_assignments.set_mixer_strip_level") as mixer,
        ):
            runtime.install()
            lane = runtime._dispatcher("guitarix-primary")
            self.assertTrue(lane.wait_idle())
            self.assertEqual(config.parameter_updates[-1], ("delay-1", "mix", 32))

            receive = client.start_expression_listener.call_args.args[0]
            receive(SimpleNamespace(pedal=1, value=100))
            self.assertTrue(lane.wait_idle())
            for inverted, expected in [(True, 27), (False, 100)]:
                entry = {
                    "instance_id": "delay-1",
                    "metadata": {"expression_assignments": {"mix": {"pedal": 1, "inverted": inverted}}},
                }
                runtime.update_virtual_assignments({"primary": [entry]})
                self.assertTrue(lane.wait_idle())
                self.assertEqual(config.parameter_updates[-1], ("delay-1", "mix", expected))

            runtime.clear()
            receive(SimpleNamespace(pedal=1, value=64))
            next_assignment = {"pedal": 2, "inverted": True, "minimum": 10, "maximum": 80}
            next_pedal = SimpleNamespace(
                instance_id="next-delay",
                parameter_defs=pedal.parameter_defs,
                metadata={"expression_assignments": {"mix": next_assignment}},
            )
            next_config = _FakeConfig([next_pedal])
            context.runtime_virtual_configs["primary"] = next_config
            runtime.install({"bus-a-gain": 1})
            for dispatcher in runtime._dispatchers.values():
                self.assertTrue(dispatcher.wait_idle())
            self.assertEqual(next_config.parameter_updates, [("next-delay", "mix", 80)])
            mixer.assert_called_once_with("bus-a-gain", 50, virtual_config_getter=mock.ANY, preview=True)
            client.text_exec.assert_called_once_with("EXPREAD")

    def test_newer_motion_wins_if_it_arrives_while_reading_the_held_position(self):
        pedal = SimpleNamespace(
            instance_id="delay",
            parameter_defs=[{"key": "mix", "min": 0, "max": 127}],
            metadata={"expression_assignments": {"mix": {"pedal": 1, "inverted": True}}},
        )
        config = _FakeConfig([pedal])
        runtime = PresetExpressionAssignmentRuntime(SimpleNamespace(
            runtime_services_lock=threading.RLock(), runtime_virtual_configs={"primary": config},
        ))
        self.addCleanup(runtime.shutdown_service)

        def snapshot():
            runtime._handle_event({"pedal": 1, "value": 100, "sequence": 2})
            return [{"pedal": 1, "value": 0, "sequence": 1}]

        with (
            mock.patch("backend.expression_assignments.subscribe_expression_events", return_value=lambda: None),
            mock.patch("backend.expression_assignments.latest_expression_events", side_effect=snapshot),
        ):
            runtime.install()
            self.assertTrue(runtime._dispatcher("guitarix-primary").wait_idle())
            self.assertEqual(config.parameter_updates, [("delay", "mix", 27)])

    def test_normalises_only_supported_mixer_strips_and_pedals(self):
        self.assertEqual(
            normalise_mixer_expression_assignments(
                {
                    "bus-a-gain": "EXP2",
                    "virtual-loop-in-1": 1,
                    "not-a-strip": 1,
                    "bus-b-gain": 3,
                }
            ),
            {"bus-a-gain": 2, "virtual-loop-in-1": 1},
        )

    def test_prepared_scene_keeps_compact_mixer_assignments(self):
        self.assertEqual(
            _expression_assignments(
                {
                    "mixer": {
                        "type": "Mixer",
                        "schema_version": "2.0",
                        "data": [[100, 100, 100, 100, 100, 100], 0],
                        "metadata": {
                            "expression_assignments": {"bus-b-gain": 2}
                        },
                    }
                }
            ),
            {"mixer": {"bus-b-gain": 2}},
        )

    def test_virtual_pedal_storage_keeps_parameter_assignments(self):
        pedal = VirtualPedal.from_dict(
            {
                "id": "delay",
                "instance_id": "delay-1",
                "name": "Delay",
                "type": "delay",
                "metadata": {
                    "expression_assignments": {"feedback": 1, "mix": 2}
                },
            }
        )

        self.assertEqual(
            pedal.to_dict()["metadata"]["expression_assignments"],
            {"feedback": 1, "mix": 2},
        )

    def test_active_bindings_follow_expression_events_outside_the_editor(self):
        pedal = SimpleNamespace(
            instance_id="delay-1",
            metadata={"expression_assignments": {"feedback": 1}},
            parameter_defs=[
                {
                    "key": "feedback",
                    "gtx_name": "delay.feedback",
                    "min": 0.0,
                    "max": 10.0,
                    "step": 0.5,
                }
            ],
        )
        config = _FakeConfig([pedal])
        context = SimpleNamespace(
            runtime_services_lock=threading.RLock(),
            runtime_virtual_configs={"primary": config},
            audio_session=_FakeAudioSession(),
        )
        subscribed = {}

        def subscribe(callback):
            subscribed["callback"] = callback
            return lambda: subscribed.update(unsubscribed=True)

        runtime = PresetExpressionAssignmentRuntime(context)
        try:
            with (
                mock.patch(
                    "backend.expression_assignments.subscribe_expression_events",
                    side_effect=subscribe,
                ),
                mock.patch(
                    "backend.expression_assignments.set_mixer_strip_level"
                ) as set_mixer_level,
            ):
                status = runtime.install({"bus-a-gain": 2})
                self.assertTrue(status["active"])
                self.assertEqual(status["virtualTargets"][0]["parameter"], "feedback")
                self.assertEqual(status["mixerTargets"][0]["strip_id"], "bus-a-gain")

                subscribed["callback"]({"pedal": 1, "value": 64, "sequence": 1})
                subscribed["callback"]({"pedal": 2, "value": 127, "sequence": 2})

                deadline = time.monotonic() + 1.0
                while (
                    (not config.parameter_updates or not set_mixer_level.called)
                    and time.monotonic() < deadline
                ):
                    time.sleep(0.01)

                self.assertEqual(config.parameter_updates, [("delay-1", "feedback", 5.0)])
                self.assertEqual(context.audio_session.staged[0][0], "primary")
                set_mixer_level.assert_called_once_with(
                    "bus-a-gain",
                    100,
                    virtual_config_getter=mock.ANY,
                    preview=True,
                )
        finally:
            runtime.shutdown_service()

    def test_one_port_drives_multiple_saved_parameters_across_both_stacks(self):
        def pedal(instance):
            return SimpleNamespace(
                instance_id=instance,
                metadata={"expression_assignments": {
                    "gain": {"pedal": 1, "minimum": 0.2, "maximum": 0.8},
                    "mix": {"pedal": 1, "inverted": True},
                    "tone": {"pedal": 2},
                }},
                parameter_defs=[{"key": key, "min": 0, "max": 1} for key in ("gain", "mix", "tone")],
            )
        configs = {name: _FakeConfig([pedal(name)]) for name in ("primary", "secondary")}
        context = SimpleNamespace(runtime_services_lock=threading.RLock(),
                                  runtime_virtual_configs=configs, audio_session=_FakeAudioSession())
        runtime = PresetExpressionAssignmentRuntime(context)
        try:
            with mock.patch("backend.expression_assignments.subscribe_expression_events", return_value=lambda: None):
                runtime.install()
                runtime._handle_event({"pedal": 1, "value": 127, "sequence": 1})
                deadline = time.monotonic() + 1
                while any(len(c.parameter_updates) < 2 for c in configs.values()) and time.monotonic() < deadline:
                    time.sleep(0.01)
                for name, config in configs.items():
                    self.assertCountEqual(config.parameter_updates, [(name, "gain", 0.8), (name, "mix", 0.0)])
                runtime._handle_event({"pedal": 2, "value": 127, "sequence": 2})
                deadline = time.monotonic() + 1
                while any(len(c.parameter_updates) < 3 for c in configs.values()) and time.monotonic() < deadline:
                    time.sleep(0.01)
                for name, config in configs.items():
                    self.assertIn((name, "tone", 1.0), config.parameter_updates)
        finally:
            runtime.shutdown_service()

    def test_parameter_assignments_apply_saved_bounds_and_inverted_direction(self):
        pedal = SimpleNamespace(
            instance_id="delay-1",
            metadata={
                "expression_assignments": {
                    "feedback": {
                        "pedal": "EXP1",
                        "minimum": 2,
                        "maximum": 8,
                        "inverted": True,
                    }
                }
            },
            parameter_defs=[
                {
                    "key": "feedback",
                    "gtx_name": "delay.feedback",
                    "min": 0.0,
                    "max": 10.0,
                    "step": 0.5,
                }
            ],
        )
        config = _FakeConfig([pedal])
        context = SimpleNamespace(
            runtime_services_lock=threading.RLock(),
            runtime_virtual_configs={"primary": config},
            audio_session=_FakeAudioSession(),
        )
        subscribed = {}

        def subscribe(callback):
            subscribed["callback"] = callback
            return lambda: None

        runtime = PresetExpressionAssignmentRuntime(context)
        try:
            with mock.patch(
                "backend.expression_assignments.subscribe_expression_events",
                side_effect=subscribe,
            ):
                status = runtime.install()
                self.assertEqual(
                    status["virtualTargets"][0],
                    {
                        "pedal": 1,
                        "stack_id": "primary",
                        "instance_id": "delay-1",
                        "parameter": "feedback",
                        "minimum": 2.0,
                        "maximum": 8.0,
                        "step": 0.5,
                        "inverted": True,
                    },
                )

                subscribed["callback"]({"pedal": 1, "value": 127, "sequence": 1})
                deadline = time.monotonic() + 1.0
                while not config.parameter_updates and time.monotonic() < deadline:
                    time.sleep(0.01)

                self.assertEqual(config.parameter_updates, [("delay-1", "feedback", 2.0)])
        finally:
            runtime.shutdown_service()

    def test_editor_updates_keep_structured_parameter_assignments(self):
        pedal = SimpleNamespace(
            instance_id="delay-1",
            metadata={},
            parameter_defs=[
                {"key": "feedback", "min": 0.0, "max": 10.0, "step": 0.5}
            ],
        )
        config = _FakeConfig([pedal])
        context = SimpleNamespace(
            runtime_services_lock=threading.RLock(),
            runtime_virtual_configs={"primary": config},
            audio_session=_FakeAudioSession(),
        )
        runtime = PresetExpressionAssignmentRuntime(context)
        try:
            with mock.patch(
                "backend.expression_assignments.subscribe_expression_events",
                return_value=lambda: None,
            ):
                status = runtime.update_virtual_assignments(
                    {
                        "primary": [
                            {
                                "instance_id": "delay-1",
                                "metadata": {
                                    "expression_assignments": {
                                        "feedback": {
                                            "pedal": 2,
                                            "minimum": 3,
                                            "maximum": 7,
                                            "inverted": True,
                                        }
                                    }
                                },
                            }
                        ]
                    }
                )

            self.assertEqual(
                pedal.metadata["expression_assignments"]["feedback"],
                {"pedal": 2, "minimum": 3.0, "maximum": 7.0, "inverted": True},
            )
            self.assertEqual(status["virtualTargets"][0]["minimum"], 3.0)
            self.assertEqual(status["virtualTargets"][0]["maximum"], 7.0)
            self.assertTrue(status["virtualTargets"][0]["inverted"])

            binding = {**pedal.metadata["expression_assignments"]["feedback"], "bypassed": True}
            status = runtime.update_virtual_assignments({"primary": [{
                "instance_id": "delay-1", "metadata": {"expression_assignments": {"feedback": binding}},
            }]})
            self.assertEqual(status["virtualTargets"], [])
            self.assertEqual(pedal.metadata["expression_assignments"]["feedback"], binding)
        finally:
            runtime.shutdown_service()

    def test_midi_clock_drives_only_bpm_parameters_at_the_saved_subdivision(self):
        pedal = SimpleNamespace(
            instance_id="delay-1",
            metadata={
                "expression_assignments": {
                    "bpm": {"source": "clock", "subdivision": 2},
                    "feedback": {"source": "clock", "subdivision": 2},
                }
            },
            parameter_defs=[
                {
                    "key": "bpm",
                    "display_name": "BPM",
                    "pot_type": "Tap Pot",
                    "min": 24.0,
                    "max": 360.0,
                    "step": 1.0,
                },
                {
                    "key": "feedback",
                    "display_name": "Feedback",
                    "pot_type": "Pot",
                    "min": 0.0,
                    "max": 100.0,
                    "step": 1.0,
                },
            ],
        )
        config = _FakeConfig([pedal])
        context = SimpleNamespace(
            runtime_services_lock=threading.RLock(),
            runtime_virtual_configs={"primary": config},
            audio_session=_FakeAudioSession(),
        )
        subscribed = {}

        def subscribe(callback):
            subscribed["callback"] = callback
            return lambda: None

        runtime = PresetExpressionAssignmentRuntime(context)
        try:
            with mock.patch(
                "backend.expression_assignments.subscribe_midi_events",
                side_effect=subscribe,
            ):
                status = runtime.install()

            self.assertEqual(status["virtualTargets"], [])
            self.assertEqual(
                status["clockTargets"],
                [
                    {
                        "stack_id": "primary",
                        "instance_id": "delay-1",
                        "parameter": "bpm",
                        "minimum": 24.0,
                        "maximum": 360.0,
                        "step": 1.0,
                        "subdivision": 2,
                    }
                ],
            )

            # At 120 BPM, one MIDI clock tick arrives every 1/48 second.
            for sequence in range(1, 25):
                subscribed["callback"](
                    {
                        "status": 0xF8,
                        "timestamp": 10.0 + ((sequence - 1) / 48.0),
                        "sequence": sequence,
                    }
                )

            deadline = time.monotonic() + 1.0
            while not config.parameter_updates and time.monotonic() < deadline:
                time.sleep(0.01)

            self.assertTrue(config.parameter_updates)
            self.assertTrue(
                all(parameter == "bpm" for _, parameter, _ in config.parameter_updates)
            )
            self.assertEqual(config.parameter_updates[-1], ("delay-1", "bpm", 240.0))
        finally:
            runtime.shutdown_service()


if __name__ == "__main__":
    unittest.main()
