from io import BytesIO
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase, mock
from zipfile import ZipFile

from backend.rpc import BackendContext, RpcError, dispatch
from backend.support_export import SupportExport
from backend import support_upload


class SupportExportTests(TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.ctx = BackendContext(Path(temp.name) / "data")
        self.drive = Path(temp.name) / "transfer"
        self.drive.mkdir()
        for patch in (mock.patch.dict("os.environ", LAUNCHPAD_USER_FILES_ROOT=str(self.drive),
                                     ARTEMIS_STATE_DIR=str(self.drive.parent / "state")),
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
            url = f'https://{support_upload.UPLOAD_HOST}/support/{payload["reportId"]}.zip?signature=test'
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
        self.assertFalse(list((self.drive.parent / "state").rglob("*.zip")))
        self.assertEqual(SupportExport(self.ctx).status()["lastReportId"], report["reportId"])

    def test_refuses_redirects_and_unexpected_upload_hosts(self):
        from backend.support_upload import _ticket
        with mock.patch.dict("os.environ", HOUSTON_SUPPORT_SIGN_URL="https://example.com/tickets"), \
                mock.patch("backend.support_upload.HTTPSConnection") as connect:
            reply = connect.return_value.getresponse.return_value
            reply.status = 307
            with self.assertRaises(OSError):
                _ticket("a" * 32, 200)
            reply.status = 200
            reply.read.return_value = b'{"url":"https://unrelated.example/support/id.zip?x=1"}'
            with self.assertRaises(ValueError):
                _ticket("a" * 32, 200)

    def test_disconnect_keeps_exact_bytes_across_restart_and_copy_never_sends(self):
        attempted = []
        def disconnect(stream, report_id, cancelled):
            stream.seek(0)
            attempted.append(stream.read())
            raise ConnectionResetError("network interrupted")
        with mock.patch("backend.support_upload.upload", side_effect=disconnect) as upload:
            self.export.start(True, send=True)
            self.export._worker.join(2)
            self.assertEqual(self.export.status()["state"], "unconfirmed")
            restored = SupportExport(self.ctx)
            status = restored.status()
            self.assertTrue(status["retainedLibrary"])
            self.assertFalse(list(self.drive.iterdir()))
            (self.ctx.root / "IR/cab.wav").write_bytes(b"changed after failure")
            with self.assertRaises(ValueError):
                restored.start(False, copy_id=status["retainedId"])
            with self.assertRaises(ValueError):
                restored.start(True, send=True, copy_id=status["retainedId"])
            restored.start(True, copy_id=status["retainedId"])
            restored._worker.join(2)
            name = restored.status()["name"]
            self.assertEqual(attempted, [(self.drive / "Support" / name).read_bytes()])
            self.assertNotIn("retainedId", restored.status())
            upload.assert_called_once()

    def test_conflict_oversize_and_rate_limit_preserve_zip_without_retry(self):
        for code, state in ((412, "conflict"), (413, "oversized"), (429, "limited")):
            with self.subTest(code=code), mock.patch.dict("os.environ", HOUSTON_SUPPORT_SIGN_URL="https://example.com/sign"), \
                    mock.patch("backend.support_upload.HTTPSConnection") as connect:
                response = connect.return_value.getresponse.return_value
                response.status = code
                response.getheader.return_value = "120"
                self.export.start(True, send=True)
                self.export._worker.join(2)
                self.assertEqual(self.export.status()["state"], state)
                self.assertTrue(self.export.status()["retainedLibrary"])
                if code == 429:
                    self.assertGreater(self.export.status()["retryAfter"], 0)
                    self.export.start(False, send=True)
                connect.assert_called_once()

    def test_precise_size_cap_before_any_ticket_or_upload(self):
        with mock.patch.dict("os.environ", HOUSTON_SUPPORT_SIGN_URL="https://example.com/sign"), \
                mock.patch("backend.support_upload.HTTPSConnection") as connect:
            for size in (0, 5363466241):
                with self.assertRaises(support_upload.UploadRejected) as caught:
                    support_upload._ticket("a" * 32, size)
                self.assertEqual(caught.exception.status, 413)
            connect.assert_not_called()
            client = connect.return_value
            response = client.getresponse.return_value
            response.status = 200
            report = "a" * 32
            url = f"https://{support_upload.UPLOAD_HOST}/support/{report}.zip?test=1"
            response.read.return_value = json.dumps({"url": url})
            self.assertEqual(support_upload._ticket(report, 5363466240).geturl(), url)
            self.assertEqual(json.loads(client.request.call_args.args[2])["bytes"], 5363466240)
            for unsafe in (url.replace(report, "b" * 32),
                           url.replace(".com/", ".com.example.org/"),
                           url.replace("https:", "http:"), url.replace("bundle-uploads", "other-bucket")):
                response.read.return_value = json.dumps({"url": unsafe})
                with self.assertRaises(ValueError):
                    support_upload._ticket(report, 100)

    def test_put_start_deadline_is_not_a_completion_timeout(self):
        report = "1" * 32
        url = support_upload._endpoint(f"https://{support_upload.UPLOAD_HOST}/support/{report}.zip?proof=%2Fa%2B")
        with mock.patch.dict("os.environ", HOUSTON_SUPPORT_SIGN_URL="https://example.com/sign"), \
                mock.patch("backend.support_upload._ticket", return_value=url), \
                mock.patch("backend.support_upload.HTTPSConnection") as connect, \
                mock.patch("backend.support_upload.time.monotonic") as clock:
            client = connect.return_value
            client.getresponse.return_value.status = 200
            clock.side_effect = [0, 121]
            with self.assertRaises(InterruptedError):
                support_upload.upload(BytesIO(b"test"), report, self.export._stop)
            client.putrequest.assert_not_called()
            clock.side_effect = None
            clock.return_value = 0
            def slow_send(chunk):
                clock.return_value += 610
            client.send.side_effect = slow_send
            support_upload.upload(BytesIO(b"x" * 700000), report, self.export._stop)
            client.putrequest.assert_called_once_with("PUT", url.path + "?proof=%2Fa%2B")
            self.assertEqual(client.send.call_count, 3)
            client.getresponse.return_value.status = 412
            with self.assertRaises(support_upload.UploadRejected):
                support_upload.upload(BytesIO(b"x"), report, self.export._stop)
