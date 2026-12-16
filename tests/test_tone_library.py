from functools import partial
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
import unittest
from unittest.mock import patch

from bin.launch import tone_library
from bin.launch.ui_server import UIHandler


class ToneLibraryTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.user = self.root / "user-files"
        self.data = self.root / "data"
        for path in (self.user / "Imports", self.user / "Recordings", self.data / "NAM",
                     self.data / "IR", self.data / "presets"):
            path.mkdir(parents=True)
        paths = patch.dict(os.environ, {
            "LAUNCHPAD_USER_FILES_ROOT": str(self.user),
            "LAUNCHPAD_HOUSTON_DATA_DIR": str(self.data),
        })
        paths.start()
        self.addCleanup(paths.stop)
        status = patch.object(tone_library, "usb_status", return_value={
            "mode": "local", "localMounted": True, "message": "",
        })
        self.usb_status = status.start()
        self.addCleanup(status.stop)

    def test_nam_mutations_preserve_extension_and_enforce_preset_confirmation(self):
        nam = self.data / "NAM/Clean.nam"
        nam.touch()
        (self.data / "presets/studio.json").write_text(json.dumps({"name": "Studio", "model": "NAM/Clean.nam"}))
        entries = tone_library.handle("nam", "list")["entries"]
        self.assertEqual(entries[0]["presetUsages"][0]["name"], "Studio")
        body = {"category": "data", "path": "NAM/Clean.nam", "name": "Clean v2.0"}
        with self.assertRaises(tone_library.FileManagerConflict):
            tone_library.handle("nam", "rename", body)
        with self.assertRaises(tone_library.FileManagerConflict):
            tone_library.handle("nam", "delete", {"category": "data", "paths": [body["path"]]})
        self.assertTrue(nam.exists())
        tone_library.handle("nam", "rename", {**body, "confirmReferenced": True})
        self.assertTrue((self.data / "NAM/Clean v2.0.nam").exists())

    def test_recording_mutations_use_the_session_id_and_do_not_expose_tracks(self):
        folder = self.user / "Recordings/recording-1"
        folder.mkdir()
        track = folder / "track.wav"
        track.touch()
        metadata = folder / "recording.json"
        metadata.write_text(json.dumps({"id": "recording-1", "name": "First take"}))
        entries = tone_library.handle("recordings", "list")["entries"]
        self.assertEqual([(entry["kind"], entry["path"]) for entry in entries], [("recording", folder.name)])
        body = {"category": "recordings", "path": folder.name, "name": "Verse v2.0"}
        tone_library.handle("recordings", "rename", body)
        self.assertEqual(json.loads(metadata.read_text()), {"id": "recording-1", "name": "Verse v2.0"})
        with self.assertRaises(tone_library.FileManagerConflict):
            tone_library.handle("recordings", "delete", {
                "category": "recordings", "paths": [f"{folder.name}/{track.name}"],
            })
        self.assertTrue(track.exists())
        tone_library.handle("recordings", "delete", {"category": "recordings", "paths": [folder.name]})
        self.assertFalse(folder.exists())

    def test_category_and_usb_state_limit_mutations(self):
        ir = self.data / "IR/Room.wav"
        ir.touch()
        body = {"category": "data", "paths": ["IR/Room.wav"], "confirmReferenced": True}
        with self.assertRaises(tone_library.FileManagerConflict):
            tone_library.handle("nam", "delete", body)
        self.usb_status.return_value = {"mode": "usb", "localMounted": False, "message": "USB active"}
        self.assertEqual(tone_library.handle("ir", "list")["entries"], [])
        with self.assertRaises(tone_library.FileManagerLocked):
            tone_library.handle("ir", "delete", body)
        self.assertTrue(ir.exists())

    def test_http_route_lists_and_renames_from_the_local_ui(self):
        ir = self.data / "IR/Room.wav"
        ir.touch()
        server = ThreadingHTTPServer(("127.0.0.1", 0), partial(UIHandler, directory=self.root))
        with server:
            thread = Thread(target=server.serve_forever, daemon=True)
            thread.start()
            connection = HTTPConnection("127.0.0.1", server.server_port, timeout=2)
            headers = {"X-Houston-Tone-Library": "1", "Content-Type": "application/json"}
            try:
                connection.request("GET", "/api/tone-library/ir/list", headers=headers)
                response = connection.getresponse()
                self.assertEqual(response.status, 200)
                self.assertEqual(json.load(response)["entries"][0]["path"], "IR/Room.wav")

                body = json.dumps({"category": "data", "path": "IR/Room.wav", "name": "Hall"})
                route = "/api/tone-library/ir/rename"
                connection.request("POST", route, body, {**headers, "Origin": "https://example.com"})
                response = connection.getresponse()
                self.assertEqual(response.status, 403)
                response.read()
                self.assertTrue(ir.exists())

                origin = f"http://127.0.0.1:{server.server_port}"
                connection.request("POST", route, body, {**headers, "Origin": origin})
                response = connection.getresponse()
                self.assertEqual(response.status, 200)
                self.assertEqual(json.load(response), {"ok": True})
                self.assertTrue((ir.parent / "Hall.wav").exists())
            finally:
                connection.close()
                server.shutdown()
                thread.join()
