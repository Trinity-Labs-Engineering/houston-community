import unittest
from types import SimpleNamespace
from unittest.mock import Mock, patch

from backend.harmoniser_status import read_harmoniser_status
from backend.rpc import _method_runtime_harmoniser_status, RpcError


class HarmoniserStatusTests(unittest.TestCase):
    def test_read_only_status_uses_its_own_bounded_socket_and_closes_it(self):
        sock = Mock()
        sock.request.return_value = SimpleNamespace(result={
            "active": 1, "locked": 1, "outOfKey": 1, "generation": 12})
        with patch('backend.harmoniser_status.RpcSocket', return_value=sock) as factory:
            result = read_harmoniser_status(7001, 'dual_harmoniser')
        factory.assert_called_once_with(address=('localhost', 7001), timeout_seconds=.1)
        sock.request.assert_called_once_with('harmoniser_status', ['dual_harmoniser'])
        sock.s.close.assert_called_once()
        self.assertEqual(result, dict(available=True, active=True, locked=True, outOfKey=True, generation=12))

    def test_unavailable_malformed_and_bypassed_status_do_not_light_leds(self):
        for payload in (None, {}, {'active': 1, 'locked': 3, 'outOfKey': 1, 'generation': 1},
                        {'active': 0, 'locked': 1, 'outOfKey': 1, 'generation': 1}):
            sock = Mock()
            sock.request.return_value = SimpleNamespace(result=payload)
            with patch('backend.harmoniser_status.RpcSocket', return_value=sock):
                status = read_harmoniser_status(7000, 'harmoniser')
            self.assertFalse(status['locked'])
            self.assertFalse(status['outOfKey'])
            sock.s.close.assert_called_once()
        sock = Mock()
        sock.request.side_effect = TimeoutError()
        with patch('backend.harmoniser_status.RpcSocket', return_value=sock):
            self.assertFalse(read_harmoniser_status(7000, 'harmoniser')['available'])
        sock.s.close.assert_called_once()

    def test_rpc_routes_each_loop_and_rejects_arbitrary_plugins(self):
        with patch('backend.rpc.read_harmoniser_status', return_value={'available': True}) as read, \
             patch.dict('os.environ', {'HOUSTON_GUITARIX_PORT_A': '7010', 'HOUSTON_GUITARIX_PORT_B': '7011'}):
            for loop, port in (('loop1', 7010), ('loop2', 7011)):
                _method_runtime_harmoniser_status(None, {'stackId': loop, 'pluginId': 'harmoniser'})
                read.assert_called_with(port, 'harmoniser')
            for params in ({'stackId': 'wrong', 'pluginId': 'harmoniser'}, {'pluginId': 'nam'}):
                with self.assertRaises(RpcError):
                    _method_runtime_harmoniser_status(None, params)


if __name__ == '__main__':
    unittest.main()
