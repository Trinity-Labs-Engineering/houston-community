import unittest

from models.objects.base.lib.virtual_pedal import VirtualPedal
from models.objects.base.lib.pytarix.models._board_engine import Pedalboard


class FaustEffectLibraryTests(unittest.TestCase):
    def test_new_effects_resolve_save_and_restore_every_control(self):
        board = Pedalboard()
        catalog = board.get_virtual_pedal_library()
        for name, prefix, category in (
            ("Spring Reverb", "spring_reverb", "reverb"),
            ("Dattorro Plate", "plate_reverb", "reverb"),
            ("Zita Hall", "hall_reverb", "reverb"),
            ("JP Ambient", "ambient_reverb", "reverb"),
            ("Phase 90", "phase90", "mod"),
            ("Klon Centaur", "klon_centaur", "drive"),
            ("Studio Compressor", "studio_compressor", "comp"),
            ("FET 76", "fet_compressor", "comp"),
            ("Opto Leveler", "opto_compressor", "comp"),
        ):
            with self.subTest(name=name):
                matches = [pedal for pedal in catalog if pedal["name"] == name]
                self.assertEqual(len(matches), 1)
                pedal = matches[0]
                self.assertEqual(pedal["type"], category)
                self.assertEqual(pedal["metadata"]["runtime_gtx_prefix"], prefix)
                for definition in pedal["parameter_defs"]:
                    self.assertEqual(definition["gtx_name"], f"{prefix}.{definition['key']}")
                    self.assertGreaterEqual(pedal["parameters"][definition["key"]], definition["min"])
                    self.assertLessEqual(pedal["parameters"][definition["key"]], definition["max"])
                instance = board._resolve_runtime_pedal(VirtualPedal.from_dict(pedal), 0)
                for definition in pedal["parameter_defs"]:
                    self.assertEqual(instance.set_parameter(definition["key"], definition["max"]), definition["max"])
                restored = board._resolve_runtime_pedal(VirtualPedal.from_dict(instance.to_storage_dict()), 0)
                self.assertEqual(restored.parameters, instance.parameters)
                self.assertEqual(restored.metadata["runtime_gtx_prefix"], prefix)

        # Appending audition candidates must preserve saved legacy identities.
        self.assertEqual(next(p for p in catalog if p["name"] == "Freeverb")["id"], "reverb-freeverb")
        self.assertEqual(next(p for p in catalog if p["name"] == "Compressor")["id"], "comp-compressor")


if __name__ == "__main__":
    unittest.main()
