"""Compressor scene switches use the existing one-transaction resident path."""
from copy import deepcopy
from threading import RLock
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from backend.audio_session import build_resident_virtual_stack
from backend.rpc import _method_runtime_expression_assignments_set, _preset_expression_runtime
from models.objects.base.lib.pytarix.models._board_engine import Pedalboard
from models.objects.base.lib.virtual_config import VirtualConfig
from tests.test_audio_session import FakeSocket


class CompressorModelTests(unittest.TestCase):
    def test_held_exp1_sends_each_threshold_inversion_to_resident_studio_compressor(self):
        studio = next(p for p in Pedalboard().get_virtual_pedal_library() if p["name"] == "Studio Compressor")
        studio["instance_id"] = "saved-studio"
        socket = FakeSocket("primary", [])
        config = VirtualConfig.from_list([], enable_runtime=True, sock=socket)
        config.sync(build_resident_virtual_stack([studio], [[{**studio, "instance_id": "resident-studio"}]]))
        context = SimpleNamespace(runtime_services_lock=RLock(), runtime_services={},
                                  runtime_virtual_configs={"primary": config})
        runtime = _preset_expression_runtime(context)
        self.addCleanup(runtime.shutdown_service)
        held = {"pedal": 1, "value": 48, "sequence": 1}
        with (
            patch("backend.expression_assignments.latest_expression_events", return_value=[held]),
            patch("backend.expression_assignments.subscribe_expression_events", return_value=lambda: None),
        ):
            for inverted in (False, True, False, True, False):
                with self.subTest(inverted=inverted):
                    socket.events.clear()
                    entry = {"instance_id": "saved-studio", "metadata": {"expression_assignments": {
                        "threshold": {"pedal": 1, "inverted": inverted},
                    }}}
                    _method_runtime_expression_assignments_set(context, {"virtualStacks": {"primary": [entry]}})
                    self.assertTrue(runtime._dispatcher("guitarix-primary").wait_idle())
                    values = [args[1] for kind, lane, op, args in socket.events
                              if (kind, lane, op) == ("notify", "primary", "set")
                              and args[0] == "studio_compressor.threshold"]
                    self.assertEqual(len(values), 1)
                    self.assertAlmostEqual(values[0], -22.7 if inverted else -37.3)

    def test_model_and_owner_changes_need_one_scene_batch(self):
        catalog = Pedalboard().get_virtual_pedal_library()
        scenes = []
        for name in ("Compressor", "Expander", "Studio Compressor", "FET 76", "Opto Leveler"):
            source = next(p for p in catalog if p["name"] == name)
            for owner in ("a", "b"):
                pedal = deepcopy(source)
                pedal["instance_id"] = f"{pedal['id']}-{owner}"
                if owner == "b":
                    pedal["parameters"]["ratio"] = 2 if name == "FET 76" else 4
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
                # Same-model new owner, different model, bypass, and re-entry.
                for scene in [*scenes[1:], [], *reversed(scenes)]:
                    socket.events.clear()
                    sync(scene)
                    requests = [e for e in socket.events if e[0] == "request"]
                    self.assertEqual([e[2] for e in requests],
                        ["set_scene_muted" if muted else "set_scene"])
                    values = dict(zip(requests[0][3][::2], requests[0][3][1::2]))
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
