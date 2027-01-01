from io import BytesIO
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase, mock
from zipfile import ZipFile

from backend.rpc import BackendContext, RpcError, dispatch
from backend.support_export import SupportExport


class SupportExportTests(TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.ctx = BackendContext(Path(temp.name) / "data")
        self.drive = Path(temp.name) / "transfer"
        self.drive.mkdir()
        for patch in (mock.patch.dict("os.environ", LAUNCHPAD_USER_FILES_ROOT=str(self.drive)),
                      mock.patch.object(Path, "is_mount", return_value=True)):
            patch.start()
            self.addCleanup(patch.stop)
        root = self.ctx.root
        for name in ("presets/Lead/preset.json", "objects/jam-state.json", "IR/cab.wav",
                     "NAM/head.nam", "objects/tokens.json", "launchpad/chromium-profile/signin.json",
                     "logs/server.log", "Recordings/take.wav", "Downloads/private.json"):
            path = root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text("{}")
        (root / "presets/link.json").symlink_to(root / "objects/tokens.json")
        (root / "songs").symlink_to(root / "Downloads", target_is_directory=True)
        self.export = SupportExport(self.ctx)

    def test_library_requires_explicit_choice_and_confirmation(self):
        for params in ({}, {"includeLibrary": True}, {"confirmed": True, "includeLibrary": "false"}):
            with self.assertRaises(RpcError):
                dispatch("runtime.support.export", params, self.ctx)
        self.assertFalse(list(self.drive.iterdir()))
        result = dispatch("runtime.support.export", {"confirmed": True, "includeLibrary": False}, self.ctx)
        self.assertEqual(result["supportExport"]["state"], "saving")
        service = self.ctx.runtime_services["support-export"]
        service._worker.join(2)
        status = dispatch("runtime.audioHealth.status", {}, self.ctx)["supportExport"]
        with ZipFile(self.drive / "Support" / status["name"]) as archive:
            self.assertEqual(archive.namelist(), ["diagnostics.json"])
            self.assertNotIn("liveStacks", json.loads(archive.read("diagnostics.json")))

    def test_playback_library_is_separate_and_excludes_private_data_and_links(self):
        name = self.export._write(True)
        with ZipFile(self.drive / "Support" / name) as archive:
            self.assertIsNone(archive.testzip())
            nested, = [n for n in archive.namelist() if n.startswith("artemis-houston-")]
            with ZipFile(BytesIO(archive.read(nested))) as library:
                self.assertIsNone(library.testzip())
                self.assertEqual(set(library.namelist()), {"houston/", "houston/data/",
                                 "houston/data/presets/Lead/preset.json", "houston/data/objects/jam-state.json",
                                 "houston/data/IR/cab.wav", "houston/data/NAM/head.nam"})

    def test_no_unmounted_fallback_or_incomplete_zip(self):
        with mock.patch.object(Path, "is_mount", return_value=False), self.assertRaises(OSError):
            self.export._write(False)
        self.assertFalse(list(self.drive.iterdir()))
        self.export.shutdown_service()
        with self.assertRaises(InterruptedError):
            self.export._write(True)
        self.assertFalse(list((self.drive / "Support").iterdir()))

    def test_only_local_houston_origin_can_initiate_delivery(self):
        from backend.rpc import check_support_origin
        for origin, peer in [(None, "127.0.0.1"), ("https://example.com", "127.0.0.1"),
                             ("http://127.0.0.1:5173", "192.168.1.10")]:
            with self.assertRaises(RpcError):
                check_support_origin("runtime.support.export", origin, peer)
        with mock.patch.dict("os.environ", HOUSTON_UI_PORT="5173"):
            check_support_origin("runtime.support.export", "http://127.0.0.1:5173", "127.0.0.1")

    def test_no_destination_means_no_network_and_no_automatic_fallback(self):
        with mock.patch.dict("os.environ", HOUSTON_SUPPORT_SIGN_URL=""), \
                mock.patch("backend.support_upload.HTTPSConnection") as connect:
            self.assertFalse(dispatch("runtime.audioHealth.status", {}, self.ctx)["uploadAvailable"])
            with self.assertRaises(RpcError):
                dispatch("runtime.support.export", {"confirmed": True, "send": True,
                                                    "includeLibrary": True}, self.ctx)
            connect.assert_not_called()
            self.assertFalse(list(self.drive.iterdir()))

    def test_send_uses_fresh_private_archive_and_signed_destination(self):
        signer, bucket = mock.Mock(), mock.Mock()
        def ticket():
            payload = json.loads(signer.request.call_args.args[2])
            url = f'https://test.s3.eu-west-2.amazonaws.com/support/{payload["reportId"]}.zip?signature=test'
            return mock.Mock(status=200, read=lambda n: json.dumps({"url": url}))
        signer.getresponse.side_effect = ticket
        bucket.getresponse.return_value.status = 200
        with mock.patch.dict("os.environ", HOUSTON_SUPPORT_SIGN_URL="https://example.com/tickets",
                             ARTEMIS_STATE_DIR=str(self.drive.parent / "state")), \
                mock.patch("backend.support_upload.HTTPSConnection", side_effect=[signer, bucket]):
            self.export.start(True, send=True)
            self.export._worker.join(2)
        self.assertEqual(self.export.status()["state"], "sent")
        body = b"".join(c.args[0] for c in bucket.send.call_args_list)
        bucket.putheader.assert_any_call("Content-Length", str(len(body)))
        bucket.putheader.assert_any_call("If-None-Match", "*")
        with ZipFile(BytesIO(body)) as outer:
            report = json.loads(outer.read("diagnostics.json"))
            self.assertEqual(report["reportId"], self.export.status()["name"])
            self.assertTrue(report["libraryIncluded"])
        self.assertFalse(list(self.drive.iterdir()))
        self.assertFalse(list((self.drive.parent / "state").iterdir()))

    def test_refuses_redirects_and_unexpected_upload_hosts(self):
        from backend.support_upload import _ticket
        with mock.patch.dict("os.environ", HOUSTON_SUPPORT_SIGN_URL="https://example.com/tickets"), \
                mock.patch("backend.support_upload.HTTPSConnection") as connect:
            reply = connect.return_value.getresponse.return_value
            reply.status = 307
            with self.assertRaises(OSError):
                _ticket("id", 200)
            reply.status = 200
            reply.read.return_value = b'{"url":"https://unrelated.example/support/id.zip?x=1"}'
            with self.assertRaises(ValueError):
                _ticket("id", 200)
