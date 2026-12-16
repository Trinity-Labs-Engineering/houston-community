"""Delay time presentation keeps native preset, clock and scene semantics."""
from copy import deepcopy
import unittest

from backend.audio_session import build_resident_virtual_stack
from backend.expression_assignments import _ClockTarget, _clock_parameter_value, _is_clock_parameter
from models.objects.base.lib.pytarix.models._board_engine import Pedalboard
from models.objects.base.lib.virtual_pedal import VirtualPedal
from tests.test_audio_session import FakeSocket


NAMES = ("Delay", "Digital Delay", "Duck Delay", "Echo", "Reverse Delay")


class DelayControlTests(unittest.TestCase):
    def test_native_and_legacy_presets_keep_their_time_and_expression_bounds(self):
        board = Pedalboard()
        catalog = board.get_virtual_pedal_library()
        for name in NAMES:
            with self.subTest(name=name):
                source = deepcopy(next(p for p in catalog if p["name"] == name))
                definition = next(d for d in source["parameter_defs"] if d["key"] == "bpm")
                self.assertEqual((definition["min"], definition["max"], definition["default_value"]), (24, 6000, 120))
                source["parameters"]["bpm"] = 180
                definition.update(max=360, label="BPM", display_name="BPM", pot_type="Tap Pot")
                assignment = {"pedal": 1, "minimum": 60, "maximum": 240, "inverted": True}
                source["metadata"]["expression_assignments"] = {"bpm": assignment}
                pedal = VirtualPedal.from_dict(source)
                definition = next(d for d in pedal.parameter_defs if d["key"] == "bpm")
                self.assertEqual(pedal.parameters["bpm"], 180)
                self.assertEqual((definition["label"], definition["max"], definition["pot_type"]), ("Time (ms)", 6000, "Pot"))
                self.assertTrue(_is_clock_parameter({**definition, "key": "custom_time"}))
                for bpm in (24, 750, 6000):
                    pedal.parameters["bpm"] = bpm
                    restored = board._resolve_runtime_pedal(VirtualPedal.from_dict(pedal.to_storage_dict()), 0)
                    self.assertEqual(restored.parameters["bpm"], bpm)
                    self.assertEqual(restored.metadata["expression_assignments"]["bpm"], assignment)
        for name in ("Duck Delay", "Reverse Delay"):
            restored = board._resolve_runtime_pedal(VirtualPedal.from_dict({"name": name, "parameters": {"time": 80}}), 0)
            self.assertEqual(restored.parameters["bpm"], 750)

    def test_clock_supports_short_subdivisions_with_effect_specific_limits(self):
        target = _ClockTarget("primary", "delay", "bpm", 24, 6000, .1, 8)
        self.assertEqual(_clock_parameter_value(target, 120), 960)  # 62.5 ms
        self.assertEqual(_clock_parameter_value(target, 750), 6000)  # 10 ms
        self.assertIsNone(_clock_parameter_value(target, float("nan")))
        self.assertIsNone(_clock_parameter_value(target, 6001))
        modulation = _ClockTarget("primary", "mod", "bpm", 3, 360, .1, 8)
        self.assertEqual(_clock_parameter_value(modulation, 120), 360)
        self.assertIsNone(_clock_parameter_value(modulation, 750))

    def test_short_delay_scenes_keep_existing_resident_and_reset_protocol(self):
        catalog = Pedalboard().get_virtual_pedal_library()
        scenes = []
        for name in NAMES:
            source = next(p for p in catalog if p["name"] == name)
            for owner, bpm in (("a", 6000), ("b", 750)):
                pedal = deepcopy(source)
                pedal["instance_id"] = f"{pedal['id']}-{owner}"
                pedal["parameters"]["bpm"] = bpm
                scenes.append([pedal])
        for muted in (False, True):
            with self.subTest(muted=muted):
                socket = FakeSocket("primary", [])
                board = Pedalboard(enable_runtime=True, sock=socket)

                def sync(scene):
                    board.sync(build_resident_virtual_stack(scene, scenes),
                        retain_bypassed_plugins=True, externally_muted=muted)

                sync(scenes[0])
                state = {}
                for event in socket.events:
                    if event[0] == "request" and event[2] in ("set_scene", "set_scene_muted"):
                        state.update(zip(event[3][::2], event[3][1::2]))
                previous = scenes[0]
                for scene in [*scenes[1:], [], *reversed(scenes)]:
                    socket.events.clear()
                    sync(scene)
                    requests = [e for e in socket.events if e[0] == "request"]
                    owner_change = (scene and previous and scene[0]["id"] == previous[0]["id"]
                        and scene[0]["instance_id"] != previous[0]["instance_id"])
                    self.assertEqual([e[2] for e in requests],
                        ["set_scene_muted" if muted else "set_scene"] * (2 if owner_change else 1))
                    previous = scene
                    values = dict(zip(requests[-1][3][::2], requests[-1][3][1::2]))
                    state.update(values)
                    self.assertFalse(any(key.endswith(".scene_resident") and value == 0 for key, value in values.items()))
                    if scene:
                        prefix = scene[0]["metadata"]["runtime_gtx_prefix"]
                        self.assertEqual(state[f"{prefix}.on_off"], 1)
                        self.assertEqual(state[f"{prefix}.bpm"], scene[0]["parameters"]["bpm"])
                    self.assertFalse(any(e[0] == "notify" for e in socket.events))


if __name__ == "__main__":
    unittest.main()
