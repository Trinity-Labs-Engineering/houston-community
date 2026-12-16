from types import SimpleNamespace
import unittest
from unittest.mock import patch

from models.objects.base.lib.pytarix.models.pedals.rpc import gtx


class ParameterCatalogueCacheTests(unittest.TestCase):
    def test_immutable_catalogue_is_validated_once_until_replaced(self):
        class CountingCatalogue(frozenset):
            iterations = 0

            def __iter__(self):
                self.iterations += 1
                return super().__iter__()

        catalogue = CountingCatalogue({"echo.on_off", "echo.time"})
        sock = SimpleNamespace(parameter_ids=catalogue)
        self.assertEqual(gtx._known_parameter_ids(sock), catalogue)
        self.assertEqual(gtx._known_parameter_ids(sock), catalogue)
        self.assertEqual(catalogue.iterations, 1)
        sock.parameter_ids = frozenset({"echo.on_off", 42})
        self.assertIsNone(gtx._known_parameter_ids(sock))
        sock.parameter_ids = frozenset({"new.control"})
        self.assertEqual(gtx._known_parameter_ids(sock), {"new.control"})

    def test_mutable_catalogues_are_revalidated_after_in_place_edits(self):
        sock = SimpleNamespace(parameter_ids={"echo.on_off"})
        self.assertEqual(gtx._known_parameter_ids(sock), {"echo.on_off"})
        sock.parameter_ids.add(42)
        self.assertIsNone(gtx._known_parameter_ids(sock))
        sock.parameter_ids.remove(42)
        sock.parameter_ids.add("echo.time")
        self.assertEqual(gtx._known_parameter_ids(sock), {"echo.on_off", "echo.time"})

    def test_shared_proxy_tracks_replacement_raw_connection(self):
        old = SimpleNamespace(parameter_ids=frozenset({"old.control"}))
        new = SimpleNamespace(parameter_ids=frozenset({"new.control"}))
        proxy = gtx.SharedRpcSocket(port=7999)
        with patch.object(proxy, "_socket", return_value=old):
            self.assertEqual(proxy.parameter_ids, {"old.control"})
        with patch.object(proxy, "_socket", return_value=new):
            self.assertEqual(proxy.parameter_ids, {"new.control"})


if __name__ == "__main__":
    unittest.main()
