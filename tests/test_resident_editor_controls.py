"""Editor controls must address a preset after it joins a resident song pool."""

import unittest
from unittest import mock

from backend.audio_session import build_resident_virtual_stack
from models.objects.base.lib.virtual_config import VirtualConfig


class ResidentEditorControlsTests(unittest.TestCase):
    def setUp(self):
        self.nam = {"id": "neural-nam", "type": "neural", "instance_id": "saved-nam",
                    "parameters": {"input": 5.7, "output": 9.3}}
        self.amp = {"id": "amp-virtual-amp", "type": "amp", "instance_id": "saved-amp"}
        self.pool = [[{**self.nam, "instance_id": "pooled-nam"},
                      {**self.amp, "instance_id": "pooled-amp"}]]
        self.config = VirtualConfig()
        self.config.sync(build_resident_virtual_stack([self.nam, self.amp], self.pool))

    def test_saved_nam_ids_control_preview_committed_gains_and_bypass(self):
        self.assertEqual(self.config.preview_parameter("saved-nam", "input", -12), -12)
        # Preview does not replace the authoritative value until release.
        self.assertEqual(self.config.to_list()[0]["parameters"]["input"], 5.7)
        self.assertEqual(self.config.set_parameter("saved-nam", "input", -12), -12)
        self.assertEqual(self.config.set_parameter("saved-nam", "output", -6), -6)
        self.assertEqual(self.config.to_list()[0]["parameters"]["output"], -6)
        self.assertIs(self.config.set_enabled("saved-nam", False), False)
        self.assertIs(self.config.set_enabled("saved-nam", True), True)
        self.assertEqual(self.config.to_list()[0]["instance_id"], "pooled-nam")

    def test_saved_nam_model_selection_updates_the_resident_pedal_artwork(self):
        with mock.patch.object(self.config._board, "set_nam_file", return_value="/models/plumes.nam") as select:
            self.config.set_nam_file("saved-nam", "/models/plumes.nam", asset_source="t3k")
        select.assert_called_once_with("pooled-nam", "/models/plumes.nam")
        self.assertEqual(self.config.to_list()[0]["metadata"]["artwork_slug"], "tone3000")

    def test_saved_amp_id_does_not_create_another_amp_on_first_touch(self):
        original_amp = self.config.to_list()[1]
        self.assertTrue(self.config.ensure_amp_target("saved-amp"))
        self.assertEqual(len(self.config.to_list()), 2)
        self.assertEqual(self.config.to_list()[1], original_amp)
        self.assertIsNotNone(self.config.get_amp_stage_state("saved-amp"))
        self.assertIsNotNone(self.config.refresh_amp_stage_state("saved-amp"))
        self.assertIsNotNone(self.config.set_parameter("saved-amp", "mnam_gain_a", -7.5))
        stage = self.config.set_amp_stage("saved-amp", "nam", {"enabled": False})
        self.assertFalse(stage["nam"]["enabled"])

    def test_previous_scene_id_cannot_control_a_new_scene_or_inactive_pool_entry(self):
        other = {**self.nam, "instance_id": "next-nam"}
        self.config.sync(build_resident_virtual_stack([other, self.amp], self.pool))
        self.assertIsNone(self.config.set_parameter("saved-nam", "input", -24))
        self.assertEqual(self.config.set_parameter("next-nam", "input", -24), -24)
        self.config.sync(build_resident_virtual_stack([self.amp], self.pool))
        self.assertIsNone(self.config.set_parameter("saved-nam", "input", -30))
