"""Local sweep ownership and durable TONE3000 Capture API training jobs."""

from __future__ import annotations

from datetime import datetime
import json
import math
import os
from pathlib import Path
import shutil
import tempfile
import threading
import time
import uuid
import wave

from models.objects.base.lib.modulation_bank import phase_restriction, valid_modulation_bank
from .tone3000 import ApiFailure, ORIGIN, ToneError, _https, account_id, positive_int


SWEEP_URL = ORIGIN + "/T3K-sweep-v3.wav"
FRAMES = 190 * 48000
# Worker profile index and minimum free working space in MiB. Keep the four
# upstream indices and Denser stable for saved jobs and older clients.
MODULATION_PROFILES = {
    "quick": (0, 96), "detail": (1, 160), "dense": (2, 256),
    "denser": (4, 448), "long": (3, 768),
    "fast": (5, 128), "extended": (6, 256),
}
FIT_MODES = ("standard", "enhanced", "refined")
PUBLIC_FIELDS = ("kind", "profile", "fitMode", "fitResult", "hz", "noiseDb", "guitarDb", "delay", "id", "name", "loops", "createdAt", "status", "unread", "error",
                 "statusText", "epochs", "maxEpochs", "esrs", "toneUrl", "gear", "needsDetails", "packName", "toneId", "trainingError", "sendDb", "returnDb")
TRAINING_ERRORS = {
    "clipped": "The return clipped. Lower the pedal output level and record again.",
    "inconsistent": "The sweep repeats differed. Check for noise or modulation and keep the controls still.",
    "mismatch": "TONE3000 could not align the return with its sweep. Check the pedal chain.",
    "length": "TONE3000 rejected the recording length.",
    "audio": "TONE3000 could not decode the recorded audio.",
}


def validate_recording(path):
    try:
        with wave.open(str(path), "rb") as wav:
            frames = wav.getnframes()
            if (wav.getnchannels(), wav.getframerate(), wav.getsampwidth()) == (1, 48000, 3):
                if FRAMES <= frames <= FRAMES + 48000:
                    wav.setpos(frames - 1)
                    if len(wav.readframes(1)) == 3:
                        return
    except (EOFError, wave.Error):
        pass
    raise ToneError("The sweep must be a complete mono, 48 kHz, 24-bit PCM WAV lasting 190 seconds.")


class CaptureStopped(Exception):
    """The user or backend stopped the local audio transport."""


def capture_levels(params):
    values = (params.get("sendDb", 0), params.get("returnDb", 0))
    for value, maximum in zip(values, (0, 36)):
        if type(value) not in (float, int) or not -24 <= value <= maximum:
            raise ToneError("Choose a valid capture gain.")
    return values


def peak_db(level):
    return round(20 * math.log10(level), 1) if level > 0 else -96



class CaptureService:
    def __init__(self, client, record, install, *, library=None):
        self.client = client
        self.library = library or client.state_file.parent / "LTVIR"
        self.record = record
        self.install = install
        # Upload handles and pending audio are private to the backend, outside
        # the generic Houston object RPC's browsable data root.
        self.directory = client.state_file.parent / "captures"
        self.state_file = self.directory / "jobs.json"
        self.lock = threading.RLock()
        self.wake = threading.Event()
        self.stopping = threading.Event()
        self.active_sweep = None
        self.cancel_sweep = threading.Event()
        self.telemetry = {}
        self.preview_id = None
        self.preview_stop = threading.Event()
        self.preview_worker = None
        self.preview_changed = threading.Event()
        self.compare_target = None
        self.compare_applied = None
        self.preview_error = ""
        self.recorder = None
        self.monitor = None
        self.due = {}
        try:
            self.jobs = json.loads(self.state_file.read_bytes())
        except FileNotFoundError:
            self.jobs = {}
        self._restore_library()
        for key, job in self.jobs.items():
            if job["status"] in ("preparing", "recording"):
                self._change(key, status="failed", error="Houston restarted during capture. Record it again.")
            if job["status"] not in ("uploading", "recorded"):
                self._audio(key).unlink(missing_ok=True)
        self._start_monitor()

    def _change(self, key, **changes):
        with self.lock:
            # An in-flight download may finish after its gallery entry was removed.
            if key not in self.jobs and changes.get("id") != key:
                return
            row = {**self.jobs.get(key, {}), **changes}
            if row == self.jobs.get(key):
                return
            jobs = {**self.jobs, key: row}
            self._save_jobs(jobs)

    def _save_jobs(self, jobs):
        self.directory.mkdir(parents=True, exist_ok=True, mode=0o700)
        fd, name = tempfile.mkstemp(dir=self.directory)
        try:
            with os.fdopen(fd, "w") as output:
                json.dump(jobs, output)
                output.flush()
                os.fsync(output.fileno())
            os.replace(name, self.state_file)
        finally:
            Path(name).unlink(missing_ok=True)
        self.jobs = jobs

    def _bank(self, key):
        return self.library / (uuid.UUID(hex=key).hex + ".vir")

    def _restore_library(self):
        # Archives include the data root, while account and upload state live
        # elsewhere. Derive every location from the restored directory name.
        for bank in sorted(self.library.glob("*.vir")):
            key = bank.stem
            previous = self.jobs.get(key, {})
            if previous and previous.get("kind") != "ltvir":
                continue
            label = bank / "capture.json"
            try:
                if (uuid.UUID(hex=key).hex != key or not valid_modulation_bank(bank)
                        or label.stat().st_size > 16384):
                    continue
                data = json.loads(label.read_bytes())
                name, loops = data["name"], data["loops"]
                if (data["kind"] != "ltvir" or data["id"] != key or data["status"] != "ready"
                        or not isinstance(name, str) or not 1 <= len(name.strip()) <= 64
                        or not isinstance(loops, list) or not 1 <= len(loops) <= 5
                        or any(type(x) is not int or not 1 <= x <= 5 for x in loops)
                        or len(set(loops)) != len(loops) or type(data["createdAt"]) is not int
                        or data.get("fitMode", "standard") not in FIT_MODES
                        or data["profile"] not in (*MODULATION_PROFILES, "1k", "2k", "4k")
                        or any(type(data[k]) not in (int, float) or not math.isfinite(data[k])
                               for k in ("hz", "guitarDb", "noiseDb", "delay")) or data["hz"] <= 0):
                    continue
                send, gain = capture_levels(data)
                self.jobs[key] = dict(kind="ltvir", id=key, status="ready", name=name, loops=loops,
                                      localPath=str(bank), account=None, gear="pedal", needsDetails=False,
                                      createdAt=data["createdAt"], profile=data["profile"], hz=data["hz"],
                                      fitMode=data.get("fitMode", "standard"), fitResult=data.get("fitResult"),
                                      sendDb=send, returnDb=gain, delay=data["delay"],
                                      noiseDb=data["noiseDb"], guitarDb=data["guitarDb"],
                                      unread=previous.get("unread", False))
            except (OSError, KeyError, TypeError, ValueError, OverflowError, RecursionError, ToneError):
                continue

    def _available(self, job):
        if job.get("kind") == "ltvir":
            return valid_modulation_bank(self._bank(job["id"]))
        return bool(job.get("localPath") and Path(job["localPath"]).is_file())

    def rename(self, params):
        key, name = params.get("id"), params.get("name")
        with self.lock:
            job = self.jobs.get(key) if isinstance(key, str) else None
            if not job or job.get("kind") != "ltvir" or job["status"] != "ready":
                raise ToneError("Choose a completed modulation capture.")
            if not isinstance(name, str) or not 1 <= len(name.strip()) <= 64:
                raise ToneError("Enter a capture name between 1 and 64 characters.")
            if not self._available(job):
                raise ToneError("Restore the missing bank before renaming it.")
            self._write_bank_label(self._bank(key), dict(job, name=name.strip()))
            self._change(key, name=name.strip())
        return self.status()

    @staticmethod
    def _write_bank_label(bank, row):
        temp = bank / ".capture.tmp"
        temp.write_text(json.dumps({field: row[field] for field in PUBLIC_FIELDS if field in row}))
        temp.replace(bank / "capture.json")

    def remove(self, params):
        key = params.get("id")
        account = self.client.capture_account()
        with self.lock:
            job = self.jobs.get(key) if isinstance(key, str) else None
            if not job or (job.get("kind") != "ltvir" and (not account or job["account"] != account)):
                raise ToneError("Choose a capture from your account.")
            if job["status"] not in ("recorded", "failed", "cancelled", "ready") or key == self.active_sweep:
                raise ToneError("Wait for this capture to finish before removing it.")
            if job.get("kind") == "ltvir" and self._bank(key).is_dir():
                if self.preview_id:
                    raise ToneError("Stop the comparison before removing a capture.")
                shutil.rmtree(self._bank(key))
            self._save_jobs({job_id: row for job_id, row in self.jobs.items() if job_id != key})
            self.due.pop(key, None)
            self._audio(key).unlink(missing_ok=True)
        return self.status()

    def _audio(self, key):
        return self.directory / (key + ".wav")

    @property
    def locked(self):
        with self.lock:
            return self.active_sweep is not None

    def status(self, params=None):
        account = self.client.capture_account()
        with self.lock:
            jobs = []
            for job in reversed(list(self.jobs.values())):
                if job.get("kind") == "ltvir" or job["account"] == account:
                    row = {key: job[key] for key in PUBLIC_FIELDS if key in job}
                    if job["id"] == self.active_sweep:
                        row.update(self.telemetry, cancelling=self.cancel_sweep.is_set())
                    if job.get("localPath"):
                        row["downloaded"] = self._available(job)
                        if job.get("kind") == "ltvir":
                            bank = self._bank(job["id"])
                            row["bankPath"] = str(bank)
                            if row["downloaded"]:
                                try:
                                    row["linkRestriction"] = phase_restriction(bank)
                                except (OSError, ValueError, TypeError):
                                    row["downloaded"] = False
                    jobs.append(row)
            return {"jobs": jobs, "unread": sum(row["unread"] for row in jobs), "locked": self.locked}

    def cancel(self, params):
        with self.lock:
            if (self.active_sweep and self.active_sweep == params.get("id")
                    and self.jobs[self.active_sweep]["status"] in ("preparing", "recording")):
                self.cancel_sweep.set()
        return self.status()

    def preview(self, params):
        model_path = None
        compare = params.get("compare")
        clips = params.get("clips") is True
        loops = params.get("loops")
        if compare is not None:
            key = params.get("id")
            account = self.client.capture_account()
            with self.lock:
                job = self.jobs.get(key) if isinstance(key, str) else None
                if not job or (job.get("kind") != "ltvir" and job["account"] != account) or job["status"] != "ready" or compare not in ("gear", "model"):
                    raise ToneError("Choose a finished capture from your account to compare.")
                loops = job["loops"]
                model_path = job.get("localPath")
                if job.get("kind") == "ltvir":
                    model_path = str(self._bank(key))
                    if not self._available(job):
                        raise ToneError("This modulation bank is missing. Restore it or capture again.")
                if not self._available(job):
                    raise ToneError("Download the NAM model before comparing it.")
                if clips and job.get("kind") != "ltvir":
                    raise ToneError("Choose a modulation capture to compare recorded audio.")
                gear_levels = capture_levels(job)
        channel = params.get("input")
        if (type(channel) is not int or channel not in (1, 2) or not isinstance(loops, list)
                or not loops or any(type(x) is not int or not 1 <= x <= 5 for x in loops)
                or len(set(loops)) != len(loops)):
            raise ToneError("Choose a guitar input and pedal chain.")
        levels = capture_levels(params)
        with self.lock:
            if self.active_sweep or self.preview_id or self.stopping.is_set():
                raise ToneError("Capture audio is already in use.")
            key = uuid.uuid4().hex
            self.preview_id = key
            self.preview_stop.clear()
            self.preview_deadline = time.monotonic() + 10
            self.preview_levels = levels
            self.compare_target = (compare, 0 if model_path.endswith(".vir") else -6) if compare else None
            self.compare_applied = None
            self.preview_changed.clear()

            def comparison(applied):
                with self.lock:
                    if time.monotonic() >= self.preview_deadline:
                        self.preview_stop.set()
                    self.compare_applied = applied
                    self.preview_changed.clear()
                    return self.compare_target

            self.preview_meter = None
            self.preview_error = ""
            def meter(frames, peak):
                with self.lock:
                    if time.monotonic() >= self.preview_deadline:
                        self.preview_stop.set()
                    if peak is not None:
                        self.preview_meter = peak_db(peak)
                    if not compare:
                        self.preview_changed.clear()
                    return self.preview_levels

            def audition():
                try:
                    options = {"model_path": model_path, "comparison": comparison,
                               "changed": self.preview_changed} if model_path else {"changed": self.preview_changed}
                    if clips and model_path:
                        options["clips"] = True
                    self.record(loops, None, None, cancel=self.preview_stop, input_channel=channel,
                                levels=gear_levels if model_path else levels, telemetry=meter, **options)
                except Exception as exc:
                    self.preview_error = str(exc)
                finally:
                    with self.lock:
                        self.preview_id = None
            self.preview_worker = threading.Thread(target=audition, daemon=True, name="houston-capture-preview")
            try:
                self.preview_worker.start()
            except RuntimeError as exc:
                self.preview_id = None
                self.preview_worker = None
                raise ToneError("Could not start guitar preview.") from exc
            return {"id": key}

    def preview_tick(self, params):
        with self.lock:
            if not self.preview_id or self.preview_id != params.get("id"):
                raise ToneError(self.preview_error or "Guitar preview ended.")
            self.preview_deadline = time.monotonic() + 10
            if self.compare_target:
                side = params.get("compare", self.compare_target[0])
                trim = params.get("modelTrim", self.compare_target[1])
                if side not in ("model", "gear") or type(trim) not in (int, float) or not -24 <= trim <= 12:
                    raise ToneError("Choose a comparison source and valid model trim.")
                if (side, trim) != self.compare_target:
                    self.compare_target = side, trim
                    self.preview_changed.set()
                return {"peakDb": self.preview_meter, "source": self.compare_applied and self.compare_applied[0]}
            levels = capture_levels(params)
            if self.preview_levels != levels:
                self.preview_levels = levels
                self.preview_changed.set()
            return {"peakDb": self.preview_meter}

    def end_preview(self, params):
        with self.lock:
            if self.preview_id != params.get("id") or not self.preview_id:
                return {}
            self.preview_stop.set()
            self.preview_changed.set()
            worker = self.preview_worker
        worker.join()
        if self.preview_error:
            raise ToneError(self.preview_error)
        return {}

    def start(self, params):
        name = params.get("name")
        if not isinstance(name, str) or not 1 <= len(name.strip()) <= 64:
            raise ToneError("Enter a capture name between 1 and 64 characters.")
        name = name.strip()
        loops = params.get("loops")
        if (not isinstance(loops, list) or not 1 <= len(loops) <= 5
                or any(type(loop) is not int or loop not in range(1, 6) for loop in loops)
                or len(set(loops)) != len(loops)):
            raise ToneError("Choose one to five different pedal loops from L1 to L5.")
        levels = capture_levels(params)
        kind = params.get("kind", "nam")
        local = kind == "ltvir"
        profile = params.get("profile", "detail")
        mode = params.get("fitMode", "standard")
        if local and mode not in FIT_MODES:
            raise ToneError("Choose Standard, Enhanced or Refined.")
        if local and mode != "standard" and profile not in ("fast", "detail", "extended"):
            raise ToneError("Choose Fast, Detail or Extended for a paired capture.")
        if local and (not isinstance(profile, str) or profile not in MODULATION_PROFILES):
            raise ToneError("Choose a supported modulation capture profile.")
        if kind not in ("nam", "ltvir"):
            raise ToneError("Choose a supported capture type.")
        account = None if local else self.client.capture_account(resolve=True)
        if not local and not account:
            raise ToneError("Connect your TONE3000 account in Houston Settings.")
        gear = params.get("gear", "pedal")
        if gear not in ("amp-cab", "amp", "cab", "pedal", "outboard", "experimental"):
            raise ToneError("Choose a supported gear type.")
        deferred = not local and params.get("deferTraining") is True
        tone_id, pack, tone_url = (None, "", "") if local or deferred else self._pack(params, name, account, gear)
        with self.lock:
            if self.preview_id:
                raise ToneError("Stop guitar preview before recording.")
            if self.locked or self.stopping.is_set():
                raise ToneError("A sweep is already in progress or Houston is shutting down.")
            self.cancel_sweep.clear()
            self.telemetry = {}
            key = uuid.uuid4().hex
            self._change(key, id=key, account=account, **({"kind": kind, "profile": profile, "fitMode": mode} if local else {}), name=name, loops=list(loops), status="preparing",
                         createdAt=int(time.time()), unread=False, toneId=tone_id, packName=pack.strip(),
                         toneUrl=tone_url, needsDetails=deferred, gear=gear, sendDb=levels[0], returnDb=levels[1])
            self.recorder = threading.Thread(target=self._record, args=(key, levels), daemon=True,
                                             name="houston-capture-sweep")
            self.active_sweep = key
            try:
                self.recorder.start()
            except RuntimeError:
                self.active_sweep = None
                self._change(key, status="failed", error="Houston could not start the recording worker.")
                raise ToneError("Houston could not start the recording worker.") from None
            return self.status()

    def _pack(self, params, name, account, gear):
        tone_id = params.get("toneId")
        pack = params.get("packName", name)
        if not isinstance(pack, str) or not 1 <= len(pack.strip()) <= 200:
            raise ToneError("Enter a tone pack name between 1 and 200 characters.")
        if tone_id is not None:
            tone_id = positive_int(tone_id, "tone ID")
            if "packName" in params:
                raise ToneError("Choose an existing tone pack or name a new one.")
        tone_url = ""
        if tone_id is not None:
            pack_info = self.client.capture_request(account, f"tones/{tone_id}")
            if (pack_info.get("id") != tone_id or account_id(pack_info.get("user_id")) != account
                    or pack_info.get("format") != "nam" or pack_info.get("gear") != gear):
                raise ToneError("Choose a matching NAM pack from your TONE3000 account.")
            pack = pack_info.get("title") or pack
            tone_url = _https(pack_info.get("url"), official=True)
        return tone_id, pack.strip(), tone_url

    def train(self, params):
        key = params.get("id")
        account = self.client.capture_account()
        name = params.get("name")
        if not isinstance(name, str) or not 1 <= len(name.strip()) <= 64:
            raise ToneError("Enter a model name between 1 and 64 characters.")
        with self.lock:
            job = self.jobs.get(key) if isinstance(key, str) else None
            if not job or not account or job["account"] != account:
                raise ToneError("Choose a recording from your account.")
            if not job.get("needsDetails") or job["status"] not in ("recorded", "uploading"):
                raise ToneError("This recording is no longer waiting for a tone pack.")
        epochs = params.get("maxEpochs", 200)
        if type(epochs) is not int or epochs not in (200, 400):
            raise ToneError("Choose 200 or 400 training epochs.")
        tone_id, pack, url = self._pack(params, name.strip(), account, job["gear"])
        with self.lock:
            if not self.jobs[key].get("needsDetails") or self.jobs[key]["status"] not in ("recorded", "uploading"):
                raise ToneError("This recording is no longer waiting for a tone pack.")
            self._change(key, name=name.strip(), toneId=tone_id, packName=pack, toneUrl=url,
                         maxEpochs=epochs, needsDetails=False, status="uploading", statusText="")
            self.due.pop(key, None)
            self._start_monitor()
        return self.status()

    def _sweep(self):
        path = self.directory / "T3K-sweep-v3.wav"
        if path.exists():
            try:
                validate_recording(path)
                return path
            except ToneError:
                pass
        part = path.with_suffix(".part")
        try:
            with self.client._open(SWEEP_URL) as source, part.open("wb") as target:
                while block := source.read(128 * 1024):
                    if self.cancel_sweep.is_set():
                        raise CaptureStopped("Capture stopped.")
                    if target.tell() + len(block) > 64 * 1024 * 1024:
                        raise ToneError("TONE3000 returned an oversized sweep.")
                    target.write(block)
            validate_recording(part)
            os.replace(part, path)
        finally:
            part.unlink(missing_ok=True)
        return path

    def _record(self, key, levels):
        path = self._audio(key)
        try:
            job = self.jobs[key]
            if job.get("kind") == "ltvir":
                def modulation_progress(**fields):
                    with self.lock:
                        if "stage" in fields:
                            self.telemetry = {k: self.telemetry[k] for k in ("sendDb", "returnDb") if k in self.telemetry}
                        if "peak" in fields:
                            fields["peakDb"] = peak_db(fields.pop("peak"))
                        self.telemetry.update(fields)
                bank = self._bank(key)
                self.library.mkdir(parents=True, exist_ok=True)
                with tempfile.TemporaryDirectory(dir=self.library, prefix=".install-") as tmp:
                    staged = Path(tmp) / bank.name
                    result = self.record(job["loops"], None, staged, profile=job["profile"], fit_mode=job["fitMode"], levels=levels,
                                         cancel=self.cancel_sweep, progress=modulation_progress)
                    if not valid_modulation_bank(staged):
                        raise ToneError("The modulation capture is incomplete. Please record again.")
                    with self.lock:
                        if self.cancel_sweep.is_set():
                            raise CaptureStopped("Capture cancelled.")
                        ready = dict(status="ready", unread=True, localPath=str(bank), **result)
                        self._write_bank_label(staged, {**job, **ready})
                        staged.rename(bank)
                        self._change(key, **ready)
                return
            sweep = self._sweep()
            if self.cancel_sweep.is_set():
                raise CaptureStopped("Capture stopped.")
            def calibrated(send, gain):
                self._change(key, status="recording", sendDb=send, returnDb=gain)

            def progress(frames, peak):
                with self.lock:
                    self.telemetry = {"elapsed": min(190, frames / 48000), "peakDb": peak_db(peak)}
            self.record(self.jobs[key]["loops"], sweep, path, cancel=self.cancel_sweep, levels=levels, telemetry=progress, calibrated=calibrated)
            validate_recording(path)
            with self.lock:
                if self.cancel_sweep.is_set():
                    raise CaptureStopped("Capture cancelled.")
                self._change(key, status="uploading")
            self._start_monitor()
        except Exception as exc:
            path.unlink(missing_ok=True)
            failure = {"status": "failed", "error": str(exc) or "The recording failed."}
            if isinstance(exc, CaptureStopped) and not self.stopping.is_set():
                failure = {"status": "cancelled"}
            try:
                self._change(key, **failure)
            except OSError:
                # Even a full disk must release the audio lock and show the failure.
                with self.lock:
                    self.jobs[key] = {**self.jobs[key], **failure}
        finally:
            with self.lock:
                self.active_sweep = None

    def _start_monitor(self):
        with self.lock:
            if self.stopping.is_set():
                return
            if not any(row["status"] in ("uploading", "training") for row in self.jobs.values()):
                return
            if self.monitor is None or not self.monitor.is_alive():
                self.monitor = threading.Thread(target=self._monitor, daemon=True, name="houston-capture-cloud")
                self.monitor.start()
            self.wake.set()

    def _monitor(self):
        while not self.stopping.is_set():
            self.wake.clear()
            account = self.client.capture_account()
            with self.lock:
                pending = [row for row in self.jobs.values() if row["status"] in ("uploading", "training")]
                if not pending:
                    self.monitor = None
                    return
            for job in pending:
                if self.stopping.is_set():
                    return
                key = job["id"]
                if job["account"] != account or self.due.get(key, 0) > time.monotonic():
                    continue
                try:
                    if job["status"] == "uploading":
                        self._submit(job)
                    else:
                        self._poll(job)
                except ApiFailure as exc:
                    if exc.status == 429 or exc.status >= 500 or exc.status == 401:
                        self._change(key, statusText=str(exc))
                    else:
                        message = ("TONE3000 denied this capture. Check partner access and tone pack ownership."
                                   if exc.status == 403 else str(exc.reason or exc))
                        self._fail(key, message)
                except ToneError as exc:
                    self._change(key, statusText=str(exc))
                except Exception as exc:
                    self._fail(key, str(exc) or "Capture processing failed.")
                self.due[key] = time.monotonic() + 30
            self.wake.wait(5)

    def _fail(self, key, message):
        self._change(key, status="failed", error=message)
        self._audio(key).unlink(missing_ok=True)

    def _find_recent(self, account, resource, query, since, matches):
        page = 1
        found = []
        while True:
            rows = self.client.capture_request(account, resource, query={**query, "page_size": 25, "page": page})
            for row in rows["data"]:
                if matches(row):
                    created = datetime.fromisoformat(row["created_at"].replace("Z", "+00:00")).timestamp()
                    if created >= since - 2:
                        found.append(row)
            if page >= rows.get("total_pages", 1):
                return found
            page += 1

    def _upload(self, job):
        key, account = job["id"], job["account"]
        upload_id = job.get("uploadId")
        if not upload_id or time.time() - job.get("uploadedAt", time.time()) >= 86400:
            path = self._audio(key)
            size = path.stat().st_size
            handle = self.client.capture_request(account, "uploads", document={
                "kind": "audio", "filename": "capture.wav", "size_bytes": size,
            })
            url = _https(handle.get("url"))
            headers = handle.get("headers")
            upload_id = handle.get("upload_id")
            if (not url or handle.get("method") != "PUT" or not isinstance(upload_id, str)
                    or not upload_id or not isinstance(headers, dict)
                    or str(headers.get("Content-Length")) != str(size)):
                raise ValueError("TONE3000 returned an invalid audio upload handle.")
            with path.open("rb") as stream:
                # Signed object storage gets only its own headers, never the user's bearer.
                with self.client._open(url, body=stream, method="PUT", headers=headers, timeout=120):
                    pass
            self._change(key, uploadId=upload_id, uploadedAt=time.time())
        return upload_id

    def _submit(self, job):
        key, account = job["id"], job["account"]
        if job.get("needsDetails"):
            self._upload(job)
            with self.lock:
                if self.jobs[key].get("needsDetails"):
                    self._change(key, status="recorded", statusText="")
                    return
                job = self.jobs[key]
        gear = job.get("gear", "pedal")
        tone_id = job.get("toneId")
        if not tone_id:
            tone = None
            if job.get("creatingAt"):
                # The response may have been lost after the pack was created.
                matches = self._find_recent(account, "tones/created", {"gear": gear, "query": job["packName"]},
                                            job["creatingAt"], lambda row: row.get("title") == job["packName"]
                                            and row.get("format") == "nam")
                if len(matches) > 1:
                    self._fail(key, "Multiple new packs have this name. Choose an existing pack and record again.")
                    return
                tone = next(iter(matches), None)
            if tone is None:
                self._change(key, creatingAt=time.time())
                tone = self.client.capture_request(account, "tones", document={
                    "title": job["packName"], "gear": gear, "format": "nam", "is_public": False,
                })
            tone_id = positive_int(tone.get("id"), "tone ID")
            self._change(key, toneId=tone_id, toneUrl=_https(tone.get("url"), official=True))
        upload_id = self._upload(job)
        if job.get("submittedAt"):
            # POST may have reached the GPU queue even when the response was
            # lost. Reconcile by name in this pack before spending a handle again.
            matches = self._find_recent(account, "trainings", {"tone_id": tone_id}, job["submittedAt"],
                                        lambda row: (row.get("model") or {}).get("name") == job["name"])
            if matches:
                if len(matches) != 1:
                    self._fail(key, "Multiple matching trainings were found. Check the tone pack on TONE3000.")
                    return
                self._training_started(key, matches[0]["id"])
                return
        else:
            self._change(key, submittedAt=time.time())
        try:
            result = self.client.capture_request(account, "trainings", document={
                "max_epochs": job.get("maxEpochs", 200), "tone_id": tone_id, "outputs": [{"upload_id": upload_id, "name": job["name"]}], "type": "sweep-v3",
            })
        except ApiFailure as exc:
            if exc.status in (404, 409) and not job.get("reminted"):
                self._change(key, uploadId=None, reminted=True)
                return
            raise
        self._training_started(key, result["trainings"][0]["id"])

    def _training_started(self, key, training_id):
        self._change(key, status="training", trainingId=positive_int(training_id, "training ID"),
                     statusText="Queued on TONE3000", uploadId=None)
        self._audio(key).unlink(missing_ok=True)

    def retry(self, params):
        key = params.get("id")
        account = self.client.capture_account()
        with self.lock:
            job = self.jobs.get(key) if isinstance(key, str) else None
            if (not account or not job or job["account"] != account or job["status"] != "failed"
                    or job.get("trainingError") != "inconsistent" or not job.get("trainingId")):
                raise ToneError("Choose a training that failed its consistency check.")
            self._change(key, status="training", retryRequested=True, trainingError=None, error="",
                         statusText="Requesting training retry", epochs=0, esrs=[])
            self.due.pop(key, None)
            self._start_monitor()
        return self.status()

    def _poll(self, job):
        row = self.client.capture_request(job["account"], f"trainings/{job['trainingId']}")
        if row.get("id") != job["trainingId"] or row.get("tone_id") != job["toneId"]:
            raise ValueError("TONE3000 returned another capture's training.")
        key = job["id"]
        state = row.get("status")
        if job.get("retryRequested"):
            if state == "failed" and row.get("error") == "inconsistent":
                result = self.client.capture_request(job["account"], f"trainings/{job['trainingId']}/retry",
                                                     document={"skip_consistency_check": True})
                if result.get("id") != job["trainingId"] or result.get("status") != "running":
                    raise ToneError("Waiting for TONE3000 to confirm the retry.")
                self._change(key, retryRequested=False, statusText="Queued on TONE3000")
                return
            self._change(key, retryRequested=False)
        if state == "failed":
            self._change(key, trainingError=row.get("error"))
            self._fail(key, TRAINING_ERRORS.get(row.get("error"), row.get("status_text") or "Training failed."))
        elif state == "running":
            self._change(key, statusText=row.get("status_text") or "Training", epochs=row.get("epochs", 0),
                         maxEpochs=row.get("max_epochs", 200), esrs=row.get("esrs") or [])
        elif state == "succeeded":
            model = row["model"]
            if not _https(model.get("model_url")):
                raise ToneError("Waiting for TONE3000 to make the trained model available.")
            self._change(key, status="ready", unread=True, modelId=positive_int(model.get("id"), "model ID"),
                         statusText=row.get("status_text") or "Training finished", esrs=row.get("esrs") or [])
        else:
            raise ValueError("TONE3000 returned an unknown training status.")

    def seen(self, params):
        ids = params.get("ids")
        if not isinstance(ids, list) or not all(isinstance(key, str) for key in ids):
            raise ToneError("Select captures to mark as seen.")
        account = self.client.capture_account()
        with self.lock:
            for key in ids:
                job = self.jobs.get(key)
                if job and (job.get("kind") == "ltvir" or job["account"] == account) and job["unread"]:
                    self._change(key, unread=False)
            return self.status()

    def download(self, params):
        key = params.get("id")
        with self.lock:
            job = self.jobs.get(key) if isinstance(key, str) else None
            if not job or job.get("kind") == "ltvir" or job["account"] != self.client.capture_account() or job["status"] != "ready":
                raise ToneError("Choose a completed capture from your gallery.")
        result = self.install({"toneId": job["toneId"], "modelId": job["modelId"]})
        self._change(key, localPath=result["asset"]["path"], unread=False)
        return result

    def shutdown_service(self):
        self.stopping.set()
        self.wake.set()
        self.cancel_sweep.set()
        self.preview_stop.set()
        for thread in (self.recorder, self.monitor, self.preview_worker):
            if thread:
                thread.join()
