from contextlib import ExitStack
from io import BytesIO
import json
from pathlib import Path
import struct
import tempfile
import threading
import unittest
from unittest.mock import Mock, patch

from backend.capture import CaptureService, FRAMES, validate_recording
from backend.tone3000 import API, Tone3000Client, ToneError


ALICE_UUID = "9ed6cd18-a939-448b-9ec9-9c508a625407"
BOB_UUID = "c5fa63cb-7ceb-409c-b95c-b3ad4672ca61"


class CaptureJobsTests(unittest.TestCase):
    def setUp(self):
        stack = self.enterContext(ExitStack())
        self.root = Path(stack.enter_context(tempfile.TemporaryDirectory()))
        self.client = Tone3000Client(self.root / "account.json")
        self.login("alice", 1)
        self.sent = []
        self.reply = []
        self.client.opener.open = self.request
        self.started = threading.Event()
        self.finish = threading.Event()
        self.install = Mock(return_value={"asset": {"path": str(self.root / "model.nam")}, "newlyInstalled": True})
        self.service = CaptureService(self.client, self.record, self.install)
        self.addCleanup(self.service.shutdown_service)
        self.addCleanup(self.finish.set)
        self.enterContext(patch.object(CaptureService, "_start_monitor"))
        self.enterContext(patch.object(CaptureService, "_sweep", return_value=self.root / "input.wav"))
        self.enterContext(patch("backend.capture.validate_recording"))

    def login(self, username, account_id=None):
        profile = {"username": username}
        if account_id is not None:
            profile["id"] = account_id
        self.client._save_tokens("t3k_pub_mock", {"access_token": username, "refresh_token": "refresh",
                                "expires_in": 3600}, profile)

    def request(self, request, timeout):
        body = request.data
        if hasattr(body, "read"):
            body = body.read()
        self.sent.append((request.full_url, request.get_method(), dict(request.header_items()), body))
        response = self.reply.pop(0)
        return BytesIO(json.dumps(response).encode())

    def record(self, loops, source, output, cancel, **options):
        options["calibrated"](*options["levels"])
        self.started.set()
        self.finish.wait(2)
        output.write_bytes(b"wet audio")

    def recorded(self):
        state = self.service.start({"name": "My fuzz", "loops": [3, 1]})
        key = state["jobs"][0]["id"]
        self.assertTrue(state["locked"])
        self.assertTrue(self.started.wait(2))
        self.assertEqual(self.service.status()["jobs"][0]["status"], "recording")
        with self.assertRaisesRegex(ToneError, "sweep is already"):
            self.service.start({"name": "Concurrent", "loops": [2]})
        self.finish.set()
        self.service.recorder.join(2)
        self.assertFalse(self.service.locked)
        self.assertEqual(self.service.jobs[key]["status"], "uploading")
        return key

    def test_signed_upload_poll_restart_badge_and_gallery(self):
        # Earlier clients saved only the username for accounts with a UUID.
        self.login("alice")
        self.reply = [{"id": ALICE_UUID, "username": "alice"}]
        key = self.recorded()
        self.assertEqual([request[0] for request in self.sent], [API + "user"])
        self.assertEqual(self.client.capture_account(), ALICE_UUID)
        self.assertEqual(self.service.jobs[key]["account"], ALICE_UUID)
        self.sent.clear()
        self.reply = [
            {"id": 11, "url": "https://www.tone3000.com/tones/fuzz-11"},
            {"upload_id": "up-private", "url": "https://storage.example/signed", "method": "PUT",
             "headers": {"Content-Length": "9"}}, {},
            {"tone_id": 11, "trainings": [{"id": 42, "model_id": 55, "model_name": "My fuzz"}]},
        ]
        self.service._submit(self.service.jobs[key])
        self.assertEqual([req[0] for req in self.sent], [API + "tones", API + "uploads",
                         "https://storage.example/signed", API + "trainings"])
        self.assertEqual(json.loads(self.sent[0][3]), {"title": "My fuzz", "format": "nam",
                         "gear": "pedal", "is_public": False})
        self.assertEqual(json.loads(self.sent[1][3])["size_bytes"], 9)
        self.assertEqual(self.sent[2][1], "PUT")
        self.assertNotIn("Authorization", self.sent[2][2])
        self.assertEqual(self.sent[2][3], b"wet audio")
        self.assertEqual(json.loads(self.sent[3][3]), {"max_epochs": 200, "tone_id": 11, "type": "sweep-v3",
                         "outputs": [{"upload_id": "up-private", "name": "My fuzz"}]})
        self.assertFalse(self.service._audio(key).exists())
        restarted = CaptureService(self.client, self.record, self.install)
        self.assertFalse(restarted.locked)
        self.reply = [{"id": 42, "tone_id": 11, "status": "running", "epochs": 17,
                       "max_epochs": 200, "status_text": "Training: Epoch 17 of 200"},
                      {"id": 42, "tone_id": 11, "status": "succeeded", "model": {
                          "id": 55, "model_url": "https://www.tone3000.com/api/v1/models/55/download"}}]
        restarted._poll(restarted.jobs[key])
        self.assertEqual(restarted.status()["jobs"][0]["epochs"], 17)
        restarted._poll(restarted.jobs[key])
        self.assertEqual(restarted.status()["unread"], 1)
        self.login("bob", BOB_UUID)
        self.assertEqual(restarted.status(), {"jobs": [], "unread": 0, "locked": False})
        with self.assertRaises(ToneError):
            restarted.download({"id": key})
        restarted.seen({"ids": [key]})
        self.login("alice", ALICE_UUID)
        self.assertEqual(restarted.status()["unread"], 1)
        self.assertEqual(restarted.seen({"ids": [key]})["unread"], 0)
        (self.root / "model.nam").touch()
        restarted.download({"id": key})
        self.install.assert_called_once_with({"toneId": 11, "modelId": 55})
        self.assertTrue(restarted.status()["jobs"][0]["downloaded"])

    def test_reconcile_interrupted_training_submit_without_duplicate_post(self):
        key = self.recorded()
        self.service._change(key, toneId=11, uploadId="up-existing", submittedAt=100)
        self.reply = [{"data": [{"id": 9, "model": {"name": "My fuzz"}, "created_at": "2026-01-01T00:00:00Z"}]}]
        self.service._submit(self.service.jobs[key])
        self.assertEqual(len(self.sent), 1)
        self.assertEqual(self.sent[0][1], "GET")
        self.assertEqual(self.service.jobs[key]["trainingId"], 9)
        self.assertFalse(self.service.locked)

    def test_audio_failure_releases_lock_and_never_uploads(self):
        self.service.record = Mock(side_effect=RuntimeError("JACK failed"))
        key = self.service.start({"name": "Failed", "loops": [3]})["jobs"][0]["id"]
        self.service.recorder.join(2)
        self.assertFalse(self.service.locked)
        self.assertEqual(self.service.status()["jobs"][0]["error"], "JACK failed")
        self.assertEqual(self.sent, [])
        self.assertFalse(self.service._audio(key).exists())

    def test_rejects_invalid_chain_and_disconnected_account(self):
        for loops in ([], [True], [1, 1], ["3"], [6], [0]):
            with self.assertRaises(ToneError):
                self.service.start({"name": "Bad loops", "loops": loops})
        self.client.logout()
        with self.assertRaisesRegex(ToneError, "Connect"):
            self.service.start({"name": "No account", "loops": [3]})
        self.assertEqual(self.service.status()["jobs"], [])

    def test_existing_pack_must_be_a_pedal_nam_owned_by_this_account(self):
        self.login("alice", ALICE_UUID)
        pack = {"id": 17, "gear": "pedal", "format": "nam"}
        self.reply = [{**pack, "user_id": BOB_UUID}, {**pack, "user_id": ALICE_UUID.upper()}]
        capture = {"toneId": 17, "name": "Private drive", "loops": [4]}
        with self.assertRaisesRegex(ToneError, "from your TONE3000 account"):
            self.service.start(capture)
        self.assertEqual(self.service.status()["jobs"], [])
        job = self.service.start(capture)["jobs"][0]
        self.finish.set()
        self.service.recorder.join(2)
        self.assertEqual(self.service.jobs[job["id"]]["toneId"], 17)
        self.assertEqual([request[0] for request in self.sent], [API + "tones/17"] * 2)

    def test_numeric_string_profile_can_resume_integer_owned_job(self):
        key = self.recorded()
        self.assertEqual(self.service.jobs[key]["account"], 1)
        self.login("alice", "1")
        restarted = CaptureService(self.client, self.record, self.install)
        self.assertEqual([job["id"] for job in restarted.status()["jobs"]], [key])
        self.reply = [{"id": 9, "tone_id": 17, "status": "running", "epochs": 1}]
        restarted._change(key, status="training", trainingId=9, toneId=17)
        restarted._poll(restarted.jobs[key])
        self.assertEqual(restarted.status()["jobs"][0]["epochs"], 1)

    def test_cancel_discards_audio_after_route_restoration_and_allows_retry(self):
        state = self.service.start({"name": "First", "loops": [1]})
        key = state["jobs"][0]["id"]
        self.assertTrue(self.started.wait(2))
        self.service.cancel({"id": "stale-id"})
        self.assertFalse(self.service.cancel_sweep.is_set())
        pending = self.service.cancel({"id": key})
        self.assertTrue(pending["locked"])
        self.assertTrue(pending["jobs"][0]["cancelling"])
        self.finish.set()
        self.service.recorder.join(2)
        self.assertEqual(self.service.jobs[key]["status"], "cancelled")
        self.assertFalse(self.service._audio(key).exists())
        self.assertFalse(self.service.locked)
        self.assertEqual(self.sent, [])
        self.service.start({"name": "Retry", "loops": [1]})
        self.service.recorder.join(2)
        self.assertEqual(self.service.status()["jobs"][0]["status"], "uploading")

    def test_preview_owns_audio_and_expires_without_a_heartbeat(self):
        finish = threading.Event()
        def audition(loops, source, output, *, cancel, input_channel, levels, telemetry, changed):
            self.assertEqual((loops, input_channel, levels), ([4, 2], 2, (-3, 0)))
            telemetry(0, 0.4)
            self.started.set()
            finish.wait(2)
            self.assertTrue(changed.is_set())
            self.assertEqual(telemetry(0, 0.2), (-6, 2))
            self.assertTrue(cancel.is_set())
        self.service.record = Mock(side_effect=audition)
        args = {"loops": [4, 2], "input": 2, "sendDb": -3}
        key = self.service.preview(args)["id"]
        self.assertTrue(self.started.wait(2))
        with self.assertRaisesRegex(ToneError, "preview"):
            self.service.start({"name": "Too soon", "loops": [2]})
        self.service.end_preview({"id": "stale-id"})
        self.assertEqual(self.service.preview_tick({"id": key, "sendDb": -6, "returnDb": 2}), {"peakDb": -8.0})
        with patch("backend.capture.time.monotonic", return_value=self.service.preview_deadline + 1):
            finish.set()
            self.service.preview_worker.join(2)
        self.assertIsNone(self.service.preview_id)
        self.assertEqual(self.service.preview_error, "")
        self.assertEqual(self.service.status()["jobs"], [])

    def test_inconsistent_retry_reuses_the_same_training(self):
        key = self.recorded()
        self.service._change(key, toneId=11, trainingId=42, status="failed", trainingError="inconsistent")
        self.service.retry({"id": key})
        self.reply = [{"id": 42, "tone_id": 11, "status": "failed", "error": "inconsistent"},
                      {"id": 42, "status": "running"}]
        self.service._poll(self.service.jobs[key])
        self.assertEqual(json.loads(self.sent[-1][3]), {"skip_consistency_check": True})
        self.assertEqual(self.sent[-1][0], API + "trainings/42/retry")
        self.assertFalse(self.service.jobs[key]["retryRequested"])
        with self.assertRaises(ToneError):
            self.service.retry({"id": key})

    def test_remove_is_account_scoped_and_preserves_download(self):
        key = self.recorded()
        with self.assertRaisesRegex(ToneError, "finish"):
            self.service.remove({"id": key})
        model = self.root / "installed.nam"
        model.touch()
        self.service._change(key, status="ready", localPath=str(model), unread=True)
        self.login("bob", BOB_UUID)
        with self.assertRaisesRegex(ToneError, "your account"):
            self.service.remove({"id": key})
        self.login("alice", 1)
        self.assertEqual(self.service.remove({"id": key})["jobs"], [])
        self.service._change(key, localPath=str(model))  # late download completion
        self.assertNotIn(key, self.service.jobs)
        restarted = CaptureService(self.client, self.record, self.install)
        self.assertEqual(restarted.status()["jobs"], [])
        self.assertTrue(model.is_file())
        self.assertEqual(self.sent, [])

    def test_upload_waits_for_model_name_and_resumes_after_restart(self):
        state = self.service.start({"name": "Draft", "loops": [1], "deferTraining": True, "gear": "outboard"})
        key = state["jobs"][0]["id"]
        self.finish.set()
        self.service.recorder.join(2)
        self.reply = [{"upload_id": "take", "url": "https://storage.example/t", "method": "PUT",
                       "headers": {"Content-Length": "9"}}, {}]
        self.service._submit(self.service.jobs[key])
        self.assertEqual([method for _, method, _, _ in self.sent], ["POST", "PUT"])
        resumed = CaptureService(self.client, self.record, self.install)
        self.assertTrue(resumed._audio(key).is_file())
        self.assertEqual(resumed.status()["jobs"][0]["status"], "recorded")
        with self.assertRaisesRegex(ToneError, "epochs"):
            resumed.train({"id": key, "name": "Comp at 4", "maxEpochs": 300})
        resumed.train({"id": key, "name": "Comp at 4", "packName": "Rack", "maxEpochs": 400})
        with self.assertRaisesRegex(ToneError, "no longer waiting"):
            resumed.train({"id": key, "name": "Duplicate", "packName": "Duplicate"})
        self.reply = [{"id": 22}, {"trainings": [{"id": 33}]}]
        resumed._submit(resumed.jobs[key])
        self.assertEqual(json.loads(self.sent[-1][3])["max_epochs"], 400)
        self.assertEqual(json.loads(self.sent[-2][3])["gear"], "outboard")
        self.assertEqual(json.loads(self.sent[-1][3])["outputs"], [{"upload_id": "take", "name": "Comp at 4"}])
        self.assertEqual(resumed.jobs[key]["status"], "training")

    def test_gain_validation_precedes_recording_or_preview(self):
        for gain in ({"sendDb": 1}, {"returnDb": -25}, {"sendDb": True}, {"returnDb": float("nan")}):
            args = {"name": "Gain", "loops": [1], "input": 1, **gain}
            for method in (self.service.start, self.service.preview):
                with self.assertRaisesRegex(ToneError, "gain"):
                    method(args)
        self.assertFalse(self.service.locked)
        self.assertIsNone(self.service.preview_id)

    def test_audio_validation_checks_format_duration_and_last_frame(self):
        path = self.root / "recording.wav"
        data_length = FRAMES * 3
        header = struct.pack("<4sI4s4sIHHIIHH4sI", b"RIFF", data_length + 36, b"WAVE", b"fmt ",
                             16, 1, 1, 48000, 144000, 3, 24, b"data", data_length)
        with path.open("wb") as stream:
            stream.write(header)
            stream.truncate(len(header) + data_length - 1)
        with self.assertRaisesRegex(ToneError, "complete mono"):
            validate_recording(path)
        with path.open("ab") as stream:
            stream.write(b"\0")
        validate_recording(path)
