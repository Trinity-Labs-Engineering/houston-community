from __future__ import annotations

from contextlib import contextmanager
import json
import os
import tempfile
import threading
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

from backend.audio_recovery import (
    ManagedGuitarixRecovery,
    ProcessIdentity,
    load_saved_virtual_stacks,
    probe_guitarix_processes,
    recover_context_audio,
    start_managed_audio_recovery,
)


def _identity(pid: int, start_ticks: int) -> ProcessIdentity:
    return ProcessIdentity(pid=pid, start_ticks=start_ticks)


def _pair(first: ProcessIdentity, second: ProcessIdentity) -> dict[str, ProcessIdentity]:
    return {"primary": first, "secondary": second}


class _AckSocket:
    def notify(self, _method: str, _params: list[object]) -> None:
        return None

    def request(self, method: str, params: list[object]):
        if method != "set_scene":
            raise AssertionError(f"unexpected Guitarix request {method!r}")
        return SimpleNamespace(result={
            "applied": len(params) // 2,
            "topologyChanged": False,
            "chainCommitted": False,
            "chainSettled": True,
        })


class ManagedAudioRecoveryTests(unittest.TestCase):
    def test_process_probe_matches_exact_rpc_ports_and_start_identity(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            proc_root = Path(temp_dir)
            for pid, port, ticks, comm in (
                (101, 7000, 1001, "guitarix"),
                (102, 7001, 1002, "guitarix"),
                (103, 7999, 1003, "guitarix"),
                (104, 7000, 1004, "not-guitarix"),
            ):
                process = proc_root / str(pid)
                process.mkdir()
                (process / "comm").write_text(f"{comm}\n", encoding="utf-8")
                (process / "cmdline").write_bytes(
                    b"\0".join((b"/usr/bin/guitarix", b"-N", b"-p", str(port).encode(), b""))
                )
                # Suffix starts at field 3. starttime is field 22/index 19.
                suffix = ["S", *(["0"] * 18), str(ticks)]
                (process / "stat").write_text(
                    f"{pid} (guitarix) {' '.join(suffix)}\n",
                    encoding="utf-8",
                )

            found = probe_guitarix_processes(proc_root=proc_root)

        self.assertEqual(found, _pair(_identity(101, 1001), _identity(102, 1002)))

    def test_stable_restart_recovers_once_and_does_not_repeat(self) -> None:
        baseline = _pair(_identity(10, 100), _identity(20, 200))
        restarted = _pair(_identity(11, 110), _identity(20, 200))
        current = dict(baseline)
        recovered: list[dict[str, ProcessIdentity]] = []
        worker = ManagedGuitarixRecovery(
            lambda identities, _cancel: recovered.append(dict(identities)) or True,
            probe=lambda: current,
            stable_samples=2,
        )

        self.assertFalse(worker.poll_once(now=0.0))
        current = dict(restarted)
        self.assertFalse(worker.poll_once(now=1.0))
        self.assertTrue(worker.poll_once(now=2.0))
        self.assertFalse(worker.poll_once(now=3.0))

        self.assertEqual(recovered, [restarted])
        self.assertEqual(worker.status()["state"], "monitoring")

    def test_backend_starting_during_restart_recovers_first_complete_pair(self) -> None:
        current: dict[str, ProcessIdentity] = {"primary": _identity(10, 100)}
        recover = mock.Mock(return_value=True)
        worker = ManagedGuitarixRecovery(
            lambda identities, _cancel: recover(identities),
            probe=lambda: current,
            stable_samples=2,
        )

        self.assertFalse(worker.poll_once(now=0.0))
        current = _pair(_identity(10, 100), _identity(21, 210))
        self.assertFalse(worker.poll_once(now=1.0))
        self.assertTrue(worker.poll_once(now=2.0))

        recover.assert_called_once_with(current)

    def test_failures_use_backoff_and_stop_at_attempt_budget(self) -> None:
        baseline = _pair(_identity(10, 100), _identity(20, 200))
        restarted = _pair(_identity(11, 110), _identity(21, 210))
        current = dict(baseline)
        recover = mock.Mock(side_effect=RuntimeError("not ready"))
        worker = ManagedGuitarixRecovery(
            lambda identities, _cancel: recover(identities),
            probe=lambda: current,
            stable_samples=1,
            max_attempts=2,
            initial_backoff=1.0,
            maximum_backoff=2.0,
        )

        worker.poll_once(now=0.0)
        current = dict(restarted)
        worker.poll_once(now=1.0)  # New candidate is always sampled before work.
        worker.poll_once(now=1.1)  # Attempt one.
        worker.poll_once(now=1.5)  # Still in backoff.
        worker.poll_once(now=2.1)  # Attempt two.
        worker.poll_once(now=20.0)  # Exhausted; no unbounded retries.

        self.assertEqual(recover.call_count, 2)
        self.assertEqual(worker.status()["state"], "recovery-exhausted")
        self.assertEqual(worker.status()["attempts"], 2)

    def test_shutdown_cancels_and_joins_an_inflight_recovery(self) -> None:
        baseline = _pair(_identity(10, 100), _identity(20, 200))
        restarted = _pair(_identity(11, 110), _identity(21, 210))
        current = dict(baseline)
        entered = threading.Event()
        cancelled = threading.Event()
        interrupted = mock.Mock()

        def recover(_identities, cancel_event):
            entered.set()
            cancel_event.wait(2.0)
            cancelled.set()
            return False

        worker = ManagedGuitarixRecovery(
            recover,
            probe=lambda: current,
            cancel_active=interrupted,
            poll_interval=0.1,
            stable_samples=1,
            shutdown_timeout=0.5,
        )
        worker.start()
        deadline = threading.Event()
        for _ in range(20):
            if worker.status()["state"] == "monitoring":
                break
            deadline.wait(0.01)
        current = dict(restarted)
        self.assertTrue(entered.wait(1.0))

        self.assertTrue(worker.shutdown_service())

        self.assertTrue(cancelled.is_set())
        interrupted.assert_called_once_with()
        self.assertEqual(worker.status()["state"], "stopped")
        self.assertFalse(
            any(thread.name == "houston-guitarix-recovery" for thread in threading.enumerate())
        )

    def test_context_recovery_restores_graph_before_both_stacks(self) -> None:
        events: list[str] = []
        primary = mock.Mock()
        secondary = mock.Mock()
        primary.recover_runtime_state.side_effect = lambda **_kwargs: events.append("primary")
        secondary.recover_runtime_state.side_effect = lambda **_kwargs: events.append("secondary")
        context = SimpleNamespace(
            root=Path("/tmp/unused"),
            runtime_services_lock=threading.RLock(),
            runtime_virtual_configs={"primary": primary, "secondary": secondary},
        )

        with (
            mock.patch(
                "bin.launch.jack_graph.restore_dual_guitarix_graph",
                side_effect=lambda **_kwargs: events.append("graph") or True,
            ),
            mock.patch(
                "models.objects.base.lib.pytarix.models.pedals.rpc.gtx.wait_for_shared_socket",
                return_value=object(),
            ),
            mock.patch(
                "models.objects.base.lib.pytarix.models.pedals.rpc.gtx.shared_socket_for_port",
                return_value=object(),
            ),
            mock.patch("backend.audio_recovery.load_saved_virtual_stacks", return_value={}),
        ):
            recovered = recover_context_audio(
                context,
                _pair(_identity(11, 110), _identity(21, 210)),
            )

        self.assertTrue(recovered)
        self.assertEqual(events, ["graph", "primary", "secondary"])
        primary.recover_runtime_state.assert_called_once_with(cancel_event=None)
        secondary.recover_runtime_state.assert_called_once_with(cancel_event=None)

    def test_context_recovery_is_serialized_and_refreshes_session_graph(self) -> None:
        events: list[str] = []
        primary = mock.Mock()
        secondary = mock.Mock()
        primary.recover_runtime_state.side_effect = lambda **_kwargs: events.append("primary")
        secondary.recover_runtime_state.side_effect = lambda **_kwargs: events.append("secondary")

        class Session:
            @contextmanager
            def serialized_recovery(self):
                events.append("guard-enter")
                yield 4
                events.append("guard-exit")

            def status(self):
                return {"generation": 4}

            def reset_graph_client(self, **kwargs):
                events.append(f"reset:{kwargs['clear_retained_graph']}")

            def reconcile_applied_route(self, **kwargs):
                events.append(f"reconcile:{kwargs['refresh_graph_client']}")

        context = SimpleNamespace(
            root=Path("/tmp/unused"),
            runtime_services_lock=threading.RLock(),
            runtime_virtual_configs={"primary": primary, "secondary": secondary},
            audio_session=Session(),
        )

        with (
            mock.patch(
                "bin.launch.jack_graph.restore_dual_guitarix_graph",
                side_effect=lambda **_kwargs: events.append("graph") or True,
            ),
            mock.patch(
                "models.objects.base.lib.pytarix.models.pedals.rpc.gtx.wait_for_shared_socket",
                return_value=object(),
            ),
            mock.patch(
                "models.objects.base.lib.pytarix.models.pedals.rpc.gtx.shared_socket_for_port",
                return_value=object(),
            ),
            mock.patch("backend.audio_recovery.load_saved_virtual_stacks", return_value={}),
            mock.patch(
                "backend.audio_recovery.publish_recovered_audio_readiness",
                side_effect=lambda status: events.append("startup-ready"),
            ) as publish_readiness,
        ):
            recovered = recover_context_audio(
                context,
                _pair(_identity(11, 110), _identity(21, 210)),
            )

        self.assertTrue(recovered)
        publish_readiness.assert_called_once_with({"generation": 4})
        self.assertEqual(
            events,
            [
                "guard-enter",
                "reset:True",
                "graph",
                "primary",
                "secondary",
                "reconcile:False",
                "startup-ready",
                "guard-exit",
            ],
        )

    def test_superseded_recovery_still_discards_stale_native_graph_client(self) -> None:
        events: list[str] = []
        config = mock.Mock()

        class Session:
            @contextmanager
            def serialized_recovery(self):
                yield 4

            def reset_graph_client(self, **kwargs):
                events.append(f"reset:{kwargs['clear_retained_graph']}")

            def status(self):
                return {"generation": 5}

            def reconcile_applied_route(self, **_kwargs):
                events.append("reconcile")

        context = SimpleNamespace(
            root=Path("/tmp/unused"),
            runtime_services_lock=threading.RLock(),
            runtime_virtual_configs={"primary": config},
            audio_session=Session(),
        )

        with (
            mock.patch(
                "bin.launch.jack_graph.restore_dual_guitarix_graph",
                return_value=True,
            ),
            mock.patch(
                "models.objects.base.lib.pytarix.models.pedals.rpc.gtx.wait_for_shared_socket",
                return_value=object(),
            ),
            mock.patch(
                "models.objects.base.lib.pytarix.models.pedals.rpc.gtx.shared_socket_for_port",
                return_value=_AckSocket(),
            ),
            mock.patch("backend.audio_recovery.load_saved_virtual_stacks", return_value={}),
        ):
            self.assertTrue(
                recover_context_audio(
                    context,
                    _pair(_identity(11, 110), _identity(21, 210)),
                )
            )

        self.assertEqual(events, ["reset:True"])
        self.assertNotIn("reconcile", events)

    def test_saved_stack_loader_supports_session_snapshot_shapes(self) -> None:
        with tempfile.TemporaryDirectory() as temp_dir:
            root = Path(temp_dir)
            objects = root / "objects"
            objects.mkdir()
            (objects / "session-snapshot.json").write_text(
                json.dumps(
                    {
                        "payload": {
                            "preset": {
                                "virtual_stacks": {
                                    "primary": [{"id": "drive"}],
                                    "fixed": [{"id": "amp"}],
                                    "secondary": [{"id": "delay"}],
                                }
                            }
                        }
                    }
                ),
                encoding="utf-8",
            )

            stacks = load_saved_virtual_stacks(root)

        self.assertEqual(stacks["primary"], [{"id": "drive"}, {"id": "amp"}])
        self.assertEqual(stacks["secondary"], [{"id": "delay"}])

    def test_failed_first_stack_replay_is_not_published_as_authoritative_empty_state(self) -> None:
        context = SimpleNamespace(
            root=Path("/tmp/unused"),
            runtime_services_lock=threading.RLock(),
            runtime_virtual_configs={},
        )
        candidate = mock.Mock()
        candidate.sync.side_effect = ConnectionError("transport changed")
        with (
            mock.patch("bin.launch.jack_graph.restore_dual_guitarix_graph", return_value=True),
            mock.patch(
                "models.objects.base.lib.pytarix.models.pedals.rpc.gtx.wait_for_shared_socket",
                return_value=object(),
            ),
            mock.patch(
                "models.objects.base.lib.pytarix.models.pedals.rpc.gtx.shared_socket_for_port",
                return_value=object(),
            ),
            mock.patch(
                "models.objects.base.lib.virtual_config.VirtualConfig",
                return_value=candidate,
            ),
            mock.patch(
                "backend.audio_recovery.load_saved_virtual_stacks",
                return_value={"primary": [{"id": "drive"}], "secondary": []},
            ),
        ):
            with self.assertRaises(ConnectionError):
                recover_context_audio(
                    context,
                    _pair(_identity(11, 110), _identity(21, 210)),
                )

        self.assertEqual(context.runtime_virtual_configs, {})
        candidate.sync.assert_called_once_with(
            [{"id": "drive"}],
            reconcile_runtime_inventory=True,
        )

    def test_lifecycle_registration_is_managed_only_and_idempotent(self) -> None:
        context = SimpleNamespace(
            runtime_services_lock=threading.RLock(),
            runtime_services={},
            runtime_virtual_configs={},
            root=Path("/tmp/unused"),
        )
        with mock.patch.dict(os.environ, {}, clear=True):
            self.assertIsNone(start_managed_audio_recovery(context))
        with mock.patch.dict(
            os.environ,
            {"ARTEMIS_GUITARIX_SERVICE_MANAGED": "1"},
            clear=True,
        ), mock.patch.object(ManagedGuitarixRecovery, "start") as start:
            first = start_managed_audio_recovery(context)
            second = start_managed_audio_recovery(context)

        self.assertIs(first, second)
        start.assert_called_once_with()


if __name__ == "__main__":
    unittest.main()
