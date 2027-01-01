"""Build private support archives for local export or explicit delivery."""
from datetime import datetime, timezone
import json
import logging
import os
from pathlib import Path
import stat
import re
import time
import threading
from uuid import uuid4
from zipfile import ZipFile, ZIP_DEFLATED

from . import support_upload
from .firmware_route_state import ROUTE_STATE_FILENAME

# Playback data only. Never traverse the whole device, browser profiles, auth
# caches, recordings, downloads, logs, or arbitrary folders on the transfer drive.
_FOLDERS = {"presets", "songs", "setlists", "banks", "pedalboards", "real-pedals", "objects", "midi", "NAM", "IR"}
_OBJECTS = {"virtualpedal", "virtualamp", "virtualconfig", "realconfig", "footswitch",
            "midi", "midi-utilities", "loops", "iov", "mixer", "firmware"}
_STATES = {"pedalboard-state.json", "board-library.json", "jam-state.json", "app-theme.json",
           "session-snapshot.json", "navigation-state.json", "midi-in-state.json", ROUTE_STATE_FILENAME}


def _include(path):
    top = path.parts[0]
    if len(path.parts) < 2:
        return False
    if top == "midi":
        return path.as_posix() == "midi/map.md"
    if top == "objects":
        return (path.suffix == ".json" and
                (path.parts[1] in _OBJECTS or len(path.parts) == 2 and path.name in _STATES))
    if top == "NAM":
        return path.name == "manifest.json" or path.suffix.lower() == ".nam"
    if top == "IR":
        return path.name == "manifest.json" or path.suffix.lower() in {".wav", ".wave", ".aif", ".aiff", ".flac"}
    return top in _FOLDERS and path.suffix == ".json"


def _library(root, cancelled):
    def fail(error):
        raise error

    for parent, dirs, files, fd in os.fwalk(root, onerror=fail, follow_symlinks=False):
        folder = Path(parent).relative_to(root)
        dirs[:] = [d for d in dirs if not d.startswith(".") and (folder.parts or d in _FOLDERS)]
        for name in files:
            if cancelled.is_set():
                raise InterruptedError()
            path = folder / name
            if name.startswith(".") or not _include(path):
                continue
            if "\\" in str(path):
                raise ValueError("Invalid library path")
            info = os.stat(name, dir_fd=fd, follow_symlinks=False)
            if stat.S_ISREG(info.st_mode):
                yield path, fd, (info.st_ino, info.st_size, info.st_mtime_ns)


def _write_library(out, root, cancelled, storage):
    # The inner ZIP can be extracted and opened independently by Launchpad.
    manifest = {}
    check_after = 0
    with ZipFile(out, "w", compression=ZIP_DEFLATED, compresslevel=1) as archive:
        archive.writestr("houston/", b"")
        archive.writestr("houston/data/", b"")
        for path, fd, signature in _library(root, cancelled):
            if len(manifest) >= 99998:
                raise ValueError("Too many library files")
            manifest[path] = signature
            handle = os.open(path.name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=fd)
            with os.fdopen(handle, "rb") as source:
                info = os.fstat(handle)
                if not stat.S_ISREG(info.st_mode) or info.st_ino != signature[0]:
                    raise ValueError("Library changed")
                with archive.open(f"houston/data/{path}", "w", force_zip64=True) as target:
                    while chunk := source.read(256 * 1024):
                        if cancelled.is_set():
                            raise InterruptedError()
                        if check_after <= 0:
                            space = os.fstatvfs(storage.fileno())
                            if space.f_bavail * space.f_frsize < 64 * 1024 * 1024:
                                raise OSError("Insufficient support file space")
                            check_after = 4 * 1024 * 1024
                        target.write(chunk)
                        check_after -= len(chunk)
    if manifest != {path: sig for path, _, sig in _library(root, cancelled)}:
        raise ValueError("Library changed")


def _metadata():
    result = {}
    for filename, keys in (("/usr/share/artemis/release-notes.json", ("version", "build_id")),
                           ("/etc/artemis/build-commits.json", ("commits",))):
        try:
            source = json.loads(Path(filename).read_bytes())
            result.update({k: source[k] for k in keys if k in source})
        except (OSError, ValueError):
            continue
    return result


class SupportExport:
    def __init__(self, context):
        self.context = context
        self._lock = threading.Lock()
        self._stop = threading.Event()
        self._worker = None
        self._status = {"state": "idle"}

        self._private = Path(os.getenv("ARTEMIS_STATE_DIR") or context.root.parent / "state") / "support"
        self._retry_at = 0
        self._retained = None
        self._last_id = None
        try:
            for path in self._private.glob("*.zip"):
                if re.fullmatch(r"[a-f0-9]{32}-(library|diagnostics)", path.stem) and not path.is_symlink():
                    self._retained = path
            receipt = (self._private / "last-id").read_text().strip()
            if re.fullmatch("[0-9a-f]{32}", receipt):
                self._last_id = receipt
        except OSError:
            pass

    def _status_locked(self):
        result = dict(self._status)
        if self._retained:
            result["retainedId"], kind = self._retained.stem.split("-")
            result["retainedLibrary"] = kind == "library"
        if self._last_id:
            result["lastReportId"] = self._last_id
        if self._retry_at > time.monotonic():
            result["retryAfter"] = int(self._retry_at - time.monotonic()) + 1
        return result

    def status(self):
        with self._lock:
            return self._status_locked()

    def start(self, include_library, send=False, copy_id=None):
        with self._lock:
            if self._stop.is_set() or self._status["state"] in {"saving", "sending"}:
                return self._status_locked()
            if send and time.monotonic() < self._retry_at:
                self._status = {"state": "limited"}
                return self._status_locked()
            retained = None
            if copy_id is not None:
                # Never accept a pathname or send a past report over the network.
                kind = "library" if include_library else "diagnostics"
                if send or not self._retained or self._retained.stem != f"{copy_id}-{kind}":
                    raise ValueError("Support file unavailable")
                retained = self._retained
            self._status = {"state": "sending" if send else "saving"}
            self._worker = threading.Thread(target=self._save, args=(include_library, send, retained),
                                            name="support-export", daemon=True)
            self._worker.start()
            return self._status_locked()

    def _save(self, include_library, send, retained):
        try:
            os.nice(10)
        except OSError:
            pass
        try:
            if send:
                status = self._send(include_library)
            else:
                status = {"state": "saved", "name": self._write(include_library, retained)}
                if retained:
                    retained.unlink(missing_ok=True)
                    with self._lock:
                        self._retained = None
        except Exception:
            # Never log a signed URL, bearer query or private library filename.
            logging.getLogger(__name__).warning("Support file preparation failed")
            status = {"state": "failed"}
        with self._lock:
            self._status = status

    def _send(self, include_library):
        self._private.mkdir(mode=0o700, parents=True, exist_ok=True)
        report_id = uuid4().hex
        kind = "library" if include_library else "diagnostics"
        completed = self._private / f"{report_id}-{kind}.zip"
        part = self._private / "building.part"
        part.unlink(missing_ok=True)
        try:
            with part.open("x+b") as stream:
                self._archive(stream, report_id, include_library)
                stream.flush()
                os.fsync(stream.fileno())
                try:
                    support_upload.upload(stream, report_id, self._stop)
                except Exception as exc:
                    # Keep the exact failed bytes privately, even with the USB
                    # volume exported. Only a deliberate tap can copy them out.
                    part.replace(completed)
                    with self._lock:
                        previous = self._retained
                        self._retained = completed
                        state = "unconfirmed"
                        if isinstance(exc, support_upload.UploadRejected):
                            state = {412: "conflict", 413: "oversized", 429: "limited"}.get(exc.status, state)
                            self._retry_at = time.monotonic() + exc.retry_after
                    if previous:
                        previous.unlink(missing_ok=True)
                    return {"state": state}
        finally:
            part.unlink(missing_ok=True)
        with self._lock:
            self._last_id = report_id
        try:
            (self._private / "last-id").write_text(report_id)
        except OSError:
            logging.getLogger(__name__).warning("Unable to persist support receipt")
        return {"state": "sent", "name": report_id}

    def _write(self, include_library, retained=None):
        drive = Path(os.getenv("LAUNCHPAD_USER_FILES_ROOT") or os.getenv("ARTEMIS_USER_FILES_ROOT")
                     or "/data/artemis/user-files")
        if drive.is_symlink() or not drive.is_mount():
            raise OSError("Transfer drive unavailable")
        folder = drive / "Support"
        folder.mkdir(exist_ok=True)
        if folder.is_symlink() or folder.stat().st_dev != drive.stat().st_dev:
            raise OSError("Invalid support directory")
        now = datetime.now(timezone.utc)
        identifier = retained.stem.split("-")[0] if retained else f"{now:%Y%m%d-%H%M%S}-{uuid4().hex[:8]}"
        final = folder / f"Artemis-Support-{identifier}.zip"
        if final.exists():
            raise FileExistsError()
        part = final.with_suffix(".part")
        with part.open("xb") as stream:
            try:
                if retained:
                    with os.fdopen(os.open(retained, os.O_RDONLY | os.O_NOFOLLOW), "rb") as source:
                        while chunk := source.read(256 * 1024):
                            if self._stop.is_set():
                                raise InterruptedError()
                            stream.write(chunk)
                else:
                    self._archive(stream, identifier, include_library)
                stream.flush()
                os.fsync(stream.fileno())
                if self._stop.is_set():
                    raise InterruptedError()
                part.rename(final)
            except BaseException:
                part.unlink(missing_ok=True)
                raise
        return final.name

    def _archive(self, stream, identifier, include_library):
        now = datetime.now(timezone.utc)
        ctx = self.context
        with ctx.runtime_services_lock:
            health = ctx.runtime_services.get("audio-health")
            configs = dict(ctx.runtime_virtual_configs) if include_library else {}
        report = dict(schema=1, created=now.isoformat(), reportId=identifier, build=_metadata(),
                      audio=health.snapshot() if health else {}, incidents=health.incidents() if health else [],
                      libraryIncluded=include_library)
        if include_library:
            report["liveStacks"] = {lane: config.to_logical_list() for lane, config in configs.items()}
        with ZipFile(stream, "w") as archive:
            archive.writestr("diagnostics.json", json.dumps(report, allow_nan=False), ZIP_DEFLATED)
            if include_library:
                with archive.open(f"artemis-houston-{identifier}.zip", "w", force_zip64=True) as out:
                    _write_library(out, ctx.root, self._stop, stream)

    def shutdown_service(self):
        self._stop.set()
        if self._worker:
            self._worker.join()
