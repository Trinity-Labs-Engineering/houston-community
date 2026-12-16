"""Firmware preparation can overlap planning, but never live engine writes."""

from concurrent.futures import Future
import threading
from types import SimpleNamespace
import unittest
from unittest import mock

from backend.audio_session import ResidentAudioSession
from models.objects.base.lib.pytarix.models._board_engine import Pedalboard
from models.objects.base.lib.pytarix.models.pedals.rpc.rpc import RpcRemoteError
try:
    from .test_audio_session import FakeClock, FakeGraph, FakeRoutes, FakeSocket
except ImportError:  # unittest discovery imports test modules without a package.
    from test_audio_session import FakeClock, FakeGraph, FakeRoutes, FakeSocket


class GuardedSocket(FakeSocket):
    def __init__(self, lane, events, acknowledged):
        super().__init__(lane, events)
        self.acknowledged = acknowledged

    def request(self, method, params, **kwargs):
        if method in {"set_scene", "set_scene_muted"}:
            if not self.acknowledged.is_set():
                self.events.append(("unguarded_write", self.stack_id, method))
                raise AssertionError("live scene write preceded firmware acknowledgement")
        return super().request(method, params, **kwargs)

    def notify(self, method, params):
        if not self.acknowledged.is_set():
            self.events.append(("unguarded_write", self.stack_id, method))
            raise AssertionError("live notification preceded firmware acknowledgement")
        super().notify(method, params)


class GuardedScenePlanningTests(unittest.TestCase):
    def setUp(self):
        self.events = []
        self.acknowledged = threading.Event()
        self.release_prepare = threading.Event()
        self.prepare_started = threading.Event()
        self.workers = []
        self.routes = FakeRoutes(self.events)
        self.routes.guarded_supported = True
        self.clock = FakeClock()
        self.context = SimpleNamespace(
            firmware_routes=self.routes, runtime_services={},
            runtime_services_lock=threading.RLock(), runtime_virtual_configs={},
        )
        self.sockets = {
            7000: GuardedSocket("primary", self.events, self.acknowledged),
            7001: GuardedSocket("secondary", self.events, self.acknowledged),
        }
        self.session = ResidentAudioSession(
            self.context, socket_factory=lambda port, **kwargs: self.sockets[int(port)],
            sleep=self.clock.sleep, monotonic=self.clock.monotonic,
            state_timeout=0.05, ready_timeout=0.05,
            graph_client_factory=lambda: FakeGraph(self.events),
            timing_reporter=lambda *args, **kwargs: None,
        )
        self.addCleanup(self.session.shutdown_service)
        self.addCleanup(self._finish_workers)

    def _finish_workers(self):
        self.release_prepare.set()
        for worker in self.workers:
            worker.join(timeout=3)
            self.assertFalse(worker.is_alive(), "scene worker failed to terminate")
        self.assertFalse(any(event[0] == "unguarded_write" for event in self.events),
                         "an engine write was attempted before firmware acknowledgement")

    def _start(self, action):
        outcomes = []

        def run():
            try:
                outcomes.append(action())
            except Exception as exc:
                outcomes.append(exc)

        worker = threading.Thread(target=run)
        self.workers.append(worker)
        worker.start()
        return worker, outcomes

    def _activate(self):
        return self.session.activate(
            {"routeIov": 0, "routeSlots": 1, "routeMisc": 0},
            primary=[{"id": "chorus"}], secondary=[{"id": "delay"}],
            stack_pool={}, resident_stacks_prepared=True,
        )

    def _blocked_prepare(self, *, fail=False):
        original = self.routes.prepare_structured

        def prepare(*args, **kwargs):
            self.prepare_started.set()
            if not self.release_prepare.wait(timeout=3):
                raise TimeoutError("test did not release firmware preparation")
            if fail:
                raise RuntimeError("PREPARE acknowledgement lost")
            response = original(*args, **kwargs)
            self.events.append(("guard_ack",))
            self.acknowledged.set()
            return response

        return mock.patch.object(self.routes, "prepare_structured", side_effect=prepare)

    def _live_writes(self):
        return [event for event in self.events if event[0] == "notify" or (
            event[0] == "request" and event[2] in {"set_scene", "set_scene_muted"}
        )]

    def test_both_lanes_plan_before_ack_but_publish_only_after_ack(self):
        planned = {lane: threading.Event() for lane in ("primary", "secondary")}
        patches = []
        for lane, port in (("primary", 7000), ("secondary", 7001)):
            board = self.session._config_for_stack(lane, self.sockets[port])._board
            original = board._normalized_sync_pedals

            def normalize(source, *, lane=lane, original=original):
                result = original(source)
                planned[lane].set()
                return result

            patches.append(mock.patch.object(board, "_normalized_sync_pedals", side_effect=normalize))
        with self._blocked_prepare(), patches[0], patches[1]:
            worker, outcomes = self._start(self._activate)
            self.assertTrue(self.prepare_started.wait(timeout=2))
            for event in planned.values():
                self.assertTrue(event.wait(timeout=2))
            self.assertEqual(self._live_writes(), [])
            self.assertTrue(worker.is_alive())
            self.release_prepare.set()
            worker.join(timeout=3)

        self.assertFalse(worker.is_alive())
        self.assertEqual(len(outcomes), 1)
        self.assertIsInstance(outcomes[0], dict)
        self.assertTrue(self._live_writes())
        self.assertTrue(any(event[0] == "route_commit" for event in self.events))
        self.assertEqual(outcomes[0]["latestTimings"]["routePrepareOverlapped"], 1.0)

    def test_prepared_split_is_under_guard_before_both_lane_writes(self):
        with self._blocked_prepare(), mock.patch.object(
            self.session, "_can_reuse_active_graph", return_value=True,
        ), mock.patch.object(self.session._splits, "apply",
                             side_effect=lambda *a, **kw: self.events.append(("split",))) as apply:
            self.release_prepare.set()
            self._activate()
        names = [event[0] for event in self.events]
        self.assertLess(names.index("guard_ack"), names.index("split"))
        for write in self._live_writes():
            self.assertLess(names.index("split"), self.events.index(write))
        self.assertLess(names.index("split"), names.index("route_commit"))
        self.assertTrue(apply.call_args_list[0].kwargs["guarded"])

    def test_failed_prepared_split_holds_guard_and_blocks_both_lanes(self):
        with self._blocked_prepare(), mock.patch.object(
            self.session, "_can_reuse_active_graph", return_value=True,
        ), mock.patch.object(self.session._splits, "apply", side_effect=RuntimeError("split unavailable")):
            self.release_prepare.set()
            with self.assertRaisesRegex(RuntimeError, "split unavailable"):
                self._activate()
        self.assertEqual(self._live_writes(), [])
        self.assertFalse(any(event[0] == "route_commit" for event in self.events))
        self.assertTrue(self.session.status()["lastSceneFailure"]["guardProtected"])

    def test_failed_prepare_never_writes_either_engine(self):
        with self._blocked_prepare(fail=True):
            worker, outcomes = self._start(self._activate)
            self.assertTrue(self.prepare_started.wait(timeout=2))
            self.release_prepare.set()
            worker.join(timeout=3)

        self.assertIsInstance(outcomes[0], RuntimeError)
        self.assertIn("PREPARE acknowledgement lost", str(outcomes[0]))
        self.assertEqual(self._live_writes(), [])
        self.assertFalse(any(event[0] == "route_commit" for event in self.events))
        self.assertEqual(self.session.status()["lastSceneFailure"]["phase"], "route-prepare")

    def test_planning_failure_joins_prepare_before_next_transition(self):
        failed_planning = threading.Event()
        original_sync = self.session._sync_stacks
        call_count = 0

        def sync(*args, **kwargs):
            nonlocal call_count
            call_count += 1
            if call_count == 1:
                failed_planning.set()
                raise ValueError("invalid scene during planning")
            return original_sync(*args, **kwargs)

        with self._blocked_prepare() as prepare, mock.patch.object(
            self.session, "_sync_stacks", side_effect=sync,
        ):
            first, first_outcomes = self._start(self._activate)
            self.assertTrue(self.prepare_started.wait(timeout=2))
            self.assertTrue(failed_planning.wait(timeout=2))
            # The first worker must still own serialization while PREPARE is
            # outstanding, even though its Python planning already failed.
            acquired = self.session._transition_lock.acquire(blocking=False)
            if acquired:
                self.session._transition_lock.release()
            self.assertFalse(acquired)
            second, second_outcomes = self._start(self._activate)
            self.assertEqual(prepare.call_count, 1)
            self.assertEqual(self._live_writes(), [])
            self.release_prepare.set()
            first.join(timeout=3)
            second.join(timeout=3)

        self.assertIsInstance(first_outcomes[0], RuntimeError)
        self.assertIn("invalid scene during planning", str(first_outcomes[0]))
        self.assertIsInstance(second_outcomes[0], dict)
        self.assertEqual(prepare.call_count, 2)

    def test_board_boot_reset_waits_for_guard(self):
        board = Pedalboard(enable_runtime=True, sock=self.sockets[7000])
        board._boot_amp_visible = True
        entered = threading.Event()

        def gate():
            entered.set()
            self.release_prepare.wait(timeout=3)
            self.acknowledged.set()

        worker, outcomes = self._start(lambda: board.sync(
            [{"id": "chorus"}], externally_muted=True, before_scene_commit=gate,
        ))
        self.assertTrue(entered.wait(timeout=2))
        self.assertEqual(self._live_writes(), [])
        self.release_prepare.set()
        worker.join(timeout=3)
        self.assertIsInstance(outcomes[0], list)
        self.assertFalse(board._boot_amp_visible)

    def test_every_reconnect_cleanup_batch_obeys_guard(self):
        sock = self.sockets[7000]
        sock.connection_generation = 1
        board = Pedalboard(enable_runtime=True, sock=sock)
        board._runtime_socket_generation = 0
        entered = threading.Event()
        gate_calls = []

        def gate():
            gate_calls.append(True)
            entered.set()
            self.release_prepare.wait(timeout=3)
            self.acknowledged.set()

        worker, outcomes = self._start(lambda: board.sync(
            [{"id": "chorus"}], externally_muted=True, before_scene_commit=gate,
        ))
        self.assertTrue(entered.wait(timeout=2))
        self.assertEqual(self._live_writes(), [])
        self.release_prepare.set()
        worker.join(timeout=3)
        self.assertIsInstance(outcomes[0], list)
        self.assertGreaterEqual(len(gate_calls), sum(
            event[0] == "request" for event in self._live_writes()
        ))
        self.assertIsNone(board._before_scene_commit)

    def test_authoritative_cold_replay_gates_cleanup_and_rebuild_batches(self):
        sock = self.sockets[7000]
        board = Pedalboard(enable_runtime=True, sock=sock)
        self.acknowledged.set()
        board.sync([{"id": "chorus"}], externally_muted=True)
        sock.parameter_ids = frozenset(
            name for event in self._live_writes()
            if event[0] == "request" for name in event[3][::2]
        )
        self.events.clear()
        self.acknowledged.clear()
        entered = threading.Event()
        calls = []

        def gate():
            calls.append(True)
            entered.set()
            self.release_prepare.wait(timeout=3)
            self.acknowledged.set()

        worker, outcomes = self._start(lambda: board.sync(
            [{"id": "chorus"}], externally_muted=True,
            reconcile_runtime_inventory=True, before_scene_commit=gate,
        ))
        self.assertTrue(entered.wait(timeout=2))
        self.assertEqual(self._live_writes(), [])
        self.release_prepare.set()
        worker.join(timeout=3)
        self.assertIsInstance(outcomes[0], list)
        self.assertGreaterEqual(len(calls), 2)
        self.assertGreaterEqual(len(calls), sum(
            event[0] == "request" for event in self._live_writes()
        ))

    def test_failed_guard_cannot_be_swallowed_by_legacy_amp_removal(self):
        board = Pedalboard(enable_runtime=True, sock=self.sockets[7000])
        controller = mock.Mock()
        board._amp_controller = controller
        board._begin_scene_parameter_transaction(
            before_scene_commit=mock.Mock(side_effect=RuntimeError("guard failed")),
        )
        with self.assertRaisesRegex(RuntimeError, "guard failed"):
            board._deactivate_amp()
        controller.remove.assert_not_called()
        self.assertEqual(self._live_writes(), [])
        board._abort_scene_parameter_transaction()

    def test_legacy_notification_fallback_is_behind_same_guard(self):
        sock = self.sockets[7000]
        sock.parameter_ids = frozenset({"test.gain"})
        original_request = sock.request

        def legacy_request(method, params, **kwargs):
            if method in {"set_scene", "set_scene_muted"}:
                if not self.acknowledged.is_set():
                    raise AssertionError("legacy fallback attempted before guard")
                raise RpcRemoteError({"code": -32601, "message": "method missing"})
            if method == "get":
                return SimpleNamespace(result={params[0]: 0.5})
            return original_request(method, params, **kwargs)

        board = Pedalboard(enable_runtime=True, sock=sock)
        guard = Future()
        entered = threading.Event()

        def gate():
            entered.set()
            return guard.result(timeout=3)

        board._begin_scene_parameter_transaction(
            externally_muted=True, before_scene_commit=gate,
        )
        board._notify_set("test.gain", 0.5)
        with mock.patch.object(sock, "request", side_effect=legacy_request):
            worker, outcomes = self._start(board._finish_scene_parameter_transaction)
            self.assertTrue(entered.wait(timeout=2))
            self.assertEqual(self._live_writes(), [])
            self.acknowledged.set()
            guard.set_result(None)
            worker.join(timeout=3)
        self.assertIsInstance(outcomes[0], dict)
        self.assertTrue(outcomes[0]["legacyFallback"])
        self.assertTrue(self._live_writes())


if __name__ == "__main__":
    unittest.main()
