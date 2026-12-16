"""Rev-E Mid boundaries must count bypassed and unoccupied positions."""
import json
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest import mock

from backend import artemis_acp_runtime as runtime
from backend.firmware_route_state import FirmwareRouteCoordinator
from models.objects.preset import Preset
from models.objects.base.route_contract import normalise_full_route, physical_order_from_slots
from tests import test_artemis_acp_runtime as runtime_tests
from tests.test_artemis_acp_runtime import FakeClient

ORDER = {"A": [5, 3, 1, 4, 2], "B": [3, 1, 2]}
ROUTE = {"routeIov": 0x18, "routeSlots": 12, "routeMisc": 0x80,
         "virtualRoute": {"v1": 0, "v2": 2}, "physicalOrder": ORDER}


class PhysicalOrderRuntimeTests(unittest.TestCase):
    setUp = runtime_tests.IndependentVirtualRoutingTests.setUp
    _fake_acp = runtime_tests.IndependentVirtualRoutingTests._fake_acp
    _supported = runtime_tests.IndependentVirtualRoutingTests._supported

    @staticmethod
    def text(client, command):
        client.route_events.append(("text", command))
        bus = "B" if command.startswith("PERMB") else "A"
        return SimpleNamespace(output=f"BUS {bus} PERM command applied, relay byte=0x42\r\n", truncated=False)

    @staticmethod
    def commit(client, guard):
        client.route_events.append(("commit", guard))
        iov, slots, misc = client.route_sets[-1]
        return iov, slots, misc & ~1, guard

    def test_full_order_is_set_under_mute_before_latest_guard_commit(self):
        with self._supported(), mock.patch.object(FakeClient, "text_exec", self.text), mock.patch.object(FakeClient, "route_commit", self.commit):
            result = runtime.apply_route_bytes(0x18, 12, 0x80, virtual_route=(0, 2), physical_order=ORDER, dry_run=False)
        self.assertEqual(FakeClient.instances[-1].route_events, [
            ("set", 0x1A, 12, 0x81), ("text", "PERM53142"), ("text", "PERMB312"),
            ("virtual-prepare", 0, 2), ("commit", 0x2B),
        ])
        self.assertEqual(result["applied"]["physicalOrder"], ORDER)
        self.assertEqual(result["applied"]["routeMisc"], 0x80)

    def test_text_failure_never_unmutes_or_prepares_virtual_relays(self):
        with self._supported(), mock.patch.object(FakeClient, "text_exec", return_value=SimpleNamespace(output="ERR: refused", truncated=False)):
            with self.assertRaisesRegex(RuntimeError, "did not confirm"):
                runtime.apply_route_bytes(0x18, 12, 0x80, virtual_route=(0, 2), physical_order=ORDER, dry_run=False)
        client = FakeClient.instances[-1]
        self.assertEqual(client.route_sets, [(0x1A, 12, 0x81)])
        self.assertEqual(client.route_commits, [])
        self.assertEqual(client.virtual_route_prepares, [])

    def test_muted_target_retains_mute_and_order_without_commit(self):
        with self._supported(), mock.patch.object(FakeClient, "text_exec", self.text):
            result = runtime.apply_route_bytes(0x18, 12, 0x81, virtual_route=(0, 2), physical_order=ORDER, dry_run=False)
        self.assertEqual(result["applied"]["physicalOrder"], ORDER)
        self.assertEqual(FakeClient.instances[-1].route_events[-1], ("virtual-set", 0, 2))
        self.assertEqual(FakeClient.instances[-1].route_commits, [])

    def test_invalid_order_rejected_before_uart_open(self):
        with self._supported():
            for order in ({"A": [1]*5, "B": [1, 2, 3]}, {"A": [1, 2, 3, 4, 5], "B": [True, 2, 3]}):
                with self.assertRaises(ValueError):
                    runtime.apply_route_bytes(0x18, 12, 0x80, virtual_route=(0, 2), physical_order=order, dry_run=False)
        self.assertEqual(FakeClient.instances, [])


class PhysicalOrderPersistenceTests(unittest.TestCase):
    def test_holes_fill_with_bypassed_identities_without_compacting(self):
        self.assertEqual(physical_order_from_slots([0, 0, 1, 0, 2], [0, 3]), ((3, 4, 1, 5, 2), (1, 3, 2)))

    def test_default_order_canonicalises_to_existing_fast_route(self):
        route = normalise_full_route(0x18, 12, 0x80, virtual_route=(0, 2), physical_order={"A": [1, 2, 3, 4, 5], "B": [1, 2, 3]})
        self.assertIsNone(route.physical_order)

    def test_coordinator_distinguishes_order_only_and_retains_across_controls(self):
        with tempfile.TemporaryDirectory() as directory:
            coordinator = FirmwareRouteCoordinator(directory)
            first = coordinator.apply_structured(ROUTE, dry_run=True)
            changed = {**ROUTE, "physicalOrder": {**ORDER, "A": [1, 5, 3, 4, 2]}}
            second = coordinator.apply_structured(changed, dry_run=True, skip_if_unchanged=True)
            self.assertFalse(second.get("skipped", False))
            self.assertEqual(first["applied"]["physicalOrder"], ORDER)
            coordinator.update_virtual_loops(virtual_loop_2_enabled=False, dry_run=True)
            self.assertEqual(coordinator.status()["applied"]["physicalOrder"], changed["physicalOrder"])
            self.assertEqual(FirmwareRouteCoordinator(directory).status()["desired"]["physicalOrder"], changed["physicalOrder"])

    def test_old_preset_bypassed_slots_and_holes_survive_save_recall_and_native_send(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "presets/test/preset.json"
            preset = Preset.from_dict({
                "name": "Test", "path": str(path), "route_iov": 0x18, "route_slots": 12, "route_misc": 0x80,
                "virtual_route": {"v1": 0, "v2": 2},
                "bus_a": [{"name": f"Loop {loop}", "loop_id": f"L{loop}", "enabled": loop == 1,
                           "metadata": {"slot_index": i}} for i, loop in enumerate(ORDER["A"])],
                "bus_b": [],
            })
            expected = {"A": ORDER["A"], "B": [1, 2, 3]}
            self.assertEqual(preset.merge()["route_state"]["physical_order"], expected)
            preset.save()
            loaded = Preset.load(path)
            self.assertEqual(loaded.merge()["route_state"]["physical_order"], expected)
            # Simulate a preset saved by Houston before this field existed.
            firmware_path = Path(loaded.firmware_path)
            firmware = json.loads(firmware_path.read_text())
            firmware.pop("physical_order", None)
            firmware_path.write_text(json.dumps(firmware))
            self.assertEqual(Preset.load(path).merge()["route_state"]["physical_order"], expected)
            with mock.patch("models.objects.base.lib.pytarix.models.middleware.apply_route_bytes") as apply:
                loaded.firm()
            self.assertEqual(apply.call_args.kwargs["physical_order"], expected)
