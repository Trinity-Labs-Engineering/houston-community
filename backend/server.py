"""Stdlib HTTP + WebSocket JSON RPC server for Houston 0.9."""

from __future__ import annotations

import argparse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
import threading
from typing import Any

from .startup import span, event, write_status, read_status, publish_recovered_audio_readiness

event("backend.imports", "started")

from .audio_health import start_audio_health
from .audio_recovery import start_managed_audio_recovery
from .audio_session import start_resident_audio_session
from .boot_audio_guard import boot_audio_guard_active, load_boot_audio_guard
from .firmware_heartbeat import start_firmware_heartbeat
from .guitarix_performance import start_guitarix_performance_sampler
from .home_button import start_home_button_service
from .performance import start_performance_system_sampler
from .rpc import BackendContext, RpcError, check_support_origin, dispatch, health
from .uart_history import flush_uart_history
from .ws import HoustonWebSocketServer, make_ws_server


event("backend.imports", "finished")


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


class HoustonRequestHandler(BaseHTTPRequestHandler):
    """HTTP handler for Houston RPC requests."""

    server_version = "HoustonHTTP/0.9"

    def _send_json(self, status: int, payload: dict[str, Any]) -> None:
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.end_headers()
        self.wfile.write(body)

    def _send_cors_only(self) -> None:
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Content-Length", "0")
        self.end_headers()

    @property
    def context(self) -> BackendContext:
        return self.server.context  # type: ignore[attr-defined]

    def log_message(self, format: str, *args: Any) -> None:
        return

    def do_OPTIONS(self) -> None:
        self._send_cors_only()

    def do_GET(self) -> None:
        if self.path != "/health":
            self._send_json(404, _envelope_error(f"Unknown endpoint: {self.path}"))
            return
        self._send_json(200, _envelope_success(health(self.context)))

    def do_POST(self) -> None:
        if self.path != "/rpc":
            self._send_json(404, _envelope_error(f"Unknown endpoint: {self.path}"))
            return

        try:
            content_length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            content_length = 0
        raw_body = self.rfile.read(content_length)

        request_id: Any = None
        try:
            payload = json.loads(raw_body.decode("utf-8") if raw_body else "{}")
        except json.JSONDecodeError:
            self._send_json(400, _envelope_error("Invalid JSON request body."))
            return

        if not isinstance(payload, dict):
            self._send_json(400, _envelope_error("RPC request body must be a JSON object."))
            return

        request_id = payload.get("id")
        method = payload.get("method")
        params = payload.get("params", {})
        try:
            check_support_origin(method, self.headers.get("Origin"), self.client_address[0])
            result = dispatch(method, params=params, context=self.context)
        except RpcError as exc:
            print(f"Houston HTTP RPC error [{method!r}]: {exc}", flush=True)
            self._send_json(200, _envelope_error(str(exc), request_id))
            return
        except Exception as exc:
            print(f"Houston HTTP RPC internal error [{method!r}]: {exc}", flush=True)
            self._send_json(500, _envelope_error(f"Internal backend error: {exc}", request_id))
            return

        self._send_json(200, _envelope_success(result, request_id))


class HoustonHTTPServer(ThreadingHTTPServer):
    """ThreadingHTTPServer carrying a backend context."""

    daemon_threads = True

    def __init__(self, server_address: tuple[str, int], context: BackendContext):
        super().__init__(server_address, HoustonRequestHandler)
        self.context = context


def make_server(host: str = "127.0.0.1", port: int = 8765, context: BackendContext | None = None) -> HoustonHTTPServer:
    """Create a configured Houston HTTP server."""

    return HoustonHTTPServer((host, port), context or BackendContext())


def make_ws_transport(
    host: str = "127.0.0.1",
    port: int = 8766,
    context: BackendContext | None = None,
    *,
    ws_path: str = "/ws",
    max_message_bytes: int = 4 * 1024 * 1024,
    max_outbound_messages: int = 128,
) -> HoustonWebSocketServer:
    """Create a configured Houston WebSocket server."""

    return make_ws_server(
        host=host,
        port=port,
        context=context or BackendContext(),
        ws_path=ws_path,
        max_message_bytes=max_message_bytes,
        max_outbound_messages=max_outbound_messages,
    )


def restore_startup_firmware_route(context: BackendContext) -> dict[str, Any]:
    """Restore normally unless the launcher handed us an acknowledged mute."""

    if boot_audio_guard_active(context.root):
        return {
            "skipped": True,
            "skipReason": "boot audio guard active until first preset activation",
            "bootAudioGuard": load_boot_audio_guard(context.root),
        }
    return context.firmware_routes.restore(
        force=False,
        source="Backend Startup Route Recovery",
    )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Run the Houston 0.9 sockets API.")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--ws-host", default="127.0.0.1")
    parser.add_argument("--ws-port", type=int, default=8766)
    parser.add_argument("--ws-path", default="/ws")
    parser.add_argument("--ws-max-message-bytes", type=int, default=4 * 1024 * 1024)
    parser.add_argument("--ws-max-outbound-messages", type=int, default=128)
    parser.add_argument("--disable-ws", action="store_true")
    parser.add_argument("--data-root", default=None)
    args = parser.parse_args(argv)

    with span("backend.context"):
        context = BackendContext(data_root=args.data_root)
    from .preset_color_migration import migrate_preset_colors
    with span("backend.preset-migration"):
        migration = migrate_preset_colors(context.root)
    if migration["changed"] or migration["errors"]:
        print(f"Preset colour migration: {migration}", flush=True)
    from .preset_route_migration import migrate_preset_routes
    with span("backend.preset-route-migration"):
        migration = migrate_preset_routes(context.root)
    if migration["changed"] or migration["errors"]:
        print(f"Preset route migration: {migration}", flush=True)
    runtime_ready = True
    runtime_error = ""
    try:
        with span("backend.firmware-route"):
            recovery = restore_startup_firmware_route(context)
        if recovery.get("skipped"):
            reason = recovery.get("skipReason")
            if reason:
                print(f"Artemis route recovery skipped: {reason}.")
            else:
                print("Artemis route recovery is suppressed after an unsafe diagnostic command.")
    except Exception as exc:
        # The API still starts when hardware is disconnected; the coordinator
        # keeps the desired route pending and retries after the link returns.
        runtime_ready = False
        runtime_error = f"Firmware routing is not ready: {exc}"
        print(f"Artemis route recovery pending: {exc}")
    # A pending coordinator recovery would otherwise clear the launcher-owned
    # mute on its five-second retry tick. Scene activation starts the worker
    # after it has successfully released the boot guard.
    if not boot_audio_guard_active(context.root):
        context.firmware_routes.start_recovery_worker()
    with span("backend.firmware-heartbeat"):
        start_firmware_heartbeat(context)
    try:
        with span("backend.resident-audio-session"):
            start_resident_audio_session(context)
    except Exception as exc:
        # The resident services and bounded recovery worker remain responsible
        # for restoring the process pair.  Keep the API available so a later
        # preset activation can retry the confirmed JACK-client transition.
        runtime_ready = False
        runtime_error = f"Audio session is not ready: {exc}"
        print(f"Resident Guitarix state reconciliation pending: {exc}")
    # Recovery is started after the session coordinator exists so a Guitarix
    # restart cannot race an unowned graph/relay transition during startup.
    with span("backend.audio-recovery"):
        start_managed_audio_recovery(context)
        start_audio_health(context)
    with span("backend.system-sampler"):
        start_performance_system_sampler(context.runtime_services, context.runtime_services_lock)
    with span("backend.guitarix-sampler"):
        start_guitarix_performance_sampler(context.runtime_services, context.runtime_services_lock)
    with span("backend.http-bind"):
        server = make_server(args.host, args.port, context)
    start_home_button_service(context)
    ws_server: HoustonWebSocketServer | None = None
    ws_thread: threading.Thread | None = None

    if not args.disable_ws:
        ws_server = make_ws_transport(
            host=args.ws_host,
            port=args.ws_port,
            context=context,
            ws_path=args.ws_path,
            max_message_bytes=args.ws_max_message_bytes,
            max_outbound_messages=args.ws_max_outbound_messages,
        )
        ws_thread = threading.Thread(target=ws_server.serve_forever, daemon=True, name="houston-websocket")
        ws_thread.start()

    if os.environ.get("HOUSTON_LOADING_SCREEN_STATUS_FILE"):
        state = read_status()
        if "engineReady" in state and state["engineReady"] is None:
            write_status(backendReady=True, message="Audio Readiness Is Unverified")
        elif not runtime_ready:
            write_status(backendReady=True, engineReady=False, message="Audio Is Not Ready", detail=runtime_error)
        else:
            write_status(backendReady=True, message="Houston Ready" if state.get("engineReady") else "Audio Readiness Unconfirmed")
        # Recovery may finish before backendReady is published, or the resident
        # reconciliation may succeed after the launcher's engine deadline.
        if context.audio_session is not None:
            publish_recovered_audio_readiness(context.audio_session.status())
    event("backend.transports", "ready")
    print(f"Houston backend listening on http://{args.host}:{args.port}")
    if ws_server is not None:
        ws_host, ws_port = ws_server.server_address
        print(f"Houston backend listening on ws://{ws_host}:{ws_port}{ws_server.ws_path}")
    print(f"Data root: {context.root}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        if ws_server is not None:
            ws_server.shutdown()
            ws_server.server_close()
        if ws_thread is not None:
            ws_thread.join(timeout=2)
        # Stop accepting WebSocket work before tearing down shared control,
        # telemetry, UART, and Guitarix services.  Otherwise a dispatch racing
        # shutdown can recreate a service after the context has been cleared.
        context.shutdown_runtime_services()
        # All UART producers are stopped above. Drain their bounded background
        # history queue so the final authoritative application/error record is
        # not lost during an orderly appliance shutdown.
        flush_uart_history(timeout=2.0)
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
