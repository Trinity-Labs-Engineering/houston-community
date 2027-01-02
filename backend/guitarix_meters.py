"""Expose the two native Guitarix taps to Houston without adding JACK clients."""
from contextlib import ExitStack
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import math
import select
import time

from .guitarix_performance import _open_diagnostic_socket, production_instances


def stereo_levels(lanes, tap):
    """Pair the raw capture and final left output from each virtual loop."""
    meter = {"available": True}
    for side, lane in zip(("l", "r"), lanes, strict=True):
        values = lane.get(tap)
        if not isinstance(values, dict) or not lane.get("active"):
            return {"available": False}
        for name in ("peak", "rms"):
            value = values.get(name)
            if not isinstance(value, (float, int)) or not math.isfinite(value):
                return {"available": False}
            meter[f"{name}_{side}"] = value
        meter[f"clipped_{side}"] = bool(values.get("clipped"))
    return meter


class MeterReader:
    """Read only on UI demand. Pre and post can share the same pair of replies."""

    def __init__(self):
        self.sockets = {}
        self.lanes = []
        self.expires = 0.0

    def close(self):
        for sock in self.sockets.values():
            sock.s.close()
        self.sockets.clear()

    def read(self):
        if time.monotonic() >= self.expires:
            lanes = []
            try:
                for instance in production_instances():
                    if instance.port not in self.sockets:
                        self.sockets[instance.port] = _open_diagnostic_socket(instance.port)
                    sock = self.sockets[instance.port]
                    lanes.append(sock.request("jack_status", []).result)
            except Exception:
                self.close()
                raise
            self.lanes = lanes
            self.expires = time.monotonic() + 0.04
        return self.lanes


class _Levels(BaseHTTPRequestHandler):
    timeout = 0.4

    def log_message(self, *args):
        pass

    def do_GET(self):
        if self.path != "/levels":
            self.send_error(404)
            return
        try:
            meter = stereo_levels(self.server.reader.read(), self.server.tap)
        except Exception:
            meter = {"available": False}
        body = json.dumps({"meter": meter}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


def serve_native_meters(pre_port, post_port, reporter):
    """Run in the existing meters-only helper for as long as Houston is open."""
    with ExitStack() as stack:
        reader = MeterReader()
        stack.callback(reader.close)
        try:
            lanes = reader.read()
            if not all("meterPre" in lane and "meterPost" in lane for lane in lanes):
                return False
            servers = []
            for port, tap in ((pre_port, "meterPre"), (post_port, "meterPost")):
                server = stack.enter_context(HTTPServer(("127.0.0.1", port), _Levels))
                server.reader = reader
                server.tap = tap
                servers.append(server)
        except Exception as exc:
            print(f"Native meters unavailable: {exc}", flush=True)
            return False
        reporter.update("Meters Ready", "Using Guitarix input and output levels.", completed=True)
        while True:
            ready, _, _ = select.select(servers, [], [])
            for server in ready:
                server.handle_request()
