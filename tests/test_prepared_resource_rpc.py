from types import SimpleNamespace
import unittest

from models.objects.base.lib.pytarix.models.pedals.rpc.gtx import prepare_ir_configs, prepare_mnam_models
from models.objects.base.lib.pytarix.models.pedals.rpc.rpc import RpcProtocolError, RpcRemoteError


class PreparedResourceRpcTests(unittest.TestCase):
    def test_old_engine_reports_unsupported_without_claiming_preparation(self):
        class LegacySocket:
            def request(self, method, params, **kwargs):
                raise RpcRemoteError({"code": -32601, "message": "Method not found"})
        for result in (
            prepare_mnam_models(LegacySocket(), "song", [{"slot": "NAM", "path": "/pedal.nam", "size": .49}]),
            prepare_ir_configs(LegacySocket(), "song", [{"jconv.IRFile": "cab.wav", "jconv.IRDir": "/ir"}]),
        ):
            self.assertFalse(result["supported"])
            self.assertFalse(result["rapidSwitchReady"])
            self.assertEqual(result["requested"], 1)

    def test_partial_preparation_is_usable_but_not_rapid_ready(self):
        class PartialSocket:
            def request(self, method, params, **kwargs):
                return SimpleNamespace(result={"requested": 2, "activeHits": 0, "cacheHits": 1,
                    "loaded": 0, "capacity": 8, "hostSampleRate": 48000, "rapidSwitchReady": False})
        result = prepare_ir_configs(PartialSocket(), "song", [{"ir": "a"}, {"ir": "b"}])
        self.assertTrue(result["supported"])
        self.assertFalse(result["rapidSwitchReady"])
        self.assertEqual(result["cacheHits"], 1)

    def test_false_success_with_missing_resources_is_rejected(self):
        class LyingSocket:
            def request(self, method, params, **kwargs):
                return SimpleNamespace(result={"requested": 1, "activeHits": 0, "cacheHits": 0,
                    "loaded": 0, "capacity": 8, "hostSampleRate": 48000, "rapidSwitchReady": True})
        with self.assertRaises(RpcProtocolError):
            prepare_ir_configs(LyingSocket(), "song", [{"jconv.IRFile": "a.wav"}])

    def test_ir_preparation_does_not_send_a_selection_or_scene_write(self):
        class Socket:
            calls = []
            def request(self, method, params, **kwargs):
                self.calls.append((method, params))
                return SimpleNamespace(result={"requested": 1, "activeHits": 0, "cacheHits": 0,
                    "loaded": 1, "capacity": 8, "hostSampleRate": 48000, "rapidSwitchReady": True})
        sock = Socket()
        config = {"jconv.IRFile": "cab.wav", "jconv.IRDir": "/ir", "jconv.Gain": 1}
        prepare_ir_configs(sock, "song", [config])
        self.assertEqual(sock.calls, [("prepare_ir_configs", ["song", config])])


if __name__ == "__main__":
    unittest.main()
