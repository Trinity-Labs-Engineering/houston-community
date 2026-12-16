"""Remote control must address a live pedal and its current committed value."""
from threading import RLock
from unittest import TestCase
from unittest.mock import Mock

from backend.shuttle import active_rack, apply_parameter


class ShuttleTests(TestCase):
    def setUp(self):
        self.config = Mock()
        self.config._runtime_lock = RLock()
        self.config.to_logical_list.return_value = [
            {"id": "drive", "name": "Drive", "instance_id": "live-2", "parameters": {"gain": 0.4}}]

    def test_only_active_controls_can_be_changed(self):
        for instance, key, expected in (("old", "gain", .4), ("live-2", "gain", .2), ("live-2", "other", .4)):
            with self.assertRaises(ValueError):
                apply_parameter(self.config, instance, key, .5, expected)
        self.config.set_parameter.assert_not_called()
        apply_parameter(self.config, "live-2", "gain", .5, .4, preview=True)
        self.config.preview_parameter.assert_called_once_with("live-2", "gain", .5)

    def test_reading_an_empty_loop_never_constructs_a_runtime(self):
        context = Mock(runtime_services_lock=RLock(), runtime_virtual_configs={"secondary": self.config})
        pedals = active_rack(context, {})["rack"]
        self.assertEqual([(p["stackId"], p["instanceId"]) for p in pedals], [("secondary", "live-2")])
