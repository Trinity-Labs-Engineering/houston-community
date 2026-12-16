from __future__ import annotations

import base64
import json
import os
from pathlib import Path
import socket
import struct
import tempfile
import threading
import time
import unittest
from unittest import mock

from backend.rpc import BackendContext
from backend.server import make_ws_transport
from backend.ws import _BoundedLaneExecutor, _BoundedWebSocketOutbound, _dispatch_lane


class _WebSocketClient:
    def __init__(self, host: str, port: int, *, path: str = "/ws") -> None:
        self._sock = socket.create_connection((host, port), timeout=5)
        self._sock.settimeout(5)
        self._reader = self._sock.makefile("rb")
        self._handshake(path)

    def _handshake(self, path: str) -> None:
        key = base64.b64encode(os.urandom(16)).decode("ascii")
        request = (
            f"GET {path} HTTP/1.1\r\n"
            f"Host: localhost\r\n"
            "Upgrade: websocket\r\n"
            "Connection: Upgrade\r\n"
            f"Sec-WebSocket-Key: {key}\r\n"
            "Sec-WebSocket-Version: 13\r\n"
            "\r\n"
        ).encode("ascii")
        self._sock.sendall(request)

        status_line = self._reader.readline().decode("latin-1").strip()
        if "101" not in status_line:
            raise AssertionError(f"Unexpected handshake response: {status_line}")

        while True:
            line = self._reader.readline()
            if not line or line in (b"\r\n", b"\n"):
                break

    def _read_exact(self, size: int) -> bytes:
        data = self._reader.read(size)
        if data is None or len(data) < size:
            raise AssertionError("Socket closed while reading frame.")
        return data

    def _send_masked_text(self, text: str) -> None:
        payload = text.encode("utf-8")
        mask = os.urandom(4)
        masked_payload = bytes(value ^ mask[index % 4] for index, value in enumerate(payload))

        first = 0x81
        payload_len = len(payload)
        if payload_len <= 125:
            header = bytes((first, 0x80 | payload_len))
        elif payload_len <= 0xFFFF:
            header = bytes((first, 0x80 | 126)) + struct.pack("!H", payload_len)
        else:
            header = bytes((first, 0x80 | 127)) + struct.pack("!Q", payload_len)
        self._sock.sendall(header + mask + masked_payload)

    def _read_text(self) -> str:
        first, second = self._read_exact(2)
        opcode = first & 0x0F
        if opcode == 0x8:
            return ""
        if opcode != 0x1:
            raise AssertionError(f"Unexpected opcode: {opcode}")

        payload_len = second & 0x7F
        if payload_len == 126:
            payload_len = struct.unpack("!H", self._read_exact(2))[0]
        elif payload_len == 127:
            payload_len = struct.unpack("!Q", self._read_exact(8))[0]
        payload = self._read_exact(payload_len)
        return payload.decode("utf-8")

    def send_json(self, payload: dict[str, object]) -> dict[str, object]:
        self._send_masked_text(json.dumps(payload))
        raw = self._read_text()
        if not raw:
            return {}
        parsed = json.loads(raw)
        if not isinstance(parsed, dict):
            raise AssertionError("WebSocket response is not an object.")
        return parsed

    def send_notification(self, payload: dict[str, object]) -> None:
        if "id" in payload:
            raise AssertionError("A notification must not include an id.")
        self._send_masked_text(json.dumps(payload))

    def send_text(self, text: str) -> dict[str, object]:
        self._send_masked_text(text)
        raw = self._read_text()
        if not raw:
            return {}
        parsed = json.loads(raw)
        if not isinstance(parsed, dict):
            raise AssertionError("WebSocket response is not an object.")
        return parsed

    def close(self) -> None:
        try:
            self._send_masked_text("")
        except Exception:
            pass
        try:
            self._reader.close()
        except Exception:
            pass
        try:
            self._sock.close()
        except Exception:
            pass


class BackendWebSocketApiTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp_dir = tempfile.TemporaryDirectory()
        self.root = Path(self.temp_dir.name).resolve()
        self.context = BackendContext(data_root=self.root)
        self.server = make_ws_transport("127.0.0.1", 0, self.context, ws_path="/ws")
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        host, port = self.server.server_address
        self.host = str(host)
        self.port = int(port)

    def tearDown(self) -> None:
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)
        self.context.shutdown_runtime_services()
        self.temp_dir.cleanup()

    def test_home_button_datagram_is_pushed_to_each_connected_screen(self) -> None:
        from backend.home_button import HomeButtonService
        address = f"\0houston-home-ws-test-{os.getpid()}-{id(self)}"
        service = HomeButtonService(address)
        self.context.runtime_services["home-button"] = service
        clients = [_WebSocketClient(self.host, self.port) for _ in range(2)]
        try:
            with socket.socket(socket.AF_UNIX, socket.SOCK_DGRAM) as sender:
                sender.sendto(b"home", address)
            for client in clients:
                self.assertEqual(json.loads(client._read_text()), {
                    "ok": True, "method": "system.home.event", "params": {"action": "home"},
                })
        finally:
            for client in clients:
                client.close()

    def test_websocket_object_state_and_health_round_trip(self) -> None:
        client = _WebSocketClient(self.host, self.port, path="/ws")
        try:
            save_response = client.send_json(
                {
                    "id": "save-1",
                    "method": "object.save",
                    "params": {
                        "type": "Preset",
                        "path": "clean",
                        "payload": {"name": "Clean", "type": "Preset"},
                    },
                }
            )
            self.assertTrue(save_response.get("ok"))
            save_result = save_response.get("result")
            self.assertIsInstance(save_result, dict)
            assert isinstance(save_result, dict)
            saved_path = Path(str(save_result["path"]))
            self.assertTrue(saved_path.exists())
            self.assertTrue(saved_path.resolve().is_relative_to(self.root))

            load_response = client.send_json(
                {
                    "id": "load-1",
                    "method": "object.load",
                    "params": {"type": "Preset", "path": str(saved_path)},
                }
            )
            self.assertTrue(load_response.get("ok"))
            load_result = load_response.get("result")
            self.assertIsInstance(load_result, dict)
            assert isinstance(load_result, dict)
            loaded_object = load_result.get("object")
            self.assertIsInstance(loaded_object, dict)
            assert isinstance(loaded_object, dict)
            self.assertEqual(loaded_object.get("name"), "Clean")

            state_response = client.send_json(
                {
                    "id": "state-1",
                    "method": "state.save",
                    "params": {"key": "jamState", "payload": {"tempo": 120}},
                }
            )
            self.assertTrue(state_response.get("ok"))

            health_response = client.send_json({"id": "health-1", "method": "system.health", "params": {}})
            self.assertTrue(health_response.get("ok"))
            health_result = health_response.get("result")
            self.assertIsInstance(health_result, dict)
            assert isinstance(health_result, dict)
            self.assertEqual(health_result.get("service"), "houston-backend")
            self.assertIn("Preset", health_result.get("objectTypes", []))
        finally:
            client.close()

    def test_websocket_invalid_json_returns_rpc_error(self) -> None:
        client = _WebSocketClient(self.host, self.port, path="/ws")
        try:
            response = client.send_text("{not-json")
            self.assertFalse(response.get("ok"))
            self.assertIn("Invalid JSON", str(response.get("error", "")))
        finally:
            client.close()

    def test_websocket_idless_notification_has_no_response_frame(self) -> None:
        client = _WebSocketClient(self.host, self.port, path="/ws")
        try:
            client.send_notification(
                {
                    "method": "state.save",
                    "params": {"key": "jamState", "payload": {"tempo": 137}},
                }
            )
            response = client.send_json(
                {
                    "id": "load-after-notification",
                    "method": "state.load",
                    "params": {"key": "jamState"},
                }
            )
            self.assertEqual(response.get("id"), "load-after-notification")
            result = response.get("result")
            self.assertIsInstance(result, dict)
            assert isinstance(result, dict)
            self.assertEqual(result.get("jam", {}).get("tempo"), 137)
        finally:
            client.close()

    def test_browser_performance_sample_requires_notification_and_uses_fast_path(self) -> None:
        sample = {
            "schemaVersion": 1,
            "browserTimeOriginMs": 1_700_000_000_000.0,
            "browserNowMs": 1000.0,
            "intervalMs": 1000.0,
            "longTasks": {"count": 0, "totalMs": 0.0, "maxMs": 0.0},
            "reactCommits": {"count": 0, "totalMs": 0.0, "maxMs": 0.0},
            "frameGaps": {"observedFrames": 60, "count": 0, "totalMs": 0.0, "maxMs": 0.0},
            "interactions": {
                "started": 0,
                "committed": 0,
                "cancelled": 0,
                "nextPaintCount": 0,
                "nextPaintTotalMs": 0.0,
                "nextPaintMaxMs": 0.0,
                "nextPaintP95Ms": 0.0,
            },
        }
        client = _WebSocketClient(self.host, self.port, path="/ws")
        try:
            rejected = client.send_json(
                {
                    "id": "browser-sample-with-id",
                    "method": "runtime.performance.browser.sample",
                    "params": sample,
                }
            )
            self.assertFalse(rejected.get("ok"))
            self.assertIn("id-less notification", str(rejected.get("error")))

            client.send_notification(
                {"method": "runtime.performance.browser.sample", "params": sample}
            )
            response = client.send_json({"id": "health-after-sample", "method": "system.health", "params": {}})
            self.assertEqual(response.get("id"), "health-after-sample")
        finally:
            client.close()

    def test_terminal_control_status_is_pushed_with_interaction_and_sequence(self) -> None:
        from backend.rpc import _control_dispatcher

        client = _WebSocketClient(self.host, self.port, path="/ws")
        try:
            dispatcher = _control_dispatcher(self.context, "test-status")
            dispatcher.submit(
                "gain",
                lambda: None,
                interaction_id="drag-status-1",
                sequence=9,
            )
            event = json.loads(client._read_text())

            self.assertEqual(event.get("method"), "runtime.control.status")
            params = event.get("params")
            self.assertIsInstance(params, dict)
            assert isinstance(params, dict)
            self.assertEqual(params.get("interactionId"), "drag-status-1")
            self.assertEqual(params.get("sequence"), 9)
            self.assertEqual(params.get("state"), "dispatched")
            self.assertFalse(params.get("deliveryConfirmed"))
            self.assertFalse(params.get("authoritative"))
        finally:
            client.close()

    def test_slow_storage_lane_does_not_block_display_and_preserves_storage_fifo(self) -> None:
        slow_started = threading.Event()
        release_slow = threading.Event()
        calls: list[str] = []

        def fake_dispatch(method, *, params, context):
            del params, context
            calls.append(str(method))
            if method == "state.save":
                slow_started.set()
                release_slow.wait(1.0)
            return {"method": method}

        client = _WebSocketClient(self.host, self.port, path="/ws")
        try:
            with mock.patch("backend.ws.dispatch", side_effect=fake_dispatch):
                client._send_masked_text(json.dumps({"id": "storage-1", "method": "state.save", "params": {}}))
                self.assertTrue(slow_started.wait(1.0))
                client._send_masked_text(json.dumps({"id": "storage-2", "method": "state.load", "params": {}}))
                client._send_masked_text(
                    json.dumps({"id": "display-1", "method": "display.brightness.get", "params": {}})
                )

                independent = json.loads(client._read_text())
                self.assertEqual(independent.get("id"), "display-1")
                self.assertNotIn("state.load", calls)

                release_slow.set()
                first_storage = json.loads(client._read_text())
                second_storage = json.loads(client._read_text())
                self.assertEqual(
                    [first_storage.get("id"), second_storage.get("id")],
                    ["storage-1", "storage-2"],
                )
        finally:
            release_slow.set()
            client.close()

    @mock.patch("backend.rpc.get_brightness", return_value={"brightness": 37, "rawBrightness": 0.37})
    def test_websocket_runtime_control_round_trip(self, mock_get_brightness: mock.MagicMock) -> None:
        client = _WebSocketClient(self.host, self.port, path="/ws")
        try:
            response = client.send_json(
                {
                    "id": "brightness-1",
                    "method": "display.brightness.get",
                    "params": {},
                }
            )
            self.assertTrue(response.get("ok"))
            result = response.get("result")
            self.assertIsInstance(result, dict)
            assert isinstance(result, dict)
            self.assertEqual(result.get("brightness"), 37)
            mock_get_brightness.assert_called_once_with()
        finally:
            client.close()

    def test_websocket_footswitch_subscription_pushes_notifications(self) -> None:
        callbacks = []

        def fake_subscribe(callback, **kwargs):
            callbacks.append(callback)
            return lambda: None

        with mock.patch("backend.ws.subscribe_footswitch_events", side_effect=fake_subscribe):
            client = _WebSocketClient(self.host, self.port, path="/ws")
            try:
                response = client.send_json(
                    {
                        "id": "footswitch-subscribe-1",
                        "method": "runtime.footswitchEvents.subscribe",
                        "params": {},
                    }
                )
                self.assertTrue(response.get("ok"))
                self.assertEqual(len(callbacks), 1)

                callbacks[0](
                    {
                        "sequence": 7,
                        "switchId": 2,
                        "pressed": False,
                        "action": "RELEASE",
                        "line": "FSW2 RELEASE",
                        "key": "2",
                    }
                )
                raw_notification = client._read_text()
                notification = json.loads(raw_notification)

                self.assertTrue(notification.get("ok"))
                self.assertEqual(notification.get("method"), "runtime.footswitchEvents.event")
                params = notification.get("params")
                self.assertIsInstance(params, dict)
                assert isinstance(params, dict)
                self.assertEqual(params.get("switchId"), 2)
                self.assertEqual(params.get("action"), "RELEASE")
            finally:
                client.close()

    def test_websocket_expression_subscription_pushes_notifications(self) -> None:
        callbacks = []

        def fake_subscribe(callback, **kwargs):
            callbacks.append(callback)
            return lambda: None

        with mock.patch("backend.ws.subscribe_expression_events", side_effect=fake_subscribe):
            client = _WebSocketClient(self.host, self.port, path="/ws")
            try:
                response = client.send_json(
                    {
                        "id": "expression-subscribe-1",
                        "method": "runtime.expressionEvents.subscribe",
                        "params": {},
                    }
                )
                self.assertTrue(response.get("ok"))
                self.assertEqual(len(callbacks), 1)

                callbacks[0](
                    {
                        "sequence": 11,
                        "pedal": 2,
                        "expressionId": "EXP2",
                        "value": 115,
                        "line": "EXP2 115",
                    }
                )
                raw_notification = client._read_text()
                notification = json.loads(raw_notification)

                self.assertTrue(notification.get("ok"))
                self.assertEqual(notification.get("method"), "runtime.expressionEvents.event")
                params = notification.get("params")
                self.assertIsInstance(params, dict)
                assert isinstance(params, dict)
                self.assertEqual(params.get("pedal"), 2)
                self.assertEqual(params.get("value"), 115)
            finally:
                client.close()

    def test_websocket_expression_unsubscribe_releases_backend_listener(self) -> None:
        callbacks = []
        unsubscribe_calls = []

        def fake_subscribe(callback, **kwargs):
            callbacks.append(callback)
            return lambda: unsubscribe_calls.append(True)

        with mock.patch("backend.ws.subscribe_expression_events", side_effect=fake_subscribe):
            client = _WebSocketClient(self.host, self.port, path="/ws")
            try:
                subscribed = client.send_json(
                    {
                        "id": "expression-subscribe-1",
                        "method": "runtime.expressionEvents.subscribe",
                        "params": {},
                    }
                )
                self.assertTrue(subscribed.get("ok"))
                self.assertEqual(len(callbacks), 1)

                unsubscribed = client.send_json(
                    {
                        "id": "expression-unsubscribe-1",
                        "method": "runtime.expressionEvents.unsubscribe",
                        "params": {},
                    }
                )
                self.assertTrue(unsubscribed.get("ok"))
                self.assertEqual(
                    unsubscribed.get("result"),
                    {"subscribed": False, "method": "runtime.expressionEvents.event"},
                )
                self.assertEqual(len(unsubscribe_calls), 1)
            finally:
                client.close()

        self.assertEqual(len(unsubscribe_calls), 1)


class WebSocketDispatchLaneTests(unittest.TestCase):
    def test_same_lane_is_fifo_without_starving_an_unrelated_lane(self) -> None:
        executor = _BoundedLaneExecutor(max_workers=2, max_pending=8)
        first_started = threading.Event()
        release_first = threading.Event()
        unrelated_finished = threading.Event()
        all_finished = threading.Event()
        execution_order: list[str] = []
        completions: list[str] = []

        def complete(name: str):
            def callback(future):
                future.result()
                completions.append(name)
                if len(completions) == 3:
                    all_finished.set()

            return callback

        def slow_first():
            execution_order.append("same-1-start")
            first_started.set()
            release_first.wait(1.0)
            execution_order.append("same-1-end")
            return {}

        try:
            self.assertTrue(executor.submit("same", slow_first, complete("same-1")))
            self.assertTrue(first_started.wait(1.0))
            self.assertTrue(
                executor.submit(
                    "same",
                    lambda: (execution_order.append("same-2") or {}),
                    complete("same-2"),
                )
            )
            self.assertTrue(
                executor.submit(
                    "other",
                    lambda: (execution_order.append("other"), unrelated_finished.set(), {})[-1],
                    complete("other"),
                )
            )

            self.assertTrue(unrelated_finished.wait(0.5))
            self.assertNotIn("same-2", execution_order)
            release_first.set()
            self.assertTrue(all_finished.wait(1.0))
            self.assertLess(execution_order.index("same-1-end"), execution_order.index("same-2"))
        finally:
            release_first.set()
            executor.shutdown()

    def test_dispatch_capacity_and_resource_lane_mapping_are_bounded(self) -> None:
        executor = _BoundedLaneExecutor(max_workers=1, max_pending=1)
        started = threading.Event()
        release = threading.Event()
        try:
            self.assertTrue(
                executor.submit(
                    "storage",
                    lambda: (started.set(), release.wait(1.0), {})[-1],
                    lambda future: None,
                )
            )
            self.assertTrue(started.wait(1.0))
            self.assertFalse(executor.submit("display", lambda: {}, lambda future: None))
            self.assertEqual(executor.status()["pendingCount"], 1)
        finally:
            release.set()
            executor.shutdown()

        self.assertEqual(_dispatch_lane("capture.start", {}), _dispatch_lane("capture.status", {}))
        self.assertNotEqual(_dispatch_lane("capture.download", {}), _dispatch_lane("capture.status", {}))
        self.assertEqual(_dispatch_lane("state.save", {}), "storage")
        self.assertEqual(_dispatch_lane("display.brightness.get", {}), "display")
        self.assertEqual(
            _dispatch_lane(
                "runtime.mixer.control",
                {"action": "level", "stripId": "virtual-loop-in-2"},
            ),
            "alsa-codec",
        )
        self.assertEqual(
            _dispatch_lane(
                "runtime.mixer.control",
                {"action": "mute", "stripId": "virtual-loop-in-2"},
            ),
            "firmware",
        )


class WebSocketOutboundBackpressureTests(unittest.TestCase):
    class _BlockingSocket:
        def __init__(self) -> None:
            self.send_started = threading.Event()
            self.release_send = threading.Event()
            self.shutdown_called = threading.Event()
            self.send_threads: list[str] = []

        def sendall(self, _payload: bytes) -> None:
            self.send_threads.append(threading.current_thread().name)
            self.send_started.set()
            self.release_send.wait(1.0)
            if self.shutdown_called.is_set():
                raise OSError("socket shut down")

        def shutdown(self, _how: int) -> None:
            self.shutdown_called.set()
            self.release_send.set()

    def test_rpc_producer_never_sends_and_slow_client_is_disconnected_at_capacity(self) -> None:
        sock = self._BlockingSocket()
        connection_closed = threading.Event()
        outbound = _BoundedWebSocketOutbound(  # type: ignore[arg-type]
            sock,
            threading.RLock(),
            connection_closed,
            max_pending=2,
        )
        producer_done = threading.Event()
        outcomes: list[bool] = []
        elapsed: list[float] = []

        try:
            self.assertTrue(outbound.enqueue_payload({"id": "active"}))
            self.assertTrue(sock.send_started.wait(0.5))

            def rpc_completion() -> None:
                started = time.monotonic()
                outcomes.extend(
                    [
                        outbound.enqueue_payload({"id": "queued-1"}),
                        outbound.enqueue_payload({"id": "queued-2"}),
                        outbound.enqueue_payload({"id": "overflow"}),
                    ]
                )
                elapsed.append(time.monotonic() - started)
                producer_done.set()

            producer = threading.Thread(target=rpc_completion, name="houston-ws-rpc-test")
            producer.start()
            self.assertTrue(producer_done.wait(0.5))
            producer.join(timeout=0.5)

            self.assertEqual(outcomes, [True, True, False])
            self.assertLess(elapsed[0], 0.1)
            self.assertTrue(connection_closed.is_set())
            self.assertTrue(sock.shutdown_called.is_set())
            self.assertEqual(sock.send_threads, ["houston-ws-outbound"])
            self.assertTrue(outbound.status()["disconnectRequested"])
        finally:
            sock.release_send.set()
            outbound.shutdown(discard=True, disconnect=True)

    def test_clean_shutdown_discards_pending_and_joins_sender(self) -> None:
        sock = self._BlockingSocket()
        connection_closed = threading.Event()
        outbound = _BoundedWebSocketOutbound(  # type: ignore[arg-type]
            sock,
            threading.RLock(),
            connection_closed,
            max_pending=4,
        )
        self.assertTrue(outbound.enqueue_payload({"id": "active"}))
        self.assertTrue(sock.send_started.wait(0.5))
        self.assertTrue(outbound.enqueue_payload({"id": "pending"}))

        outbound.shutdown(discard=True, disconnect=True)

        status = outbound.status()
        self.assertEqual(status["pendingCount"], 0)
        self.assertFalse(status["senderAlive"])
        self.assertTrue(connection_closed.is_set())


class WebSocketDispatchLaneShutdownTests(unittest.TestCase):
    def test_closed_connection_cancels_its_unscheduled_lane_tail(self) -> None:
        executor = _BoundedLaneExecutor(max_workers=1, max_pending=4)
        token = object()
        started = threading.Event()
        release = threading.Event()
        cancelled = threading.Event()
        tail_ran = threading.Event()

        def completion(future):
            if future.cancelled():
                cancelled.set()

        try:
            self.assertTrue(
                executor.submit(
                    "storage",
                    lambda: (started.set(), release.wait(1.0), {})[-1],
                    lambda future: None,
                    cancel_token=token,
                )
            )
            self.assertTrue(started.wait(1.0))
            self.assertTrue(
                executor.submit(
                    "storage",
                    lambda: (tail_ran.set(), {})[-1],
                    completion,
                    cancel_token=token,
                )
            )
            self.assertEqual(executor.cancel_pending(token), 1)
            self.assertTrue(cancelled.wait(0.2))
            release.set()
            self.assertFalse(tail_ran.wait(0.2))
        finally:
            release.set()
            executor.shutdown()

    def test_executor_shutdown_drains_active_work_and_rejects_new_dispatch(self) -> None:
        executor = _BoundedLaneExecutor(max_workers=1, max_pending=2)
        started = threading.Event()
        release = threading.Event()
        shutdown_finished = threading.Event()
        self.assertTrue(
            executor.submit(
                "storage",
                lambda: (started.set(), release.wait(1.0), {})[-1],
                lambda future: None,
            )
        )
        self.assertTrue(started.wait(1.0))
        shutdown_thread = threading.Thread(
            target=lambda: (executor.shutdown(), shutdown_finished.set()),
            daemon=True,
        )
        shutdown_thread.start()
        self.assertFalse(shutdown_finished.wait(0.05))
        self.assertFalse(executor.submit("display", lambda: {}, lambda future: None))
        release.set()
        self.assertTrue(shutdown_finished.wait(1.0))
        shutdown_thread.join(timeout=1.0)


if __name__ == "__main__":
    unittest.main()
