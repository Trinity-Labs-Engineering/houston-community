from __future__ import annotations

from pathlib import Path
import unittest
from unittest import mock

from models.objects.base.firmware import Firmware
from models.objects.base.iov import IOV
from models.objects.base.loops import Loops
from models.objects.base.lib.pytarix.models.nasa import HoustonObject


class AudioRouteObjectTests(unittest.TestCase):
    def test_iov_builds_native_route_fragment(self) -> None:
        iov = IOV(
            bus_a_input=1,
            bus_b_input=2,
            bus_a_output=1,
            bus_b_output=2,
            v1_bypass=False,
            v2_bypass=False,
        )

        self.assertEqual(iov.route_iov, 0x50)
        self.assertEqual(
            iov.firm_data,
            [
                {
                    "kind": "acp_audio_route_fragment",
                    "component": "route_iov",
                    "route_bytes": [0x50],
                },
            ],
        )
        self.assertEqual(iov.to_dict()["route_iov"], 0x50)

    def test_iov_default_matches_firmware_safe_route(self) -> None:
        iov = IOV()

        self.assertEqual(iov.route_iov, 0x5A)
        self.assertTrue(iov.v1_bypass)
        self.assertTrue(iov.v2_bypass)
        self.assertIn("v2_bypass", iov.to_dict())
        self.assertNotIn("v0_bypass", iov.to_dict())

    def test_iov_reads_legacy_v0_bypass_alias_as_vl2(self) -> None:
        iov = IOV.from_dict({"v0_bypass": False})

        self.assertFalse(iov.v2_bypass)
        self.assertEqual(iov.route_iov, 0x58)
        self.assertFalse(iov.to_dict()["v2_bypass"])

    def test_iov_uses_mix_for_shared_output(self) -> None:
        iov = IOV(bus_b_input=1, bus_a_output=1, bus_b_output=1, v1_bypass=True, v2_bypass=True)

        self.assertEqual(iov.route_iov, 0x1F)
        self.assertEqual(iov.firm_data[0]["route_bytes"], [0x1F])

    def test_iov_builds_per_bus_mix_output_bytes(self) -> None:
        iov = IOV(bus_b_input=1, bus_a_output="MIX", bus_b_output=2, v1_bypass=False, v2_bypass=False)

        self.assertEqual(iov.route_iov, 0x11)

        bus_b_mixed = IOV(bus_b_input=1, bus_a_output=1, bus_b_output="MIX", v1_bypass=False, v2_bypass=False)
        self.assertEqual(bus_b_mixed.route_iov, 0x14)

        both_mixed = IOV(bus_b_input=1, bus_a_output="MIX", bus_b_output="MIX", v1_bypass=False, v2_bypass=False)
        self.assertEqual(both_mixed.route_iov, 0x15)

        swapped_base = IOV(
            bus_a_output="MIX",
            bus_b_output="MIX",
            output_base_pair="BUSB/BUSA",
            v1_bypass=False,
            v2_bypass=False,
        )
        self.assertEqual(swapped_base.route_iov, 0x65)

    def test_iov_preserves_mix_mix_base_pair_from_route_byte(self) -> None:
        iov = IOV.from_dict({"route_iov": 0x2F})

        self.assertEqual(iov.bus_a_output, "MIX")
        self.assertEqual(iov.bus_b_output, "MIX")
        self.assertEqual(iov.output_base_pair, "BUSB/BUSA")
        self.assertEqual(iov.route_iov, 0x2F)

        firmware = Firmware.from_dict({"route_iov": 0x6F, "route_slots": 0x01, "route_misc": 0x00})
        self.assertEqual(firmware.output_base_pair, "BUSB/BUSA")
        self.assertEqual(firmware.route_iov, 0x6F)

    def test_loops_distinguishes_empty_arrangement_from_no_change(self) -> None:
        explicit_empty = Loops()
        no_change = Loops(preserve_existing_order=True)
        decoded = Loops.from_dict({"route_slots": 14})

        self.assertEqual(explicit_empty.route_slots, 0x01)
        self.assertEqual(explicit_empty.state_code, "00000000")
        self.assertEqual(explicit_empty.firm_data[0]["route_bytes"], [0x01])
        self.assertEqual(no_change.route_slots, 0x00)
        self.assertEqual(no_change.firm_data[0]["route_bytes"], [0x00])
        self.assertEqual(decoded.bus_a_slots, [1, 2, 3, 4])
        self.assertEqual(decoded.bus_b_slots, [])
        self.assertEqual(decoded.slot_string, "12340000")

    def test_loops_builds_native_route_state_fragment(self) -> None:
        loops = Loops(bus_a_slots=[4, 5, 3], bus_b_slots=[1, 2])

        self.assertEqual(loops.state_code, "45300120")
        self.assertEqual(loops.firmware_state_code, "45300120")
        self.assertEqual(loops.firm_data[0]["route_bytes"], [0xBC])
        payload = loops.to_dict()
        self.assertEqual(payload["route_slots"], 0xBC)
        self.assertEqual(payload["state_code"], "45300120")
        self.assertEqual(payload["bus_a_slots"], [4, 5, 3])
        self.assertEqual(payload["bus_b_slots"], [1, 2])

    def test_loops_firmware_state_preserves_physical_loop_ids(self) -> None:
        loops = Loops(bus_a_slots=[1, 3])

        self.assertEqual(loops.state_code, "13000000")
        self.assertEqual(loops.firmware_state_code, "13000000")
        self.assertEqual(loops.firm_data[0]["state_code"], "13000000")

        single_physical_loop = Loops(bus_a_slots=[3])
        self.assertEqual(single_physical_loop.state_code, "30000000")
        self.assertEqual(single_physical_loop.firmware_state_code, "30000000")
        self.assertEqual(single_physical_loop.firm_data[0]["state_code"], "30000000")

    def test_extended_route_slot_uses_bank_bits_in_full_route_packet(self) -> None:
        loops = Loops(bus_a_slots=[2], bus_b_slots=[3])
        firmware = Firmware.from_dict({"bus_a_slots": [2], "bus_b_slots": [3]})

        self.assertEqual(loops.firmware_state_code, "20000300")
        self.assertEqual(loops.route_slots, 317)
        self.assertEqual(firmware.route_slots, 317)
        self.assertEqual(firmware.route_bytes, (0x5A, 0x3D, 0x44))
        self.assertEqual(firmware.route_hex, "5A3D44")

        decoded = Firmware.from_dict({"route_bytes": [0x5A, 0x3D, 0x44]})
        self.assertEqual(decoded.route_slots, 317)
        self.assertEqual(decoded.route_misc, 0x40)
        self.assertEqual(decoded.firmware_state_code, "20000300")

    def test_loops_rehydrates_from_explicit_state_code(self) -> None:
        loops = Loops.from_dict({"state_code": "45300120"})

        self.assertEqual(loops.bus_a_slots, [4, 5, 3])
        self.assertEqual(loops.bus_b_slots, [1, 2])
        self.assertFalse(loops.preserve_existing_order)
        self.assertEqual(loops.firm_data[0]["route_bytes"], [0xBC])

    def test_loops_ignores_legacy_empty_firm_data(self) -> None:
        loops = Loops.from_dict({"firm_data": []})

        self.assertFalse(loops.preserve_existing_order)
        self.assertEqual(loops.route_slots, 0x01)

    def test_loops_bypass_compacts_bus_state_code(self) -> None:
        unbypassed = Loops(bus_a_slots=[1, 2, 3, 4], bus_b_slots=[])
        bypassed = Loops(bus_a_slots=[1, 2, 3, 4], bus_b_slots=[], loop_bypass={"2": True})

        self.assertEqual(unbypassed.route_slots, 0x0E)
        self.assertEqual(bypassed.firmware_state_code, "12340000")
        self.assertEqual(bypassed.firm_data[0]["state_code"], "12340000")

    def test_paired_anchor_modes_keep_assigned_l1_and_l2_positions(self) -> None:
        cases = (
            (False, False, {"1": False, "2": False}, 0x50, 0x00),
            (True, True, {"1": False, "2": False}, 0x5A, 0x00),
            (False, False, {"1": True, "2": True}, 0x50, 0xC0),
            (True, True, {"1": True, "2": True}, 0x5A, 0xC0),
        )
        for v1_bypass, v2_bypass, loop_bypass, expected_iov, expected_misc in cases:
            with self.subTest(v1_bypass=v1_bypass, v2_bypass=v2_bypass, loop_bypass=loop_bypass):
                firmware = Firmware(
                    bus_a_slots=[2, 1],
                    v1_bypass=v1_bypass,
                    v2_bypass=v2_bypass,
                    loop_bypass=loop_bypass,
                )

                self.assertEqual(firmware.firmware_state_code, "21000000")
                self.assertEqual(firmware.route_iov, expected_iov)
                self.assertEqual(firmware.route_misc, expected_misc)

    def test_physical_pair_bypass_bits_are_independent(self) -> None:
        firmware = Firmware(
            bus_a_slots=[1],
            bus_b_slots=[2],
            loop_bypass={"1": True, "2": False},
        )

        self.assertEqual(firmware.firmware_state_code, "10000200")
        self.assertEqual(firmware.route_misc, 0x40)
        decoded = Firmware.decode_route_misc(0x80)
        self.assertFalse(decoded["loop_1_physical_bypass"])
        self.assertTrue(decoded["loop_2_physical_bypass"])

    def test_decoded_absent_pair_anchors_are_canonical_physical_bypasses(self) -> None:
        firmware = Firmware.from_dict(
            {"route_iov": 0x50, "route_slots": 0x01, "route_misc": 0x00}
        )

        self.assertEqual(firmware.loop_bypass, {"1": True, "2": True})
        self.assertEqual(firmware.route_iov, 0x5A)
        self.assertEqual(firmware.route_misc, 0xC0)

    def test_firmware_aggregates_native_route_bytes(self) -> None:
        firmware = Firmware.from_dict(
            {
                "bus_a_input": 1,
                "bus_b_input": 2,
                "bus_a_output": 1,
                "bus_b_output": 2,
                "bus_a_slots": [4, 5, 3],
                "bus_b_slots": [1, 2],
            }
        )

        self.assertEqual(firmware.route_hex, "5ABC00")
        self.assertEqual(
            firmware.firm_data,
            [
                {
                    "kind": "acp_audio_route_fragment",
                    "component": "route_firmware",
                    "state_code": "45300120",
                    "route_bytes": [0x5A, 0xBC, 0x00],
                    "route_iov": 0x5A,
                    "route_slots": 0xBC,
                    "route_misc": 0x00,
                },
            ],
        )
        firmware_payload = firmware.to_dict()
        self.assertEqual(firmware_payload["state_code"], "45300120")
        self.assertEqual(firmware_payload["route_bytes"], [0x5A, 0xBC, 0x00])

    def test_firmware_encodes_independent_fixed_loop_bypasses(self) -> None:
        firmware = Firmware.from_dict(
            {
                "bus_a_slots": [],
                "bus_b_slots": [],
                "loop_6_bypass": True,
                "loop_7_bypass": True,
            }
        )

        self.assertEqual(firmware.route_misc, 0xF0)
        self.assertEqual(firmware.route_bytes, (0x5A, 0x01, 0xF0))
        decoded = Firmware.from_dict({"route_bytes": [0x5A, 0x01, 0xF0]})
        self.assertTrue(decoded.loop_6_bypass)
        self.assertTrue(decoded.loop_7_bypass)

        banked = Firmware.from_dict({"route_bytes": [0x5A, 0x3D, 0xF4]})
        self.assertEqual(banked.route_slots, 317)
        self.assertEqual(banked.route_misc, 0xF0)

    def test_components_can_build_native_acp_route_packet(self) -> None:
        iov = IOV(
            bus_a_input=2,
            bus_b_input=1,
            bus_a_output=2,
            bus_b_output=1,
            v1_bypass=True,
            v2_bypass=True,
            v2_output_bus="B",
        )
        loops = Loops(bus_a_slots=[1, 2, 3, 4], bus_b_slots=[])
        misc_payload = {"route_misc": 0x03}

        self.assertEqual(
            iov.route_payload(sources=[loops, misc_payload]),
            {
                "route_iov": 0xAA,
                "route_slots": 0x0E,
                "route_misc": 0x03,
            },
        )
        self.assertEqual(
            iov.build_acp_request(sources=[loops, misc_payload], seq=7)["cmd"],
            0x50,
        )

    def test_incomplete_route_payload_requires_peer_components(self) -> None:
        iov = IOV()
        with self.assertRaisesRegex(ValueError, "missing route_slots, route_misc"):
            iov.route_payload()

    def test_houston_object_firm_uses_native_route_apply(self) -> None:
        command_object = HoustonObject(
            name="Native Route Test",
            type="Generic",
            firm_data=[{"route_iov": 0x50, "route_slots": 0x01, "route_misc": 0x00}],
        )

        with mock.patch(
            "models.objects.base.lib.pytarix.models.middleware.apply_route_bytes",
            return_value={"routeIov": 0x50, "routeSlots": 0x01, "routeMisc": 0x00},
        ) as apply_route:
            packets = command_object.firm(port="/dev/test-uart", baudrate=57600)

        apply_route.assert_called_once_with(
            0x50,
            0x01,
            0x00,
            source="Native Route Test",
            port="/dev/test-uart",
            baudrate=57600,
            timeout=0.25,
        )
        self.assertEqual(packets, [b"\x50\x01\x00"])


if __name__ == "__main__":
    unittest.main()
