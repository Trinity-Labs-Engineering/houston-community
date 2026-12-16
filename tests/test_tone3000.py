from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
import json
import os
from pathlib import Path
import stat
import tempfile
import unittest
from unittest import mock
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlsplit
from urllib.request import Request
import wave

from backend.rpc import BackendContext, RpcError, dispatch
from backend.tone3000 import API, Tone3000Client, _SecureRedirect


class Response(BytesIO):
    def __init__(self, payload):
        data = payload if isinstance(payload, bytes) else json.dumps(payload).encode()
        super().__init__(data)
        self.headers = {"Content-Length": str(len(data))}


def denied(code, error):
    return HTTPError(API, code, "Error", {}, Response({"error": error}))


class Tone3000IntegrationTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.context = BackendContext(data_root=self.root / "library")
        self.client = Tone3000Client(self.root / "config" / "tone3000.json")
        self.context.runtime_services["tone3000"] = self.client
        self.client.opener = mock.Mock()
        self.clock = self.enterContext(mock.patch("backend.tone3000.time.monotonic", return_value=0))
        self.enterContext(mock.patch.dict(os.environ, {
            "TONE3000_PUBLISHABLE_KEY": "", "HOUSTON_AMP_IMPORTS_DIR": str(self.root / "imports"),
        }))

    def rpc(self, method, **params):
        return dispatch(method, params, self.context)

    def queue(self, *items):
        self.client.opener.open.side_effect = [
            item if isinstance(item, Exception) else Response(item) for item in items
        ]

    @staticmethod
    def grant():
        return {"device_code": "machine-secret", "user_code": "SAFE-CODE", "expires_in": 600, "interval": 5,
                "verification_uri": "https://www.tone3000.com/activate"}

    @staticmethod
    def tokens(value):
        return {"access_token": value, "refresh_token": "refresh-" + value, "expires_in": 3600}

    def connected(self):
        self.client._save_tokens("t3k_pub_fixture", self.tokens("token"))

    retired = "t3k_pub_LSCUAoPkui0TYJ6mBrA3Ji2dINDFFA-K"
    current = "t3k_pub_PxVCr621yrKabrSNCfsgN1S5SbvOiZ5e"

    def test_retired_sessions_reconnect_once_without_reusing_credentials(self):
        for extra in ({}, {"refresh_token": "obsolete"}, {"expires_at": 1}, {"expires_at": 4102444800}):
            with self.subTest(extra=extra):
                if "expires_at" in extra:
                    extra.update(access_token="obsolete", refresh_token="obsolete", user={"username": "old"})
                self.client._write(dict(client_id=self.retired, **extra))
                self.client.opener.reset_mock()
                os.environ["TONE3000_PUBLISHABLE_KEY"] = self.retired
                self.queue(self.grant(), self.tokens("issued"), {"username": "new"})
                with mock.patch.object(self.client, "_write", wraps=self.client._write) as write:
                    with ThreadPoolExecutor(5) as pool:
                        results = list(pool.map(lambda _: self.client.status(), range(10)))
                    self.assertEqual(write.call_count, 1)
                self.assertEqual(results, [{"configured": True, "connected": False, "reconnectRequired": True}] * 10)
                self.assertEqual(self.client._read(), {"client_id": self.current, "reconnect_required": True})
                self.assertEqual(Tone3000Client(self.client.state_file).status(), results[0])
                self.clock.return_value = 0
                self.rpc("tone3000.auth.start", clientId=self.retired)
                self.clock.return_value = 5
                self.assertTrue(self.rpc("tone3000.auth.poll")["connected"])
                for idx, call in enumerate(self.client.opener.open.call_args_list):
                    req = call.args[0]
                    self.assertNotIn("obsolete", str((req.data, req.header_items())))
                    if idx < 2:
                        self.assertEqual(parse_qs(req.data.decode())["client_id"], [self.current])
                self.assertTrue(Tone3000Client(self.client.state_file).status()["connected"])
                self.rpc("tone3000.auth.logout")
                self.assertEqual(self.client._read(), {"client_id": self.current})

    def test_restored_session_cancels_pending_and_respects_provisioning(self):
        self.queue(self.grant())
        self.rpc("tone3000.auth.start")
        os.environ["TONE3000_PUBLISHABLE_KEY"] = "t3k_pub_custom"
        self.client._save_tokens(self.retired, self.tokens("obsolete"))
        self.clock.return_value = 6
        self.assertTrue(self.rpc("tone3000.auth.poll")["reconnectRequired"])
        self.assertIsNone(self.client.pending)
        self.assertEqual(self.client.opener.open.call_count, 1)
        self.queue(self.grant())
        self.rpc("tone3000.auth.start")
        req = self.client.opener.open.call_args.args[0]
        self.assertEqual(parse_qs(req.data.decode())["client_id"], ["t3k_pub_custom"])

    def test_stored_client_wins_on_restart_and_refresh(self):
        os.environ["TONE3000_PUBLISHABLE_KEY"] = "t3k_pub_other"
        for key in (self.current, self.retired.lower(), "t3k_pub_custom", "custom-id"):
            self.client._save_tokens(key, self.tokens("first"))
            before = self.client.state_file.read_bytes()
            self.assertTrue(Tone3000Client(self.client.state_file).status()["connected"])
            self.assertEqual(self.client.state_file.read_bytes(), before)
            self.queue(self.tokens("second"))
            self.assertEqual(self.client._access(rejected="first"), "second")
            req = self.client.opener.open.call_args.args[0]
            self.assertEqual(parse_qs(req.data.decode())["client_id"], [key])
            self.rpc("tone3000.auth.logout")
            self.assertEqual(self.client._read(), {"client_id": key})

    def test_corruption_offline_and_failed_migration_are_recoverable(self):
        model = self.root / "example.nam"
        model.write_bytes(b"untouched")
        self.client._write({})
        for data in (b"[]", b"{", b'{"client_id": 1}', b'{"client_id":"a","expires_at":true}'):
            self.client.state_file.write_bytes(data)
            self.assertFalse(self.client.status()["connected"])
        self.client._save_tokens(self.retired, self.tokens("obsolete"))
        before = self.client.state_file.read_bytes()
        with mock.patch("backend.tone3000.os.replace", side_effect=OSError("obsolete")):
            with self.assertRaises(RpcError) as error:
                self.rpc("tone3000.auth.status")
            self.assertIn("storage", str(error.exception))
            self.assertNotIn("obsolete", str(error.exception))
        self.assertEqual(self.client.state_file.read_bytes(), before)
        self.assertEqual(list(self.client.state_file.parent.glob(".tone3000-*")), [])
        self.client.opener.open.assert_not_called()
        self.queue(TimeoutError("obsolete"))
        with self.assertRaises(RpcError) as error:
            self.rpc("tone3000.auth.start")
        self.assertNotIn("obsolete", str(error.exception))
        self.assertTrue(self.client.status()["reconnectRequired"])
        self.assertEqual(model.read_bytes(), b"untouched")

    def test_default_device_grant_pacing_restart_and_logout(self):
        profile = {"username": "guitarist", "avatar_url": "https://example.com/portrait.png"}
        self.queue(self.grant(), denied(400, "authorization_pending"), denied(400, "slow_down"),
                   self.tokens("issued"), profile)
        self.assertEqual(self.rpc("tone3000.auth.status"), {"connected": False, "configured": True})
        start = self.rpc("tone3000.auth.start")
        self.assertEqual(start["pending"]["userCode"], "SAFE-CODE")
        self.assertNotIn("machine-secret", json.dumps(start))
        self.assertEqual(self.rpc("tone3000.auth.poll"), start)
        self.clock.return_value = 5
        self.assertEqual(self.rpc("tone3000.auth.poll"), start)
        self.clock.return_value = 10
        self.assertEqual(self.rpc("tone3000.auth.poll")["pending"]["interval"], 10)
        self.clock.return_value = 16
        self.assertIn("pending", self.rpc("tone3000.auth.poll"))
        self.clock.return_value = 20
        self.assertEqual(self.rpc("tone3000.auth.poll"), {
            "connected": True, "configured": True,
            "user": {"username": profile["username"], "avatar": profile["avatar_url"]},
        })
        requests = [call.args[0] for call in self.client.opener.open.call_args_list]
        self.assertEqual(requests[0].full_url, API + "oauth/device_authorization")
        self.assertEqual(parse_qs(requests[0].data.decode()), {
            "client_id": ["t3k_pub_PxVCr621yrKabrSNCfsgN1S5SbvOiZ5e"],
        })
        self.assertEqual(parse_qs(requests[-2].data.decode())["grant_type"], ["urn:ietf:params:oauth:grant-type:device_code"])
        self.assertEqual(stat.S_IMODE(self.client.state_file.stat().st_mode), 0o600)
        self.assertTrue(Tone3000Client(self.client.state_file).status()["connected"])
        self.assertEqual(self.rpc("tone3000.auth.logout"), {"connected": False, "configured": True})
        self.assertNotIn("issued", self.client.state_file.read_text())

    def test_device_sign_in_keeps_uuid_capture_account_through_token_refresh(self):
        account_id = "2df628ff-7dd6-45a0-b1da-4a4ce81e562f"
        profile = {"id": account_id, "username": "guitarist"}
        self.queue(self.grant(), self.tokens("issued"), profile)
        self.rpc("tone3000.auth.start", clientId="t3k_pub_fixture")
        self.clock.return_value = 5
        self.assertTrue(self.rpc("tone3000.auth.poll")["connected"])
        self.assertEqual(self.client.capture_account(), account_id)

        self.queue(denied(401, "expired"), self.tokens("renewed"), self.tone())
        self.assertEqual(self.client.capture_request(account_id, "tones/1"), self.tone())
        request = self.client.opener.open.call_args.args[0]
        self.assertEqual(request.get_header("Authorization"), "Bearer renewed")
        self.assertEqual(Tone3000Client(self.client.state_file).capture_account(), account_id)

    def test_canceled_declined_and_expired_authorizations(self):
        self.queue(self.grant(), self.grant(), denied(400, "access_denied"), self.grant())
        self.rpc("tone3000.auth.start", clientId="t3k_pub_fixture")
        self.assertNotIn("pending", self.rpc("tone3000.auth.cancel"))
        self.rpc("tone3000.auth.start")
        self.clock.return_value = 6
        with self.assertRaisesRegex(RpcError, "declined"):
            self.rpc("tone3000.auth.poll")
        self.assertNotIn("pending", self.rpc("tone3000.auth.status"))
        self.rpc("tone3000.auth.start")
        with mock.patch("backend.tone3000.time.time", return_value=self.client.pending["expiresAt"] + 1):
            with self.assertRaisesRegex(RpcError, "expired"):
                self.rpc("tone3000.auth.poll")

    def test_search_retries_401_once_and_preserves_pair_on_transient_refresh_failure(self):
        self.connected()
        self.queue(denied(401, "expired"), self.tokens("renewed"),
                   {"data": [self.tone()], "page": 2, "total_pages": 4})
        result = self.rpc("tone3000.search", query="A&B", page=2, architecture="1", kind="nam", gear="amp")
        self.assertEqual(result["tones"][0]["creator"], "artist")
        self.assertEqual(result["totalPages"], 4)
        requests = [call.args[0] for call in self.client.opener.open.call_args_list]
        self.assertEqual(parse_qs(urlsplit(requests[0].full_url).query),
                         {"query": ["A&B"], "format": ["nam"], "page": ["2"], "page_size": ["12"],
                          "architecture": ["1"], "gears": ["amp"]})
        self.assertEqual(requests[2].get_header("Authorization"), "Bearer renewed")
        self.queue(denied(401, "expired"), denied(503, "network"))
        with self.assertRaisesRegex(RpcError, "503"):
            self.rpc("tone3000.models", toneId=1)
        self.assertTrue(self.rpc("tone3000.auth.status")["connected"])
        self.queue(denied(401, "expired"), denied(400, "invalid_grant"))
        with self.assertRaisesRegex(RpcError, "expired"):
            self.rpc("tone3000.models", toneId=1)
        self.assertFalse(self.rpc("tone3000.auth.status")["connected"])

    @staticmethod
    def tone(kind="nam"):
        return {"id": 1, "title": "Live pack", "gear": "cab" if kind == "ir" else "amp", "format": kind,
                "user": {"username": "artist"}, "license": "cc-by", "url": "https://www.tone3000.com/tones/live-1"}

    @staticmethod
    def model(number):
        return {"id": number, "tone_id": 1, "name": "Bright", "architecture_version": "2",
                "size": "standard", "model_url": "https://www.tone3000.com/model-file"}

    def test_personal_collections_filter_formats_and_preserve_remote_pagination(self):
        self.connected()
        for scope in ("favorited", "created", "downloaded"):
            self.queue({"data": [self.tone("ir")], "page": 2, "total_pages": 4})
            result = self.rpc("tone3000.search", scope=scope, query="bright", kind="nam", page=2, gear="cab")
            self.assertEqual(result, {"tones": [], "page": 2, "totalPages": 4})
            url = urlsplit(self.client.opener.open.call_args.args[0].full_url)
            self.assertEqual(url.path, "/api/v1/tones/" + scope)
            self.assertEqual(parse_qs(url.query), {"query": ["bright"], "page": ["2"], "page_size": ["12"], "gear": ["cab"]})

    def test_profile_service_failure_still_completes_sign_in(self):
        self.queue(self.grant(), self.tokens("issued"), denied(503, "retry"))
        self.rpc("tone3000.auth.start", clientId="t3k_pub_fixture")
        self.clock.return_value = 6
        self.assertTrue(self.rpc("tone3000.auth.poll")["connected"])
        self.assertTrue(self.rpc("tone3000.auth.status")["connected"])

    def test_two_model_variants_keep_identity_after_collection_change_rename_and_offline_reuse(self):
        self.connected()
        capture = {"version": "0.5.4", "architecture": "Linear",
                   "config": {"receptive_field": 1, "bias": False}, "weights": [1]}
        self.queue({"data": [self.model(5), self.model(6)], "page": 1, "total_pages": 1},
                   self.model(5), self.tone(), capture, self.model(6), self.tone(), capture)
        models = self.rpc("tone3000.models", toneId=1, page=1)["models"]
        self.assertEqual([row["id"] for row in models], [5, 6])
        results = [self.rpc("tone3000.download", toneId=1, modelId=model["id"]) for model in models]
        self.assertEqual([result["newlyInstalled"] for result in results], [True, True])
        files = [result["asset"] for result in results]
        self.assertEqual({item["collectionId"] for item in files}, {"tone3000:1"})
        self.assertNotEqual(files[0]["path"], files[1]["path"])
        for entry in files:
            self.assertEqual(entry["assetSource"], "t3k")
            self.assertEqual(entry["importOrigin"], "api")
            self.assertEqual(entry["tone3000"]["license"], "cc-by")
            self.assertEqual(entry["namRole"], "amps")
            self.assertEqual(json.loads(Path(entry["path"]).read_text()), capture)
        self.assertEqual(len(self.rpc("catalog.ampAssets")["ampNamFiles"]), 2)
        self.rpc("catalog.toneCollection.set", kind="nam", relativePaths=[files[0]["relativePath"]], collectionName="Set A")
        renamed = self.rpc("catalog.ampAsset.rename", path=files[0]["path"], kind="nam", name="Show")["asset"]
        self.rpc("tone3000.auth.logout")
        cached = self.rpc("tone3000.download", toneId=1, modelId=5)
        self.assertFalse(cached["newlyInstalled"])
        offline = cached["asset"]
        self.assertEqual((offline["path"], offline["collectionName"]), (renamed["path"], "Set A"))
        self.assertEqual(offline["tone3000"]["modelId"], 5)

    def test_ir_download_uses_server_format_and_decoded_audio(self):
        self.connected()
        wav = BytesIO()
        with wave.open(wav, "wb") as writer:
            writer.setparams((1, 2, 48000, 0, "NONE", "not compressed"))
            writer.writeframes(b"\xff\x7f" + b"\0\0" * 15)
        model = {**self.model(5), "architecture_version": None}
        self.queue(model, self.tone("ir"), wav.getvalue())
        entry = self.rpc("tone3000.download", modelId=5, toneId=1)["asset"]
        self.assertEqual((entry["kind"], entry["extension"]), ("ir", ".wav"))
        imported = next(row for row in self.rpc("catalog.ampAssets")["irFiles"] if row["path"] == entry["path"])
        self.assertEqual(imported["tone3000"]["toneId"], 1)
        self.assertEqual(self.client.opener.open.call_args.args[0].get_header("Authorization"), "Bearer token")

    def test_bad_payloads_and_manifest_failures_leave_no_partial_model(self):
        self.connected()
        for tone, content in [(self.tone(), b'{"version":{},"architecture":1}'),
                              (self.tone("ir"), b"RIFF\0\0\0\0WAVE")]:
            self.queue(self.model(5), tone, content)
            with self.assertRaisesRegex(RpcError, "invalid"):
                self.rpc("tone3000.download", modelId=5, toneId=1)
        self.queue(self.model(5), self.tone(), {"version": "0.5.4", "architecture": "Linear", "weights": [1], "config": {}})
        with mock.patch("backend.rpc._write_asset_manifest", side_effect=OSError("disk full")):
            with self.assertRaisesRegex(RpcError, "disk full"):
                self.rpc("tone3000.download", modelId=5, toneId=1)
        self.assertFalse(list(self.context.root.rglob("*.downloading")))
        self.assertFalse(list(self.context.root.rglob("*.nam")))
        self.assertFalse(list(self.context.root.rglob("*.wav")))

    def test_model_id_and_token_origin_are_checked(self):
        self.connected()
        self.queue(self.model(5))
        with self.assertRaisesRegex(RpcError, "does not belong"):
            self.rpc("tone3000.download", toneId=2, modelId=5)
        request = Request("https://www.tone3000.com/model")
        request.add_unredirected_header("Authorization", "Bearer token")
        follow = _SecureRedirect().redirect_request(request, None, 302, "", {}, "https://cdn.example/file")
        self.assertIsNone(follow.get_header("Authorization"))
