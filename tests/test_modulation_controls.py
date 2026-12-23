"""Modulation scene switches retain the established resident/reset protocol."""
from copy import deepcopy
import unittest

from backend.audio_session import build_resident_virtual_stack
from models.objects.base.lib.pytarix.models._board_engine import Pedalboard
from tests.test_audio_session import FakeSocket
from models.objects.base.lib.virtual_pedal import VirtualPedal
from backend.expression_assignments import _ClockTarget, _clock_parameter_value, _parameter_assignment


class ModulationSceneTests(unittest.TestCase):
    def test_expanded_old_preset_keeps_values_and_assignments_with_new_limits(self):
        pedal = VirtualPedal.from_dict({
            "id": "mod-mono-flanger-plus", "name": "My flanger", "parameters": {"bpm": 24, "wet": 42},
            "parameter_defs": [
                {"key": "bpm", "gtx_name": "flanger_mono_gx.bpm", "min": 24, "max": 360},
                {"key": "wet", "gtx_name": "flanger_mono_gx.wet", "min": 0, "max": 100}],
            "metadata": {"expression_assignments": {"bpm": {"pedal": 1, "minimum": 24, "maximum": 96}}},
        })
        self.assertEqual(pedal.parameters, {"bpm": 24, "wet": 42})
        self.assertEqual(pedal.parameter_defs[0]["min"], 3)
        self.assertEqual(pedal.metadata["expression_assignments"]["bpm"]["minimum"], 24)
        pedal.parameters["bpm"] = 6
        restored = Pedalboard()._resolve_runtime_pedal(VirtualPedal.from_dict(pedal.to_storage_dict()), 0)
        self.assertEqual(restored.parameters["bpm"], 6)
        self.assertEqual(next(d for d in restored.parameter_defs if d["key"] == "bpm")["step"], .1)
        self.assertEqual(restored.parameters["wet"], 42)

    def test_slow_clock_assignments_survive_normalisation_and_use_native_bpm(self):
        for subdivision, bpm in [(.0625, 7.5), (.125, 15), (.25, 30), (.5, 60), (1, 120)]:
            assignment = _parameter_assignment({"source": "clock", "subdivision": subdivision})
            self.assertEqual(assignment.subdivision, subdivision)
            target = _ClockTarget("primary", "flanger", "bpm", 3, 360, .1, assignment.subdivision)
            self.assertEqual(_clock_parameter_value(target, 120), bpm)

    def test_harmonic_tremolo_is_available_with_native_controls(self):
        pedal = next(p for p in Pedalboard().get_virtual_pedal_library() if p["name"] == "Harmonic Tremolo")
        self.assertEqual(pedal["metadata"]["runtime_gtx_prefix"], "harmonic_tremolo")
        self.assertEqual(pedal["parameters"], {"depth": .75, "bpm": 240, "crossover": 700, "wet_dry": 100, "level": 0})

    def test_model_and_owner_changes_use_existing_scene_protocol(self):
        catalog = Pedalboard().get_virtual_pedal_library()
        scenes = []
        for name in ("Mono Chorus", "Mono Flanger", "Mono Flanger Plus", "Mono Phaser", "Tremolo", "Harmonic Tremolo", "Phase 90", "Mono Univibe", "Rotary", "Ring Modulator"):
            source = next(p for p in catalog if p["name"] == name)
            for owner in ("a", "b"):
                pedal = deepcopy(source)
                pedal["instance_id"] = f"{pedal['id']}-{owner}"
                if owner == "b":
                    definition = pedal["parameter_defs"][0]
                    pedal["parameters"][definition["key"]] = definition["min"]
                scenes.append([pedal])
        for muted in (False, True):
            with self.subTest(muted=muted):
                socket = FakeSocket("primary", [])
                board = Pedalboard(enable_runtime=True, sock=socket)
                def sync(scene):
                    return board.sync(build_resident_virtual_stack(scene, scenes),
                        retain_bypassed_plugins=True, externally_muted=muted)
                sync(scenes[0])
                state = {}
                for event in socket.events:
                    if event[0] == "request" and event[2] in ("set_scene", "set_scene_muted"):
                        state.update(zip(event[3][::2], event[3][1::2]))
                previous_scene = scenes[0]
                # Same-model new owner, different model, bypass, and re-entry.
                for scene in [*scenes[1:], [], *reversed(scenes)]:
                    socket.events.clear()
                    sync(scene)
                    requests = [e for e in socket.events if e[0] == "request"]
                    # Stateful modulation has the existing off/on barrier on
                    # owner changes so old delay/filter history cannot leak.
                    owner_change = (scene and previous_scene and scene[0]["id"] == previous_scene[0]["id"]
                                    and scene[0]["instance_id"] != previous_scene[0]["instance_id"])
                    self.assertEqual([e[2] for e in requests],
                        ["set_scene_muted" if muted else "set_scene"] * (2 if owner_change else 1))
                    previous_scene = scene
                    values = dict(zip(requests[-1][3][::2], requests[-1][3][1::2]))
                    state.update(values)
                    self.assertFalse(any(key.endswith(".scene_resident") and value == 0
                        for key, value in values.items()))
                    if scene:
                        prefix = scene[0]["metadata"]["runtime_gtx_prefix"]
                        self.assertEqual(state[f"{prefix}.on_off"], 1)
                    # No JACK routing, process restart, resource loading or
                    # non-scene notifications on the prepared switching path.
                    self.assertFalse(any(e[0] == "notify" for e in socket.events))


if __name__ == "__main__":
    unittest.main()
