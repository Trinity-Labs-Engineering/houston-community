from contextlib import contextmanager
from copy import deepcopy
from types import SimpleNamespace
import tempfile
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
import unittest
from unittest import mock

from backend.audio_session import ResidentAudioSession, route_input_gate_lanes
from backend.firmware_route_state import FirmwareRouteCoordinator


POST = {"routeIov": 18, "routeSlots": 242, "routeMisc": 64,
        "virtualRoute": {"v1": 6, "v2": 0},
        "physicalOrder": {"A": [1, 2, 3, 4, 5], "B": [3, 2, 1]}}
MID = {**POST, "virtualRoute": {"v1": 5, "v2": 0}}


class RouteInputGuardTests(unittest.TestCase):
    def test_live_split_edits_can_use_the_acknowledged_muted_topology(self):
        with tempfile.TemporaryDirectory() as directory:
            coordinator = FirmwareRouteCoordinator(directory)
            with self.assertRaisesRegex(RuntimeError, "confirmed audio route"):
                with coordinator.locked_applied_route():
                    self.fail("Unconfirmed route was offered for a split edit")
            route = {"routeIov": 0x50, "routeSlots": 1, "routeMisc": 0xC0,
                     "virtualRoute": {"v1": 1, "v2": 4}}
            muted = {**route, "routeMisc": 0xC1}
            with mock.patch("backend.firmware_route_state.prepare_route_bytes",
                            return_value={"guard": 1, "applied": muted}):
                coordinator.prepare_structured(route)
            with coordinator.locked_applied_route() as applied:
                self.assertEqual(applied["virtualRoute"], route["virtualRoute"])
                self.assertEqual(applied["routeMisc"], muted["routeMisc"])

    def test_route_changes_and_unchanged_virtual_scenes(self):
        self.assertEqual(route_input_gate_lanes(POST, MID), ("primary",))
        self.assertEqual(route_input_gate_lanes(POST, {**POST, "routeMisc": 192}), ("primary",))
        virtual = {"routeIov": 16, "routeSlots": 1, "routeMisc": 192,
                   "virtualRoute": {"v1": 3, "v2": 6}}
        self.assertEqual(route_input_gate_lanes(virtual, deepcopy(virtual)), ())
        self.assertEqual(route_input_gate_lanes(virtual, {**virtual, "routeMisc": 193}), ())
        self.assertEqual(route_input_gate_lanes(None, MID), ())
        self.assertEqual(route_input_gate_lanes({"routeIov": 16}, MID), ())
        self.assertEqual(route_input_gate_lanes(virtual, MID), ("primary", "secondary"))

    def test_relay_failure_retains_input_hold_until_successful_recovery(self):
        with tempfile.TemporaryDirectory() as directory:
            context = SimpleNamespace(firmware_routes=FirmwareRouteCoordinator(directory))
            events = []
            def request(method, params):
                events.append((method, params[0]))
                return {"held": bool(params[0])}
            socket = SimpleNamespace(request=request)
            session = ResidentAudioSession(context, socket_factory=lambda *a, **k: socket)
            try:
                with mock.patch.object(session, "_can_reuse_active_graph", return_value=True):
                    with self.assertRaisesRegex(RuntimeError, "relay failed"):
                        with session.guard_route_inputs(POST, MID):
                            events.append(("relay", 1))
                            raise RuntimeError("relay failed")
                    self.assertEqual(events, [("route_input_hold", 1), ("relay", 1)])
                    # Recovery might carry an unchanged route but still owns a hold.
                    with session.guard_route_inputs(MID, MID):
                        events.append(("recovery", 1))
                    self.assertEqual(events[-3:], [("route_input_hold", 1),
                                                   ("recovery", 1), ("route_input_hold", 0)])
                    self.assertFalse(session._route_input_held)
            finally:
                session._executor.shutdown(wait=True)

    def test_both_gates_can_ack_with_one_free_worker(self):
        both = Barrier(2)

        def request(method, params):
            both.wait(timeout=2)
            return {"held": bool(params[0])}

        with tempfile.TemporaryDirectory() as directory:
            context = SimpleNamespace(firmware_routes=FirmwareRouteCoordinator(directory))
            socket = SimpleNamespace(request=request)
            session = ResidentAudioSession(context, socket_factory=lambda *a, **k: socket)
            target = {**MID, "virtualRoute": {"v1": 3, "v2": 6}}
            try:
                with ThreadPoolExecutor(max_workers=1) as available, \
                     mock.patch.object(session, "_executor", available), \
                     mock.patch.object(session, "_can_reuse_active_graph", return_value=True):
                    with session.guard_route_inputs(POST, target):
                        self.assertEqual(session._route_input_held, {"primary", "secondary"})
                    self.assertFalse(session._route_input_held)
            finally:
                session._executor.shutdown(wait=True)

    def test_coordinator_wraps_editor_and_prepare(self):
        for prepared in (False, True):
            with self.subTest(prepared=prepared), tempfile.TemporaryDirectory() as directory:
                coordinator = FirmwareRouteCoordinator(directory)
                events = []
                @contextmanager
                def guard(before, after):
                    events.append("hold")
                    yield
                    events.append("release")
                coordinator.input_guard = guard
                def transmit(*args, **kwargs):
                    events.append("relay")
                    return {"guard": 1, "applied": {"routeIov": 0x5A, "routeSlots": 1,
                                                    "routeMisc": 0xC1 if prepared else 0xC0}}
                path = "prepare_route_bytes" if prepared else "apply_route_bytes"
                with mock.patch("backend.firmware_route_state." + path, side_effect=transmit):
                    method = coordinator.prepare_structured if prepared else coordinator.apply_structured
                    method({"routeIov": 0x5A, "routeSlots": 1, "routeMisc": 0xC0})
                self.assertEqual(events, ["hold", "relay", "release"])

    def test_gate_ack_failure_does_not_move_relays(self):
        with tempfile.TemporaryDirectory() as directory:
            context = SimpleNamespace(firmware_routes=FirmwareRouteCoordinator(directory))
            socket = SimpleNamespace(request=lambda *args: {"held": False})
            session = ResidentAudioSession(context, socket_factory=lambda *a, **k: socket)
            try:
                with mock.patch.object(session, "_can_reuse_active_graph", return_value=True):
                    with self.assertRaisesRegex(RuntimeError, "endpoint"):
                        with session.guard_route_inputs(POST, MID):
                            self.fail("Relays moved before the input was protected")
                    self.assertEqual(session._route_input_held, {"primary"})
            finally:
                session._executor.shutdown(wait=True)

    def test_release_is_retried_once_after_confirmed_switch_only(self):
        with tempfile.TemporaryDirectory() as directory:
            ctx = SimpleNamespace(firmware_routes=FirmwareRouteCoordinator(directory))
            request = mock.Mock(side_effect=[{"held": True}, TimeoutError(), {"held": False}])
            socket = SimpleNamespace(request=request)
            session = ResidentAudioSession(ctx, socket_factory=lambda *a, **k: socket)
            self.addCleanup(session._executor.shutdown)
            with mock.patch.object(session, "_can_reuse_active_graph", return_value=True):
                with session.guard_route_inputs(POST, MID):
                    self.assertEqual(request.call_count, 1)
            self.assertEqual([c.args[1] for c in request.call_args_list], [[1], [0], [0]])
            self.assertFalse(session._route_input_held)
