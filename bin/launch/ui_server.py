"""Serve Houston, its startup progress, and its local media library."""
from pathlib import Path
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import argparse
import ipaddress
import json
import os
from urllib.parse import urlsplit
from backend.boot_audio_guard import boot_audio_guard_active

from backend.led_calibration import read_calibration
from backend.startup import read_status


TONE_LIBRARY_PREFIX = "/api/tone-library/"


class UIHandler(SimpleHTTPRequestHandler):
    def translate_path(self, path):
        if urlsplit(path).path == "/boot-splash.png":
            return "/usr/share/artemis/splash_screen.png"
        return super().translate_path(path)

    def log_message(self, format, *args):
        if self.path.split("?", 1)[0] != "/startup":
            super().log_message(format, *args)

    def _json(self, status, payload):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _tone_library(self, write=False):
        try:
            host = urlsplit("http://" + self.headers.get("Host", ""))
        except ValueError:
            self._json(400, {"message": "Invalid request host."})
            return
        origin = self.headers.get("Origin")
        if (not ipaddress.ip_address(self.client_address[0]).is_loopback
                or host.hostname not in {"127.0.0.1", "localhost", "::1"}
                or self.headers.get("Sec-Fetch-Site") in {"cross-site", "same-site"}
                or (origin and origin != f"http://{host.netloc}")
                or self.headers.get("X-Houston-Tone-Library") != "1"):
            self._json(403, {"message": "Open Tone Library from the local Houston console."})
            return
        parts = urlsplit(self.path).path[len(TONE_LIBRARY_PREFIX):].split("/")
        if len(parts) != 2:
            self._json(404, {"message": "Unknown tone library action."})
            return

        body = None
        if write:
            try:
                size = int(self.headers.get("Content-Length", "0"))
                if not 0 < size <= 256 * 1024 or self.headers.get_content_type() != "application/json":
                    raise ValueError()
                body = json.loads(self.rfile.read(size))
                if not isinstance(body, dict):
                    raise ValueError()
            except ValueError:
                self._json(400, {"message": "Invalid tone library request."})
                return

        # Keep startup and static serving available on standalone Houston installs.
        try:
            from bin.launch import tone_library
        except ImportError:
            self._json(503, {"message": "Artemis media storage is unavailable."})
            return
        try:
            self._json(200, tone_library.handle(*parts, body))
        except tone_library.FileManagerError as exc:
            self._json(exc.status, {"message": str(exc)})
        except (OSError, tone_library.UsbTransferError) as exc:
            self._json(409, {"message": str(exc)})

    def do_POST(self):
        if self.path.startswith(TONE_LIBRARY_PREFIX):
            self._tone_library(write=True)
        else:
            self.send_error(404)

    def do_GET(self):
        if urlsplit(self.path).path == "/api/system/language":
            data = Path(os.environ.get("HOUSTON_DATA_DIR") or "/data/artemis/houston/data").expanduser()
            try:
                language = (data / "state/device/language").read_text().strip()
            except OSError:
                language = "en"
            self._json(200, {"language": language})
            return
        if urlsplit(self.path).path == "/api/preset-palette":
            calibration = read_calibration()
            self._json(200, {"palette": calibration.get("palette"), "paletteMode": calibration.get("paletteMode", "direct")})
            return
        if self.path.startswith(TONE_LIBRARY_PREFIX):
            self._tone_library()
            return
        if self.path.split("?", 1)[0] != "/startup":
            return super().do_GET()
        payload = read_status()
        payload["bootAudioMuted"] = boot_audio_guard_active(os.environ.get("HOUSTON_DATA_DIR", "/data/artemis/houston/data"))
        self._json(200, payload)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("port", type=int)
    parser.add_argument("--bind", default="127.0.0.1")
    parser.add_argument("--directory", required=True)
    args = parser.parse_args()
    server = ThreadingHTTPServer((args.bind, args.port), partial(UIHandler, directory=args.directory))
    server.serve_forever()


if __name__ == "__main__":
    main()
