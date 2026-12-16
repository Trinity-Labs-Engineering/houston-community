import unittest

from models.objects.base.lib.virtual_pedal import VirtualPedal
from models.objects.base.lib.pytarix.models._board_engine import Pedalboard


class CuratedGuitarixLibraryTests(unittest.TestCase):
    def test_curated_candidates_are_categorised_and_fixed_variants_are_hidden(self):
        board = Pedalboard()
        catalog = board.get_virtual_pedal_library()
        by_name = {pedal["name"]: pedal for pedal in catalog}

        expected = {
            "Bias Fuzz": "fuzz",
            "Fuzz Machine": "fuzz",
            "Mouse Drive": "drive",
            "Yen Drive": "drive",
            "Flapjack": "drive",
            "OCD Drive": "drive",
            **{f"Muff Laboratory — {stage} Stage{'s' if stage != 1 else ''}": "fuzz" for stage in range(1, 5)},
            "Harmonic Percolator — Stock": "fuzz",
            "Harmonic Percolator — Alternate": "fuzz",
        }
        self.assertEqual({name: by_name[name]["type"] for name in expected}, expected)
        self.assertFalse(any(pedal["type"] == "audition" for pedal in catalog))

        for name in expected:
            with self.subTest(effect=name):
                pedal = by_name[name]
                instance = board._resolve_runtime_pedal(VirtualPedal.from_dict(pedal), 0)
                restored = board._resolve_runtime_pedal(VirtualPedal.from_dict(instance.to_storage_dict()), 0)
                self.assertEqual(restored.parameters, instance.parameters)
                self.assertEqual(restored.type, expected[name])

        for stage in range(1, 5):
            pedal = by_name[f"Muff Laboratory — {stage} Stage{'s' if stage != 1 else ''}"]
            definition = next(item for item in pedal["parameter_defs"] if item["key"] == "stages")
            self.assertTrue(definition["hidden"])
            self.assertEqual(pedal["parameters"]["stages"], stage)

        for name, version in (("Harmonic Percolator — Stock", 0), ("Harmonic Percolator — Alternate", 1)):
            pedal = by_name[name]
            definition = next(item for item in pedal["parameter_defs"] if item["key"] == "version")
            self.assertFalse(definition.get("hidden", False))
            self.assertEqual(definition["label"], "Mode")
            self.assertEqual(pedal["parameters"]["version"], version)

    def test_rejected_and_retired_effects_are_absent(self):
        names = {pedal["name"] for pedal in Pedalboard().get_virtual_pedal_library()}
        for name in (
            "Tone Machine",
            "Super-Fuzz",
            "Tone King",
            "CST-BT1",
            "Distortion MK2",
            "Thick Distortion",
            "Cover-D",
            "Baxandall",
        ):
            self.assertNotIn(name, names)


if __name__ == '__main__':
    unittest.main()
