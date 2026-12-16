"""Houston's access to the Artemis media file manager."""
from contextlib import contextmanager
from http.client import HTTPConnection, HTTPException
import json
import os
from pathlib import Path
import sys
from threading import RLock

# Both applications are installed as siblings on Artemis.
sys.path.append(str(Path(__file__).resolve().parents[3] / "launchpad"))

from webkiosk.data_paths import user_files_root
from webkiosk.file_manager import FileManagerConflict, FileManagerError, FileManagerLocked, RestrictedFileManager
from webkiosk.usb_transfer import UsbTransferError, status as usb_status


MEDIA_KINDS = {"nam", "ir", "recordings"}
FILES = RestrictedFileManager()
LOCK = RLock()


@contextmanager
def local_volume():
    # Hold the filesystem open while listing or modifying files. The USB helper
    # uses a normal unmount and will report a busy mount during this operation.
    try:
        fd = os.open(user_files_root(), os.O_RDONLY | os.O_DIRECTORY)
    except FileNotFoundError as exc:
        raise FileManagerLocked("The transfer drive is unavailable.") from exc
    try:
        usb = usb_status()
        if usb["mode"] != "local" or not usb["localMounted"]:
            raise FileManagerLocked(usb["message"])
        yield usb
    finally:
        os.close(fd)


def usb_action(action):
    connection = HTTPConnection("127.0.0.1", int(os.environ.get("LAUNCHPAD_PORT", "8764")), timeout=55)
    try:
        connection.request(
            "POST", f"/api/usb-transfer/{action}", body=b"{}",
            headers={"Content-Type": "application/json", "X-Artemis-Device-View": "houston"},
        )
        response = connection.getresponse()
        payload = json.load(response)
        if response.status != 200 or not payload.get("ok"):
            raise FileManagerConflict(payload.get("message") or "USB transfer failed.")
        return {"usb": payload["usb"]}
    except (OSError, HTTPException, ValueError, AttributeError, KeyError) as exc:
        raise UsbTransferError("The device service could not complete USB transfer.") from exc
    finally:
        connection.close()


def _entries(kind):
    return (FILES.audio_library() if kind == "recordings" else FILES.asset_library(kind))["entries"]


def _mutate(kind, action, body):
    category = body.get("category")
    paths = body.get("paths") if action == "delete" else [body.get("path")]
    if not isinstance(category, str) or not isinstance(paths, list) or not 1 <= len(paths) <= 500:
        raise FileManagerError("Choose up to 500 files.")
    if not all(isinstance(path, str) for path in paths):
        raise FileManagerError("Choose files from this library.")
    entries = {entry["path"]: entry for entry in _entries(kind)
               if entry["category"] == category and entry.get("manageable", True)}
    if any(path not in entries for path in paths):
        raise FileManagerConflict("The selection changed. Refresh the library and try again.")

    confirmed = body.get("confirmReferenced") is True
    if action == "delete":
        FILES.delete_many(category, paths, confirm_referenced=confirmed)
    else:
        entry = entries[paths[0]]
        if entry.get("presetUsages") and not confirmed:
            raise FileManagerConflict("This file is used by presets. Review the references before renaming.")
        name = body.get("name")
        if not isinstance(name, str) or not name.strip():
            raise FileManagerError("Enter a name.")
        name = name.strip()
        if entry["kind"] != "recording":
            name += Path(entry["name"]).suffix
            if name == entry["name"]:
                return
        FILES.rename(category, entry["path"], name)


def handle(kind, action, body=None):
    with LOCK:
        if kind == "usb":
            if action in {"enable", "disable"} and body is not None:
                return usb_action(action)
        elif kind in MEDIA_KINDS:
            if action == "list" and body is None:
                usb = usb_status()
                if usb["mode"] != "local" or not usb["localMounted"]:
                    return {"entries": [], "usb": usb}
                with local_volume() as usb:
                    return {"entries": _entries(kind), "usb": usb}
            if action in {"rename", "delete"} and body is not None:
                with local_volume():
                    _mutate(kind, action, body)
                return {"ok": True}
        raise FileManagerError("Unknown tone library action.")
