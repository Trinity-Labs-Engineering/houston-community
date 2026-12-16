from __future__ import annotations

from io import BytesIO
import json
import os
from pathlib import Path
import tempfile
import threading
from types import SimpleNamespace
from typing import Any
import unittest
from unittest import mock
from urllib import error, request
import zipfile

from backend.rpc import BackendContext
from backend.server import make_server
from models.objects.base.lib.pytarix.models import nam_profile
from models.objects.base.lib.pytarix.models._board_engine import (
    Pedalboard,
    RUNTIME_RESIDENT_ONLY_KEY,
    normalise_amp_stage_config,
)
from models.objects.base.lib.virtual_config import VirtualConfig


class RecordingGuitarixSocket:
    def __init__(self) -> None:
        self.notifications: list[tuple[str, list[object]]] = []
        self.requests: list[tuple[str, list[object]]] = []

    def notify(self, method: str, payload: list[object]) -> None:
        self.notifications.append((method, list(payload)))

    def request(self, method: str, payload: list[object]):
        self.requests.append((method, list(payload)))
        if method != "set_scene":
            raise AssertionError(f"unexpected Guitarix request {method!r}")
        for parameter_name, value in zip(payload[::2], payload[1::2]):
            self.notify("set", [parameter_name, value])
        return SimpleNamespace(result={
            "applied": len(payload) // 2,
            "topologyChanged": False,
            "chainCommitted": False,
            "chainSettled": True,
        })


class QueryableRecordingGuitarixSocket(RecordingGuitarixSocket):
    def __init__(self, values: dict[str, Any]) -> None:
        super().__init__()
        self.values = dict(values)
        self.calls: list[tuple[str, list[object]]] = []

    def call(self, method: str, payload: list[object]) -> None:
        self.calls.append((method, list(payload)))

    def request(self, method: str, payload: list[object]):
        if method == "set_scene":
            return super().request(method, payload)
        self.call(method, payload)
        return self.receive()

    def receive(self):
        if not self.calls:
            return SimpleNamespace(result={})
        method, payload = self.calls[-1]
        parameter_name = str(payload[0]) if payload else ""
        if method == "get_file_list":
            value = self.values.get(parameter_name, [])
            return SimpleNamespace(result=value if isinstance(value, list) else [])
        return SimpleNamespace(result={parameter_name: self.values.get(parameter_name, 0.0)})


class BackendApiTests(unittest.TestCase):
    def setUp(self) -> None:
        self.temp_dir = tempfile.TemporaryDirectory()
        self.root = Path(self.temp_dir.name).resolve()
        self.amp_imports_patch = mock.patch.dict(
            os.environ,
            {"HOUSTON_AMP_IMPORTS_DIR": str(self.root / "user-files" / "Imports")},
            clear=False,
        )
        self.amp_imports_patch.start()
        self.context = BackendContext(data_root=self.root)
        self.guitarix_sockets = {
            7000: RecordingGuitarixSocket(),
            7001: RecordingGuitarixSocket(),
        }
        self.shared_socket_patch = mock.patch(
            "backend.rpc.shared_socket_for_port",
            side_effect=lambda port, **_kwargs: self.guitarix_sockets[int(port)],
        )
        self.shared_socket_patch.start()
        self.server = make_server("127.0.0.1", 0, self.context)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        host, port = self.server.server_address
        self.base_url = f"http://{host}:{port}"

    def tearDown(self) -> None:
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)
        self.shared_socket_patch.stop()
        self.amp_imports_patch.stop()
        self.temp_dir.cleanup()

    def _json_request(self, path: str, payload: dict[str, object] | None = None, *, method: str | None = None):
        body = None if payload is None else json.dumps(payload).encode("utf-8")
        req = request.Request(
            f"{self.base_url}{path}",
            data=body,
            method=method or ("POST" if payload is not None else "GET"),
            headers={"Content-Type": "application/json"},
        )
        with request.urlopen(req, timeout=5) as response:
            data = response.read()
            return response, json.loads(data.decode("utf-8")) if data else None

    def _rpc(self, method: str, params: dict[str, object] | None = None):
        _, payload = self._json_request("/rpc", {"method": method, "params": params or {}})
        return payload

    def test_tone_library_bulk_collection_preserves_paths_provenance_and_original_pack(self) -> None:
        for kind, relative in [("nam", "Amps/Clean.nam"), ("ir", "Cab.wav")]:
            with self.subTest(kind=kind):
                directory = self.root / kind.upper()
                second = relative.replace(".", "-2.")
                for name in [relative, second]:
                    path = directory / name
                    path.parent.mkdir(parents=True, exist_ok=True)
                    path.write_bytes(b"model")
                collection = {"id": "archive:factory", "name": "Studio pack", "source": "t3k",
                              "origin": "webkiosk", "sourceArchive": "Studio.zip", "files": [relative, second]}
                manifest = directory / "manifest.json"
                manifest.write_text(json.dumps({"version": 1, "collections": [collection]}))
                params = {"kind": kind, "relativePaths": [relative, second], "collectionName": "Live"}
                result = self._rpc("catalog.toneCollection.set", params)
                self.assertTrue(result["ok"], result)
                files = self._rpc("catalog.ampAssets")["result"][f"{kind}Files"]
                entries = [file for file in files if file["assetSource"] == "t3k"]
                self.assertEqual({file["relativePath"] for file in entries}, {relative, second})
                for file in entries:
                    self.assertEqual(file["collectionName"], "Live")
                    self.assertEqual(file["sourceCollectionName"], "Studio pack")
                    self.assertEqual(file["importOrigin"], "webkiosk")
                    self.assertEqual(file["sourceArchive"], "Studio.zip")
                    self.assertEqual(Path(file["path"]).read_bytes(), b"model")
                # A stale multi-select must not partially update its surviving files.
                before = manifest.read_bytes()
                result = self._rpc("catalog.toneCollection.set", {
                    **params, "relativePaths": [relative, "../unknown.nam"], "collectionName": "Different"})
                self.assertFalse(result["ok"])
                self.assertEqual(manifest.read_bytes(), before)
                renamed = self._rpc("catalog.ampAsset.rename", {
                    "kind": kind, "path": str(directory / relative), "name": "Rehearsal"})
                self.assertEqual(renamed["result"]["asset"]["collectionName"], "Live")
                result = self._rpc("catalog.toneCollection.set", {
                    **params, "relativePaths": [renamed["result"]["asset"]["relativePath"]], "collectionName": None})
                restored = result["result"]["updatedAssets"][0]
                self.assertEqual(restored["collectionId"], "archive:factory")
                self.assertNotIn("sourceCollectionName", restored)

    def test_health_and_cors(self) -> None:
        response, payload = self._json_request("/health")
        self.assertEqual(response.status, 200)
        self.assertEqual(response.headers["Access-Control-Allow-Origin"], "*")
        self.assertTrue(payload["ok"])
        self.assertEqual(payload["result"]["service"], "houston-backend")
        self.assertIn("Preset", payload["result"]["objectTypes"])

        options_response, _ = self._json_request("/rpc", method="OPTIONS")
        self.assertEqual(options_response.status, 204)
        self.assertEqual(options_response.headers["Access-Control-Allow-Methods"], "GET, POST, OPTIONS")

    def test_loading_dismiss_publishes_houston_visual_readiness(self) -> None:
        status_path = self.root / "state" / "houston" / "loading.json"
        status_path.parent.mkdir(parents=True)
        status_path.write_text(
            json.dumps(
                {
                    "title": "Houston",
                    "message": "Houston engine ready",
                    "detail": "Launching Houston UI.",
                    "progress": 1.0,
                }
            ),
            encoding="utf-8",
        )

        with mock.patch.dict(
            os.environ,
            {"HOUSTON_LOADING_SCREEN_STATUS_FILE": str(status_path)},
            clear=False,
        ):
            payload = self._rpc("loading.dismiss", {"reason": "jam_visual_ready"})

        self.assertTrue(payload["ok"])
        self.assertTrue(payload["result"]["dismissed"])
        status = json.loads(status_path.read_text(encoding="utf-8"))
        self.assertTrue(status["dismissed"])
        self.assertEqual(status["message"], "Houston engine ready")
        self.assertEqual(status["detail"], "Launching Houston UI.")

    def test_stopping_an_inactive_tuner_is_idempotent(self) -> None:
        payload = self._rpc("plugins.tuner.stop")

        self.assertTrue(payload["ok"])
        self.assertTrue(payload["result"]["tuner"]["stopped"])
        self.assertFalse(payload["result"]["tuner"]["wasRunning"])

    def test_stopping_an_inactive_spectrum_is_idempotent(self) -> None:
        payload = self._rpc("plugins.spectrum.stop")

        self.assertTrue(payload["ok"])
        self.assertTrue(payload["result"]["spectrum"]["stopped"])
        self.assertFalse(payload["result"]["spectrum"]["wasRunning"])

    def test_invalid_json_unknown_method_and_unknown_type(self) -> None:
        req = request.Request(
            f"{self.base_url}/rpc",
            data=b"{not-json",
            method="POST",
            headers={"Content-Type": "application/json"},
        )
        with self.assertRaises(error.HTTPError) as raised:
            request.urlopen(req, timeout=5)
        self.assertEqual(raised.exception.code, 400)
        payload = json.loads(raised.exception.read().decode("utf-8"))
        self.assertFalse(payload["ok"])
        self.assertIn("Invalid JSON", payload["error"])

        unknown_method = self._rpc("missing.method")
        self.assertFalse(unknown_method["ok"])
        self.assertIn("Unknown method", unknown_method["error"])

        unknown_type = self._rpc("object.list", {"type": "Banana"})
        self.assertFalse(unknown_type["ok"])
        self.assertIn("Unknown object type", unknown_type["error"])

    def test_path_escape_rejection(self) -> None:
        escaped = self._rpc(
            "object.save",
            {
                "type": "Preset",
                "path": "../../escaped",
                "payload": {"name": "Escape"},
            },
        )
        self.assertFalse(escaped["ok"])
        self.assertIn("outside data root", escaped["error"])

    def test_save_load_list_merge_delete(self) -> None:
        save_payload = self._rpc(
            "object.save",
            {
                "type": "Preset",
                "path": "clean",
                "payload": {
                    "name": "Clean",
                    "description": "Model-backed preset",
                    "virtual_stack": [{"id": "drive-1", "name": "Drive", "type": "drive"}],
                    "metadata": {"tag": "core"},
                    "firm_data": [{"cmd": 96, "dest_id": 1, "seq": 0, "data": [1, 2, 3]}],
                },
            },
        )
        self.assertTrue(save_payload["ok"])
        preset_path = Path(save_payload["result"]["path"])
        self.assertTrue(preset_path.exists())
        self.assertTrue(preset_path.resolve().is_relative_to(self.root))

        load_payload = self._rpc("object.load", {"type": "Preset", "path": str(preset_path)})
        self.assertTrue(load_payload["ok"])
        self.assertEqual(load_payload["result"]["object"]["name"], "Clean")

        list_payload = self._rpc("object.list", {"type": "Preset"})
        self.assertTrue(list_payload["ok"])
        self.assertEqual(len(list_payload["result"]["objects"]), 1)

        merge_payload = self._rpc("object.merge", {"type": "Preset", "path": str(preset_path)})
        self.assertTrue(merge_payload["ok"])
        self.assertEqual(merge_payload["result"]["merged"]["name"], "Clean")

        delete_payload = self._rpc("object.delete", {"type": "Preset", "path": str(preset_path)})
        self.assertTrue(delete_payload["ok"])
        self.assertTrue(delete_payload["result"]["deleted"])
        self.assertFalse(preset_path.exists())

    def test_song_collection_sync_writes_only_changes_and_refreshes_midi_once(self) -> None:
        first_song = {
            "id": "song-one",
            "name": "Song One",
            "artist": "Houston",
            "relativePath": "song-one.json",
            "createdAt": "2026-09-21T10:00:00.000Z",
            "presets": [],
            "deletedSlots": [1, 2, 3, 4, 5],
        }
        second_song = {
            "id": "song-two",
            "name": "Song Two",
            "artist": "Houston",
            "relativePath": "song-two.json",
            "createdAt": "2026-09-21T10:01:00.000Z",
            "presets": [],
            "deletedSlots": [1, 2, 3, 4, 5],
        }

        with mock.patch("backend.rpc._refresh_midi_map", wraps=lambda context: {"entries": []}) as refresh:
            first_sync = self._rpc(
                "object.collection.sync",
                {"type": "Song", "entries": [first_song, second_song]},
            )
            self.assertTrue(first_sync["ok"])
            self.assertEqual(first_sync["result"]["changedCount"], 2)
            self.assertEqual(refresh.call_count, 1)

            unchanged_sync = self._rpc(
                "object.collection.sync",
                {"type": "Song", "entries": [first_song, second_song]},
            )
            self.assertTrue(unchanged_sync["ok"])
            self.assertEqual(unchanged_sync["result"]["changedCount"], 0)
            self.assertEqual(refresh.call_count, 1)

            renamed_song = {**first_song, "name": "Song One Renamed"}
            changed_sync = self._rpc(
                "object.collection.sync",
                {"type": "Song", "entries": [renamed_song]},
            )
            self.assertTrue(changed_sync["ok"])
            # One write and one deletion share a single MIDI-map regeneration.
            self.assertEqual(changed_sync["result"]["changedCount"], 2)
            self.assertEqual(refresh.call_count, 2)
            self.assertTrue((self.root / "songs" / "song-one.json").is_file())
            self.assertFalse((self.root / "songs" / "song-two.json").exists())

    def test_preset_list_reports_missing_nam_and_inactive_pedalboard_references(self) -> None:
        preset_dir = self.root / "presets" / "lead"
        preset_dir.mkdir(parents=True)
        missing_nam = self.root / "NAM" / "removed.nam"
        (preset_dir / "preset.json").write_text(
            json.dumps(
                {
                    "name": "Lead",
                    "type": "Preset",
                    "metadata": {
                        "board_reference": {
                            "id": "lead-board",
                            "name": "Lead Board",
                            "relative_path": "lead-board.json",
                        }
                    },
                }
            ),
            encoding="utf-8",
        )
        (preset_dir / "virtual-primary.json").write_text(
            json.dumps(
                {
                    "type": "VirtualConfig",
                    "pedals": [
                        {
                            "type": "amp",
                            "metadata": {
                                "amp_stage_config": {
                                    "nam": {"enabled": True, "fileA": str(missing_nam)}
                                }
                            },
                        }
                    ],
                }
            ),
            encoding="utf-8",
        )
        board_dir = self.root / "pedalboards"
        board_dir.mkdir()
        (board_dir / "lead-board.json").write_text(
            json.dumps({"id": "lead-board", "name": "Lead Board", "state": {}}),
            encoding="utf-8",
        )

        payload = self._rpc("object.list", {"type": "Preset"})

        self.assertTrue(payload["ok"])
        status = payload["result"]["objects"][0]["resourceStatus"]
        self.assertFalse(status["ok"])
        self.assertEqual(
            {(issue["kind"], issue["status"]) for issue in status["issues"]},
            {("nam", "missing"), ("pedalboard", "inactive")},
        )

    def test_archived_modelled_amp_preset_lists_without_a_gain_notice(self) -> None:
        preset_dir = self.root / "presets" / "old-amp"
        preset_dir.mkdir(parents=True)
        source = {"type": "Preset", "name": "Old Amp", "last_save_time": "12:00_08-11-2026",
                  "data": ["virtual-primary.json"]}
        (preset_dir / "preset.json").write_text(json.dumps(source))
        (preset_dir / "virtual-primary.json").write_text(json.dumps({
            "type": "VirtualConfig", "pedals": [{"metadata": {"amp_stage_config": {
                "head": {"modelId": "marshall-superlead", "modelVersion": 2},
            }}}],
        }))
        response = self._rpc("object.list", {"type": "Preset", "summaryOnly": True})
        self.assertTrue(response["ok"])
        self.assertEqual(response["result"]["errors"], [])
        self.assertNotIn("ampGainNotice", response["result"]["objects"][0])
        self.assertEqual(json.loads((preset_dir / "preset.json").read_text()), source)

    def test_amp_catalog_culls_deleted_nam_from_runtime_cache(self) -> None:
        nam_path = self.root / "NAM" / "temporary.nam"
        nam_path.parent.mkdir(parents=True)
        nam_path.write_text('{"sample_rate": 48000}', encoding="utf-8")
        sync = self._rpc(
            "runtime.virtualStack.sync",
            {
                "virtualStack": [
                    {
                        "id": "amp-1",
                        "instance_id": "amp-1",
                        "name": "Amp",
                        "type": "amp",
                        "enabled": True,
                        "metadata": {
                            "amp_stage_config": {
                                "nam": {"enabled": True, "fileA": str(nam_path), "fileB": ""}
                            }
                        },
                    }
                ]
            },
        )
        self.assertTrue(sync["ok"])
        nam_path.unlink()

        catalog = self._rpc("catalog.ampAssets")
        status = self._rpc("runtime.virtualAmp.stage.status", {"instanceId": "amp-1"})

        self.assertTrue(catalog["ok"])
        self.assertIn(str(nam_path), catalog["result"]["culledNamPaths"])
        self.assertEqual(status["result"]["ampStageConfig"]["nam"]["fileA"], "")
        self.assertFalse(status["result"]["ampStageConfig"]["nam"]["enabled"])

    def test_packet_hex_generation(self) -> None:
        packet_payload = self._rpc(
            "object.packets",
            {
                "type": "Preset",
                "payload": {
                    "name": "Packets",
                    "firm_data": [{"cmd": 96, "dest_id": 1, "seq": 0, "data": [1, 2, 3]}],
                },
            },
        )
        self.assertTrue(packet_payload["ok"])
        packets = packet_payload["result"]["packets"]
        self.assertIsInstance(packets, list)
        self.assertGreater(len(packets), 0)
        self.assertTrue(all(isinstance(packet, str) for packet in packets))
        self.assertTrue(all(packet == packet.lower() for packet in packets))

    def test_song_save_refreshes_local_midi_map(self) -> None:
        save_payload = self._rpc(
            "object.save",
            {
                "type": "Song",
                "path": "first-song",
                "payload": {
                    "name": "First Song",
                    "type": "Song",
                    "createdAt": "2026-01-02T12:00:00Z",
                    "presets": [],
                },
            },
        )

        self.assertTrue(save_payload["ok"])
        stored = json.loads((self.root / "songs" / "first-song.json").read_text(encoding="utf-8"))
        self.assertEqual(stored["schema_version"], "3.0")
        self.assertNotIn("presets", stored)
        self.assertNotIn("ui_presets", stored)
        self.assertNotIn("defaultPresetSlot", stored)
        hydrated = save_payload["result"]["object"]
        self.assertIn("presets", hydrated)
        self.assertEqual(hydrated["defaultPresetSlot"], 1)
        midi_map = save_payload["result"]["midiMap"]
        midi_map_path = Path(midi_map["path"])
        self.assertTrue(midi_map_path.exists())
        self.assertTrue(midi_map_path.resolve().is_relative_to(self.root))
        self.assertIn("61,0: Load Song: First Song", midi_map_path.read_text(encoding="utf-8"))

    def test_runtime_virtual_stack_rpcs(self) -> None:
        stack = [
            {
                "id": "drive-a-clipper",
                "name": "A-Clipper",
                "type": "drive",
                "instance_id": "drive-1",
                "enabled": True,
                "parameters": {"drive": 0.25},
            }
        ]

        sync_payload = self._rpc(
            "runtime.virtualStack.sync",
            {"stackId": "secondary", "virtualStack": stack},
        )
        self.assertTrue(sync_payload["ok"])
        self.assertEqual(sync_payload["result"]["stackId"], "secondary")
        self.assertEqual(sync_payload["result"]["port"], 7001)
        self.assertEqual(sync_payload["result"]["virtualStack"][0]["instance_id"], "drive-1")

        parameter_payload = self._rpc(
            "runtime.virtualPedal.parameter.set",
            {
                "stackId": "secondary",
                "instanceId": "drive-1",
                "paramName": "drive",
                "value": 0.5,
            },
        )
        self.assertTrue(parameter_payload["ok"])
        self.assertEqual(parameter_payload["result"]["stackId"], "secondary")
        self.assertEqual(parameter_payload["result"]["value"], 0.5)

        enabled_payload = self._rpc(
            "runtime.virtualPedal.enabled.set",
            {
                "stackId": "secondary",
                "instanceId": "drive-1",
                "enabled": False,
            },
        )
        self.assertTrue(enabled_payload["ok"])
        self.assertEqual(enabled_payload["result"]["stackId"], "secondary")
        self.assertFalse(enabled_payload["result"]["enabled"])

    def test_catalog_amp_assets_separates_amp_pedal_and_legacy_nam_files(self) -> None:
        nam_dir = self.root / "NAM"
        ir_dir = self.root / "IR"
        nam_dir.mkdir(parents=True)
        ir_dir.mkdir(parents=True)
        generated_dir = nam_dir / ".houston-guitarix"
        generated_dir.mkdir()
        (generated_dir / "generated.json").write_text("{}", encoding="utf-8")
        (nam_dir / "direct.nam").write_text("nam", encoding="utf-8")
        (nam_dir / "legacy-pedal.nam").write_text(
            '{"metadata":{"gear_type":"pedal"}}',
            encoding="utf-8",
        )
        (nam_dir / "Amps").mkdir()
        (nam_dir / "Pedals").mkdir()
        (nam_dir / "Amps" / "amp-only.nam").write_text("amp", encoding="utf-8")
        (nam_dir / "Pedals" / "pedal-only.nam").write_text("pedal", encoding="utf-8")
        nam_sidecar = nam_dir / "._direct.nam"
        ir_sidecar = ir_dir / "._direct.wav"
        nam_sidecar.write_bytes(b"appledouble")
        ir_sidecar.write_bytes(b"appledouble")
        with zipfile.ZipFile(nam_dir / "example-nam.zip", "w") as archive:
            archive.writestr("models/example.nam", b"nam")
            archive.writestr("notes/readme.txt", b"not loadable")
            archive.writestr("../escape.nam", b"skip")
        (ir_dir / "direct.wav").write_bytes(b"wav")
        with zipfile.ZipFile(ir_dir / "example-ir.zip", "w") as archive:
            archive.writestr("cab/example.wav", b"wav")

        payload = self._rpc("catalog.ampAssets")
        self.assertTrue(payload["ok"])
        nam_files = payload["result"]["namFiles"]
        amp_nam_files = payload["result"]["ampNamFiles"]
        pedal_nam_files = payload["result"]["pedalNamFiles"]
        ir_files = payload["result"]["irFiles"]
        loadable_nam = [entry for entry in nam_files if entry["loadable"]]
        loadable_ir = [entry for entry in ir_files if entry["loadable"]]
        self.assertTrue(any(entry["name"] == "direct" and entry["extension"] == ".nam" for entry in loadable_nam))
        direct_nam = next(entry for entry in loadable_nam if entry["name"] == "direct")
        self.assertEqual(direct_nam["collectionName"], "direct")
        self.assertEqual(direct_nam["assetSource"], "other")
        self.assertNotIn("importOrigin", direct_nam)
        self.assertTrue(any(entry["name"] == "amp-only" for entry in amp_nam_files))
        self.assertFalse(any(entry["name"] == "amp-only" for entry in pedal_nam_files))
        self.assertTrue(any(entry["name"] == "pedal-only" for entry in pedal_nam_files))
        self.assertFalse(any(entry["name"] == "pedal-only" for entry in amp_nam_files))
        self.assertTrue(any(entry["name"] == "direct" for entry in amp_nam_files))
        self.assertTrue(any(entry["name"] == "direct" for entry in pedal_nam_files))
        self.assertTrue(any(entry["name"] == "legacy-pedal" for entry in pedal_nam_files))
        self.assertFalse(any(entry["name"] == "legacy-pedal" for entry in amp_nam_files))
        self.assertFalse(any(entry["name"] == "example" for entry in nam_files))
        self.assertTrue(any(entry["name"] == "direct" and entry["extension"] == ".wav" for entry in loadable_ir))
        self.assertFalse(any(entry["name"] == "example" for entry in ir_files))
        local_loadable_nam = [entry for entry in loadable_nam if entry.get("source") == "file"]
        local_loadable_ir = [entry for entry in loadable_ir if entry.get("source") == "file"]
        self.assertTrue(all(Path(entry["path"]).resolve().is_relative_to(self.root) for entry in local_loadable_nam + local_loadable_ir))
        self.assertTrue(all(entry.get("source") in {"file", "guitarix"} for entry in ir_files))
        self.assertFalse(any(entry["extension"] == ".zip" for entry in nam_files))
        self.assertFalse(any(".houston-guitarix" in entry["path"] for entry in nam_files))
        self.assertFalse(nam_sidecar.exists())
        self.assertFalse(ir_sidecar.exists())
        self.assertTrue((nam_dir / "manifest.json").is_file())
        self.assertTrue((ir_dir / "manifest.json").is_file())

    def test_catalog_amp_assets_moves_recursive_launchpad_imports_into_local_libraries(self) -> None:
        imports_dir = self.root / "user-files" / "Imports"
        imported_nam = imports_dir / "NAM" / "JCM800" / "capture.nam"
        imported_amp = imports_dir / "NAM" / "Amp Pack" / "amp-capture.nam"
        imported_ir = imports_dir / "IR" / "Cab Pack" / "room.flac"
        existing_nam = self.root / "NAM" / "Pedals" / "capture.nam"
        existing_nam.parent.mkdir(parents=True)
        existing_nam.write_bytes(b"existing")
        imported_nam.parent.mkdir(parents=True)
        imported_amp.parent.mkdir(parents=True)
        imported_ir.parent.mkdir(parents=True)
        imported_nam.write_bytes(
            b'{"padding":"' + (b"x" * 70000) + b'","metadata":{"gear_type":"pedal"}}'
        )
        imported_ir.write_bytes(b"flac")
        imported_amp.write_bytes(b'{"metadata":{"gear_type":"amp_cab"}}')
        (imports_dir / "NAM" / "manifest.json").write_text(json.dumps({
            "version": 1,
            "collections": [{
                "id": "archive:nam-pack",
                "name": "NAM Pack",
                "sourceArchive": "NAM Pack.zip",
                "source": "t3k",
                "origin": "webkiosk",
                "files": ["JCM800/capture.nam", "Amp Pack/amp-capture.nam"],
            }],
        }), encoding="utf-8")
        (imports_dir / "IR" / "manifest.json").write_text(json.dumps({
            "version": 1,
            "collections": [{
                "id": "archive:cab-pack",
                "name": "Cab Pack",
                "sourceArchive": "Cab Pack.zip",
                "files": ["Cab Pack/room.flac"],
            }],
        }), encoding="utf-8")
        imported_sidecar = imported_nam.with_name("._capture.nam")
        imported_sidecar.write_bytes(b"appledouble")
        (imported_nam.parent / "notes.txt").write_text("ignore", encoding="utf-8")

        payload = self._rpc("catalog.ampAssets")

        self.assertTrue(payload["ok"])
        local_nam = self.root / "NAM" / "Pedals" / "capture (1).nam"
        local_amp = self.root / "NAM" / "Amps" / "amp-capture.nam"
        local_ir = self.root / "IR" / "room.flac"
        nam_entry = next(entry for entry in payload["result"]["namFiles"] if entry["path"] == str(local_nam))
        ir_entry = next(entry for entry in payload["result"]["irFiles"] if entry["path"] == str(local_ir))
        self.assertEqual(nam_entry["source"], "file")
        self.assertEqual(ir_entry["source"], "file")
        self.assertEqual(nam_entry["collectionName"], "NAM Pack")
        self.assertEqual(nam_entry["sourceArchive"], "NAM Pack.zip")
        self.assertEqual(nam_entry["assetSource"], "t3k")
        self.assertEqual(nam_entry["importOrigin"], "webkiosk")
        self.assertEqual(ir_entry["collectionName"], "Cab Pack")
        self.assertEqual(ir_entry["sourceArchive"], "Cab Pack.zip")
        self.assertIn(b'"gear_type":"pedal"', local_nam.read_bytes())
        self.assertEqual(existing_nam.read_bytes(), b"existing")
        self.assertEqual(local_amp.read_bytes(), b'{"metadata":{"gear_type":"amp_cab"}}')
        self.assertEqual(local_ir.read_bytes(), b"flac")
        self.assertFalse(imported_nam.exists())
        self.assertFalse(imported_amp.exists())
        self.assertFalse(imported_ir.exists())
        self.assertFalse(imported_sidecar.exists())
        self.assertTrue((imported_nam.parent / "notes.txt").exists())
        self.assertTrue(any(entry["path"] == str(local_nam) for entry in payload["result"]["pedalNamFiles"]))
        self.assertFalse(any(entry["path"] == str(local_nam) for entry in payload["result"]["ampNamFiles"]))
        self.assertTrue(any(entry["path"] == str(local_amp) for entry in payload["result"]["ampNamFiles"]))
        self.assertFalse(any(entry["path"] == str(local_amp) for entry in payload["result"]["pedalNamFiles"]))
        self.assertEqual(payload["result"]["directories"]["namImports"], str(imports_dir / "NAM"))
        self.assertEqual(payload["result"]["directories"]["namPedals"], str(self.root / "NAM" / "Pedals"))
        self.assertEqual(payload["result"]["directories"]["namAmps"], str(self.root / "NAM" / "Amps"))
        self.assertEqual(payload["result"]["directories"]["irImports"], str(imports_dir / "IR"))
        nam_manifest = json.loads((self.root / "NAM" / "manifest.json").read_text(encoding="utf-8"))
        ir_manifest = json.loads((self.root / "IR" / "manifest.json").read_text(encoding="utf-8"))
        imported_collection = next(item for item in nam_manifest["collections"] if item["id"] == "archive:nam-pack")
        existing_collection = next(item for item in nam_manifest["collections"] if item["name"] == "capture")
        self.assertEqual(imported_collection["files"], ["Amps/amp-capture.nam", "Pedals/capture (1).nam"])
        self.assertEqual(imported_collection["source"], "t3k")
        self.assertEqual(imported_collection["origin"], "webkiosk")
        self.assertEqual(existing_collection["files"], ["Pedals/capture.nam"])
        self.assertEqual(ir_manifest["collections"][0]["files"], ["room.flac"])

    def test_loose_usb_batch_gets_amp_and_cab_collections(self) -> None:
        imports = self.root / "user-files" / "Imports"
        for folder, names in {
            "NAM": ["Mesa Rectifier Clean.nam", "Mesa Rectifier Crunch.nam", "Vox AC30 Clean.nam"],
            "IR": ["Marshall 4x12 SM57.wav", "Marshall 4x12 Royer.wav", "Vox 2x12 Room.wav"],
        }.items():
            (imports / folder).mkdir(parents=True)
            for name in names:
                (imports / folder / name).write_text('{"metadata":{"gear_type":"amp"}}')
        source_arrival = (imports / "NAM" / "Mesa Rectifier Clean.nam").stat().st_ctime
        payload = self._rpc("catalog.ampAssets")
        self.assertTrue(payload["ok"], payload)
        for key in ("ampNamFiles", "irFiles"):
            local = [entry for entry in payload["result"][key] if entry["source"] == "file"]
            self.assertEqual(len(local), 3)
            self.assertEqual(len({entry["collectionId"] for entry in local}), 2)
            self.assertTrue(all(entry["collectionName"] and not entry["collectionName"].startswith("Existing") for entry in local))
        manifest = json.loads((self.root / "NAM" / "manifest.json").read_text())
        mesa = next(c for c in manifest["collections"] if c["name"] == "Mesa Rectifier")
        self.assertEqual(mesa["grouping"]["firstSeenAt"], source_arrival)
        again = self._rpc("catalog.ampAssets")
        self.assertEqual(payload["result"]["ampNamFiles"], again["result"]["ampNamFiles"])

    def test_manual_loose_nam_import_immediately_returns_group(self) -> None:
        imports = self.root / "user-files" / "Imports" / "NAM"
        imports.mkdir(parents=True)
        for name in ("Mesa Rectifier Clean.nam", "Mesa Rectifier Crunch.nam"):
            (imports / name).write_text('{"architecture":"WaveNet"}')
        self.assertEqual(len(self._rpc("catalog.namImports")["result"]["pendingNamImports"]), 2)
        entries = []
        for name in ("Mesa Rectifier Clean.nam", "Mesa Rectifier Crunch.nam"):
            payload = self._rpc("catalog.namImport.commit", {"importId": name, "destination": "amps"})
            self.assertTrue(payload["ok"], payload)
            entries.extend(payload["result"]["importedAssets"])
        self.assertEqual(entries[0]["collectionId"], entries[1]["collectionId"])
        self.assertEqual(entries[1]["collectionName"], "Mesa Rectifier")

    def test_asset_sidecars_preserve_source_through_import_rename_and_refresh(self) -> None:
        imports = self.root / "user-files" / "Imports"
        staged_nam = imports / "NAM" / "Plugin Capture" / "drive.nam"
        staged_ir = imports / "IR" / "cab.wav"
        legacy_nam = self.root / "NAM" / "Pedals" / "drive.nam"
        for path in (staged_nam, staged_ir, legacy_nam):
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(b'{"metadata":{"gear_type":"pedal"}}')
        sidecars = []
        for path, origin in ((staged_nam, "plugin"), (staged_ir, "webkiosk")):
            sidecar = path.with_name(path.name + ".provenance.json")
            sidecar.write_text(json.dumps({"version": 1, "source": "t3k", "origin": origin}), encoding="utf-8")
            sidecars.append(sidecar)

        payload = self._rpc("catalog.ampAssets")
        self.assertTrue(payload["ok"])
        nam = next(entry for entry in payload["result"]["namFiles"] if entry["assetSource"] == "t3k")
        ir = next(entry for entry in payload["result"]["irFiles"] if entry["assetSource"] == "t3k")
        self.assertEqual(nam["importOrigin"], "plugin")
        self.assertEqual(nam["name"], "drive (1)")
        self.assertEqual(ir["importOrigin"], "webkiosk")
        legacy = next(entry for entry in payload["result"]["namFiles"] if entry["path"] == str(legacy_nam))
        self.assertEqual(legacy["assetSource"], "other")
        self.assertTrue(all(not sidecar.exists() for sidecar in sidecars))
        self.assertFalse(staged_nam.exists())
        self.assertFalse(staged_ir.exists())

        for kind, entry in (("nam", nam), ("ir", ir)):
            renamed = self._rpc("catalog.ampAsset.rename", {"kind": kind, "path": entry["path"], "name": "Renamed Capture"})
            self.assertTrue(renamed["ok"])
            self.assertEqual(renamed["result"]["asset"]["assetSource"], "t3k")
            self.assertEqual(renamed["result"]["asset"]["importOrigin"], entry["importOrigin"])
        refreshed = self._rpc("catalog.ampAssets")["result"]
        self.assertEqual(next(entry for entry in refreshed["namFiles"] if entry["name"] == "Renamed Capture")["assetSource"], "t3k")
        self.assertEqual(next(entry for entry in refreshed["irFiles"] if entry["name"] == "Renamed Capture")["assetSource"], "t3k")

    def test_manual_nam_import_retains_sidecar_until_destination_is_chosen(self) -> None:
        imports = self.root / "user-files" / "Imports" / "NAM"
        capture = imports / "Mystery Pack" / "capture.nam"
        capture.parent.mkdir(parents=True)
        capture.write_text('{"architecture":"WaveNet"}', encoding="utf-8")
        sidecar = capture.with_name(capture.name + ".provenance.json")
        sidecar.write_text(json.dumps({"version": 1, "source": "t3k", "origin": "plugin"}), encoding="utf-8")
        pending = self._rpc("catalog.namImports")
        self.assertTrue(pending["ok"])
        self.assertEqual(pending["result"]["pendingNamImports"][0]["id"], "Mystery Pack")
        self.assertTrue(sidecar.exists())

        committed = self._rpc("catalog.namImport.commit", {"importId": "Mystery Pack", "destination": "pedals"})
        self.assertTrue(committed["ok"])
        self.assertEqual(committed["result"]["importedAssets"][0]["assetSource"], "t3k")
        self.assertEqual(committed["result"]["importedAssets"][0]["importOrigin"], "plugin")
        self.assertFalse(sidecar.exists())

    def test_sidecar_override_does_not_rebrand_an_existing_collection(self) -> None:
        nam_dir = self.root / "NAM"
        nam_dir.mkdir()
        (nam_dir / "old.nam").write_text("legacy", encoding="utf-8")
        collection = {"id": "archive:shared", "name": "TONE3000", "files": ["old.nam"]}
        (nam_dir / "manifest.json").write_text(json.dumps({"version": 1, "collections": [collection]}), encoding="utf-8")
        imports = self.root / "user-files" / "Imports" / "NAM"
        imports.mkdir(parents=True)
        (imports / "new.nam").write_text('{"metadata":{"gear_type":"pedal"}}', encoding="utf-8")
        (imports / "manifest.json").write_text(json.dumps({"version": 1, "collections": [{**collection, "files": ["new.nam"]}]}), encoding="utf-8")
        (imports / "new.nam.provenance.json").write_text(json.dumps({"version": 1, "source": "t3k", "origin": "plugin"}), encoding="utf-8")

        payload = self._rpc("catalog.ampAssets")
        self.assertTrue(payload["ok"])
        entries = {entry["name"]: entry for entry in payload["result"]["namFiles"]}
        self.assertEqual(entries["old"]["assetSource"], "other")
        self.assertEqual(entries["new"]["assetSource"], "t3k")
        self.assertNotEqual(entries["old"]["collectionId"], entries["new"]["collectionId"])

    def test_missing_malformed_and_other_provenance_remain_generic(self) -> None:
        imports = self.root / "user-files" / "Imports" / "NAM"
        imports.mkdir(parents=True)
        for name, sidecar in (("TONE3000", None), ("invalid", "{broken"),
                              ("invalid-values", '{"version":1,"source":["t3k"],"origin":{}}'),
                              ("future-version", '{"version":2,"source":"t3k","origin":"plugin"}'),
                              ("missing-version", '{"source":"t3k","origin":"plugin"}'),
                              ("usb", '{"version":1,"source":"other","origin":"usb"}')):
            (imports / f"{name}.nam").write_text('{"metadata":{"gear_type":"pedal"}}', encoding="utf-8")
            if sidecar is not None:
                (imports / f"{name}.nam.provenance.json").write_text(sidecar, encoding="utf-8")
        payload = self._rpc("catalog.ampAssets")
        self.assertTrue(payload["ok"])
        self.assertTrue(all(entry["assetSource"] == "other" for entry in payload["result"]["namFiles"]))
        usb = next(entry for entry in payload["result"]["namFiles"] if entry["name"] == "usb")
        self.assertEqual(usb["importOrigin"], "usb")

    def test_provenance_write_failure_keeps_assets_loadable_and_retains_sidecars(self) -> None:
        from backend.rpc import _write_asset_manifest

        imports = self.root / "user-files" / "Imports"
        for kind, filename in (("NAM", "capture.nam"), ("IR", "cab.wav")):
            path = imports / kind / filename
            path.parent.mkdir(parents=True)
            path.write_text('{"metadata":{"gear_type":"pedal"}}', encoding="utf-8")
            path.with_name(filename + ".provenance.json").write_text(
                '{"version":1,"source":"t3k","origin":"plugin"}', encoding="utf-8")

        def fail_provenance_write(asset_dir, document):
            if any(collection.get("source") == "t3k" for collection in document["collections"]):
                raise OSError("Simulated provenance write failure")
            _write_asset_manifest(asset_dir, document)

        with mock.patch("backend.rpc._write_asset_manifest", side_effect=fail_provenance_write):
            payload = self._rpc("catalog.ampAssets")

        self.assertTrue(payload["ok"])
        nam = next(entry for entry in payload["result"]["namFiles"] if entry["name"] == "capture")
        ir = next(entry for entry in payload["result"]["irFiles"] if entry["name"] == "cab")
        self.assertTrue(all(entry["loadable"] and entry["assetSource"] == "other" for entry in (nam, ir)))
        self.assertTrue((imports / "NAM" / "capture.nam.provenance.json").exists())
        self.assertTrue((imports / "IR" / "cab.wav.provenance.json").exists())

    def test_hidden_download_workspaces_are_not_imported(self) -> None:
        imports = self.root / "user-files" / "Imports"
        paths = [imports / "NAM" / ".publishing" / "capture.nam",
                 imports / "NAM" / "Pack" / ".publishing" / "capture.nam",
                 imports / "NAM" / "Pack" / ".capture_temp123.nam",
                 imports / "IR" / ".publishing" / "cab.wav",
                 imports / "IR" / ".cab_temp123.wav"]
        for path in paths:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text('{"metadata":{"gear_type":"pedal"}}', encoding="utf-8")
        payload = self._rpc("catalog.ampAssets")
        self.assertTrue(payload["ok"])
        self.assertEqual(payload["result"]["namFiles"], [])
        self.assertTrue(all(path.exists() for path in paths))

    def test_unknown_nam_pack_waits_for_user_destination_then_imports_as_amp(self) -> None:
        imports_dir = self.root / "user-files" / "Imports" / "NAM"
        pack_dir = imports_dir / "Mystery Pack"
        capture = pack_dir / "nested" / "unknown.nam"
        capture.parent.mkdir(parents=True)
        capture.write_bytes(b'{"architecture":"WaveNet"}')
        imported_ir = self.root / "user-files" / "Imports" / "IR" / "room.wav"
        imported_ir.parent.mkdir(parents=True)
        imported_ir.write_bytes(b"RIFF----WAVE")

        pending_payload = self._rpc("catalog.namImports")

        self.assertTrue(pending_payload["ok"])
        pending = pending_payload["result"]["pendingNamImports"]
        self.assertEqual(len(pending), 1)
        self.assertEqual(pending[0]["id"], "Mystery Pack")
        self.assertEqual(pending[0]["classification"], "unknown")
        self.assertTrue(capture.exists())
        self.assertEqual((self.root / "IR" / "room.wav").read_bytes(), b"RIFF----WAVE")
        self.assertFalse(imported_ir.exists())

        commit_payload = self._rpc("catalog.namImport.commit", {
            "importId": "Mystery Pack",
            "destination": "amps",
        })

        self.assertTrue(commit_payload["ok"])
        imported_path = self.root / "NAM" / "Amps" / "unknown.nam"
        self.assertTrue(imported_path.exists())
        self.assertFalse(capture.exists())
        self.assertEqual(commit_payload["result"]["destination"], "amps")
        self.assertEqual(commit_payload["result"]["pendingNamImports"], [])
        catalog_payload = self._rpc("catalog.ampAssets")
        self.assertTrue(any(entry["path"] == str(imported_path) for entry in catalog_payload["result"]["ampNamFiles"]))
        self.assertFalse(any(entry["path"] == str(imported_path) for entry in catalog_payload["result"]["pedalNamFiles"]))

    def test_catalog_amp_asset_rename_updates_local_file_and_rejects_readonly_paths(self) -> None:
        ir_dir = self.root / "IR"
        ir_dir.mkdir(parents=True)
        old_path = ir_dir / "very-long-cab-name.wav"
        old_path.write_bytes(b"RIFF----WAVE")

        payload = self._rpc(
            "catalog.ampAsset.rename",
            {
                "kind": "ir",
                "path": str(old_path),
                "name": "stage cab",
            },
        )

        self.assertTrue(payload["ok"])
        renamed = Path(payload["result"]["asset"]["path"])
        self.assertEqual(renamed.name, "stage cab.wav")
        manifest = json.loads((ir_dir / "manifest.json").read_text(encoding="utf-8"))
        self.assertEqual(manifest["collections"][0]["files"], ["stage cab.wav"])
        self.assertTrue(renamed.exists())
        self.assertFalse(old_path.exists())
        self.assertEqual(payload["result"]["asset"]["name"], "stage cab")

        readonly_payload = self._rpc(
            "catalog.ampAsset.rename",
            {
                "kind": "ir",
                "path": "/usr/share/gx_head/sounds/builtin.wav",
                "name": "nope",
            },
        )
        self.assertFalse(readonly_payload["ok"])

    def test_runtime_virtual_amp_stage_rpc_updates_stage_metadata(self) -> None:
        nam_path = self.root / "NAM" / "example.nam"
        nam_path.parent.mkdir(parents=True, exist_ok=True)
        nam_path.write_text("nam", encoding="utf-8")
        stack = [
            {
                "id": "amp-virtual-amp",
                "name": "Virtual Amp",
                "type": "amp",
                "instance_id": "amp-1",
                "enabled": True,
                "metadata": {
                    "source_id": "amp-virtual-amp",
                    "nam_path": str(self.root / "NAM" / "legacy.nam"),
                },
            }
        ]
        sync_payload = self._rpc("runtime.virtualStack.sync", {"virtualStack": stack})
        self.assertTrue(sync_payload["ok"])

        stage_payload = self._rpc(
            "runtime.virtualAmp.stage.set",
            {
                "instanceId": "amp-1",
                "stage": "nam",
                "values": {
                    "enabled": False,
                    "fileA": str(nam_path),
                    "fileB": "",
                },
            },
        )
        self.assertTrue(stage_payload["ok"])
        stage_config = stage_payload["result"]["ampStageConfig"]
        self.assertFalse(stage_config["nam"]["enabled"])
        self.assertEqual(stage_config["nam"]["fileA"], str(nam_path))
        returned_amp = stage_payload["result"]["virtualStack"][0]
        self.assertEqual(returned_amp["metadata"]["amp_stage_config"]["nam"]["fileA"], str(nam_path))

        clear_payload = self._rpc(
            "runtime.virtualAmp.stage.set",
            {
                "instanceId": "amp-1",
                "stage": "nam",
                "values": {
                    "fileA": "",
                },
            },
        )
        self.assertTrue(clear_payload["ok"])
        self.assertEqual(clear_payload["result"]["ampStageConfig"]["nam"]["fileA"], "")
        returned_amp = clear_payload["result"]["virtualStack"][0]
        self.assertEqual(returned_amp["metadata"]["amp_stage_config"]["nam"]["fileA"], "")

    def test_amp_stage_status_never_returns_song_resident_model_metadata(self) -> None:
        nam_path = self.root / "NAM" / "ampeg.nam"
        ir_path = self.root / "IR" / "ampeg.wav"
        nam_path.parent.mkdir(parents=True, exist_ok=True)
        ir_path.parent.mkdir(parents=True, exist_ok=True)
        nam_path.write_text("nam", encoding="utf-8")
        ir_path.write_bytes(b"RIFF----WAVE")
        self.context.runtime_virtual_configs["primary"] = VirtualConfig.from_list([
            {
                "id": "ampeg-amp",
                "name": "AMPEG B15R",
                "type": "amp",
                "instance_id": "song-amp-instance",
                "enabled": False,
                RUNTIME_RESIDENT_ONLY_KEY: True,
                "metadata": {
                    "amp_stage_config": {
                        "head": {"tubeIndex": 18},
                        "nam": {"enabled": True, "fileA": str(nam_path)},
                        "ir": {"enabled": True, "cabFile": str(ir_path)},
                    }
                },
            },
            {
                "id": "virtual-amp-stack",
                "name": "Virtual Amp",
                "type": "amp",
                "instance_id": "virtual-amp-stack-loop1",
                "metadata": {
                    "amp_stage_config": {
                        "head": {"tubeIndex": 18},
                        "nam": {"enabled": True, "fileA": "", "fileB": ""},
                        "ir": {"enabled": False, "cabFile": ""},
                    }
                },
            },
        ])

        status = self._rpc(
            "runtime.virtualAmp.stage.status",
            {"instanceId": "virtual-amp-stack-loop1"},
        )

        self.assertTrue(status["ok"])
        self.assertEqual(status["result"]["ampStageConfig"]["nam"]["fileA"], "")
        self.assertEqual(status["result"]["ampStageConfig"]["ir"]["cabFile"], "")
        self.assertEqual(len(status["result"]["virtualStack"]), 1)
        self.assertEqual(
            status["result"]["virtualStack"][0]["instance_id"],
            "virtual-amp-stack-loop1",
        )
        self.assertNotIn(
            RUNTIME_RESIDENT_ONLY_KEY,
            status["result"]["virtualStack"][0],
        )

    def test_runtime_virtual_amp_stage_parameters_use_real_guitarix_defs(self) -> None:
        stack = [
            {
                "id": "amp-virtual-amp",
                "name": "Virtual Amp",
                "type": "amp",
                "instance_id": "amp-1",
                "enabled": True,
                "metadata": {"source_id": "amp-virtual-amp"},
            }
        ]
        sync_payload = self._rpc("runtime.virtualStack.sync", {"virtualStack": stack})
        self.assertTrue(sync_payload["ok"])
        synced_amp = sync_payload["result"]["virtualStack"][0]
        self.assertIn("gain", synced_amp["parameters"])
        self.assertIn("mnam_gain_a", synced_amp["parameters"])
        self.assertIn("mnam_gain_b", synced_amp["parameters"])
        self.assertIn("mnam_delta_delay", synced_amp["parameters"])
        self.assertIn("mnam_a_b_mix", synced_amp["parameters"])
        self.assertIn("mnam_master", synced_amp["parameters"])
        self.assertIn("ir_gain", synced_amp["parameters"])
        runtime_amp = self.context.runtime_virtual_configs["primary"]._board.pedals[0]
        defs_by_key = {entry["key"]: entry for entry in runtime_amp.parameter_defs}
        self.assertEqual(defs_by_key["gain"]["gtx_name"], "amp2.stage2.gain1")
        self.assertEqual(defs_by_key["gain"]["min"], -10.0)
        self.assertEqual(defs_by_key["gain"]["max"], 10.0)
        self.assertEqual(defs_by_key["mnam_gain_a"]["gtx_name"], "mnam.input")
        self.assertEqual(defs_by_key["mnam_gain_b"]["gtx_name"], "mnam.inputb")
        self.assertEqual(defs_by_key["mnam_delta_delay"]["gtx_name"], "mnam.cdelay")
        self.assertEqual(defs_by_key["mnam_a_b_mix"]["gtx_name"], "mnam.mix")
        self.assertEqual(defs_by_key["mnam_master"]["gtx_name"], "mnam.output")
        self.assertEqual(defs_by_key["ir_gain"]["gtx_name"], "jconv_mono.gain")
        self.assertEqual(defs_by_key["treble"]["gtx_name"], "amp.tonestack.Treble")
        self.assertEqual(defs_by_key["middle"]["gtx_name"], "amp.tonestack.Middle")
        self.assertEqual(defs_by_key["bass"]["gtx_name"], "amp.tonestack.Bass")
        self.assertEqual(defs_by_key["master"]["gtx_name"], "amp.out_master")
        self.assertEqual(synced_amp["parameters"]["master"], 0.0)
        self.assertEqual(synced_amp["parameters"]["gain"], -6.0)
        self.assertEqual(synced_amp["parameters"]["pre_gain"], -6.0)
        self.assertEqual(synced_amp["parameters"]["drive_mix"], 100.0)
        self.assertEqual(synced_amp["parameters"]["drive"], 0.35)
        self.assertEqual(defs_by_key["pre_gain"]["gtx_name"], "amp2.stage1.Pregain")
        self.assertEqual(defs_by_key["drive_mix"]["gtx_name"], "gxdistortion.wet_dry")
        self.assertEqual(defs_by_key["drive"]["gtx_name"], "gxdistortion.drive")
        self.assertEqual(defs_by_key["reverb"]["gtx_name"], "amp.wet_dry")
        self.assertEqual(defs_by_key["reverb_2"]["gtx_name"], "amp.feed_on_off")
        self.assertEqual(defs_by_key["bass_2"]["gtx_name"], "amp.highgain")

        # Presets written by the original split amp page may contain both the
        # canonical key and the Guitarix transport-name alias.  The alias is
        # the edited value and must win during the compatibility migration.
        aliased_stack = [
            {
                **stack[0],
                "parameters": {
                    "gain": 0.0,
                    "amp2.stage2.gain1": 7.25,
                },
            }
        ]
        aliased_sync_payload = self._rpc(
            "runtime.virtualStack.sync",
            {"virtualStack": aliased_stack},
        )
        self.assertTrue(aliased_sync_payload["ok"])
        self.assertAlmostEqual(
            aliased_sync_payload["result"]["virtualStack"][0]["parameters"]["gain"],
            7.25,
        )

        legacy_nam_sync_payload = self._rpc(
            "runtime.virtualStack.sync",
            {
                "virtualStack": [{
                    **stack[0],
                    "parameters": {
                        "nam_input": 1.25,
                        "nam_output": -3.5,
                    },
                }],
            },
        )
        self.assertTrue(legacy_nam_sync_payload["ok"])
        migrated_parameters = legacy_nam_sync_payload["result"]["virtualStack"][0]["parameters"]
        self.assertAlmostEqual(migrated_parameters["mnam_gain_a"], 1.25)
        self.assertAlmostEqual(migrated_parameters["mnam_master"], -3.5)
        self.assertNotIn("nam_input", migrated_parameters)
        self.assertNotIn("nam_output", migrated_parameters)

        nam_payload = self._rpc(
            "runtime.virtualPedal.parameter.set",
            {
                "instanceId": "amp-1",
                "paramName": "nam_input",
                "value": 0.73,
            },
        )
        self.assertTrue(nam_payload["ok"])
        self.assertAlmostEqual(nam_payload["result"]["value"], 0.73)
        self.assertAlmostEqual(nam_payload["result"]["virtualStack"][0]["parameters"]["mnam_gain_a"], 0.73)

        nam_runtime_name_payload = self._rpc(
            "runtime.virtualPedal.parameter.set",
            {
                "instanceId": "amp-1",
                "paramName": "nam.output",
                "value": 0.41,
            },
        )
        self.assertTrue(nam_runtime_name_payload["ok"])
        self.assertAlmostEqual(nam_runtime_name_payload["result"]["value"], 0.41)
        self.assertAlmostEqual(
            nam_runtime_name_payload["result"]["virtualStack"][0]["parameters"]["mnam_master"],
            0.41,
        )

        ir_payload = self._rpc(
            "runtime.virtualPedal.parameter.set",
            {
                "instanceId": "amp-1",
                "paramName": "ir_gain",
                "value": 0.64,
            },
        )
        self.assertTrue(ir_payload["ok"])
        self.assertAlmostEqual(ir_payload["result"]["value"], 0.64)
        self.assertAlmostEqual(ir_payload["result"]["virtualStack"][0]["parameters"]["ir_gain"], 0.64)

        secondary_sync = self._rpc("runtime.virtualStack.sync", {"stackId": "secondary", "virtualStack": stack})
        self.assertTrue(secondary_sync["ok"])
        secondary_master = self._rpc(
            "runtime.virtualPedal.parameter.set",
            {
                "stackId": "secondary",
                "instanceId": "amp-1",
                "paramName": "master",
                "value": -7.0,
            },
        )
        self.assertTrue(secondary_master["ok"])
        self.assertEqual(secondary_master["result"]["stackId"], "secondary")
        self.assertAlmostEqual(secondary_master["result"]["virtualStack"][0]["parameters"]["master"], -7.0)
        self.assertNotEqual(
            self.context.runtime_virtual_configs["primary"]._board.pedals[0].parameters["master"],
            self.context.runtime_virtual_configs["secondary"]._board.pedals[0].parameters["master"],
        )

    def test_secondary_virtual_amp_first_touch_materialises_runtime_target(self) -> None:
        instance_id = "virtual-amp-stack-loop2"
        stage_payload = self._rpc(
            "runtime.virtualAmp.stage.set",
            {
                "stackId": "secondary",
                "instanceId": instance_id,
                "stage": "nam",
                "values": {"enabled": False},
            },
        )

        self.assertTrue(stage_payload["ok"])
        self.assertEqual(stage_payload["result"]["stackId"], "secondary")
        self.assertFalse(stage_payload["result"]["ampStageConfig"]["nam"]["enabled"])
        returned_amp = stage_payload["result"]["virtualStack"][0]
        self.assertEqual(returned_amp["instance_id"], instance_id)
        self.assertEqual(returned_amp["type"], "amp")
        self.assertIn("secondary", self.context.runtime_virtual_configs)
        self.assertNotIn("primary", self.context.runtime_virtual_configs)

        parameter_payload = self._rpc(
            "runtime.virtualPedal.parameter.set",
            {
                "stackId": "secondary",
                "instanceId": instance_id,
                "paramName": "amp2.stage2.gain1",
                "value": -4.0,
            },
        )

        self.assertTrue(parameter_payload["ok"])
        self.assertEqual(parameter_payload["result"]["stackId"], "secondary")
        self.assertAlmostEqual(parameter_payload["result"]["value"], -4.0)
        self.assertAlmostEqual(parameter_payload["result"]["virtualStack"][0]["parameters"]["gain"], -4.0)

    def test_secondary_virtual_amp_nam_file_update_stays_on_secondary_stack(self) -> None:
        nam_path = self.root / "NAM" / "loop2-model.nam"
        nam_path.parent.mkdir(parents=True, exist_ok=True)
        nam_path.write_text("nam", encoding="utf-8")
        instance_id = "virtual-amp-stack-loop2"

        stage_payload = self._rpc(
            "runtime.virtualAmp.stage.set",
            {
                "stackId": "secondary",
                "instanceId": instance_id,
                "stage": "nam",
                "values": {"fileA": str(nam_path)},
            },
        )

        self.assertTrue(stage_payload["ok"])
        self.assertEqual(stage_payload["result"]["stackId"], "secondary")
        self.assertEqual(stage_payload["result"]["ampStageConfig"]["nam"]["fileA"], str(nam_path))
        self.assertIn("secondary", self.context.runtime_virtual_configs)
        self.assertNotIn("primary", self.context.runtime_virtual_configs)

    def test_virtual_amp_head_controls_notify_active_guitarix_modules(self) -> None:
        ir_path = self.root / "IR" / "cab.wav"
        ir_path.parent.mkdir(parents=True, exist_ok=True)
        ir_path.write_bytes(b"RIFF----WAVE")
        sock = RecordingGuitarixSocket()
        board = Pedalboard(enable_runtime=True, sock=sock)
        board.sync([
            {
                "id": "amp-virtual-amp",
                "name": "Virtual Amp",
                "type": "amp",
                "instance_id": "amp-1",
                "enabled": True,
                "metadata": {
                    "source_id": "amp-virtual-amp",
                    "amp_stage_config": {
                        "head": {"enabled": True, "tubeIndex": 18},
                        "nam": {"enabled": True, "fileA": "", "fileB": ""},
                        "ir": {"enabled": True, "cabFile": str(ir_path)},
                    },
                },
                "parameters": {
                    "gain": -2.0,
                    "pre_gain": -3.0,
                    "drive_mix": 33.0,
                    "drive": 0.3,
                    "treble": 0.4,
                    "middle": 0.5,
                    "bass": 0.6,
                    "master": -5.0,
                    "reverb": 0.5,
                    "reverb_2": 1.0,
                    "bass_2": 1.0,
                    "ir_gain": -6.0,
                },
            }
        ])

        notified = [payload[0] for _, payload in sock.notifications]
        self.assertIn("amp2.stage2.gain1", notified)
        self.assertIn("mnam.input", notified)
        self.assertIn("mnam.inputb", notified)
        self.assertIn("mnam.cdelay", notified)
        self.assertIn("mnam.mix", notified)
        self.assertIn("mnam.output", notified)
        self.assertNotIn("nam.input", notified)
        self.assertNotIn("nam.output", notified)
        single_mode_mix_values = [
            payload[1]
            for _, payload in sock.notifications
            if payload[0] == "mnam.mix"
        ]
        self.assertTrue(single_mode_mix_values)
        self.assertEqual(set(single_mode_mix_values), {0.0})
        self.assertNotIn("snam.input", notified)
        self.assertIn("tube.select", notified)
        self.assertIn("ampstack.on_off", notified)
        self.assertEqual(
            [payload[1] for _, payload in sock.notifications if payload[0] == "ampstack.on_off"][-1],
            0,
        )
        self.assertEqual(
            [payload[1] for _, payload in sock.notifications if payload[0] == "amp.tonestack.on_off"][-1],
            0,
        )
        self.assertIn("amp.tonestack.Treble", notified)
        self.assertIn("amp.tonestack.Middle", notified)
        self.assertIn("amp.tonestack.Bass", notified)
        self.assertIn("amp.out_master", notified)
        self.assertIn("gxdistortion.wet_dry", notified)
        self.assertIn("gxdistortion.drive", notified)
        self.assertIn("noise_gate.position", notified)
        self.assertIn("amp.bass_boost.position", notified)
        self.assertNotIn("ui.noise_gate", notified)
        self.assertNotIn("ui.bassbooster", notified)
        self.assertNotIn("ui.amp.bass_boost", notified)
        self.assertIn("amp.wet_dry", notified)
        self.assertIn("amp.feed_on_off", notified)
        self.assertIn("amp.highgain", notified)
        # This saved legacy amp has No Amp selected. Its retained head controls
        # must not turn on the hidden reverb or boost after stage configuration.
        for parameter in ("amp.feed_on_off", "amp.highgain"):
            self.assertEqual([payload[1] for _, payload in sock.notifications if payload[0] == parameter][-1], 0)
        self.assertIn("ui.antyfizz", notified)
        self.assertIn("jconv_mono.convolver", notified)
        self.assertIn("jconv_mono.gain", notified)
        self.assertEqual(
            [
                payload[1]
                for _, payload in sock.notifications
                if payload[0] == "mnam.on_off"
            ][-1],
            0,
        )

        sock.notifications.clear()
        sock.requests.clear()
        stage_config = board.set_amp_stage("amp-1", "head", {"tubeIndex": 10})
        self.assertEqual(stage_config["head"]["tubeIndex"], 10)
        self.assertEqual(sock.requests, [(
            "set_scene",
            ["amp.tonestack.on_off", 1, "ampstack.on_off", 1, "tube.select", 10],
        )])
        self.assertEqual([call for call in sock.notifications if call[1][0] in {
            "amp.tonestack.on_off", "ampstack.on_off", "tube.select",
        }], [
            ("set", ["amp.tonestack.on_off", 1]),
            ("set", ["ampstack.on_off", 1]),
            ("set", ["tube.select", 10]),
        ])

        sock.notifications.clear()
        sock.requests.clear()
        stage_config = board.set_amp_stage("amp-1", "head", {"tubeIndex": 18})
        self.assertEqual(stage_config["head"]["tubeIndex"], 18)
        self.assertEqual(sock.requests, [(
            "set_scene",
            ["tube.select", 18, "ampstack.on_off", 0, "amp.tonestack.on_off", 0],
        )])
        self.assertEqual([call for call in sock.notifications if call[1][0] in {
            "amp.tonestack.on_off", "ampstack.on_off", "tube.select",
        }], [
            ("set", ["tube.select", 18]),
            ("set", ["ampstack.on_off", 0]),
            ("set", ["amp.tonestack.on_off", 0]),
        ])
        self.assertIn(("set", ["noise_gate.on_off", 0]), sock.notifications)
        self.assertIn(("set", ["antyfizz.on_off", 0]), sock.notifications)

        sock.notifications.clear()
        stage_config = board.set_amp_stage("amp-1", "nam", {"enabled": False})
        self.assertFalse(stage_config["nam"]["enabled"])
        # The model-less stage was already effectively bypassed, so changing
        # only its persisted toggle requires no redundant runtime write.
        self.assertEqual(sock.notifications, [])

        sock.notifications.clear()
        stage_config = board.set_amp_stage("amp-1", "ir", {"enabled": False})
        self.assertFalse(stage_config["ir"]["enabled"])
        self.assertEqual([(payload[0], payload[1]) for _, payload in sock.notifications], [("jconv_mono.on_off", 0)])

        sock.notifications.clear()
        next_ir_path = self.root / "IR" / "next.wav"
        next_ir_path.write_bytes(b"RIFF----WAVE")
        stage_config = board.set_amp_stage("amp-1", "ir", {"cabFile": str(next_ir_path)})
        self.assertEqual(stage_config["ir"]["cabFile"], str(next_ir_path))
        stage_notified = [payload[0] for _, payload in sock.notifications]
        self.assertIn("jconv_mono.convolver", stage_notified)
        self.assertNotIn("jconv_mono.gain", stage_notified)

        sock.notifications.clear()
        board.set_amp_head_parameters({"amp2.stage2.gain1": -1.0})
        mixer_notified = [payload[0] for _, payload in sock.notifications]
        self.assertIn("amp2.stage2.gain1", mixer_notified)
        self.assertNotIn("snam.input", mixer_notified)

    def test_virtual_amp_head_change_rolls_back_when_guitarix_does_not_acknowledge(self) -> None:
        class RejectingGuitarixSocket(RecordingGuitarixSocket):
            reject_scene = False

            def request(self, method: str, payload: list[object]):
                if self.reject_scene and method == "set_scene":
                    raise ConnectionError("Guitarix did not acknowledge the valve change")
                return super().request(method, payload)

        sock = RejectingGuitarixSocket()
        board = Pedalboard(enable_runtime=True, sock=sock)
        board.sync([
            {
                "id": "amp-virtual-amp",
                "name": "Virtual Amp",
                "type": "amp",
                "instance_id": "amp-1",
                "enabled": True,
                "metadata": {
                    "amp_stage_config": {
                        "head": {"enabled": True, "tubeIndex": 18},
                    },
                },
            }
        ])
        sock.reject_scene = True

        with self.assertRaisesRegex(ConnectionError, "did not acknowledge"):
            board.set_amp_stage("amp-1", "head", {"tubeIndex": 10})

        self.assertEqual(board.get_amp_stage_state("amp-1")["head"]["tubeIndex"], 18)

    def test_virtual_amp_nam_file_updates_keep_slots_independent_across_modes(self) -> None:
        nam_a_path = self.root / "NAM" / "slot-a.nam"
        nam_b_path = self.root / "NAM" / "slot-b.nam"
        nam_a_path.parent.mkdir(parents=True, exist_ok=True)
        nam_a_path.write_text("a", encoding="utf-8")
        nam_b_path.write_text("b", encoding="utf-8")
        sock = RecordingGuitarixSocket()
        board = Pedalboard(enable_runtime=True, sock=sock)
        board.sync([
            {
                "id": "amp-virtual-amp",
                "name": "Virtual Amp",
                "type": "amp",
                "instance_id": "amp-1",
                "enabled": True,
                "metadata": {
                    "source_id": "amp-virtual-amp",
                    "amp_stage_config": {
                        "nam": {"enabled": True, "fileA": str(nam_a_path), "fileB": ""},
                    },
                },
            }
        ])
        sock.notifications.clear()

        stage_config = board.set_amp_stage("amp-1", "nam", {"fileB": str(nam_b_path)})
        notified = [(payload[0], payload[1]) for _, payload in sock.notifications]

        self.assertEqual(stage_config["nam"]["fileA"], str(nam_a_path))
        self.assertEqual(stage_config["nam"]["fileB"], str(nam_b_path))
        self.assertEqual(notified, [])

        sock.notifications.clear()
        stage_config = board.set_amp_stage("amp-1", "nam", {"dualMode": True})
        notified = [(payload[0], payload[1]) for _, payload in sock.notifications]
        self.assertEqual(stage_config["nam"]["fileA"], str(nam_a_path))
        self.assertEqual(stage_config["nam"]["fileB"], str(nam_b_path))
        self.assertTrue(stage_config["nam"]["dualMode"])
        self.assertIn(("mnam.mix", 0.0), notified)
        self.assertIn(("mnam.loadbpath", str(nam_b_path.parent)), notified)
        self.assertIn(("mnam.fblist", board._nam_file_list_index(nam_b_path)), notified)

        sock.notifications.clear()
        stage_config = board.set_amp_stage("amp-1", "nam", {"dualMode": False})
        notified = [(payload[0], payload[1]) for _, payload in sock.notifications]
        self.assertFalse(stage_config["nam"]["dualMode"])
        self.assertEqual(stage_config["nam"]["fileB"], str(nam_b_path))
        self.assertIn(("mnam.mix", 0.0), notified)
        self.assertIn(("mnam.fblist", 0), notified)

        sock.notifications.clear()
        stage_config = board.set_amp_stage("amp-1", "nam", {"fileA": str(nam_b_path)})
        notified = [(payload[0], payload[1]) for _, payload in sock.notifications]
        self.assertEqual(stage_config["nam"]["fileA"], str(nam_b_path))
        self.assertEqual(stage_config["nam"]["fileB"], str(nam_b_path))
        self.assertIn(("mnam.loadapath", str(nam_b_path.parent)), notified)
        self.assertIn(("mnam.falist", board._nam_file_list_index(nam_b_path)), notified)

    def test_standalone_nam_and_snam_load_independent_models_without_amp_disabling_snam(self) -> None:
        self.enterContext(mock.patch.object(nam_profile, "has_lite", return_value=True))
        self.enterContext(mock.patch.object(nam_profile, "MODE", "single"))
        nam_path = self.root / "NAM" / "Pedals" / "centaur.nam"
        snam_path = self.root / "NAM" / "Pedals" / "ts9.nam"
        amp_path = self.root / "NAM" / "Amps" / "amp.nam"
        nam_path.parent.mkdir(parents=True, exist_ok=True)
        amp_path.parent.mkdir(parents=True, exist_ok=True)
        nam_path.write_text("centaur", encoding="utf-8")
        snam_path.write_text("ts9", encoding="utf-8")
        amp_path.write_text("amp", encoding="utf-8")
        sock = QueryableRecordingGuitarixSocket({
            "nam.loadpath": str(nam_path.parent),
            "snam.loadpath": str(snam_path.parent),
            "mnam.loadapath": str(amp_path.parent),
            "nam.flist": ["None", snam_path.name, nam_path.name],
            "snam.flist": ["None", nam_path.name, snam_path.name],
            "mnam.falist": ["None", amp_path.name],
            "nam.loadfile": str(nam_path),
            "snam.loadfile": str(snam_path),
            "mnam.loadafile": str(amp_path),
        })
        board = Pedalboard(enable_runtime=True, sock=sock)

        board.sync([
            {
                "id": "neural-nam",
                "name": "NAM",
                "type": "neural",
                "instance_id": "nam-1",
                "enabled": True,
                "metadata": {"source_id": "neural-nam", "nam_path": str(nam_path)},
            },
            {
                "id": "neural-snam",
                "name": "SNAM",
                "type": "neural",
                "instance_id": "snam-1",
                "enabled": True,
                "metadata": {"source_id": "neural-snam", "nam_path": str(snam_path)},
            },
            {
                "id": "amp-virtual-amp",
                "name": "Virtual Amp",
                "type": "amp",
                "instance_id": "amp-1",
                "enabled": True,
                "metadata": {
                    "source_id": "amp-virtual-amp",
                    "amp_stage_config": {
                        "nam": {
                            "enabled": True,
                            "dualMode": False,
                            "fileA": str(amp_path),
                            "fileB": "",
                        },
                    },
                },
            },
        ])

        notified = [(payload[0], payload[1]) for _, payload in sock.notifications]
        self.assertIn(("get_file_list", ["nam.flist"]), sock.calls)
        self.assertIn(("get_file_list", ["snam.flist"]), sock.calls)
        self.assertIn(("nam.flist", 2), notified)
        self.assertIn(("snam.flist", 2), notified)
        self.assertIn(("nam.size", 0.49), notified)
        self.assertIn(("snam.size", 0.49), notified)
        self.assertIn(("mnam.sizea", 1.0), notified)
        self.assertLess(
            next(index for index, item in enumerate(notified) if item[0] == "nam.size"),
            next(index for index, item in enumerate(notified) if item == ("nam.flist", 2)),
        )
        self.assertLess(
            next(index for index, item in enumerate(notified) if item[0] == "snam.size"),
            next(index for index, item in enumerate(notified) if item == ("snam.flist", 2)),
        )
        self.assertEqual([value for name, value in notified if name == "snam.on_off"][-1], 1)
        snam = next(pedal for pedal in board.pedals if pedal.instance_id == "snam-1")
        snam_defs = {entry["key"]: entry for entry in snam.parameter_defs}
        self.assertEqual(snam_defs["output"]["gtx_name"], "snam.output")

        sock.notifications.clear()
        board.set_parameter("nam-1", "input", -3.0)
        board.set_parameter("snam-1", "output", -2.0)
        parameter_notifications = [(payload[0], payload[1]) for _, payload in sock.notifications]
        self.assertIn(("nam.input", -3.0), parameter_notifications)
        self.assertIn(("snam.output", -2.0), parameter_notifications)

        sock.notifications.clear()
        sock.values["nam.loadfile"] = str(snam_path)
        selected = board.set_nam_file("nam-1", str(snam_path))
        self.assertEqual(selected, str(snam_path))
        self.assertEqual(board.pedals[0].metadata["nam_path"], str(snam_path))
        self.assertIn(("nam.flist", 1), [(payload[0], payload[1]) for _, payload in sock.notifications])

    def test_standalone_nam_file_rpc_persists_the_selected_model(self) -> None:
        self.enterContext(mock.patch.object(nam_profile, "has_lite", return_value=True))
        nam_path = self.root / "NAM" / "pedal-model.nam"
        nam_path.parent.mkdir(parents=True, exist_ok=True)
        nam_path.write_text("pedal", encoding="utf-8")
        generic_path = nam_path.with_name("TONE3000-generic.nam")
        generic_path.write_text("pedal", encoding="utf-8")
        # This recording socket has no live file list. Give the local fallback
        # an explicit order instead of depending on filesystem enumeration.
        directory_listing = mock.patch.object(
            Pedalboard, "_guitarix_nam_files", return_value=[generic_path, nam_path],
        )
        self.addCleanup(directory_listing.stop)
        directory_listing.start()
        sock = self.guitarix_sockets[7000]

        def assert_selection_commands(index: int, enabled: int) -> None:
            notified = [(payload[0], payload[1]) for _, payload in sock.notifications]
            self.assertEqual([value for name, value in notified if name == "nam.flist"][-1], index)
            self.assertEqual([value for name, value in notified if name == "nam.on_off"][-1], enabled)
            self.assertLess(notified.index(("nam.flist", index)), notified.index(("nam.on_off", enabled)))

        (nam_path.parent / "manifest.json").write_text(json.dumps({
            "version": 1,
            "collections": [{"id": "plugin:1", "name": "Plugin", "source": "t3k", "origin": "plugin", "files": [nam_path.name]}],
        }), encoding="utf-8")
        sync_payload = self._rpc("runtime.virtualStack.sync", {
            "virtualStack": [{
                "id": "neural-nam",
                "name": "NAM",
                "type": "neural",
                "instance_id": "nam-pedal-1",
                "enabled": True,
                "metadata": {"source_id": "neural-nam"},
            }],
        })
        self.assertTrue(sync_payload["ok"])
        self.assertIn(("set", ["nam.on_off", 0]), sock.notifications)
        sock.notifications.clear()

        selection_payload = self._rpc("runtime.virtualPedal.namFile.set", {
            "instanceId": "nam-pedal-1",
            "path": str(nam_path),
            "stackId": "primary",
        })

        self.assertTrue(selection_payload["ok"])
        self.assertEqual(selection_payload["result"]["namPath"], str(nam_path))
        selected_pedal = selection_payload["result"]["virtualStack"][0]
        self.assertEqual(selected_pedal["metadata"]["nam_path"], str(nam_path))
        self.assertEqual(selected_pedal["metadata"]["nam_source"], "t3k")
        self.assertEqual(selected_pedal["metadata"]["nam_import_origin"], "plugin")
        self.assertEqual(selected_pedal["metadata"]["artwork_slug"], "tone3000")
        self.assertIn(("set", ["nam.loadpath", str(nam_path.parent)]), sock.notifications)
        assert_selection_commands(2, 1)
        reloaded = self._rpc("runtime.virtualStack.sync", {"virtualStack": [selected_pedal]})
        self.assertTrue(reloaded["ok"])
        self.assertEqual(reloaded["result"]["virtualStack"][0]["metadata"]["nam_source"], "t3k")

        sock.notifications.clear()
        generic = self._rpc("runtime.virtualPedal.namFile.set", {
            "instanceId": "nam-pedal-1", "path": str(generic_path), "stackId": "primary",
        })
        self.assertTrue(generic["ok"])
        self.assertEqual(generic["result"]["namPath"], str(generic_path))
        generic_metadata = generic["result"]["virtualStack"][0]["metadata"]
        self.assertEqual(generic_metadata["nam_path"], str(generic_path))
        self.assertEqual(generic_metadata["nam_source"], "other")
        self.assertEqual(generic_metadata["artwork_slug"], "nam")
        self.assertNotIn("nam_import_origin", generic_metadata)
        assert_selection_commands(1, 1)

        sock.notifications.clear()
        clear_payload = self._rpc("runtime.virtualPedal.namFile.set", {
            "instanceId": "nam-pedal-1",
            "path": "",
            "stackId": "primary",
        })
        self.assertTrue(clear_payload["ok"])
        self.assertEqual(clear_payload["result"]["namPath"], "")
        self.assertEqual(clear_payload["result"]["virtualStack"][0]["metadata"]["nam_source"], "other")
        self.assertEqual(clear_payload["result"]["virtualStack"][0]["metadata"]["nam_path"], "")
        assert_selection_commands(0, 0)

    def test_relative_nam_selection_uses_engine_workspace_for_provenance(self) -> None:
        from models.objects.base.lib.pytarix.models._board_engine import WORKSPACE_ROOT

        nam_path = self.root / "NAM" / "capture.nam"
        nam_path.parent.mkdir()
        nam_path.write_text("pedal", encoding="utf-8")
        (nam_path.parent / "manifest.json").write_text(json.dumps({
            "version": 1, "collections": [{
                "id": "plugin:relative", "name": "Plugin", "source": "t3k", "origin": "plugin", "files": [nam_path.name],
            }],
        }), encoding="utf-8")
        self.assertTrue(self._rpc("runtime.virtualStack.sync", {"virtualStack": [{
            "id": "neural-nam", "name": "NAM", "type": "neural", "instance_id": "relative-nam",
            "metadata": {"source_id": "neural-nam"},
        }]})["ok"])
        previous_cwd = Path.cwd()
        try:
            os.chdir(self.root)
            payload = self._rpc("runtime.virtualPedal.namFile.set", {
                "instanceId": "relative-nam", "path": os.path.relpath(nam_path, WORKSPACE_ROOT),
            })
        finally:
            os.chdir(previous_cwd)
        self.assertTrue(payload["ok"])
        self.assertEqual(payload["result"]["namPath"], str(nam_path))
        self.assertEqual(payload["result"]["virtualStack"][0]["metadata"]["nam_source"], "t3k")

    def test_virtual_amp_nam_file_update_uses_guitarix_directory_order(self) -> None:
        nam_a_path = self.root / "NAM" / "slot-a.nam"
        nam_b_path = self.root / "NAM" / "slot-b.nam"
        nam_a_path.parent.mkdir(parents=True, exist_ok=True)
        nam_a_path.write_text("a", encoding="utf-8")
        nam_b_path.write_text("b", encoding="utf-8")
        local_names = [path.name for path in nam_a_path.parent.iterdir() if path.suffix == ".nam"]
        local_b_index = local_names.index(nam_b_path.name) + 1
        runtime_b_index = 1 if local_b_index != 1 else 2
        runtime_entries = (
            ["None", str(nam_b_path), str(nam_a_path)]
            if runtime_b_index == 1
            else ["None", str(nam_a_path), str(nam_b_path)]
        )
        sock = QueryableRecordingGuitarixSocket({
            "mnam.loadapath": str(nam_a_path.parent),
            # Deliberately disagree with pathlib iteration order. Houston must
            # address the live Guitarix selector table, not its local guess.
            "mnam.falist": runtime_entries,
        })
        board = Pedalboard(enable_runtime=True, sock=sock)
        board.sync([
            {
                "id": "amp-virtual-amp",
                "name": "Virtual Amp",
                "type": "amp",
                "instance_id": "amp-1",
                "enabled": True,
                "metadata": {
                    "source_id": "amp-virtual-amp",
                    "amp_stage_config": {
                        "nam": {"enabled": True, "fileA": "", "fileB": ""},
                    },
                },
            }
        ])
        sock.notifications.clear()
        sock.calls.clear()

        stage_config = board.set_amp_stage("amp-1", "nam", {"fileA": str(nam_b_path)})
        notified = [(payload[0], payload[1]) for _, payload in sock.notifications]

        self.assertEqual(stage_config["nam"]["fileA"], str(nam_b_path))
        self.assertIn(("get_file_list", ["mnam.falist"]), sock.calls)
        self.assertNotEqual(board._nam_file_list_index(nam_b_path), runtime_b_index)
        self.assertIn(("mnam.falist", runtime_b_index), notified)

    def test_virtual_amp_nam_file_update_uses_independent_live_slot_tables(self) -> None:
        nam_a_path = self.root / "NAM" / "slot-a.nam"
        nam_b_path = self.root / "NAM" / "slot-b.nam"
        nam_a_path.parent.mkdir(parents=True, exist_ok=True)
        nam_a_path.write_text("a", encoding="utf-8")
        nam_b_path.write_text("b", encoding="utf-8")
        sock = QueryableRecordingGuitarixSocket({
            "mnam.loadapath": str(nam_a_path.parent),
            "mnam.loadbpath": str(nam_b_path.parent),
            "mnam.falist": ["None", nam_a_path.name, nam_b_path.name],
            # Slot B deliberately exposes the same directory in a different order.
            "mnam.fblist": ["None", nam_b_path.name, nam_a_path.name],
        })
        board = Pedalboard(enable_runtime=True, sock=sock)
        board.sync([
            {
                "id": "amp-virtual-amp",
                "name": "Virtual Amp",
                "type": "amp",
                "instance_id": "amp-1",
                "enabled": True,
                "metadata": {
                    "source_id": "amp-virtual-amp",
                    "amp_stage_config": {
                        "nam": {"enabled": True, "dualMode": False, "fileA": "", "fileB": ""},
                    },
                },
            }
        ])
        sock.notifications.clear()
        sock.calls.clear()

        board.set_amp_stage("amp-1", "nam", {"fileA": str(nam_b_path)})
        board.set_amp_stage("amp-1", "nam", {"fileB": str(nam_a_path)})
        stage_config = board.set_amp_stage("amp-1", "nam", {"dualMode": True})
        notified = [(payload[0], payload[1]) for _, payload in sock.notifications]

        self.assertEqual(stage_config["nam"]["fileA"], str(nam_b_path))
        self.assertEqual(stage_config["nam"]["fileB"], str(nam_a_path))
        self.assertIn(("get_file_list", ["mnam.falist"]), sock.calls)
        self.assertIn(("get_file_list", ["mnam.fblist"]), sock.calls)
        self.assertIn(("mnam.falist", 2), notified)
        self.assertIn(("mnam.fblist", 2), notified)

    def test_virtual_amp_nam_file_update_keeps_a2_models_for_in_house_guitarix(self) -> None:
        nam_path = self.root / "NAM" / "unsupported-a2.nam"
        nam_path.parent.mkdir(parents=True, exist_ok=True)
        nam_path.write_text(
            json.dumps({
                "version": "0.7.0",
                "architecture": "SlimmableContainer",
                "config": {"submodels": []},
            }),
            encoding="utf-8",
        )
        sock = RecordingGuitarixSocket()
        board = Pedalboard(enable_runtime=True, sock=sock)
        board.sync([
            {
                "id": "amp-virtual-amp",
                "name": "Virtual Amp",
                "type": "amp",
                "instance_id": "amp-1",
                "enabled": True,
                "metadata": {
                    "source_id": "amp-virtual-amp",
                    "amp_stage_config": {
                        "nam": {"enabled": True, "fileA": "", "fileB": ""},
                    },
                },
            }
        ])
        sock.notifications.clear()

        stage_config = board.set_amp_stage("amp-1", "nam", {"fileA": str(nam_path)})
        notified = [(payload[0], payload[1]) for _, payload in sock.notifications]
        notice = board.pop_amp_stage_notice()

        self.assertTrue(nam_path.exists())
        self.assertEqual(stage_config["nam"]["fileA"], str(nam_path))
        self.assertEqual(stage_config["head"], {"enabled": False, "tubeIndex": 18})
        self.assertIn(("tube.select", 18), notified)
        self.assertIn(("ampstack.on_off", 0), notified)
        self.assertEqual(
            [entry for entry in notified if entry[0].startswith("mnam.")],
            [
                ("mnam.sizea", 1.0),
                ("mnam.falist", 0),
                ("mnam.loadapath", str(nam_path.parent)),
                ("mnam.falist", 1),
                ("mnam.on_off", 1),
            ],
        )
        self.assertEqual(notice, {})

        sock.notifications.clear()
        stage_config = board.set_amp_stage("amp-1", "nam", {"fileA": ""})
        self.assertEqual(stage_config["nam"]["fileA"], "")
        notified = [(payload[0], payload[1]) for _, payload in sock.notifications]
        self.assertEqual([value for name, value in notified if name == "mnam.on_off"][-1], 0)

    def test_virtual_amp_nam_file_update_rejects_failed_guitarix_load_readback(self) -> None:
        nam_path = self.root / "NAM" / "failed-load.nam"
        nam_path.parent.mkdir(parents=True, exist_ok=True)
        nam_path.write_text("nam", encoding="utf-8")
        sock = QueryableRecordingGuitarixSocket({
            "mnam.loadapath": str(nam_path.parent),
            "mnam.falist": ["None", nam_path.name],
            "mnam.loadafile": "None",
        })
        board = Pedalboard(enable_runtime=True, sock=sock)
        board.sync([
            {
                "id": "amp-virtual-amp",
                "name": "Virtual Amp",
                "type": "amp",
                "instance_id": "amp-1",
                "enabled": True,
                "metadata": {
                    "source_id": "amp-virtual-amp",
                    "amp_stage_config": {
                        "nam": {"enabled": True, "fileA": "", "fileB": ""},
                    },
                },
            }
        ])

        with self.assertRaisesRegex(RuntimeError, "failed to load NAM model"):
            board.set_amp_stage("amp-1", "nam", {"fileA": str(nam_path)})

        self.assertEqual(board.get_amp_stage_state("amp-1")["nam"]["fileA"], "")

    def test_virtual_amp_stage_status_refreshes_enabled_flags_from_guitarix(self) -> None:
        ir_path = self.root / "IR" / "cab.wav"
        ir_path.parent.mkdir(parents=True, exist_ok=True)
        ir_path.write_bytes(b"RIFF----WAVE")
        live_a_path = self.root / "NAM" / "live-a.nam"
        live_b_path = self.root / "NAM" / "live-b.nam"
        live_a_path.parent.mkdir(parents=True, exist_ok=True)
        live_a_path.write_text("a", encoding="utf-8")
        live_b_path.write_text("b", encoding="utf-8")
        sock = QueryableRecordingGuitarixSocket({
            "mnam.on_off": 1.0,
            "mnam.loadapath": str(live_a_path.parent),
            "mnam.loadbpath": str(live_b_path.parent),
            "mnam.falist": ["None", live_a_path.name, live_b_path.name],
            "mnam.fblist": ["None", live_a_path.name, live_b_path.name],
            "mnam.loadafile": str(live_a_path),
            "mnam.loadbfile": str(live_b_path),
            "jconv_mono.on_off": 0.0,
        })
        board = Pedalboard(enable_runtime=True, sock=sock)
        board.sync([
            {
                "id": "amp-virtual-amp",
                "name": "Virtual Amp",
                "type": "amp",
                "instance_id": "amp-1",
                "enabled": True,
                "metadata": {
                    "source_id": "amp-virtual-amp",
                    "amp_stage_config": {
                        "nam": {
                            "enabled": False,
                            "dualMode": True,
                            "fileA": str(live_a_path),
                            "fileB": str(live_b_path),
                        },
                        "ir": {"enabled": True, "cabFile": str(ir_path)},
                    },
                },
            }
        ])
        sock.calls.clear()

        stage_config = board.refresh_amp_stage_state("amp-1")

        self.assertIsNotNone(stage_config)
        self.assertTrue(stage_config["nam"]["enabled"])
        self.assertEqual(stage_config["nam"]["fileA"], str(live_a_path))
        self.assertEqual(stage_config["nam"]["fileB"], str(live_b_path))
        self.assertFalse(stage_config["ir"]["enabled"])
        self.assertIn(("get", ["mnam.on_off"]), sock.calls)
        self.assertNotIn(("get", ["mnam.loadapath"]), sock.calls)
        self.assertIn(("get", ["jconv_mono.on_off"]), sock.calls)

    def test_ir_stage_normalisation_migrates_legacy_mic_file(self) -> None:
        legacy_nam_path = "/tmp/legacy.nam"
        self.assertEqual(normalise_amp_stage_config({}, legacy_nam_path)["nam"]["fileA"], legacy_nam_path)
        self.assertEqual(normalise_amp_stage_config({"nam": {"fileA": ""}}, legacy_nam_path)["nam"]["fileA"], "")

        stage_config = normalise_amp_stage_config({"ir": {"micFile": "/tmp/old-mic.wav"}})
        self.assertTrue(stage_config["ir"]["enabled"])
        self.assertEqual(stage_config["ir"]["cabFile"], "/tmp/old-mic.wav")
        self.assertEqual(stage_config["ir"]["micFile"], "")

        disabled = normalise_amp_stage_config({"ir": {"enabled": False, "cabFile": "/tmp/cab.wav"}})
        self.assertFalse(disabled["ir"]["enabled"])

    def test_runtime_amp_state_clears_metadata_sidecars_before_guitarix_load(self) -> None:
        nam_sidecar = self.root / "NAM" / "._model.nam"
        ir_sidecar = self.root / "IR" / "._cab.wav"
        nam_sidecar.parent.mkdir(parents=True)
        ir_sidecar.parent.mkdir(parents=True)
        nam_sidecar.write_bytes(b"appledouble")
        ir_sidecar.write_bytes(b"appledouble")
        board = Pedalboard.from_source([
            {
                "id": "amp-virtual-amp",
                "type": "amp",
                "instance_id": "amp-1",
                "metadata": {
                    "amp_stage_config": {
                        "nam": {"enabled": True, "fileA": str(nam_sidecar)},
                        "ir": {"enabled": True, "cabFile": str(ir_sidecar)},
                    },
                },
            }
        ])

        stage_config = board.get_amp_stage_state("amp-1")

        self.assertEqual(stage_config["nam"]["fileA"], "")
        self.assertEqual(stage_config["ir"]["cabFile"], "")
        self.assertFalse(stage_config["ir"]["enabled"])

    def test_runtime_sync_filters_amp_utility_and_keeps_empty_base_chain_loaded(self) -> None:
        sock = RecordingGuitarixSocket()
        board = Pedalboard(enable_runtime=True, sock=sock)
        stack = board.sync([
            {
                "id": "rig-amp-controls",
                "name": "Amp Controls",
                "type": "rig",
                "instance_id": "rig-amp-controls-1",
                "metadata": {"special_role": "amp_utility"},
            },
            {
                "id": "delay-echo",
                "name": "Echo",
                "type": "delay",
                "instance_id": "delay-1",
                "enabled": False,
            },
        ])

        self.assertEqual([entry["name"] for entry in stack], ["Echo"])

        sock.notifications.clear()
        empty_stack = board.sync([])
        self.assertEqual(empty_stack, [])
        notified = [(payload[0], payload[1]) for _, payload in sock.notifications]
        self.assertNotIn(("gxdistortion.position", 1), notified)
        self.assertIn(("mnam.position", 1), notified)
        self.assertIn(("amp.tonestack.position", 2), notified)
        self.assertIn(("jconv_mono.position", 3), notified)
        self.assertNotIn(("mnam.on_off", 0), notified)

    def test_state_save_load_delete_uses_houston_object_container(self) -> None:
        missing = self._rpc("state.load", {"key": "pedalboardState"})
        self.assertTrue(missing["ok"])
        self.assertFalse(missing["result"]["exists"])
        self.assertEqual(missing["result"]["pedalboardState"], {})

        state = {
            "library": [{"id": "l1", "name": "Loop 1", "type": "loop", "color": "from-zinc-600 to-zinc-700"}],
            "slots": [None, None, None, None, None],
            "fixedSlots": [None, None],
        }
        saved = self._rpc("state.save", {"key": "pedalboardState", "payload": state})
        self.assertTrue(saved["ok"])
        state_path = Path(saved["result"]["path"])
        self.assertTrue(state_path.exists())
        self.assertTrue(state_path.resolve().is_relative_to(self.root))

        raw = json.loads(state_path.read_text(encoding="utf-8"))
        self.assertEqual(raw["type"], "Generic")
        self.assertEqual(raw["state_key"], "pedalboardState")
        self.assertEqual(raw["schema_version"], "3.0")
        self.assertEqual(raw["payload"]["library"], ["../real-pedals/loop-1.json"])
        self.assertTrue((self.root / "real-pedals" / "loop-1.json").exists())

        loaded = self._rpc("state.load", {"key": "pedalboard"})
        self.assertTrue(loaded["ok"])
        self.assertTrue(loaded["result"]["exists"])
        hydrated = loaded["result"]["pedalboardState"]
        self.assertEqual(hydrated["library"][0]["id"], "l1")
        self.assertEqual(hydrated["library"][0]["name"], "Loop 1")
        self.assertEqual(hydrated["library"][0]["color"], "#7C3AED")
        self.assertEqual(hydrated["slots"], state["slots"])

        deleted = self._rpc("state.delete", {"key": "pedalboardState"})
        self.assertTrue(deleted["ok"])
        self.assertTrue(deleted["result"]["deleted"])
        self.assertFalse(state_path.exists())

    def test_board_library_uses_standalone_boards_and_shared_pedal_references(self) -> None:
        pedal = {
            "id": "shared-drive",
            "name": "Shared Drive",
            "type": "drive",
            "color": "#16A34A",
            "active": False,
            "shape": "rounded",
            "knobs": [{"label": "Gain", "value": 64}],
        }
        board = {
            "id": "main-board",
            "name": "Main Board",
            "color": "#E63946",
            "createdAt": "2026-08-04T12:00:00Z",
            "updatedAt": "2026-08-04T12:30:00Z",
            "relativePath": "main-board.json",
            "state": {
                "library": [pedal],
                "slots": [{**pedal, "active": True}, None, None, None, None],
                "fixedSlots": [None, None],
            },
        }

        saved = self._rpc("state.save", {"key": "boardLibrary", "payload": [board]})

        self.assertTrue(saved["ok"])
        board_path = self.root / "pedalboards" / "main-board.json"
        pedal_path = self.root / "real-pedals" / "shared-drive.json"
        self.assertTrue(board_path.exists())
        self.assertTrue(pedal_path.exists())
        self.assertFalse((self.root / "objects" / "board-library.json").exists())
        raw_board = json.loads(board_path.read_text(encoding="utf-8"))
        self.assertEqual(raw_board["schema_version"], "3.0")
        self.assertEqual(raw_board["state"]["library"], ["../real-pedals/shared-drive.json"])
        self.assertEqual(
            raw_board["state"]["slots"][0],
            {"ref": "../real-pedals/shared-drive.json", "active": True},
        )
        raw_pedal = json.loads(pedal_path.read_text(encoding="utf-8"))
        self.assertEqual(raw_pedal["knobs"], [{"label": "Gain", "value": 64}])
        self.assertNotIn("active", raw_pedal)

        loaded = self._rpc("state.load", {"key": "boards"})
        self.assertTrue(loaded["ok"])
        loaded_board = loaded["result"]["boards"][0]
        self.assertEqual(loaded_board["state"]["library"][0]["id"], "shared-drive")
        self.assertTrue(loaded_board["state"]["slots"][0]["active"])

    @mock.patch("backend.rpc.set_brightness")
    @mock.patch("backend.rpc.get_brightness")
    @mock.patch("backend.rpc.read_led_brightness")
    @mock.patch("backend.rpc.connect_wifi")
    @mock.patch("backend.rpc.list_wifi_network_records")
    def test_runtime_control_rpcs(
        self,
        mock_list_wifi_network_records: mock.MagicMock,
        mock_connect_wifi: mock.MagicMock,
        mock_read_led_brightness: mock.MagicMock,
        mock_get_brightness: mock.MagicMock,
        mock_set_brightness: mock.MagicMock,
    ) -> None:
        mock_list_wifi_network_records.return_value = (
            [{"ssid": "Studio", "security": "WPA2", "signal": 72, "connected": True}],
            None,
        )
        mock_get_brightness.return_value = {"brightness": 48, "rawBrightness": 0.48}
        mock_read_led_brightness.return_value = 73
        mock_set_brightness.return_value = {"brightness": 10, "rawBrightness": 0.102}

        wifi_payload = self._rpc("wifi.list")
        self.assertTrue(wifi_payload["ok"])
        self.assertEqual(wifi_payload["result"]["wifiNetworks"][0]["ssid"], "Studio")

        connect_payload = self._rpc("wifi.connect", {"ssid": "Studio", "password": "hunter2"})
        self.assertTrue(connect_payload["ok"])
        mock_connect_wifi.assert_called_once_with("Studio", "hunter2")

        brightness_payload = self._rpc("display.brightness.get")
        self.assertTrue(brightness_payload["ok"])
        self.assertEqual(brightness_payload["result"]["brightness"], 48)

        set_payload = self._rpc("display.brightness.set", {"brightnessPercent": 1})
        self.assertTrue(set_payload["ok"])
        self.assertEqual(set_payload["result"]["brightness"], 10)
        mock_set_brightness.assert_called_once_with(1)

        led_brightness_payload = self._rpc("runtime.led.brightness.get")
        self.assertTrue(led_brightness_payload["ok"])
        self.assertEqual(led_brightness_payload["result"]["brightness"], 73)
        self.assertTrue(led_brightness_payload["result"]["persisted"])

        mock_read_led_brightness.return_value = None
        default_led_brightness_payload = self._rpc("runtime.led.brightness.get")
        self.assertTrue(default_led_brightness_payload["ok"])
        self.assertEqual(default_led_brightness_payload["result"]["brightness"], 179)
        self.assertFalse(default_led_brightness_payload["result"]["persisted"])
        self.assertEqual(mock_read_led_brightness.call_count, 2)

    @mock.patch("backend.rpc.get_ctrl_outputs")
    @mock.patch("backend.rpc.set_ctrl_outputs")
    def test_runtime_ctrl_output_rpcs(
        self,
        mock_set_ctrl_outputs: mock.MagicMock,
        mock_get_ctrl_outputs: mock.MagicMock,
    ) -> None:
        mock_set_ctrl_outputs.return_value = {
            "ctrl1Closed": True,
            "ctrl2Closed": False,
            "states": {"1": True, "2": False},
            "stateByte": 0x01,
        }
        mock_get_ctrl_outputs.return_value = {
            "ctrl1Closed": False,
            "ctrl2Closed": True,
            "states": {"1": False, "2": True},
            "stateByte": 0x02,
        }

        set_payload = self._rpc("runtime.ctrlOutputs.set", {
            "ctrl1Closed": True,
            "ctrl2Closed": False,
            "group": "preset",
        })
        self.assertTrue(set_payload["ok"])
        self.assertEqual(set_payload["result"]["ctrlOutputs"]["stateByte"], 0x01)
        mock_set_ctrl_outputs.assert_called_once_with(
            True,
            False,
            group="preset",
            port=None,
            baudrate=None,
        )

        get_payload = self._rpc("runtime.ctrlOutputs.get")
        self.assertTrue(get_payload["ok"])
        self.assertEqual(get_payload["result"]["ctrlOutputs"]["states"], {"1": False, "2": True})
        mock_get_ctrl_outputs.assert_called_once_with(group="ctrl", port=None, baudrate=None)

        missing_payload = self._rpc("runtime.ctrlOutputs.set", {"ctrl1Closed": True})
        self.assertFalse(missing_payload["ok"])
        self.assertIn("ctrl1Closed and ctrl2Closed", missing_payload["error"])

    @mock.patch("backend.rpc.stop_footswitch_listener")
    @mock.patch("backend.rpc._launch_detached_script")
    def test_system_shutdown_returns_to_launchpad(
        self,
        mock_launch_detached_script: mock.MagicMock,
        mock_stop_footswitch_listener: mock.MagicMock,
    ) -> None:
        payload = self._rpc("system.shutdown")

        self.assertTrue(payload["ok"])
        self.assertEqual(payload["result"]["action"], "close")
        self.assertEqual(payload["result"]["state"], "running")
        self.assertEqual(payload["result"]["message"], "Returning to Launchpad...")
        self.assertTrue(payload["result"]["isRunning"])
        mock_stop_footswitch_listener.assert_called_once_with()
        script_arg = mock_launch_detached_script.call_args.args[0]
        self.assertEqual(script_arg.name, "return_to_launchpad.sh")

    @mock.patch("backend.rpc.stop_footswitch_listener")
    @mock.patch("backend.rpc._launch_detached_script")
    def test_system_shutdown_clears_resident_guitarix_before_handoff(
        self,
        mock_launch_detached_script: mock.MagicMock,
        mock_stop_footswitch_listener: mock.MagicMock,
    ) -> None:
        session = mock.Mock()
        self.context.audio_session = session
        payload = self._rpc("system.shutdown")

        self.assertTrue(payload["ok"])
        session.clear_stacks_for_launchpad.assert_called_once_with()
        mock_launch_detached_script.assert_called_once()
        mock_stop_footswitch_listener.assert_called_once_with()

    @mock.patch("backend.rpc.stop_footswitch_listener")
    @mock.patch("backend.rpc._launch_detached_script")
    @mock.patch("backend.rpc.urlopen")
    def test_mode_change_requires_launchpad_acknowledgement_before_close(self, post, launch, stop):
        post.side_effect = OSError("unavailable")
        params = {"action": "close", "namMode": "lite"}
        self.assertFalse(self._rpc("system.action", params)["ok"])
        launch.assert_not_called()
        stop.assert_not_called()
        post.side_effect = [BytesIO(b'{"online":{"state":"checking"}}')]
        self.assertFalse(self._rpc("system.shutdown")["ok"])
        launch.assert_not_called()
        stop.assert_not_called()
        post.side_effect = [BytesIO(b'{"online":{"state":"up_to_date"}}'), BytesIO(b'{"ok":true,"mode":"lite"}')]
        self.assertTrue(self._rpc("system.action", params)["ok"])
        self.assertEqual(json.loads(post.call_args.args[0].data), {"mode": "lite"})
        launch.assert_called_once()

    @mock.patch.dict(os.environ, {"HOUSTON_POWER_VIA_LAUNCHPAD": "1"})
    @mock.patch("backend.rpc._launch_detached_script")
    @mock.patch("backend.rpc.urlopen")
    def test_managed_restart_respects_update_interlock(self, open_request, launch_script) -> None:
        open_request.side_effect = error.HTTPError("http://127.0.0.1", 409, "Conflict", {},
                                                  BytesIO(b'{"message":"Update in progress"}'))
        payload = self._rpc("system.action", {"action": "restart"})
        self.assertFalse(payload["ok"])
        self.assertIn("Update in progress", str(payload["error"]))
        launch_script.assert_not_called()

    @mock.patch("backend.rpc._launch_detached_script")
    def test_system_action_restart_launches_power_script(self, mock_launch_detached_script: mock.MagicMock) -> None:
        payload = self._rpc("system.action", {"action": "restart"})

        self.assertTrue(payload["ok"])
        self.assertEqual(payload["result"]["action"], "restart")
        self.assertEqual(payload["result"]["state"], "running")
        self.assertEqual(payload["result"]["message"], "Restarting Artemis…")
        self.assertTrue(payload["result"]["isRunning"])
        script_arg = mock_launch_detached_script.call_args.args[0]
        self.assertEqual(script_arg.name, "system_power.sh")


if __name__ == "__main__":
    unittest.main()
