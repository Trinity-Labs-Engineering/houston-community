from __future__ import annotations

from contextlib import contextmanager
from pathlib import Path
import tempfile
import threading
import unittest
from unittest import mock

from backend.audio_session import runtime_virtual_config_for_stack
from backend.rpc import BackendContext, _runtime_config_for_stack, health, RpcError
from models.objects.base.lib.virtual_config import VirtualConfig


class RuntimeServiceLockingTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp_dir = tempfile.TemporaryDirectory()
        self.context = BackendContext(data_root=Path(self.temp_dir.name))

    def tearDown(self) -> None:
        self.context.shutdown_runtime_services()
        self.temp_dir.cleanup()

    def test_busy_stack_does_not_block_health_or_service_lookups(self) -> None:
        for getter in (runtime_virtual_config_for_stack, _runtime_config_for_stack):
            with self.subTest(getter=getter.__name__):
                config = VirtualConfig(runtime_enabled=False)
                self.context.runtime_virtual_configs["primary"] = config
                stack_lock = threading.RLock()
                waiting = threading.Event()
                results = []
                errors = []
                sock = object()

                @contextmanager
                def observe_lock():
                    waiting.set()
                    with stack_lock:
                        yield

                config._runtime_lock = observe_lock()

                def get_stack():
                    try:
                        if getter is _runtime_config_for_stack:
                            results.append(getter(self.context, "primary")[1])
                        else:
                            results.append(getter(self.context, "primary", sock))
                    except Exception as exc:
                        errors.append(exc)

                worker = threading.Thread(target=get_stack)
                available = False
                with mock.patch("backend.rpc.shared_socket_for_port", return_value=sock):
                    stack_lock.acquire()
                    try:
                        worker.start()
                        self.assertTrue(waiting.wait(2))
                        available = self.context.runtime_services_lock.acquire(timeout=1)
                        if available:
                            try:
                                self.assertEqual(health(self.context)["service"], "houston-backend")
                            finally:
                                self.context.runtime_services_lock.release()
                    finally:
                        stack_lock.release()
                        worker.join(timeout=3)
                self.assertTrue(available, "a busy DSP stack blocked the entire registry")
                self.assertFalse(worker.is_alive())
                self.assertEqual(errors, [])
                self.assertEqual(results, [config])
                self.assertTrue(config.runtime_enabled)
                self.assertTrue(config._board._runtime_enabled)
                self.assertIs(config._board._sock, sock)

    def test_capture_waits_for_existing_writes_and_releases_admission_for_training(self):
        capture = mock.Mock(locked=True, preview_id=None)
        acquired = threading.Event()
        finish_start = threading.Event()

        def start_capture():
            self.context.begin_dispatch("capture.start")
            self.context.runtime_services["capture"] = capture
            acquired.set()
            finish_start.wait(2)
            self.context.end_dispatch("capture.start")

        self.context.begin_dispatch("runtime.presetScene.activate")
        worker = threading.Thread(target=start_capture)
        worker.start()
        self.assertFalse(acquired.wait(0.05))
        self.context.end_dispatch("runtime.presetScene.activate")
        self.assertTrue(acquired.wait(2))
        finish_start.set()
        worker.join(2)
        for method in ("capture.start", "plugins.recorder8.ensure", "runtime.virtualStack.sync",
                       "runtime.firmwareRoute.apply", "tone3000.auth.logout", "system.action"):
            with self.subTest(method=method), self.assertRaisesRegex(RpcError, "Capture"):
                self.context.begin_dispatch(method)
        self.context.begin_dispatch("capture.status")
        self.context.end_dispatch("capture.status")
        capture.locked = False
        self.context.begin_dispatch("runtime.presetScene.activate")
        self.context.end_dispatch("runtime.presetScene.activate")

    def test_concurrent_initialization_shares_one_stack(self) -> None:
        barrier = threading.Barrier(2)
        results = []
        errors = []
        sock = object()

        def create_config(**kwargs):
            # Both callers observe an empty registry before publishing a config.
            self.assertFalse(kwargs["runtime_enabled"])
            barrier.wait(timeout=2)
            return VirtualConfig(**kwargs)

        def get_stack():
            try:
                results.append(runtime_virtual_config_for_stack(self.context, "primary", sock))
            except Exception as exc:
                errors.append(exc)

        with mock.patch("backend.audio_session.VirtualConfig", side_effect=create_config):
            workers = [threading.Thread(target=get_stack) for _ in range(2)]
            for worker in workers:
                worker.start()
            for worker in workers:
                worker.join(timeout=3)
        self.assertEqual(errors, [])
        self.assertTrue(all(not worker.is_alive() for worker in workers))
        self.assertEqual(len(results), 2)
        self.assertIs(results[0], results[1])
        self.assertIs(self.context.runtime_virtual_configs["primary"], results[0])


if __name__ == "__main__":
    unittest.main()
