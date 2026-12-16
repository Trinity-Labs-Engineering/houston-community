"""Houston's TONE3000 device session and catalog client (API v1)."""

from __future__ import annotations

from contextlib import contextmanager
from http.client import HTTPException
import json
import os
from pathlib import Path
import re
import tempfile
import threading
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, urlsplit
from urllib.request import build_opener, HTTPRedirectHandler, Request
from uuid import UUID

ORIGIN = "https://www.tone3000.com"
API = ORIGIN + "/api/v1/"
DEFAULT_PUBLISHABLE_KEY = "t3k_pub_PxVCr621yrKabrSNCfsgN1S5SbvOiZ5e"
RETIRED_PUBLISHABLE_KEY = "t3k_pub_LSCUAoPkui0TYJ6mBrA3Ji2dINDFFA-K"
MAX_JSON = 4 * 1024 * 1024


class ToneError(Exception):
    pass


class ApiFailure(ToneError):
    def __init__(self, status, reason):
        self.status = status
        self.reason = reason
        message = {
            401: "Reconnect your TONE3000 account in Settings.",
            403: "Your TONE3000 account cannot access this content.",
            404: "This TONE3000 item is no longer available.",
            429: "TONE3000 is receiving too many requests. Try again shortly.",
        }.get(status, f"TONE3000 request failed (HTTP {status}).")
        super().__init__(message)


def _https(value, *, official=False):
    if not isinstance(value, str):
        return ""
    try:
        parsed = urlsplit(value)
        if parsed.scheme == "https" and parsed.hostname and not parsed.username and not parsed.password:
            if not official or (parsed.hostname in {"www.tone3000.com", "tone3000.com"} and parsed.port in {443, None}):
                return value
    except ValueError:
        pass
    return ""


class _SecureRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not _https(newurl):
            raise ToneError("TONE3000 returned an invalid download location.")
        redirected = super().redirect_request(req, fp, code, msg, headers, newurl)
        # Signed CDN URLs carry their own authorization. Never forward our
        # bearer, even if a CDN subsequently redirects to another host.
        if redirected and _https(newurl, official=True) and _https(req.full_url, official=True):
            bearer = req.get_header("Authorization")
            if bearer:
                redirected.add_unredirected_header("Authorization", bearer)
        return redirected


def positive_int(value, field):
    if isinstance(value, bool) or not str(value).isdecimal() or len(str(value)) > 16 or int(value) <= 0:
        raise ToneError(f"A positive {field} is required.")
    return int(value)


def account_id(value):
    """Normalize the provider's UUID while preserving numeric owners of earlier jobs."""
    if type(value) is int:
        return value if value > 0 else None
    if isinstance(value, str):
        if re.fullmatch(r"[0-9]{1,16}", value):
            return int(value) or None
        try:
            return str(UUID(value))
        except ValueError:
            pass
    return None


def _required(document, key):
    value = document.get(key)
    if not isinstance(value, str) or not value.strip():
        raise ToneError("TONE3000 returned an incomplete response.")
    return value


def _text(value):
    return value if isinstance(value, str) else ""


def _session_user(profile):
    user = {"username": _text(profile.get("username")), "avatar": _https(profile.get("avatar_url"))}
    owner = account_id(profile.get("id"))
    if owner is not None:
        user["id"] = owner
    return user


def _count(value):
    return value if type(value) is int and value >= 0 else 0


def _tone(row):
    images = row.get("images")
    user = row.get("user")
    if not isinstance(images, list):
        images = []
    if not isinstance(user, dict):
        user = {}
    return {
        "id": positive_int(row.get("id"), "tone ID"), "title": _required(row, "title"),
        "kind": row.get("format"), "gear": _text(row.get("gear")),
        "description": _text(row.get("description")), "license": _text(row.get("license")),
        "creator": _text(user.get("username")), "creatorAvatar": _https(user.get("avatar_url")),
        "url": _https(row.get("url"), official=True),
        "image": _https(images[0]) if images else "",
        "modelCount": _count(row.get("models_count")), "downloads": _count(row.get("downloads_count")),
    }


def _architecture(params):
    architecture = str(params.get("architecture", "2"))
    if architecture not in {"1", "2", "custom"}:
        raise ToneError("Choose a supported NAM architecture.")
    return architecture


def _page(result, name, mapper, *, kind=None):
    data = result.get("data")
    if not isinstance(data, list) or not all(isinstance(row, dict) for row in data):
        raise ToneError("TONE3000 returned an incomplete catalog page.")
    if type(result.get("page")) != int or type(result.get("total_pages")) != int:
        raise ToneError("TONE3000 returned an incomplete catalog page.")
    rows = (row for row in data if kind is None or row.get("format") == kind)
    return {name: [mapper(row) for row in rows], "page": result["page"], "totalPages": result["total_pages"]}


class Tone3000Client:
    def __init__(self, state_file=None):
        # Credentials must live outside Houston's data tree. The object's
        # general-purpose load RPC can open JSON documents in that tree.
        config_root = Path(os.environ.get("XDG_CONFIG_HOME") or Path.home() / ".config")
        self.state_file = state_file or config_root / "houston" / "tone3000-session.json"
        self.lock = threading.RLock()
        self.download_lock = threading.Lock()
        self.pending = None
        self.opener = build_opener(_SecureRedirect())

    def _read(self):
        # The catalog and capture service share this client. Migrate before
        # interpreting any token pair, including expired and partial sessions.
        with self.lock:
            try:
                document = json.loads(self.state_file.read_bytes())
            except (FileNotFoundError, ValueError, RecursionError):
                return {}
            except OSError:
                raise ToneError("Cannot read the TONE3000 session. Check device storage.") from None
            if not isinstance(document, dict):
                return {}
            key = _text(document.get("client_id"))
            if key == RETIRED_PUBLISHABLE_KEY:
                self.pending = None
                clean = {"client_id": self._key({}), "reconnect_required": True}
                self._write(clean)
                return clean
            if not key.strip():
                return {}
            expiry = document.get("expires_at")
            if (type(expiry) not in (int, float) or not 0 < expiry < 10**12
                    or not all(_text(document.get(field)).strip()
                               for field in ("access_token", "refresh_token"))):
                clean = {"client_id": key}
                if document.get("reconnect_required") is True:
                    clean["reconnect_required"] = True
                return clean
            if "user" in document:
                user = document["user"]
                if isinstance(user, dict):
                    document["user"] = {k: user[k] for k in ("id", "username", "avatar")
                                        if isinstance(user.get(k), (str, int))}
                else:
                    document.pop("user")
            return document

    def _write(self, data):
        try:
            self._write_private(data)
        except OSError:
            raise ToneError("Cannot save the TONE3000 session. Check device storage and retry.") from None

    def _write_private(self, data):
        self.state_file.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        fd, name = tempfile.mkstemp(dir=self.state_file.parent, prefix=".tone3000-")
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as output:
                json.dump(data, output)
                output.flush()
                os.fsync(output.fileno())
            os.replace(name, self.state_file)
        finally:
            Path(name).unlink(missing_ok=True)

    @staticmethod
    def _key(state):
        # The persisted key stays paired with its refresh token.
        stored = _text(state.get("client_id"))
        if stored.strip() and stored != RETIRED_PUBLISHABLE_KEY:
            return stored
        override = os.environ.get("TONE3000_PUBLISHABLE_KEY", "").strip()
        if override != RETIRED_PUBLISHABLE_KEY and re.fullmatch(r"t3k_pub_[A-Za-z0-9_-]+", override):
            return override
        return DEFAULT_PUBLISHABLE_KEY

    @contextmanager
    def _open(self, url, *, bearer=None, form=None, body=None, method=None, headers=None, timeout=15):
        request = Request(url, data=urlencode(form).encode() if form else body, method=method,
                          headers={"User-Agent": "Artemis-Houston/1", **(headers or {})})
        if bearer and _https(url, official=True):
            request.add_unredirected_header("Authorization", f"Bearer {bearer}")
        try:
            with self.opener.open(request, timeout=timeout) as response:
                yield response
        except HTTPError as exc:
            with exc:
                try:
                    body = json.loads(exc.read(8192))
                    reason = body.get("error") if isinstance(body, dict) else ""
                except (ValueError, HTTPException, OSError):
                    reason = ""
            raise ApiFailure(exc.code, reason) from None
        except (URLError, TimeoutError, ConnectionError, HTTPException):
            raise ToneError("Could not reach TONE3000. Check Wi-Fi and try again.") from None

    def _json(self, url, **options):
        with self._open(url, **options) as response:
            raw = response.read(MAX_JSON + 1)
        if len(raw) <= MAX_JSON:
            try:
                document = json.loads(raw)
                if isinstance(document, dict):
                    return document
            except ValueError:
                pass
        raise ToneError("TONE3000 returned an unreadable response.")

    def status(self, params=None):
        with self.lock:
            state = self._read()
            result = {"connected": bool(state.get("refresh_token")), "configured": bool(self._key(state))}
            if state.get("reconnect_required") and not result["connected"]:
                result["reconnectRequired"] = True
            if result["connected"] and state.get("user"):
                result["user"] = state["user"]
            if self.pending and self.pending["expiresAt"] <= time.time():
                self.pending = None
            if self.pending:
                result["pending"] = {key: self.pending[key] for key in (
                    "userCode", "verificationUri", "verificationUriComplete", "expiresAt", "interval"
                )}
            return result

    def start(self, params):
        with self.lock:
            state = self._read()
            key = str(params.get("clientId") or self._key(state)).strip()
            if key == RETIRED_PUBLISHABLE_KEY:
                key = self._key(state)
            if not re.fullmatch(r"t3k_pub_[A-Za-z0-9_-]+", key):
                raise ToneError("Enter your application's TONE3000 publishable key (t3k_pub_…).")
            status = self.status()
            if status["connected"] or (status.get("pending") and self.pending["client_id"] == key):
                return status
            try:
                body = self._json(API + "oauth/device_authorization", form={"client_id": key})
            except ApiFailure as exc:
                if exc.reason == "invalid_client":
                    raise ToneError("TONE3000 did not recognize this publishable key.") from None
                raise
            verification = _https(body.get("verification_uri"), official=True)
            if not verification:
                raise ToneError("TONE3000 returned an invalid sign-in address.")
            interval = positive_int(body.get("interval", 5), "poll interval")
            pending = {
                "client_id": key, "device_code": _required(body, "device_code"),
                "userCode": _required(body, "user_code"), "verificationUri": verification,
                "verificationUriComplete": _https(body.get("verification_uri_complete"), official=True) or verification,
                "interval": interval, "nextPoll": time.monotonic() + interval,
                "expiresAt": int(time.time()) + positive_int(body.get("expires_in"), "code lifetime"),
            }
            self._write({"client_id": key})
            self.pending = pending
            return self.status()

    def cancel(self, params=None):
        with self.lock:
            self.pending = None
            return self.status()

    def logout(self, params=None):
        with self.lock:
            self.pending = None
            key = self._key(self._read())
            self._write({"client_id": key} if key else {})
            return self.status()

    def _save_tokens(self, key, body, user=None):
        session = {
            "client_id": key, "access_token": _required(body, "access_token"),
            "refresh_token": _required(body, "refresh_token"),
            "expires_at": time.time() + positive_int(body.get("expires_in"), "session lifetime"),
        }
        if user:
            session["user"] = user
        self._write(session)
        return session["access_token"]

    def poll(self, params=None):
        with self.lock:
            state = self._read()
            p = self.pending
            if p and (p["client_id"] != state.get("client_id") or state.get("refresh_token")):
                self.pending = None
                return self.status()
            if p and time.time() >= p["expiresAt"]:
                self.pending = None
                raise ToneError("Your TONE3000 sign-in code expired. Connect again for a new code.")
            if not p or time.monotonic() < p["nextPoll"]:
                return self.status()
            p["nextPoll"] = time.monotonic() + p["interval"]
            try:
                body = self._json(API + "oauth/token", form={
                    "client_id": p["client_id"], "device_code": p["device_code"],
                    "grant_type": "urn:ietf:params:oauth:grant-type:device_code",
                })
            except ApiFailure as exc:
                if exc.reason in ("authorization_pending", "slow_down"):
                    if exc.reason == "slow_down":
                        p["interval"] += 5
                        p["nextPoll"] = time.monotonic() + p["interval"]
                    return self.status()
                if exc.status == 400:
                    self.pending = None
                    message = "Sign-in declined." if exc.reason == "access_denied" else "Code expired or invalid."
                    raise ToneError(f"{message} Connect again for a new TONE3000 code.") from None
                raise
            bearer = self._save_tokens(p["client_id"], body)
            self.pending = None
            # A profile is optional. Keep the issued pair if Wi-Fi drops
            # after pairing. Subsequent status calls are always local.
            try:
                profile = self._json(API + "user", bearer=bearer)
            except ToneError:
                profile = {}
            user = _session_user(profile)
            if user["username"] or "id" in user:
                state = self._read()
                state["user"] = user
                self._write(state)
            return self.status()

    def _access(self, rejected=None):
        # A refresh rotates the token pair. Let concurrent callers share it.
        with self.lock:
            state = self._read()
            if not state.get("refresh_token"):
                raise ToneError("Connect your TONE3000 account in Houston Settings.")
            if state["access_token"] != rejected and state["expires_at"] > time.time() + 60:
                return state["access_token"]
            try:
                response = self._json(API + "oauth/token", form={
                    "grant_type": "refresh_token", "refresh_token": state["refresh_token"],
                    "client_id": state["client_id"],
                })
            except ApiFailure as exc:
                if exc.status in (400, 401):
                    self._write({"client_id": state["client_id"]})
                    raise ToneError("Your TONE3000 session expired. Reconnect in Settings.") from None
                raise
            return self._save_tokens(state["client_id"], response, state.get("user"))

    def _authorized(self, operation):
        bearer = self._access()
        try:
            return operation(bearer)
        except ApiFailure as exc:
            if exc.status != 401:
                raise
        return operation(self._access(rejected=bearer))

    def _get(self, resource, **params):
        url = API + resource
        if params:
            url += "?" + urlencode(params)
        return self._authorized(lambda bearer: self._json(url, bearer=bearer))

    def capture_account(self, *, resolve=False):
        """Bind private capture jobs to the account that recorded the sweep."""
        with self.lock:
            state = self._read()
            if not state.get("refresh_token"):
                return None
            owner = account_id((state.get("user") or {}).get("id"))
            if not resolve:
                return owner
            self._access()
            if owner is not None:
                return owner
            user = _session_user(self._get("user"))
            if "id" not in user:
                raise ToneError("TONE3000 returned a profile without a valid account ID.")
            state = self._read()
            state["user"] = user
            self._write(state)
            return user["id"]

    def capture_request(self, account, resource, *, document=None, query=None):
        """Pin each request, including its token refresh, to the capture's owner."""
        url = API + resource + ("?" + urlencode(query) if query else "")
        options = {} if document is None else {
            "body": json.dumps(document).encode(), "headers": {"Content-Type": "application/json"},
        }
        rejected = None
        for attempt in range(2):
            with self.lock:
                if account != self.capture_account() or not account:
                    raise ToneError("Reconnect the TONE3000 account that recorded this capture.")
                bearer = self._access(rejected=rejected)
            try:
                return self._json(url, bearer=bearer, **options)
            except ApiFailure as exc:
                if exc.status != 401 or attempt:
                    raise
                rejected = bearer

    def search(self, params):
        kind = params.get("kind", "nam")
        if kind not in ("nam", "ir"):
            raise ToneError("Select NAM or IR for the TONE3000 catalog.")
        page = positive_int(params.get("page", 1), "page number")
        query = str(params.get("query") or "").strip()
        scope = params.get("scope", "search")
        gear = params.get("gear")
        if gear and gear not in ("amp", "amp-cab", "cab", "pedal", "outboard", "space", "experimental"):
            raise ToneError("Choose a supported TONE3000 gear category.")
        if scope == "search":
            result = self._get("tones/search", query=query, format=kind, page=page,
                               page_size=12, architecture=_architecture(params),
                               **({"gears": gear} if gear else {}))
        elif scope in ("favorited", "created", "downloaded"):
            # The user's bounded lists support title queries, but no format
            # filter. Preserve upstream paging even for an empty filtered page.
            result = self._get(f"tones/{scope}", query=query, page=page, page_size=12,
                               **({"gear": gear} if gear else {}))
        else:
            raise ToneError("Choose a supported TONE3000 library.")
        return _page(result, "tones", _tone, kind=kind)

    def models(self, params):
        tone_id = positive_int(params.get("toneId"), "tone ID")
        page = positive_int(params.get("page", 1), "page number")
        result = self._get("models", tone_id=tone_id, page=page, page_size=20, architecture=_architecture(params))

        def model(row):
            architecture = row.get("architecture_version")
            return {"id": positive_int(row.get("id"), "model ID"), "name": _required(row, "name"),
                    "size": _text(row.get("size")), "architecture": str(architecture) if architecture else None}

        return _page(result, "models", model)

    def download_info(self, tone_id, model_id):
        model = self._get(f"models/{model_id}")
        if model.get("tone_id") != tone_id or model.get("id") != model_id:
            raise ToneError("The selected model does not belong to this tone.")
        query = {"architecture": model["architecture_version"]} if model.get("architecture_version") else {}
        tone = _tone(self._get(f"tones/{tone_id}", **query))
        if tone["id"] != tone_id or tone["kind"] not in ("nam", "ir"):
            raise ToneError("This tone is unavailable as a NAM capture or impulse response.")
        return tone, model

    def write_model(self, model, kind, output):
        url = _https(model.get("model_url"))
        if not url:
            raise ToneError("TONE3000 did not supply a model download address.")
        limit = (32 if kind == "nam" else 128) * 1024 * 1024

        def copy(bearer):
            with self._open(url, bearer=bearer) as response:
                size = 0
                while chunk := response.read(128 * 1024):
                    size += len(chunk)
                    if size > limit:
                        raise ToneError("The selected model exceeds Houston's download size limit.")
                    output.write(chunk)
                expected = response.headers.get("Content-Length")
                if not size or (expected is not None and str(size) != expected):
                    raise ToneError("The model download was incomplete. Try again.")
        self._authorized(copy)


def _ir_extension(path: Path) -> str:
    # Guitarix's convolver opens audio files with libsndfile. Probe through
    # the same decoder to cover float WAV, WAVEX, AIFF and FLAC on the device.
    import ctypes

    class SoundFileInfo(ctypes.Structure):
        _fields_ = [("frames", ctypes.c_int64), ("samplerate", ctypes.c_int), ("channels", ctypes.c_int),
                    ("format", ctypes.c_int), ("sections", ctypes.c_int), ("seekable", ctypes.c_int)]

    sndfile = ctypes.CDLL("libsndfile.so.1")
    sndfile.sf_open.argtypes = [ctypes.c_char_p, ctypes.c_int, ctypes.POINTER(SoundFileInfo)]
    sndfile.sf_open.restype = ctypes.c_void_p
    sndfile.sf_close.argtypes = [ctypes.c_void_p]
    info = SoundFileInfo()
    handle = sndfile.sf_open(os.fsencode(path), 0x10, ctypes.byref(info))  # SFM_READ
    if handle:
        sndfile.sf_close(handle)
        extensions = {0x010000: ".wav", 0x130000: ".wav", 0x220000: ".wav", 0x020000: ".aiff", 0x170000: ".flac"}
        suffix = extensions.get(info.format & 0x0FFF0000)
        if suffix and info.frames > 0 and info.channels > 0 and info.samplerate > 0:
            return suffix
    raise ToneError("TONE3000 returned an invalid or unsupported IR file.")


def model_extension(path: Path, kind: str) -> str:
    """Determine the file format from the payload, independent of CDN names."""
    if kind == "ir":
        return _ir_extension(path)
    try:
        with path.open("rb") as source:
            model = json.load(source)
    except (ValueError, RecursionError):
        model = None
    # Check the envelope read by NAM Core's parse_dsp_data. The native
    # runtime remains authoritative for architecture-specific parameters.
    if (isinstance(model, dict) and isinstance(model.get("version"), str)
            and re.fullmatch(r"\d+\.\d+\.\d+", model["version"])
            and isinstance(model.get("config"), dict) and isinstance(model.get("weights"), list)
            and isinstance(model.get("architecture"), str) and model["architecture"]):
        return ".nam"
    raise ToneError("TONE3000 returned an invalid NAM file.")
