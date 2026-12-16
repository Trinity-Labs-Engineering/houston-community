import unittest

from models.objects.base.lib.pytarix.models._board_engine import Pedalboard
from tests.test_control_plane_performance import _RecordingSocket


class LoopInputGateTests(unittest.TestCase):
    def test_compact_preset_and_live_controls(self):
        socket = _RecordingSocket()
        board = Pedalboard(enable_runtime=True, sock=socket)
        gate_id = "loop_input_gate"
        instance = "loop2-input-gate"
        self.assertNotIn(gate_id, {p["id"] for p in board.get_virtual_pedal_library()})
        board.sync([{"id": gate_id, "instance_id": instance,
                     "enabled": True, "parameters": {"threshold": 0.023}}])
        board.set_parameter(instance, "threshold", 0.2)
        board.set_enabled(instance, False)
        compact = board.pedals[0].to_storage_dict()
        self.assertEqual(compact["parameters"], {"threshold": 0.2})
        self.assertFalse(compact["enabled"])

        board.sync([compact])
        board.set_enabled(instance, True)
        board.sync([])  # Recall a preset saved before the fixed pedal existed.
        writes = [params for method, params in socket.notifications
                  if gate_id in params[0] and method == "set"]
        self.assertIn([gate_id + ".threshold", 0.2], writes)
        self.assertIn([gate_id + ".on_off", 1], writes)
        self.assertEqual(writes[-1], [gate_id + ".on_off", 0])
        self.assertEqual({name for name, value in writes},
                         {gate_id + ".on_off", gate_id + ".threshold"})
