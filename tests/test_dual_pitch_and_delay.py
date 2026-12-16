import unittest
from models.objects.base.lib.virtual_pedal import VirtualPedal
from models.objects.base.lib.pytarix.models._board_engine import Pedalboard


class DualPitchAndDelayTests(unittest.TestCase):
    def setUp(self):
        self.board = Pedalboard()

    def test_digital_delay_defaults_leave_an_audible_feedback_band(self):
        pedal = next(p for p in self.board.get_virtual_pedal_library() if p["name"] == "Digital Delay")
        self.assertEqual(pedal["parameters"]["highpass"], 120)
        self.assertEqual(pedal["parameters"]["lowpass"], 12000)
        self.assertEqual(pedal["parameters"]["bpm"], 120)

    def test_saved_midpoint_pair_is_repaired_once_but_custom_filters_survive(self):
        for high, low, expected in [(10010, 10010, (120, 12000)), (100, 5000, (100, 5000)), (10010, 15000, (10010, 15000))]:
            pedal = self.board._resolve_runtime_pedal(VirtualPedal.from_dict({
                "name": "Digital Delay", "parameters": {"highpass": high, "lowpass": low},
            }), 0)
            self.assertEqual((pedal.parameters["highpass"], pedal.parameters["lowpass"]), expected)
            restored = self.board._resolve_runtime_pedal(VirtualPedal.from_dict(pedal.to_storage_dict()), 0)
            self.assertEqual(restored.parameters, pedal.parameters)

    def test_dual_pitch_has_independent_controls_and_instrument_mode(self):
        catalog = self.board.get_virtual_pedal_library()
        self.assertTrue(any(p["name"] == "Pitch Shift" for p in catalog))
        pedal = next(p for p in catalog if p["name"] == "Dual Pitch")
        self.assertEqual(pedal["metadata"]["runtime_gtx_prefix"], "dual_pitch")
        definitions = pedal["parameter_defs"]
        self.assertEqual([d["key"] for d in definitions], ["voice1", "voice2", "level1", "level2", "dry", "bass_mode"])
        self.assertEqual([d["gtx_name"] for d in definitions], ["dual_pitch." + key for key in ("voice1", "voice2", "level1", "level2", "dry", "bass_mode")])
        self.assertEqual([(d["min"], d["max"]) for d in definitions], [(-12, 12), (-12, 12), (0, 100), (0, 100), (0, 100), (0, 1)])
        instance = self.board._resolve_runtime_pedal(VirtualPedal.from_dict(pedal), 0)
        self.assertEqual(instance.set_parameter("voice1", -7), -7)
        self.assertEqual(instance.set_parameter("voice2", 5), 5)
        self.assertEqual(instance.set_parameter("level1", 0), 0)
        self.assertEqual(instance.set_parameter("level2", 100), 100)
        self.assertEqual(instance.set_parameter("dry", 0), 0)
        restored = self.board._resolve_runtime_pedal(VirtualPedal.from_dict(instance.to_storage_dict()), 0)
        self.assertEqual(restored.parameters, instance.parameters)

    def test_pitch_effects_have_their_own_library_category(self):
        catalog = self.board.get_virtual_pedal_library()
        pitch_effects = [p["name"] for p in catalog if p["type"] == "pitch"]
        self.assertEqual(pitch_effects, [
            "Pitch Shift",
            "Dual Pitch",
            "Harmoniser",
            "Dual Harmoniser",
            "Virtual Capo",
        ])

    def test_dual_pitch_frontend_keys_survive_a_stack_sync_and_legacy_key_migration(self):
        expected = {"voice1": -5, "voice2": 7, "level1": 61, "level2": 42, "dry": 13}
        synced = self.board.sync([
            {"name": "Dual Pitch", "instance_id": "dual-1", "parameters": expected},
            {
                "id": "neural-nam",
                "name": "Big Muff Pi",
                "type": "neural",
                "instance_id": "nam-new",
                "parameters": {"input": 0, "output": 0},
                "metadata": {"source_id": "neural-nam", "nam_path": "/models/Big Muff Pi.nam"},
            },
        ])
        dual_pitch = next(pedal for pedal in synced if pedal["name"] == "Dual Pitch")
        self.assertEqual(dual_pitch["parameters"], {**expected, "bass_mode": 0})

        legacy = self.board._resolve_runtime_pedal(VirtualPedal.from_dict({
            "name": "Dual Pitch",
            "instance_id": "dual-legacy",
            "parameters": {
                "voice_1": -3,
                "voice_2": 4,
                "v1_level": 64,
                "v2_level": 37,
                "dry": 9,
            },
        }), 0)
        self.assertEqual(legacy.parameters, {
            "voice1": -3,
            "voice2": 4,
            "level1": 64,
            "level2": 37,
            "dry": 9,
            "bass_mode": 0,
        })


if __name__ == '__main__':
    unittest.main()
