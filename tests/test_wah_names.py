import unittest

from models.objects.base.lib.pytarix.models._board_engine import Pedalboard
from models.objects.base.lib.virtual_pedal import VirtualPedal


class WahNameTests(unittest.TestCase):
    def test_catalog_and_saved_wah_round_trip(self):
        board = Pedalboard()
        catalog = {p["id"]: p for p in board.get_virtual_pedal_library()}
        for old, new, ui_id, source, prefix in [
            ("Crybaby", "Tear Child", "wah2", "wah-crybaby", "crybaby"),
            ("Roland Wah", "Wau", "wah3", "wah-roland-wah", "rolandwah"),
        ]:
            self.assertEqual(catalog[source]["name"], new)
            expression = {"wah": {"pedal": 2, "minimum": 0.2, "maximum": 0.8}}
            for identity, expected in [
                ({"name": old}, new),
                ({"type": "virtual", "name": old}, new),
                ({"id": ui_id, "name": old}, new),
                ({"id": source}, new),
                ({"metadata": {"source_id": source}}, new),
                ({"id": ui_id, "name": "My Sweep"}, "My Sweep"),
                ({"id": source, "name": "My Sweep"}, "My Sweep"),
            ]:
                with self.subTest(identity=identity):
                    raw = {**identity, "instance_id": "wah-on-board", "enabled": False,
                           "parameters": {"wah": 0.65},
                           "metadata": {**identity.get("metadata", {}), "expression_assignments": expression}}
                    for _ in range(2):
                        pedal = Pedalboard().add(raw)
                        self.assertEqual(pedal.name, expected)
                        self.assertEqual(pedal.type, "wah")
                        self.assertEqual(pedal.metadata["source_id"], source)
                        self.assertEqual(pedal.metadata["runtime_gtx_prefix"], prefix)
                        self.assertEqual(pedal.parameters["wah"], 0.65)
                        self.assertEqual(pedal.metadata["expression_assignments"], expression)
                        self.assertEqual(pedal.instance_id, "wah-on-board")
                        self.assertFalse(pedal.enabled)
                        raw = pedal.to_storage_dict()

    def test_capture_can_keep_a_legacy_wah_name(self):
        pedal = VirtualPedal.from_dict({"id": "neural-nam", "name": "Crybaby"})
        self.assertEqual(pedal.name, "Crybaby")
        self.assertEqual(pedal.metadata["source_id"], "neural-nam")
