"""Threaded WebSocket JSON-RPC transport for the Houston backend."""

from __future__ import annotations

import base64
import hashlib
import json
import socket
import socketserver
import struct
import threading
import time
from collections import deque
from concurrent.futures import Future, ThreadPoolExecutor
from dataclasses import dataclass
from typing import Any, BinaryIO, Callable

from .artemis_acp_runtime import (
    EXPRESSION_EVENT_METHOD,
    FOOTSWITCH_EVENT_METHOD,
    MIDI_EVENT_METHOD,
    latest_expression_events,
    expression_calibration,
    cancel_expression_calibration,
    subscribe_expression_events,
    subscribe_footswitch_events,
    subscribe_midi_events,
)
from .performance import performance_monitor
from .rpc import BackendContext, RpcError, check_support_origin, dispatch

_WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
_MAX_HEADER_LINE_BYTES = 8192
_MAX_HEADER_TOTAL_BYTES = 64 * 1024
_DEFAULT_MAX_MESSAGE_BYTES = 4 * 1024 * 1024
_DEFAULT_MAX_OUTBOUND_MESSAGES = 128
_SUBSCRIPTION_METHODS = {
    "runtime.footswitchEvents.subscribe",
    "runtime.expressionCalibration",
    "runtime.expressionEvents.subscribe",
    "runtime.expressionEvents.unsubscribe",
    "runtime.midiEvents.subscribe",
}
_FAST_NOTIFICATION_METHODS = {
    "runtime.mixer.level.preview",
    "runtime.virtualPedal.parameter.preview",
    "runtime.performance.interaction.mark",
    "runtime.performance.browser.sample",
}
_NOTIFICATION_ONLY_METHODS = {"runtime.performance.browser.sample"}


def _dispatch_lane(method: Any, params: Any) -> str:
    """Keep related control transactions FIFO while allowing unrelated work."""
    method_name = str(method or "")
    values = params if isinstance(params, dict) else {}
    if method_name.startswith("runtime.virtual"):
        stack = values.get("stackId", values.get("stack_id", values.get("virtualLoop", "primary")))
        token = str(stack or "primary").strip().lower()
        return "guitarix-secondary" if token in {"2", "secondary", "vl2", "loop2"} else "guitarix-primary"
    if method_name == "runtime.mixer.control":
        if str(values.get("action", "")).strip().lower() != "level":
            return "firmware"
        strip_id = str(values.get("stripId", values.get("strip_id", ""))).strip().lower()
        if strip_id in {"virtual-loop-in-1", "virtual-loop-in-2"}:
            return "alsa-codec"
        if strip_id.startswith("virtual-loop") and strip_id.endswith("-2"):
            return "guitarix-secondary"
        if strip_id.startswith("virtual-loop") and strip_id.endswith("-1"):
            return "guitarix-primary"
        return "firmware"
    if method_name.startswith(("runtime.firmware", "runtime.ctrl", "runtime.midi")):
        return "firmware"
    if method_name.startswith(("runtime.led", "runtime.tunerHardware", "runtime.presetMidi")):
        return "firmware"
    if method_name.startswith("runtime.performance") or method_name in {
        "runtime.audioHealth.status",
        "runtime.control.status",
        "system.health",
        "system.status",
    }:
        return "diagnostics"
    if method_name.startswith(("object.", "state.", "paths.", "catalog.")) or method_name == "midi.map.get":
        return "storage"
    if method_name.startswith("display."):
        return "display"
    # Keep long model downloads out of the sweep/status lane. A status check
    # sent after start must observe the newly admitted job on this connection.
    if method_name == "capture.download":
        return "tone3000"
    if method_name.startswith("capture."):
        return "capture"
    if method_name.startswith("tone3000."):
        return "tone3000"
    if method_name.startswith("wifi."):
        return "network"
    if method_name.startswith("plugins."):
        return "plugins"
    if method_name.startswith("system."):
        return "system"
    return "misc"


@dataclass
class _LaneJob:
    lane: str
    action: Callable[[], dict[str, Any]]
    completion: Callable[[Future[dict[str, Any]]], None]
    submitted_at: float
    cancel_token: object | None = None
    started_at: float = 0.0


class _BoundedLaneExecutor:
    """Bounded FIFO lanes on one shared worker pool.

    Only the head of each lane occupies an executor worker.  A burst on one
    slow resource therefore cannot consume all workers with tasks waiting on
    earlier futures from that same lane.
    """

    def __init__(self, *, max_workers: int = 4, max_pending: int = 128) -> None:
        self._executor = ThreadPoolExecutor(
            max_workers=max(1, int(max_workers)),
            thread_name_prefix="houston-ws-rpc",
        )
        self._max_pending = max(1, int(max_pending))
        self._lock = threading.RLock()
        self._lanes: dict[str, deque[_LaneJob]] = {}
        self._pending_count = 0
        self._active_count = 0
        self._stopping = False

    def submit(
        self,
        lane: str,
        action: Callable[[], dict[str, Any]],
        completion: Callable[[Future[dict[str, Any]]], None],
        *,
        cancel_token: object | None = None,
    ) -> bool:
        job = _LaneJob(
            str(lane or "default"),
            action,
            completion,
            time.monotonic(),
            cancel_token,
        )
        with self._lock:
            if self._stopping or self._pending_count >= self._max_pending:
                performance_monitor().increment("ws.dispatch.rejected")
                return False
            queue = self._lanes.setdefault(job.lane, deque())
            should_start = not queue
            queue.append(job)
            self._pending_count += 1
            pending_count = self._pending_count
            lane_depth = len(queue)
            performance_monitor().increment("ws.dispatch.submitted")
            performance_monitor().set_gauge("ws.dispatch.pending", pending_count)
            performance_monitor().observe_max_gauge("ws.dispatch.pendingMax", pending_count)
            performance_monitor().set_gauge(f"ws.dispatch.lane.{job.lane}.depth", lane_depth)
            performance_monitor().observe_max_gauge(f"ws.dispatch.lane.{job.lane}.depthMax", lane_depth)
            if should_start:
                self._start_locked(job)
            return True

    def cancel_pending(self, cancel_token: object) -> int:
        """Cancel unscheduled lane tails owned by a closed connection."""
        cancelled_jobs: list[_LaneJob] = []
        changed_depths: dict[str, int] = {}
        with self._lock:
            for lane, queue in list(self._lanes.items()):
                if len(queue) <= 1:
                    continue
                head = queue[0]
                retained = deque([head])
                for job in list(queue)[1:]:
                    if job.cancel_token is cancel_token:
                        cancelled_jobs.append(job)
                    else:
                        retained.append(job)
                self._lanes[lane] = retained
                if len(retained) != len(queue):
                    changed_depths[lane] = len(retained)
            self._pending_count -= len(cancelled_jobs)
            pending_count = self._pending_count

        monitor = performance_monitor()
        monitor.set_gauge("ws.dispatch.pending", pending_count)
        for lane, depth in changed_depths.items():
            monitor.set_gauge(f"ws.dispatch.lane.{lane}.depth", depth)
        for job in cancelled_jobs:
            cancelled = Future()
            cancelled.cancel()
            try:
                job.completion(cancelled)
            except Exception:
                pass
            monitor.increment("ws.dispatch.cancelled")
        return len(cancelled_jobs)

    def _start_locked(self, job: _LaneJob) -> None:
        def run() -> dict[str, Any]:
            job.started_at = time.monotonic()
            with self._lock:
                self._active_count += 1
                active_count = self._active_count
            monitor = performance_monitor()
            monitor.set_gauge("ws.dispatch.inFlight", active_count)
            monitor.observe_max_gauge("ws.dispatch.inFlightMax", active_count)
            return job.action()

        try:
            future = self._executor.submit(run)
        except RuntimeError as exc:
            future = Future()
            future.set_exception(exc)
        future.add_done_callback(lambda completed: self._finished(job, completed))

    def _finished(self, job: _LaneJob, future: Future[dict[str, Any]]) -> None:
        cancelled_tail: list[_LaneJob] = []
        finished_at = time.monotonic()
        with self._lock:
            queue = self._lanes.get(job.lane)
            if queue and queue[0] is job:
                queue.popleft()
                self._pending_count -= 1
                if job.started_at:
                    self._active_count = max(0, self._active_count - 1)
                if self._stopping:
                    cancelled_tail = list(queue)
                    self._pending_count -= len(cancelled_tail)
                    self._lanes.pop(job.lane, None)
                elif queue:
                    self._start_locked(queue[0])
                else:
                    self._lanes.pop(job.lane, None)
            pending_count = self._pending_count
            active_count = self._active_count
            lane_depth = len(self._lanes.get(job.lane, ()))
        monitor = performance_monitor()
        if future.cancelled():
            monitor.increment("ws.dispatch.cancelled")
        elif future.exception() is not None:
            monitor.increment("ws.dispatch.failed")
        else:
            response = future.result()
            if isinstance(response, dict) and response.get("ok") is False:
                monitor.increment("ws.dispatch.failed")
            else:
                monitor.increment("ws.dispatch.completed")
        monitor.set_gauge("ws.dispatch.pending", pending_count)
        monitor.set_gauge("ws.dispatch.inFlight", active_count)
        monitor.set_gauge(f"ws.dispatch.lane.{job.lane}.depth", lane_depth)
        if job.started_at:
            queue_ms = max(0.0, (job.started_at - job.submitted_at) * 1000.0)
            dispatch_ms = max(0.0, (finished_at - job.started_at) * 1000.0)
            monitor.set_gauge(f"ws.dispatch.lane.{job.lane}.queueDelayMs", round(queue_ms, 3))
            monitor.observe_max_gauge(f"ws.dispatch.lane.{job.lane}.queueDelayMaxMs", round(queue_ms, 3))
            monitor.set_gauge(f"ws.dispatch.lane.{job.lane}.durationMs", round(dispatch_ms, 3))
            monitor.observe_max_gauge(f"ws.dispatch.lane.{job.lane}.durationMaxMs", round(dispatch_ms, 3))
        try:
            job.completion(future)
        except Exception:
            pass
        for cancelled_job in cancelled_tail:
            cancelled = Future()
            cancelled.cancel()
            try:
                cancelled_job.completion(cancelled)
            except Exception:
                pass
            monitor.increment("ws.dispatch.cancelled")

    def status(self) -> dict[str, Any]:
        with self._lock:
            return {
                "pendingCount": self._pending_count,
                "activeCount": self._active_count,
                "activeLanes": sorted(self._lanes),
                "laneDepths": {lane: len(queue) for lane, queue in self._lanes.items()},
                "capacity": self._max_pending,
            }

    def shutdown(self, *, wait: bool = True) -> None:
        with self._lock:
            if self._stopping:
                return
            self._stopping = True
        self._executor.shutdown(wait=wait, cancel_futures=True)


def _envelope_success(result: dict[str, Any], request_id: Any = None) -> dict[str, Any]:
    payload: dict[str, Any] = {"ok": True, "result": result}
    if request_id is not None:
        payload["id"] = request_id
    return payload


def _envelope_error(error: str, request_id: Any = None) -> dict[str, Any]:
    payload: dict[str, Any] = {"ok": False, "error": error}
    if request_id is not None:
        payload["id"] = request_id
    return payload


class _ProtocolError(Exception):
    """Raised when a WebSocket protocol violation occurs."""

    def __init__(self, message: str, *, close_code: int = 1002) -> None:
        super().__init__(message)
        self.close_code = int(close_code)


class _ConnectionClosed(Exception):
    """Raised when the socket is closed while reading."""


@dataclass(frozen=True)
class _Frame:
    fin: bool
    opcode: int
    payload: bytes


class _BoundedWebSocketOutbound:
    """Serialize one connection's application frames on a dedicated thread.

    Producers never touch the socket.  If a client stops reading, its bounded
    queue is discarded and the connection is shut down instead of allowing
    RPC workers, UART publishers, or diagnostic publishers to block behind a
    socket write or grow memory without limit.
    """

    def __init__(
        self,
        sock: socket.socket,
        send_lock: threading.RLock,
        connection_closed: threading.Event,
        *,
        max_pending: int = _DEFAULT_MAX_OUTBOUND_MESSAGES,
        autostart: bool = True,
    ) -> None:
        self._sock = sock
        self._send_lock = send_lock
        self._connection_closed = connection_closed
        self._max_pending = max(1, int(max_pending))
        self._condition = threading.Condition()
        self._pending: deque[tuple[int, bytes]] = deque()
        self._accepting = True
        self._stopping = False
        self._disconnect_requested = False
        self._started = False
        self._thread = threading.Thread(
            target=self._run,
            name="houston-ws-outbound",
            daemon=True,
        )
        if autostart:
            self.start()

    def start(self) -> None:
        with self._condition:
            if self._started or self._stopping:
                return
            self._started = True
            self._thread.start()

    def enqueue_payload(self, payload: dict[str, Any]) -> bool:
        try:
            encoded = json.dumps(payload).encode("utf-8")
        except (TypeError, ValueError):
            performance_monitor().increment("ws.outbound.encodeErrors")
            return False
        return self.enqueue_frame(0x1, encoded)

    def enqueue_frame(self, opcode: int, payload: bytes = b"") -> bool:
        disconnect = False
        dropped = 0
        with self._condition:
            if not self._accepting or self._connection_closed.is_set():
                performance_monitor().increment("ws.outbound.rejectedClosed")
                return False
            if len(self._pending) >= self._max_pending:
                # Never silently lose an RPC response or a terminal control
                # status.  Disconnecting forces the browser to recover from an
                # authoritative snapshot on its next connection.
                dropped = len(self._pending) + 1
                self._pending.clear()
                self._accepting = False
                self._stopping = True
                self._disconnect_requested = True
                self._connection_closed.set()
                self._condition.notify_all()
                disconnect = True
            else:
                self._pending.append((int(opcode), bytes(payload)))
                depth = len(self._pending)
                self._condition.notify()

        monitor = performance_monitor()
        if disconnect:
            monitor.increment("ws.outbound.dropped", dropped)
            monitor.increment("ws.outbound.slowClientDisconnects")
            self._interrupt_socket()
            return False
        monitor.increment("ws.outbound.enqueued")
        monitor.observe_max_gauge("ws.outbound.pendingMax", depth)
        return True

    def _interrupt_socket(self) -> None:
        try:
            self._sock.shutdown(socket.SHUT_RDWR)
        except OSError:
            pass

    def _run(self) -> None:
        while True:
            with self._condition:
                while not self._pending and not self._stopping:
                    self._condition.wait()
                if self._stopping and not self._pending:
                    return
                opcode, payload = self._pending.popleft()

            try:
                with self._send_lock:
                    _send_frame(self._sock, opcode, payload)
                performance_monitor().increment("ws.outbound.sent")
            except (OSError, ValueError):
                performance_monitor().increment("ws.outbound.sendErrors")
                self.shutdown(discard=True, disconnect=True, wait=False)
                return

    def shutdown(
        self,
        *,
        discard: bool = True,
        disconnect: bool = False,
        wait: bool = True,
    ) -> None:
        dropped = 0
        with self._condition:
            self._accepting = False
            self._stopping = True
            if discard:
                dropped = len(self._pending)
                self._pending.clear()
            if disconnect:
                self._disconnect_requested = True
                self._connection_closed.set()
            self._condition.notify_all()
        if dropped:
            performance_monitor().increment("ws.outbound.droppedOnClose", dropped)
        if disconnect:
            self._interrupt_socket()
        if wait and self._started and self._thread is not threading.current_thread():
            self._thread.join(timeout=1.0)

    def status(self) -> dict[str, Any]:
        with self._condition:
            return {
                "pendingCount": len(self._pending),
                "capacity": self._max_pending,
                "accepting": self._accepting,
                "stopping": self._stopping,
                "disconnectRequested": self._disconnect_requested,
                "senderAlive": self._started and self._thread.is_alive(),
            }


def _read_exact(stream: BinaryIO, size: int) -> bytes:
    if size <= 0:
        return b""
    chunk = stream.read(size)
    if chunk is None or len(chunk) < size:
        raise _ConnectionClosed()
    return chunk


def _send_http_response(sock: socket.socket, status: int, reason: str, body: str = "") -> None:
    body_bytes = body.encode("utf-8")
    response = (
        f"HTTP/1.1 {status} {reason}\r\n"
        "Connection: close\r\n"
        "Content-Type: text/plain; charset=utf-8\r\n"
        f"Content-Length: {len(body_bytes)}\r\n"
        "\r\n"
    ).encode("ascii")
    sock.sendall(response + body_bytes)


def _read_http_upgrade_request(stream: BinaryIO) -> tuple[str, dict[str, str]]:
    request_line = stream.readline(_MAX_HEADER_LINE_BYTES + 1)
    if not request_line:
        raise _ProtocolError("Missing HTTP request line.")
    if len(request_line) > _MAX_HEADER_LINE_BYTES:
        raise _ProtocolError("HTTP request line too long.")

    total_bytes = len(request_line)
    try:
        method, target, _version = request_line.decode("latin-1").strip().split(" ", 2)
    except ValueError as exc:
        raise _ProtocolError("Invalid HTTP request line.") from exc

    if method.upper() != "GET":
        raise _ProtocolError("WebSocket upgrade requires GET.", close_code=1008)

    headers: dict[str, str] = {}
    while True:
        line = stream.readline(_MAX_HEADER_LINE_BYTES + 1)
        if not line:
            raise _ProtocolError("Unexpected EOF while reading HTTP headers.")
        total_bytes += len(line)
        if total_bytes > _MAX_HEADER_TOTAL_BYTES:
            raise _ProtocolError("HTTP headers too large.")
        if len(line) > _MAX_HEADER_LINE_BYTES:
            raise _ProtocolError("HTTP header line too long.")
        if line in (b"\r\n", b"\n"):
            break
        key, separator, value = line.decode("latin-1").partition(":")
        if not separator:
            raise _ProtocolError("Malformed HTTP header.")
        headers[key.strip().lower()] = value.strip()

    return target, headers


def _validate_upgrade_headers(headers: dict[str, str]) -> str:
    upgrade = headers.get("upgrade", "")
    if upgrade.lower() != "websocket":
        raise _ProtocolError("Missing or invalid Upgrade header.")

    connection = headers.get("connection", "")
    connection_tokens = {token.strip().lower() for token in connection.split(",") if token.strip()}
    if "upgrade" not in connection_tokens:
        raise _ProtocolError("Missing Connection: Upgrade header.")

    key = headers.get("sec-websocket-key", "").strip()
    if not key:
        raise _ProtocolError("Missing Sec-WebSocket-Key header.")

    version = headers.get("sec-websocket-version", "").strip()
    if version != "13":
        raise _ProtocolError("Unsupported WebSocket version.")

    return key


def _send_handshake_response(sock: socket.socket, accept_key: str) -> None:
    response = (
        "HTTP/1.1 101 Switching Protocols\r\n"
        "Upgrade: websocket\r\n"
        "Connection: Upgrade\r\n"
        f"Sec-WebSocket-Accept: {accept_key}\r\n"
        "\r\n"
    ).encode("ascii")
    sock.sendall(response)


def _build_accept_key(key: str) -> str:
    digest = hashlib.sha1(f"{key}{_WS_GUID}".encode("ascii")).digest()
    return base64.b64encode(digest).decode("ascii")


def _send_frame(sock: socket.socket, opcode: int, payload: bytes = b"") -> None:
    fin_opcode = 0x80 | (opcode & 0x0F)
    payload_len = len(payload)

    if payload_len <= 125:
        header = bytes((fin_opcode, payload_len))
    elif payload_len <= 0xFFFF:
        header = bytes((fin_opcode, 126)) + struct.pack("!H", payload_len)
    else:
        header = bytes((fin_opcode, 127)) + struct.pack("!Q", payload_len)

    sock.sendall(header + payload)


def _send_close(sock: socket.socket, code: int = 1000, reason: str = "") -> None:
    payload = struct.pack("!H", int(code))
    if reason:
        payload += reason.encode("utf-8", errors="ignore")
    _send_frame(sock, 0x8, payload)


def _read_frame(stream: BinaryIO, max_payload_bytes: int) -> _Frame:
    header = _read_exact(stream, 2)
    first, second = header[0], header[1]

    fin = bool(first & 0x80)
    opcode = first & 0x0F
    masked = bool(second & 0x80)
    payload_len = second & 0x7F

    if payload_len == 126:
        payload_len = struct.unpack("!H", _read_exact(stream, 2))[0]
    elif payload_len == 127:
        payload_len = struct.unpack("!Q", _read_exact(stream, 8))[0]

    if payload_len > max_payload_bytes:
        raise _ProtocolError("WebSocket frame exceeds maximum message size.", close_code=1009)
    if not masked:
        raise _ProtocolError("Client frame must be masked.")

    mask = _read_exact(stream, 4)
    payload = _read_exact(stream, payload_len)
    if payload_len:
        payload = bytes(byte ^ mask[index % 4] for index, byte in enumerate(payload))

    return _Frame(fin=fin, opcode=opcode, payload=payload)


def _read_text_message(
    stream: BinaryIO,
    sock: socket.socket,
    max_message_bytes: int,
    send_lock: Any | None = None,
) -> str:
    total = 0
    payload_parts: list[bytes] = []
    current_opcode: int | None = None

    while True:
        frame = _read_frame(stream, max_message_bytes)
        opcode = frame.opcode

        if opcode == 0x8:
            # Client-initiated close.
            if send_lock is None:
                _send_close(sock, 1000, "bye")
            else:
                with send_lock:
                    _send_close(sock, 1000, "bye")
            raise _ConnectionClosed()
        if opcode == 0x9:
            if send_lock is None:
                _send_frame(sock, 0xA, frame.payload)
            else:
                with send_lock:
                    _send_frame(sock, 0xA, frame.payload)
            continue
        if opcode == 0xA:
            continue
        if opcode not in (0x0, 0x1):
            raise _ProtocolError(f"Unsupported opcode: {opcode}")

        if opcode == 0x1:
            if current_opcode is not None:
                raise _ProtocolError("Received new data frame before completing fragmented message.")
            current_opcode = opcode
        else:
            if current_opcode is None:
                raise _ProtocolError("Unexpected continuation frame.")

        total += len(frame.payload)
        if total > max_message_bytes:
            raise _ProtocolError("WebSocket message exceeds maximum size.", close_code=1009)
        payload_parts.append(frame.payload)

        if frame.fin:
            break

    payload = b"".join(payload_parts)
    try:
        return payload.decode("utf-8")
    except UnicodeDecodeError as exc:
        raise _ProtocolError("WebSocket text frame contained invalid UTF-8.", close_code=1007) from exc


def _is_json_rpc_notification(raw_message: str) -> bool:
    """Return whether a valid object request intentionally omits an id."""
    try:
        payload = json.loads(raw_message)
    except json.JSONDecodeError:
        return False
    return isinstance(payload, dict) and "id" not in payload and isinstance(payload.get("method"), str)


class HoustonWebSocketHandler(socketserver.BaseRequestHandler):
    """One WebSocket client session handler."""

    _send_lock: threading.RLock
    _footswitch_unsubscribe: Any
    _expression_unsubscribe: Any
    _midi_unsubscribe: Any
    _control_status_unsubscribe: Any
    _outbound: _BoundedWebSocketOutbound | None

    def _send_payload(self, payload: dict[str, Any]) -> bool:
        outbound = self._outbound
        if outbound is None:
            return False
        return outbound.enqueue_payload(payload)

    def _dispatch_message(self, raw_message: str) -> dict[str, Any]:
        request_id: Any = None
        try:
            payload = json.loads(raw_message)
        except json.JSONDecodeError:
            return _envelope_error("Invalid JSON request body.")

        if not isinstance(payload, dict):
            return _envelope_error("RPC request body must be a JSON object.")

        request_id = payload.get("id")
        method = payload.get("method")
        params = payload.get("params", {})
        if method == "runtime.footswitchEvents.subscribe":
            if not isinstance(params, dict):
                return _envelope_error("params must be an object.", request_id)
            if self._footswitch_unsubscribe is None:
                try:
                    self._footswitch_unsubscribe = subscribe_footswitch_events(
                        lambda event: self._send_payload(
                            {
                                "ok": True,
                                "method": FOOTSWITCH_EVENT_METHOD,
                                "params": event,
                            }
                        ),
                        port=params.get("port") if isinstance(params.get("port"), str) else None,
                        baudrate=int(params["baudrate"]) if "baudrate" in params and params.get("baudrate") is not None else None,
                    )
                except Exception as exc:
                    return _envelope_error(str(exc), request_id)
            return _envelope_success({"subscribed": True, "method": FOOTSWITCH_EVENT_METHOD}, request_id)

        if method == "runtime.expressionCalibration":
            try:
                result = expression_calibration(self, params.get("action"), params.get("pedal"))
                return _envelope_success(result, request_id)
            except Exception as exc:
                # A late read may belong to a superseded capture. The runtime
                # owns cleanup for the precise request that failed.
                return _envelope_error(str(exc), request_id)

        if method == "runtime.expressionEvents.subscribe":
            if not isinstance(params, dict):
                return _envelope_error("params must be an object.", request_id)
            if self._expression_unsubscribe is None:
                try:
                    self._expression_unsubscribe = subscribe_expression_events(
                        lambda event: self._send_payload(
                            {
                                "ok": True,
                                "method": EXPRESSION_EVENT_METHOD,
                                "params": event,
                            }
                        ),
                        port=params.get("port") if isinstance(params.get("port"), str) else None,
                        baudrate=int(params["baudrate"]) if "baudrate" in params and params.get("baudrate") is not None else None,
                    )
                except Exception as exc:
                    return _envelope_error(str(exc), request_id)
            return _envelope_success({
                "subscribed": True,
                "method": EXPRESSION_EVENT_METHOD,
                "positions": latest_expression_events(),
            }, request_id)

        if method == "runtime.expressionEvents.unsubscribe":
            if not isinstance(params, dict):
                return _envelope_error("params must be an object.", request_id)
            cancel_expression_calibration(self)
            if self._expression_unsubscribe is not None:
                try:
                    self._expression_unsubscribe()
                except Exception as exc:
                    return _envelope_error(str(exc), request_id)
                finally:
                    self._expression_unsubscribe = None
            return _envelope_success({"subscribed": False, "method": EXPRESSION_EVENT_METHOD}, request_id)

        if method == "runtime.midiEvents.subscribe":
            if not isinstance(params, dict):
                return _envelope_error("params must be an object.", request_id)
            if self._midi_unsubscribe is None:
                unsubscribers: list[Any] = []
                try:
                    unsubscribers.append(subscribe_midi_events(
                        lambda event: self._send_payload(
                            {
                                "ok": True,
                                "method": MIDI_EVENT_METHOD,
                                "params": event,
                            }
                        ),
                        port=params.get("port") if isinstance(params.get("port"), str) else None,
                        baudrate=int(params["baudrate"]) if "baudrate" in params and params.get("baudrate") is not None else None,
                    ))
                except Exception as exc:
                    return _envelope_error(str(exc), request_id)

                def unsubscribe_midi() -> None:
                    for unsubscribe in reversed(unsubscribers):
                        try:
                            unsubscribe()
                        except Exception:
                            pass

                self._midi_unsubscribe = unsubscribe_midi
            result = {"subscribed": True, "method": MIDI_EVENT_METHOD}
            return _envelope_success(result, request_id)

        try:
            check_support_origin(method, self._origin, self.client_address[0])
            result = dispatch(method, params=params, context=self.server.context)  # type: ignore[attr-defined]
        except RpcError as exc:
            print(f"Houston WebSocket RPC error [{method!r}]: {exc}", flush=True)
            return _envelope_error(str(exc), request_id)
        except Exception as exc:
            print(f"Houston WebSocket RPC internal error [{method!r}]: {exc}", flush=True)
            return _envelope_error(f"Internal backend error: {exc}", request_id)

        return _envelope_success(result, request_id)

    def handle(self) -> None:
        sock = self.request
        assert isinstance(sock, socket.socket)
        stream = sock.makefile("rb")
        handshake_complete = False
        self._send_lock = threading.RLock()
        self._footswitch_unsubscribe = None
        self._expression_unsubscribe = None
        self._midi_unsubscribe = None
        dispatch_slots = threading.BoundedSemaphore(64)
        connection_closed = threading.Event()
        self._control_status_unsubscribe = None
        self._home_button_unsubscribe = None
        self._outbound = None

        def dispatch_done(future: Future[dict[str, Any]], *, notification: bool) -> None:
            try:
                response = future.result()
                if not notification and not connection_closed.is_set():
                    self._send_payload(response)
            except Exception:
                # _dispatch_message normally envelopes failures. Socket-close
                # races and executor shutdown are deliberately best-effort.
                pass
            finally:
                dispatch_slots.release()

        def submit_dispatch(
            message: str,
            *,
            notification: bool,
            method: Any,
            params: Any,
        ) -> bool:
            if not dispatch_slots.acquire(blocking=False):
                performance_monitor().increment("ws.dispatch.rejected")
                if not notification:
                    try:
                        payload = json.loads(message)
                        request_id = payload.get("id") if isinstance(payload, dict) else None
                    except json.JSONDecodeError:
                        request_id = None
                    self._send_payload(_envelope_error("Backend dispatch queue is busy.", request_id))
                return False
            lane = _dispatch_lane(method, params)

            def dispatch_if_open() -> dict[str, Any]:
                if connection_closed.is_set() or self.server.stopping.is_set():  # type: ignore[attr-defined]
                    return _envelope_error("WebSocket connection closed before dispatch.")
                return self._dispatch_message(message)

            accepted = self.server.dispatch_pool.submit(  # type: ignore[attr-defined]
                lane,
                dispatch_if_open,
                lambda completed: dispatch_done(completed, notification=notification),
                cancel_token=connection_closed,
            )
            if accepted:
                return True

            dispatch_slots.release()
            if not notification:
                try:
                    payload = json.loads(message)
                    request_id = payload.get("id") if isinstance(payload, dict) else None
                except json.JSONDecodeError:
                    request_id = None
                self._send_payload(_envelope_error("Backend dispatch queue is busy.", request_id))
            return False

        try:
            target, headers = _read_http_upgrade_request(stream)
            expected_path = self.server.ws_path  # type: ignore[attr-defined]
            request_path = target.split("?", 1)[0]
            if request_path != expected_path:
                _send_http_response(sock, 404, "Not Found", "Unknown WebSocket endpoint.")
                return

            self._origin = headers.get("origin")
            key = _validate_upgrade_headers(headers)
            self._outbound = _BoundedWebSocketOutbound(
                sock,
                self._send_lock,
                connection_closed,
                max_pending=self.server.max_outbound_messages,  # type: ignore[attr-defined]
                autostart=False,
            )
            self.server.register_outbound(self._outbound)  # type: ignore[attr-defined]
            self._control_status_unsubscribe = self.server.context.subscribe_control_status(  # type: ignore[attr-defined]
                lambda status: (
                    None
                    if connection_closed.is_set()
                    else self._send_payload(
                        {
                            "ok": True,
                            "method": "runtime.control.status",
                            "params": status,
                        }
                    )
                )
            )
            home_button = self.server.context.runtime_services.get("home-button")
            if home_button is not None:
                self._home_button_unsubscribe = home_button.subscribe(
                    lambda event: None if connection_closed.is_set() else self._send_payload({
                        "ok": True,
                        "method": "system.home.event",
                        "params": event,
                    })
                )
            _send_handshake_response(sock, _build_accept_key(key))
            handshake_complete = True
            self._outbound.start()
            if self.server.stopping.is_set():  # type: ignore[attr-defined]
                self._outbound.shutdown(disconnect=True)
                return

            while True:
                message = _read_text_message(  # type: ignore[attr-defined]
                    stream,
                    sock,
                    self.server.max_message_bytes,
                    self._send_lock,
                )
                if self.server.stopping.is_set():  # type: ignore[attr-defined]
                    with self._send_lock:
                        _send_close(sock, 1001, "server shutdown")
                    return
                notification = _is_json_rpc_notification(message)
                try:
                    parsed = json.loads(message)
                    method = parsed.get("method") if isinstance(parsed, dict) else None
                    params = parsed.get("params", {}) if isinstance(parsed, dict) else {}
                except json.JSONDecodeError:
                    method = None
                    params = {}
                if method in _NOTIFICATION_ONLY_METHODS and not notification:
                    performance_monitor().increment("ws.notification.invalidRequestMode")
                    request_id = parsed.get("id") if isinstance(parsed, dict) else None
                    self._send_payload(
                        _envelope_error(f"{method} must be sent as an id-less notification.", request_id)
                    )
                    continue
                if method in _SUBSCRIPTION_METHODS or (notification and method in _FAST_NOTIFICATION_METHODS):
                    if notification:
                        performance_monitor().increment("ws.notification.fast")
                    response = self._dispatch_message(message)
                    if not notification:
                        self._send_payload(response)
                    continue
                submit_dispatch(message, notification=notification, method=method, params=params)
        except _ConnectionClosed:
            return
        except _ProtocolError as exc:
            if handshake_complete:
                try:
                    with self._send_lock:
                        _send_close(sock, exc.close_code, str(exc))
                except Exception:
                    pass
            else:
                try:
                    _send_http_response(sock, 400, "Bad Request", str(exc))
                except Exception:
                    pass
            return
        except Exception:
            try:
                with self._send_lock:
                    _send_close(sock, 1011, "Internal server error.")
            except Exception:
                pass
            return
        finally:
            connection_closed.set()
            if self._home_button_unsubscribe is not None:
                self._home_button_unsubscribe()
                self._home_button_unsubscribe = None
            self.server.dispatch_pool.cancel_pending(connection_closed)  # type: ignore[attr-defined]
            if self._control_status_unsubscribe is not None:
                try:
                    self._control_status_unsubscribe()
                except Exception:
                    pass
                self._control_status_unsubscribe = None
            if self._footswitch_unsubscribe is not None:
                try:
                    self._footswitch_unsubscribe()
                except Exception:
                    pass
                self._footswitch_unsubscribe = None
            cancel_expression_calibration(self)
            if self._expression_unsubscribe is not None:
                try:
                    self._expression_unsubscribe()
                except Exception:
                    pass
                self._expression_unsubscribe = None
            if self._midi_unsubscribe is not None:
                try:
                    self._midi_unsubscribe()
                except Exception:
                    pass
                self._midi_unsubscribe = None
            if self._outbound is not None:
                self.server.unregister_outbound(self._outbound)  # type: ignore[attr-defined]
                self._outbound.shutdown(discard=True, disconnect=True)
                self._outbound = None
            try:
                stream.close()
            except Exception:
                pass


class HoustonWebSocketServer(socketserver.ThreadingMixIn, socketserver.TCPServer):
    """Threaded WebSocket server carrying a backend context."""

    daemon_threads = True
    allow_reuse_address = True

    def __init__(
        self,
        server_address: tuple[str, int],
        context: BackendContext,
        *,
        ws_path: str = "/ws",
        max_message_bytes: int = _DEFAULT_MAX_MESSAGE_BYTES,
        max_outbound_messages: int = _DEFAULT_MAX_OUTBOUND_MESSAGES,
    ) -> None:
        super().__init__(server_address, HoustonWebSocketHandler)
        self.context = context
        self.ws_path = ws_path if ws_path.startswith("/") else f"/{ws_path}"
        self.max_message_bytes = max(1024, int(max_message_bytes))
        self.max_outbound_messages = max(1, int(max_outbound_messages))
        self.stopping = threading.Event()
        self.dispatch_pool = _BoundedLaneExecutor(max_workers=4, max_pending=128)
        self._outbound_lock = threading.Lock()
        self._outbound_connections: set[_BoundedWebSocketOutbound] = set()

    def register_outbound(self, outbound: _BoundedWebSocketOutbound) -> None:
        with self._outbound_lock:
            self._outbound_connections.add(outbound)
            count = len(self._outbound_connections)
        performance_monitor().set_gauge("ws.outbound.connections", count)

    def unregister_outbound(self, outbound: _BoundedWebSocketOutbound) -> None:
        with self._outbound_lock:
            self._outbound_connections.discard(outbound)
            count = len(self._outbound_connections)
        performance_monitor().set_gauge("ws.outbound.connections", count)

    def _disconnect_outbound_connections(self) -> None:
        with self._outbound_lock:
            connections = tuple(self._outbound_connections)
        for outbound in connections:
            outbound.shutdown(discard=True, disconnect=True, wait=False)

    def shutdown(self) -> None:
        self.stopping.set()
        self._disconnect_outbound_connections()
        super().shutdown()

    def server_close(self) -> None:
        self.stopping.set()
        self._disconnect_outbound_connections()
        self.dispatch_pool.shutdown()
        super().server_close()

    def dispatch_message(self, raw_message: str) -> dict[str, Any]:
        request_id: Any = None
        try:
            payload = json.loads(raw_message)
        except json.JSONDecodeError:
            return _envelope_error("Invalid JSON request body.")

        if not isinstance(payload, dict):
            return _envelope_error("RPC request body must be a JSON object.")

        request_id = payload.get("id")
        method = payload.get("method")
        params = payload.get("params", {})
        try:
            result = dispatch(method, params=params, context=self.context)
        except RpcError as exc:
            print(f"Houston WebSocket RPC error [{method!r}]: {exc}", flush=True)
            return _envelope_error(str(exc), request_id)
        except Exception as exc:
            print(f"Houston WebSocket RPC internal error [{method!r}]: {exc}", flush=True)
            return _envelope_error(f"Internal backend error: {exc}", request_id)

        return _envelope_success(result, request_id)


def make_ws_server(
    host: str = "127.0.0.1",
    port: int = 8766,
    context: BackendContext | None = None,
    *,
    ws_path: str = "/ws",
    max_message_bytes: int = _DEFAULT_MAX_MESSAGE_BYTES,
    max_outbound_messages: int = _DEFAULT_MAX_OUTBOUND_MESSAGES,
) -> HoustonWebSocketServer:
    """Create a configured Houston WebSocket server."""

    return HoustonWebSocketServer(
        (host, port),
        context or BackendContext(),
        ws_path=ws_path,
        max_message_bytes=max_message_bytes,
        max_outbound_messages=max_outbound_messages,
    )
