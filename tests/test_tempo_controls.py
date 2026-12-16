import unittest

from backend.expression_assignments import _ClockTarget, _clock_parameter_value
from models.objects.base.lib.virtual_pedal import VirtualPedal
from models.objects.base.lib.pytarix.models._board_engine import Pedalboard


class TempoControlTests(unittest.TestCase):
    def test_live_clock_falls_back_to_a_supported_subdivision(self):
        target = _ClockTarget("primary", "delay-1", "bpm", 24, 360, 1, 4)
        for bpm, expected in [(90, 360), (120, 360), (180, 360), (200, 200), (361, None), (90, 360)]:
            self.assertEqual(_clock_parameter_value(target, bpm), expected)

    def test_millisecond_presets_migrate_once_with_expression_range(self):
        pedal = VirtualPedal.from_dict({
            "name": "Duck Delay", "parameters": {"time": 500},
            "parameter_defs": [{"key": "time", "gtx_name": "duckDelay.time", "min": 1, "max": 2000}],
            "metadata": {"expression_assignments": {"time": {"pedal": 1, "minimum": 250, "maximum": 1000}}},
        })
        self.assertEqual(pedal.parameters["bpm"], 120)
        self.assertEqual(pedal.parameter_defs[0]["gtx_name"], "duckDelay.bpm")
        self.assertEqual(pedal.metadata["expression_assignments"]["bpm"], {
            "pedal": 1, "minimum": 60, "maximum": 240, "inverted": True,
        })
        restored = Pedalboard()._resolve_runtime_pedal(VirtualPedal.from_dict(pedal.to_legacy_dict()), 0)
        self.assertEqual(restored.parameters["bpm"], pedal.parameters["bpm"])
        self.assertEqual(next(d for d in restored.parameter_defs if d["key"] == "bpm")["gtx_name"], "duckDelay.bpm")

    def test_compact_preset_without_definitions_migrates_from_catalog(self):
        board = Pedalboard()
        for name, key, value, new_key, expected in [
            ("Duck Delay", "time", 500, "bpm", 120),
            ("Mono Chorus", "freq", 2, "bpm", 120),
            ("Mono Phaser", "level", 0, "depth", 0.5),
        ]:
            pedal = board._resolve_runtime_pedal(VirtualPedal.from_dict({"name": name, "parameters": {key: value}}), 0)
            self.assertEqual(pedal.parameters[new_key], expected)
            self.assertNotIn(key, pedal.parameters)
            again = board._resolve_runtime_pedal(VirtualPedal.from_dict(pedal.to_storage_dict()), 0)
            self.assertEqual(again.parameters[new_key], expected)

    def test_frequency_and_depth_migration(self):
        for old_id, value, expected in [("chorus_mono.freq", 2, 120), ("tremolo.freq", 10, 360),
                                         ("flanger_mono.level", 0, 0.5), ("phaser_mono.level", 10, 0.5)]:
            pedal = VirtualPedal.from_dict({
                "parameters": {"control": value},
                "parameter_defs": [{"key": "control", "gtx_name": old_id, "min": -20, "max": 50}],
            })
            self.assertEqual(pedal.parameters["depth" if old_id.endswith("level") else "bpm"], expected)


if __name__ == '__main__':
    unittest.main()
