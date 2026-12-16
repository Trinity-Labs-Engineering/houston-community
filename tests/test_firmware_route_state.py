from __future__ import annotations

import json
from pathlib import Path
import tempfile
import threading
import unittest
from unittest import mock

from backend.firmware_route_state import FirmwareRouteCoordinator
from backend.rpc import BackendContext, dispatch
from models.objects.base._route_common import route_slot_code_map
from models.objects.base.iov import IOV
from models.objects.base.firmware import Firmware
from models.objects.base.route_contract import compare_firmware_contract, iov_contract_states, normalise_full_route


class FirmwareContractTests(unittest.TestCase):
    def test_vendored_iov_contract_round_trips_every_valid_byte(self) -> None:
        states = iov_contract_states()
        self.assertEqual(len(states), 128)
        for route_iov, descriptor in states.items():
            with self.subTest(route_iov=f"0x{route_iov:02X}"):
                iov = IOV.from_dict({"route_iov": route_iov})
                decoded = IOV.decode_route_iov(route_iov)
                self.assertEqual(iov.route_iov, route_iov)
                self.assertEqual(decoded["bus_a_input"], descriptor["inputs"]["a"])
                self.assertEqual(decoded["bus_b_input"], descriptor["inputs"]["b"])
                self.assertEqual(decoded["v1_bypass"], descriptor["virtual"]["v1"] == "bypass")
                self.assertEqual(decoded["v2_bypass"], descriptor["virtual"]["v2"] == "bypass")

    def test_slot_mapping_covers_the_complete_firmware_table(self) -> None:
        mapping = route_slot_code_map()
        self.assertEqual(set(mapping), set(range(1, 648)))
        self.assertEqual(len(set(mapping.values())), 647)
        self.assertEqual(mapping[0xE9], "30000000")
        self.assertEqual(mapping[0xEA], "32000000")
        self.assertEqual(mapping[0xEB], "40000000")

    def test_contract_checker_accepts_new_artemis_state_codes_location(self) -> None:
        vendored_root = Path(__file__).resolve().parents[1] / "models" / "objects" / "base" / "lib" / "fw_states"
        with tempfile.TemporaryDirectory() as temp_dir:
            firmware_root = Path(temp_dir) / "artemis-fw"
            state_codes = firmware_root / "DOCS" / "state_codes"
            state_codes.mkdir(parents=True)
            (state_codes / "iov_code_mapping.json").write_text(
                (vendored_root / "iov_code_mapping.json").read_text(encoding="utf-8"),
                encoding="utf-8",
            )
            (state_codes / "8bit_code_mapping.json").write_text(
                (vendored_root / "mapping.json").read_text(encoding="utf-8"),
                encoding="utf-8",
            )

            result = compare_firmware_contract(firmware_root)

        self.assertTrue(result["valid"])
        self.assertTrue(result["iovMatches"])
        self.assertTrue(result["slotMapMatches"])

    def test_both_pairs_are_safely_bypassed_when_their_anchors_are_absent(self) -> None:
        route = normalise_full_route(0x50, 0x01, 0x00)
        self.assertEqual(route.route_iov, 0x5A)
        self.assertEqual(route.route_misc, 0xC0)
        self.assertTrue(route.v1_normalized)
        self.assertTrue(route.v2_normalized)
        self.assertTrue(route.l1_physical_normalized)
        self.assertTrue(route.l2_physical_normalized)

    def test_assigned_pair_anchors_remain_when_both_members_are_bypassed(self) -> None:
        firmware = Firmware(bus_a_slots=[2, 1], v1_bypass=True, v2_bypass=True, loop_bypass={"1": True, "2": True})
        route = normalise_full_route(firmware.route_iov, firmware.route_slots, firmware.route_misc)

        self.assertEqual(Firmware.decode_route_slots(route.route_slots)["slot_string"], "21000000")
        self.assertEqual(route.route_iov, 0x5A)
        self.assertEqual(route.route_misc, 0xC0)
        self.assertFalse(route.v1_normalized)
        self.assertFalse(route.v2_normalized)

    def test_firmware_object_migrates_legacy_slot_zero_to_safe_topology(self) -> None:
        firmware = Firmware.from_dict({"route_iov": 0x5A, "route_slots": 0x00, "route_misc": 0x00})
        self.assertFalse(firmware.preserve_existing_order)
        self.assertEqual(firmware.route_slots, 0x01)

    def test_firmware_object_rejects_unsupported_aux_route_misc_bits(self) -> None:
        with self.assertRaisesRegex(ValueError, "does not support auxiliary"):
            Firmware(aux_relay_0=True)


class FirmwareRouteCoordinatorTests(unittest.TestCase):
    def _applier(self, route_iov: int, route_slots: int, route_misc: int, **kwargs):
        return {
            "routeIov": route_iov,
            "routeSlots": route_slots,
            "routeMisc": route_misc,
            "applied": {
                "routeIov": route_iov,
                "routeSlots": route_slots,
                "routeMisc": route_misc,
            },
        }

    def test_persists_desired_route_before_transmit_and_normalises_absent_pairs(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            coordinator = FirmwareRouteCoordinator(temp_dir)

            def inspect_then_apply(route_iov: int, route_slots: int, route_misc: int, **kwargs):
                document = json.loads(coordinator.path.read_text(encoding="utf-8"))
                self.assertEqual(document["payload"]["status"], "pending")
                self.assertEqual(document["payload"]["desired"], {"routeIov": 0x5A, "routeSlots": 0x01, "routeMisc": 0xC0})
                return self._applier(route_iov, route_slots, route_misc, **kwargs)

            with mock.patch("backend.firmware_route_state.apply_route_bytes", side_effect=inspect_then_apply):
                result = coordinator.apply_structured({"routeIov": 0x50, "routeSlots": 0x01, "routeMisc": 0x00})

            self.assertTrue(result["normalization"]["v1BypassedWithoutL1"])
            self.assertTrue(result["normalization"]["v2BypassedWithoutL2"])
            self.assertTrue(result["normalization"]["l1PhysicalBypassedWithoutL1"])
            self.assertTrue(result["normalization"]["l2PhysicalBypassedWithoutL2"])
            self.assertEqual(coordinator.status()["status"], "known")
            self.assertEqual(coordinator.status()["desired"], {"routeIov": 0x5A, "routeSlots": 0x01, "routeMisc": 0xC0})

    def test_capture_keeps_recovery_target_and_restores_even_after_an_interrupted_sweep(self):
        from backend.capture_audio import capture_route

        original = {"routeIov": 0x5A, "routeSlots": 1, "routeMisc": 0xC0}
        with tempfile.TemporaryDirectory() as directory, mock.patch.dict("os.environ", {"HOUSTON_FIRMWARE_DRY_RUN": "1"}):
            coordinator = FirmwareRouteCoordinator(directory)
            coordinator.apply_structured(original)
            with self.assertRaisesRegex(RuntimeError, "interrupted"):
                with coordinator.temporary_capture_route(capture_route([5, 1, 4, 3, 2])):
                    snapshots = []
                    reader = threading.Thread(target=lambda: snapshots.append(coordinator.status()))
                    reader.start()
                    reader.join(timeout=1)
                    self.assertFalse(reader.is_alive(), "Firmware status blocked behind a live sweep")
                    live = snapshots[0]["applied"]
                    self.assertEqual(live["virtualRoute"], {"v1": 1, "v2": 3})
                    self.assertEqual(Firmware.decode_route_slots(live["routeSlots"])["slot_string"], "51432000")
                    saved = json.loads(coordinator.path.read_text())["payload"]
                    self.assertEqual(saved["desired"], original)
                    self.assertEqual(saved["status"], "pending")
                    raise RuntimeError("interrupted")
            self.assertEqual(coordinator.status()["applied"], original)
            self.assertEqual(coordinator.status()["status"], "known")

    def test_capture_from_boot_guard_keeps_mute_and_the_saved_scene(self):
        from backend.boot_audio_guard import load_boot_audio_guard, write_boot_audio_guard
        from backend.capture_audio import capture_route

        with tempfile.TemporaryDirectory() as directory, mock.patch.dict("os.environ", {"HOUSTON_FIRMWARE_DRY_RUN": "1"}):
            coordinator = FirmwareRouteCoordinator(directory)
            original = coordinator.status()["desired"]  # No first preset yet.
            target = {"routeIov": 0x5A, "routeSlots": 11, "routeMisc": 0xF0}
            muted = {**target, "routeMisc": target["routeMisc"] | 1}
            guard = write_boot_audio_guard(directory, target=target, applied=muted)
            with coordinator.temporary_capture_route(capture_route([1])):
                self.assertEqual(coordinator.status()["applied"]["routeMisc"] & 1, 1)
            self.assertEqual(load_boot_audio_guard(directory), guard)
            self.assertEqual(coordinator.status()["applied"], muted)
            self.assertEqual(coordinator.status()["desired"], original)

    def test_structured_state_payload_transmits_full_route_state(self) -> None:
        route = {
            "inputRouting": {"A": 1, "B": 1},
            "outputRouting": {"A": 1, "B": 2},
            "virtualLoop1Enabled": True,
            "virtualLoop2Enabled": True,
            "busASlots": [4, 5],
            "busBSlots": [1, 2, 3],
            "stateCode": "45000123",
            "routeIov": 0x10,
        }
        with tempfile.TemporaryDirectory() as temp_dir:
            coordinator = FirmwareRouteCoordinator(temp_dir)
            with mock.patch(
                "backend.firmware_route_state.apply_route_state",
                return_value={
                    "routeIov": 0x10,
                    "routeSlots": 0xB1,
                    "routeMisc": 0x00,
                    "applied": {"routeIov": 0x10, "routeSlots": 0xB1, "routeMisc": 0x00},
                },
            ) as apply_route:
                coordinator.apply_structured(route)

            apply_route.assert_called_once()
            self.assertEqual(apply_route.call_args.args[0], route)
            self.assertEqual(coordinator.status()["desired"], {"routeIov": 0x10, "routeSlots": 0xB1, "routeMisc": 0x00})

    def test_structured_state_payload_preserves_concatenated_mixer_targets(self) -> None:
        route = {
            "inputRouting": {"A": 1, "B": 2},
            "outputRouting": {"A": 1, "B": 2},
            "virtualLoop1Enabled": True,
            "virtualLoop2Enabled": True,
            "busASlots": [2],
            "busBSlots": [3],
            "stateCode": "20000300",
            "mixerTargets": [{"bus": "a", "attenuationDb": 1.25, "mute": False}],
        }
        with tempfile.TemporaryDirectory() as temp_dir:
            coordinator = FirmwareRouteCoordinator(temp_dir)
            with mock.patch(
                "backend.firmware_route_state.apply_route_state",
                return_value={
                    "routeIov": 0x58,
                    "routeSlots": 317,
                    "routeMisc": 0x40,
                    "applied": {"routeIov": 0x58, "routeSlots": 317, "routeMisc": 0x40},
                },
            ) as apply_route:
                coordinator.apply_structured(route)

            apply_route.assert_called_once()
            self.assertEqual(apply_route.call_args.args[0]["mixerTargets"], route["mixerTargets"])

    def test_raw_route_payload_passes_concatenated_mixer_targets_to_route_bytes(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            coordinator = FirmwareRouteCoordinator(temp_dir)
            with mock.patch("backend.firmware_route_state.apply_route_bytes", side_effect=self._applier) as apply_route:
                coordinator.apply_structured({
                    "routeIov": 0x50,
                    "routeSlots": 0x01,
                    "routeMisc": 0x00,
                    "mixerTargets": [{"bus": "BUSB", "attenuationDb": 2.5, "muted": True}],
                })

            apply_route.assert_called_once()
            self.assertEqual(apply_route.call_args.kwargs["mixer_targets"], [
                {"bus": "b", "attenuationDb": 2.5, "mute": True},
            ])

    def test_guarded_prepare_persists_muted_applied_state_then_commit_marks_known(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            coordinator = FirmwareRouteCoordinator(temp_dir)

            def prepare(route_iov, route_slots, route_misc, **kwargs):
                state = coordinator.status()
                self.assertEqual(state["status"], "pending")
                self.assertEqual(state["prepared"]["phase"], "transmitting")
                self.assertTrue(state["recoverySuppressed"])
                return {
                    "guard": 0x2A,
                    "applied": {
                        "routeIov": route_iov,
                        "routeSlots": route_slots,
                        "routeMisc": route_misc | 0x01,
                    },
                }

            def commit(guard, **kwargs):
                self.assertEqual(guard, 0x2A)
                state = coordinator.status()
                self.assertEqual(state["prepared"]["phase"], "committing")
                return {
                    "guard": guard,
                    "applied": {
                        "routeIov": kwargs["route_iov"],
                        "routeSlots": kwargs["route_slots"],
                        "routeMisc": kwargs["route_misc"],
                    },
                }

            with mock.patch("backend.firmware_route_state.prepare_route_bytes", side_effect=prepare) as prepare_call, mock.patch(
                "backend.firmware_route_state.commit_route_guard", side_effect=commit
            ) as commit_call:
                transaction = coordinator.prepare_structured(
                    {
                        "routeIov": 0x50,
                        "routeSlots": 1,
                        "routeMisc": 0,
                        "mixerTargets": [{"bus": "a", "attenuationDb": 1.25}],
                    }
                )
                prepared_state = coordinator.status()
                self.assertEqual(prepared_state["status"], "pending")
                self.assertEqual(prepared_state["applied"]["routeMisc"], 0xC1)
                self.assertEqual(prepared_state["prepared"]["guard"], 0x2A)
                result = coordinator.commit_prepared(transaction)

            prepare_call.assert_called_once()
            self.assertEqual(prepare_call.call_args.kwargs["mixer_targets"], [
                {"bus": "a", "attenuationDb": 1.25},
            ])
            commit_call.assert_called_once()
            state = coordinator.status()
            self.assertEqual(state["status"], "known")
            self.assertEqual(state["desired"], {"routeIov": 0x5A, "routeSlots": 1, "routeMisc": 0xC0})
            self.assertEqual(state["applied"], state["desired"])
            self.assertIsNone(state["prepared"])
            self.assertFalse(state["recoverySuppressed"])
            self.assertEqual(result["routeState"]["status"], "known")

    def test_guarded_prepare_timeout_stays_recovery_suppressed_and_never_falls_back(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            coordinator = FirmwareRouteCoordinator(temp_dir)
            with mock.patch(
                "backend.firmware_route_state.prepare_route_bytes",
                side_effect=RuntimeError("prepare acknowledgement lost"),
            ), mock.patch("backend.firmware_route_state.apply_route_bytes") as legacy_apply:
                with self.assertRaisesRegex(RuntimeError, "acknowledgement lost"):
                    coordinator.prepare_structured(
                        {"routeIov": 0x5A, "routeSlots": 1, "routeMisc": 0xC0}
                    )

                state = coordinator.status()
                self.assertEqual(state["status"], "unknown")
                self.assertTrue(state["recoverySuppressed"])
                self.assertEqual(state["prepared"]["phase"], "prepare-uncertain")
                self.assertTrue(coordinator.restore(force=False)["skipped"])
                with self.assertRaisesRegex(RuntimeError, "guarded firmware route is pending"):
                    coordinator.restore(force=True)

            legacy_apply.assert_not_called()

    def test_new_guard_replaces_persisted_prepare_uncertainty(self) -> None:
        target = {"routeIov": 0x5A, "routeSlots": 1, "routeMisc": 0xC0}
        with tempfile.TemporaryDirectory() as temp_dir:
            coordinator = FirmwareRouteCoordinator(temp_dir)
            with mock.patch(
                "backend.firmware_route_state.prepare_route_bytes",
                side_effect=RuntimeError("prepare acknowledgement lost"),
            ):
                with self.assertRaisesRegex(RuntimeError, "acknowledgement lost"):
                    coordinator.prepare_structured(target)

            self.assertEqual(
                coordinator.status()["prepared"]["phase"],
                "prepare-uncertain",
            )
            restarted = FirmwareRouteCoordinator(temp_dir)
            replacement_result = {
                "guard": 0x31,
                "applied": {**target, "routeMisc": 0xC1},
            }
            commit_result = {"guard": 0x31, "applied": target}
            with mock.patch(
                "backend.firmware_route_state.prepare_route_bytes",
                return_value=replacement_result,
            ), mock.patch(
                "backend.firmware_route_state.commit_route_guard",
                return_value=commit_result,
            ):
                replacement = restarted.prepare_structured(target)
                restarted.commit_prepared(replacement)

            state = restarted.status()
            self.assertEqual(state["status"], "known")
            self.assertEqual(state["applied"], target)
            self.assertIsNone(state["prepared"])
            self.assertFalse(state["recoverySuppressed"])

    def test_new_guard_replaces_persisted_commit_uncertainty(self) -> None:
        target = {"routeIov": 0x5A, "routeSlots": 1, "routeMisc": 0xC0}
        with tempfile.TemporaryDirectory() as temp_dir:
            coordinator = FirmwareRouteCoordinator(temp_dir)
            first_prepare = {
                "guard": 0x31,
                "applied": {**target, "routeMisc": 0xC1},
            }
            with mock.patch(
                "backend.firmware_route_state.prepare_route_bytes",
                return_value=first_prepare,
            ):
                first = coordinator.prepare_structured(target)
            with mock.patch(
                "backend.firmware_route_state.commit_route_guard",
                side_effect=RuntimeError("commit acknowledgement lost"),
            ):
                with self.assertRaisesRegex(RuntimeError, "acknowledgement lost"):
                    coordinator.commit_prepared(first)

            self.assertEqual(
                coordinator.status()["prepared"]["phase"],
                "commit-uncertain",
            )
            restarted = FirmwareRouteCoordinator(temp_dir)
            replacement_prepare = {
                "guard": 0x32,
                "applied": {**target, "routeMisc": 0xC1},
            }
            replacement_commit = {"guard": 0x32, "applied": target}
            with mock.patch(
                "backend.firmware_route_state.prepare_route_bytes",
                return_value=replacement_prepare,
            ), mock.patch(
                "backend.firmware_route_state.commit_route_guard",
                return_value=replacement_commit,
            ):
                replacement = restarted.prepare_structured(target)
                restarted.commit_prepared(replacement)

            state = restarted.status()
            self.assertEqual(state["status"], "known")
            self.assertEqual(state["applied"], target)
            self.assertIsNone(state["prepared"])
            self.assertFalse(state["recoverySuppressed"])

    def test_stale_guard_and_commit_failure_leave_prepared_route_safe(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            coordinator = FirmwareRouteCoordinator(temp_dir)
            prepare_result = {
                "guard": 0x2A,
                "applied": {"routeIov": 0x5A, "routeSlots": 1, "routeMisc": 0xC1},
            }
            with mock.patch(
                "backend.firmware_route_state.prepare_route_bytes",
                return_value=prepare_result,
            ):
                transaction = coordinator.prepare_structured(
                    {"routeIov": 0x5A, "routeSlots": 1, "routeMisc": 0xC0}
                )

            stale = dict(transaction)
            stale["prepared"] = {**transaction["prepared"], "guard": 0x29}
            with mock.patch("backend.firmware_route_state.commit_route_guard") as commit_call:
                with self.assertRaisesRegex(RuntimeError, "stale"):
                    coordinator.commit_prepared(stale)
            commit_call.assert_not_called()
            self.assertEqual(coordinator.status()["prepared"]["guard"], 0x2A)

            with mock.patch(
                "backend.firmware_route_state.commit_route_guard",
                side_effect=RuntimeError("commit acknowledgement lost"),
            ):
                with self.assertRaisesRegex(RuntimeError, "acknowledgement lost"):
                    coordinator.commit_prepared(transaction)

            state = coordinator.status()
            self.assertEqual(state["status"], "unknown")
            self.assertTrue(state["recoverySuppressed"])
            self.assertEqual(state["prepared"]["phase"], "commit-uncertain")
            self.assertEqual(state["applied"]["routeMisc"], 0xC1)

    def test_rejects_partial_no_change_and_unsupported_misc_routes(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            coordinator = FirmwareRouteCoordinator(temp_dir)
            with self.assertRaisesRegex(ValueError, "all of routeIov"):
                coordinator.canonicalise({"routeIov": 0x5A, "routeSlots": 1})
            with self.assertRaisesRegex(ValueError, "concrete firmware topology"):
                coordinator.canonicalise({"routeIov": 0x5A, "routeSlots": 0, "routeMisc": 0})
            with self.assertRaisesRegex(ValueError, "global mute and Bus B phase"):
                coordinator.canonicalise({"routeIov": 0x5A, "routeSlots": 1, "routeMisc": 4})

    def test_failed_apply_keeps_desired_state_for_recovery(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            coordinator = FirmwareRouteCoordinator(temp_dir)
            with mock.patch("backend.firmware_route_state.apply_route_bytes", side_effect=RuntimeError("link down")):
                with self.assertRaisesRegex(RuntimeError, "link down"):
                    coordinator.apply_structured({"routeIov": 0x5A, "routeSlots": 1, "routeMisc": 0})

            state = coordinator.status()
            self.assertEqual(state["status"], "unknown")
            self.assertEqual(state["desired"], {"routeIov": 0x5A, "routeSlots": 1, "routeMisc": 0xC0})
            self.assertIn("link down", state["lastError"])

    def test_restore_uses_safe_fallback_and_unsafe_state_requires_force(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            coordinator = FirmwareRouteCoordinator(temp_dir)
            with mock.patch("backend.firmware_route_state.apply_route_bytes", side_effect=self._applier) as apply_route:
                result = coordinator.restore()
                self.assertEqual(result["routeIov"], 0x5A)
                self.assertEqual(result["routeSlots"], 0x01)
                self.assertEqual(result["routeMisc"], 0xC0)
                coordinator.mark_unsafe(reason="diagnostic relay command")
                self.assertTrue(coordinator.restore(force=False)["skipped"])
                coordinator.restore(force=True)

            self.assertEqual(apply_route.call_count, 2)
            self.assertFalse(coordinator.status()["recoverySuppressed"])

    def test_misc_updates_preserve_the_concrete_topology(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            coordinator = FirmwareRouteCoordinator(temp_dir)
            with mock.patch("backend.firmware_route_state.apply_route_bytes", side_effect=self._applier) as apply_route:
                coordinator.apply_structured({"routeIov": 0x5A, "routeSlots": 0x0E, "routeMisc": 0})
                coordinator.update_misc(global_mute=True, bus_b_phase_invert=True)

            sent = apply_route.call_args_list[-1].args[:3]
            self.assertEqual(sent, (0x5A, 0x0E, 0x03))

    def test_repeated_route_control_update_skips_when_state_is_known(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            coordinator = FirmwareRouteCoordinator(temp_dir)
            with mock.patch("backend.firmware_route_state.apply_route_bytes", side_effect=self._applier) as apply_route:
                coordinator.apply_structured({"routeIov": 0x5A, "routeSlots": 0x0E, "routeMisc": 0})
                first = coordinator.update_misc(global_mute=True)
                second = coordinator.update_misc(global_mute=True)

            self.assertEqual(apply_route.call_count, 2)
            self.assertFalse(first.get("skipped", False))
            self.assertTrue(second["skipped"])
            self.assertEqual(second["routeMisc"], 0x01)

    def test_structured_route_can_skip_a_confirmed_identical_ack(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            coordinator = FirmwareRouteCoordinator(temp_dir)
            route = {"routeIov": 0x5A, "routeSlots": 0x0E, "routeMisc": 0}
            with mock.patch(
                "backend.firmware_route_state.apply_route_bytes",
                side_effect=self._applier,
            ) as apply_route:
                coordinator.apply_structured(route)
                repeated = coordinator.apply_structured(
                    route,
                    skip_if_unchanged=True,
                )

            apply_route.assert_called_once()
            self.assertTrue(repeated["skipped"])

    def test_repeated_virtual_loop_update_still_transmits(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            coordinator = FirmwareRouteCoordinator(temp_dir)
            with mock.patch("backend.firmware_route_state.apply_route_bytes", side_effect=self._applier) as apply_route:
                coordinator.apply_structured({"routeIov": 0x5A, "routeSlots": 0x0E, "routeMisc": 0})
                coordinator.update_virtual_loops(virtual_loop_1_enabled=False)
                coordinator.update_virtual_loops(virtual_loop_1_enabled=False)

            self.assertEqual(apply_route.call_count, 3)
            self.assertEqual(apply_route.call_args_list[-1].args[:3], (0x5A, 0x0E, 0x00))

    def test_identical_route_still_applies_bus_mixer_targets_without_relays(self) -> None:
        with tempfile.TemporaryDirectory() as root:
            coordinator = FirmwareRouteCoordinator(root)
            route = {"routeIov": 21, "routeSlots": 242, "routeMisc": 192}
            with (
                mock.patch("backend.firmware_route_state.apply_route_bytes", side_effect=self._applier) as apply_route,
                mock.patch("backend.firmware_route_state.mixer_set") as mixer,
            ):
                coordinator.apply_structured(route)
                result = coordinator.apply_structured({**route, "mixerTargets": [{"bus": "b", "attenuationDb": 12, "mute": True}]}, skip_if_unchanged=True)
                self.assertTrue(result["skipped"])
                apply_route.assert_called_once()
                mixer.assert_called_once()
                self.assertEqual(mixer.call_args.args, ("b",))
                self.assertEqual(mixer.call_args.kwargs["attenuation_db"], 12)
                self.assertTrue(mixer.call_args.kwargs["mute"])
                self.assertTrue(mixer.call_args.kwargs["skip_if_unchanged"])

    def test_route_lease_rejects_unknown_pending_or_suppressed_state(self) -> None:
        connection = mock.patch("backend.firmware_route_state.firmware_connection", return_value=object())
        connection_mock = connection.start()
        self.addCleanup(connection.stop)
        with tempfile.TemporaryDirectory() as root:
            coordinator = FirmwareRouteCoordinator(root)
            route = {"routeIov": 21, "routeSlots": 242, "routeMisc": 192}
            with mock.patch("backend.firmware_route_state.apply_route_bytes", side_effect=self._applier):
                coordinator.apply_structured(route)
            with coordinator.retain_applied_route(route) as retained:
                self.assertTrue(retained)
            state = coordinator.status()
            for changed in ({"status": "unknown"}, {"status": "pending"}, {"prepared": {"guard": 1}}, {"recoverySuppressed": True}):
                with self.subTest(changed=changed):
                    coordinator._save({**state, **changed})
                    with coordinator.retain_applied_route(route) as retained:
                        self.assertFalse(retained)
            coordinator._save(state)
            connection_mock.return_value = object()
            with coordinator.retain_applied_route(route) as retained:
                self.assertFalse(retained)

    def test_partial_route_record_preserves_slots_for_iov_only_writes(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            coordinator = FirmwareRouteCoordinator(temp_dir)
            with mock.patch("backend.firmware_route_state.apply_route_bytes", side_effect=self._applier):
                coordinator.apply_structured({"routeIov": 0x50, "routeSlots": 0x0E, "routeMisc": 0})

            state = coordinator.record_applied_route_fragment(
                route_iov=0x58,
                route_slots=0,
                route_misc=0x01,
            )

            self.assertEqual(state["desired"], {"routeIov": 0x58, "routeSlots": 0x0E, "routeMisc": 0x01})
            self.assertEqual(state["applied"], {"routeIov": 0x58, "routeSlots": 0x0E, "routeMisc": 0x01})
            self.assertEqual(state["status"], "known")

    def test_mixer_route_helpers_preserve_topology_and_mirror_misc_state(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            coordinator = FirmwareRouteCoordinator(temp_dir)
            with mock.patch("backend.firmware_route_state.apply_route_bytes", side_effect=self._applier) as apply_route:
                coordinator.apply_structured({"routeIov": 0x50, "routeSlots": 0x0E, "routeMisc": 0})
                coordinator.update_virtual_loops(virtual_loop_1_enabled=False, virtual_loop_2_enabled=True)
                mirrored = coordinator.record_misc_applied(global_mute=True, bus_b_phase_invert=True)

            sent = apply_route.call_args_list[-1].args[:3]
            self.assertEqual(sent, (0x58, 0x0E, 0x00))
            self.assertEqual(mirrored["desired"], {"routeIov": 0x58, "routeSlots": 0x0E, "routeMisc": 0x03})
            self.assertEqual(coordinator.status()["applied"], {"routeIov": 0x58, "routeSlots": 0x0E, "routeMisc": 0x03})

    def test_mixer_route_helper_can_suppress_recovery_after_timeout(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            coordinator = FirmwareRouteCoordinator(temp_dir)
            with mock.patch("backend.firmware_route_state.apply_route_bytes", side_effect=self._applier):
                coordinator.apply_structured({"routeIov": 0x50, "routeSlots": 0x0E, "routeMisc": 0})

            with mock.patch("backend.firmware_route_state.apply_route_bytes", side_effect=RuntimeError("no ACP response")):
                with self.assertRaisesRegex(RuntimeError, "no ACP response"):
                    coordinator.update_virtual_loops(
                        virtual_loop_1_enabled=False,
                        suppress_recovery_on_error=True,
                    )

            state = coordinator.status()
            self.assertEqual(state["status"], "unknown")
            self.assertTrue(state["recoverySuppressed"])
            self.assertEqual(state["desired"]["routeIov"], 0x58)

    def test_runtime_rpcs_use_the_context_coordinator(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            context = BackendContext(data_root=temp_dir)
            context.firmware_routes.apply_structured = mock.Mock(return_value={"routeIov": 0x5A})
            context.firmware_routes.restore = mock.Mock(return_value={"routeIov": 0x5A})
            apply_result = dispatch(
                "runtime.firmwareRoute.apply",
                params={"route": {"routeIov": 0x5A, "routeSlots": 1, "routeMisc": 0}},
                context=context,
            )
            restore_result = dispatch("runtime.firmwareRoute.restore", context=context)

            self.assertEqual(apply_result["firmware"]["routeIov"], 0x5A)
            self.assertEqual(restore_result["firmware"]["routeIov"], 0x5A)
            context.firmware_routes.apply_structured.assert_called_once_with(
                {"routeIov": 0x5A, "routeSlots": 1, "routeMisc": 0},
                group="firmware",
                source="Preset FIRMWARE Firmware Route",
                port=None,
                baudrate=None,
                timeout=0.25,
                skip_if_unchanged=True,
            )
            context.firmware_routes.restore.assert_called_once_with(force=True, group="recovery", port=None, baudrate=None)



class IndependentRoutePersistenceTests(unittest.TestCase):
    def test_capabilities_rpc_surfaces_incompatibility_warning(self):
        capabilities = {"independentVirtualRouting": False, "guardedRouteActivation": True, "warning": "Update firmware"}
        with tempfile.TemporaryDirectory() as directory, mock.patch(
            "backend.artemis_acp_runtime.firmware_route_capabilities", return_value=capabilities,
        ):
            result = dispatch("runtime.firmwareRoute.capabilities", context=BackendContext(data_root=directory))
        self.assertEqual(result["firmwareRouteCapabilities"], capabilities)

    def test_independent_wire_bytes_keep_retired_bypass_bits_set(self):
        route = normalise_full_route(0x50, 1, 0xC0, virtual_route=(2, 6))
        self.assertEqual(route.route_iov, 0x50)
        self.assertEqual(route.wire_bytes, (0x5A, 1, 0xC0))

    def test_capability_rejection_does_not_leave_a_phantom_pending_guard(self):
        from backend.artemis_acp_runtime import VirtualRoutingNotSupported
        route = {"routeIov": 0x50, "routeSlots": 1, "routeMisc": 0xC0, "virtualRoute": {"v1": 2, "v2": 6}}
        with tempfile.TemporaryDirectory() as directory:
            coordinator = FirmwareRouteCoordinator(directory)
            with mock.patch("backend.firmware_route_state.prepare_route_bytes", side_effect=VirtualRoutingNotSupported("incompatible")):
                with self.assertRaises(VirtualRoutingNotSupported):
                    coordinator.prepare_structured(route)
            self.assertIsNone(coordinator.status()["prepared"])
            self.assertEqual(coordinator.apply_structured(route, dry_run=True)["applied"]["virtualRoute"], {"v1": 2, "v2": 6})

    def test_editor_structured_route_preserves_virtual_sites_without_explicit_slots(self):
        route = {
            "routeIov": 0x50, "stateCode": "00000000",
            "inputRouting": {"A": 1, "B": 2}, "outputRouting": {"A": 1, "B": 2},
            "busASlots": [], "busBSlots": [], "loopBypass": {},
            "virtualLoop1Enabled": True, "virtualLoop2Enabled": True,
            "virtualRoute": {"v1": 2, "v2": 6},
        }
        with tempfile.TemporaryDirectory() as directory:
            result = FirmwareRouteCoordinator(directory).apply_structured(route, dry_run=True)
        self.assertEqual(result["applied"]["routeIov"], 0x50)
        self.assertEqual(result["applied"]["routeSlots"], 1)
        self.assertEqual(result["applied"]["effectiveVirtualRoute"], {"v1": 2, "v2": 6})
        self.assertEqual(result["routeState"]["desired"]["virtualRoute"], {"v1": 2, "v2": 6})
        self.assertIn("virtual-prepare A_MID B_POST", result["routeCommand"])

    def test_bypass_mute_restore_and_restart_preserve_insertion_sites(self):
        with tempfile.TemporaryDirectory() as directory:
            coordinator = FirmwareRouteCoordinator(directory)
            route = {"routeIov": 0x50, "routeSlots": 1, "routeMisc": 0xC0, "virtualRoute": {"v1": 2, "v2": 6}}
            coordinator.apply_structured(route, dry_run=True)
            bypassed = coordinator.update_virtual_loops(virtual_loop_1_enabled=False, dry_run=True)
            self.assertEqual(bypassed["applied"]["virtualRoute"], {"v1": 2, "v2": 6})
            self.assertEqual(bypassed["applied"]["effectiveVirtualRoute"], {"v1": 0, "v2": 6})
            coordinator.update_misc(global_mute=True, dry_run=True)
            restarted = FirmwareRouteCoordinator(directory)
            result = restarted.update_route_controls(virtual_loop_1_enabled=True, global_mute=False, dry_run=True)
            self.assertEqual(result["applied"]["effectiveVirtualRoute"], {"v1": 2, "v2": 6})
            self.assertEqual(restarted.restore(dry_run=True)["routeState"]["desired"], route)

    def test_prepared_route_matches_virtual_positions_and_persists_them(self):
        with tempfile.TemporaryDirectory() as directory:
            coordinator = FirmwareRouteCoordinator(directory)
            route = {"routeIov": 0x50, "routeSlots": 1, "routeMisc": 0xC0, "virtualRoute": {"v1": 1, "v2": 4}}
            prepared = coordinator.prepare_structured(route, dry_run=True)
            forged = {**prepared, "target": {**prepared["target"], "virtualRoute": {"v1": 3, "v2": 6}}}
            with self.assertRaisesRegex(RuntimeError, "target is stale"):
                coordinator.commit_prepared(forged, dry_run=True)
            result = FirmwareRouteCoordinator(directory).commit_prepared(prepared, dry_run=True)
            self.assertEqual(result["routeState"]["applied"], route)

    def test_position_only_change_is_not_skipped(self):
        with tempfile.TemporaryDirectory() as directory:
            coordinator = FirmwareRouteCoordinator(directory)
            route = {"routeIov": 0x50, "routeSlots": 1, "routeMisc": 0xC0, "virtualRoute": {"v1": 1, "v2": 4}}
            coordinator.apply_structured(route, dry_run=True)
            result = coordinator.apply_structured({**route, "virtualRoute": {"v1": 2, "v2": 4}}, skip_if_unchanged=True, dry_run=True)
            self.assertFalse(result.get("skipped", False))
            self.assertEqual(result["applied"]["virtualRoute"], {"v1": 2, "v2": 4})

if __name__ == "__main__":
    unittest.main()
