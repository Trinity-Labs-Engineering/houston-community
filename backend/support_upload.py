"""One explicit, signed upload of a completed ZIP. No credentials on the device."""
from email.utils import parsedate_to_datetime
from http.client import HTTPSConnection
import json
import math
import os
import re
import time
from urllib.parse import urlsplit


UPLOAD_HOST = "bundle-uploads.688953e4f26afbce21f5f9f153bbdcb9.r2.cloudflarestorage.com"
MAX_BYTES = 5_363_466_240


class UploadRejected(OSError):
    def __init__(self, status, retry_after=0):
        super().__init__("Support upload rejected")
        self.status = status
        self.retry_after = retry_after


def _check_response(response):
    if response.status == 200:
        return
    delay = 0
    if response.status == 429:
        value = response.getheader("Retry-After", "")
        try:
            delay = int(value)
        except ValueError:
            try:
                delay = math.ceil(parsedate_to_datetime(value).timestamp() - time.time())
            except (ValueError, TypeError, OverflowError):
                delay = 60
        delay = max(1, min(delay, 86400))
    raise UploadRejected(response.status, delay)


def _endpoint(value):
    url = urlsplit(value)
    if (url.scheme != "https" or not url.hostname or url.port not in (None, 443)
            or url.username is not None or url.password is not None or url.fragment):
        raise ValueError("Invalid support endpoint")
    return url


def configured():
    try:
        url = _endpoint(os.getenv("HOUSTON_SUPPORT_SIGN_URL", ""))
        return not url.query
    except ValueError:
        return False


def _ticket(report_id, length):
    if not re.fullmatch("[0-9a-f]{32}", report_id):
        raise ValueError("Invalid report ID")
    if not 1 <= length <= MAX_BYTES:
        raise UploadRejected(413)
    signer = _endpoint(os.environ["HOUSTON_SUPPORT_SIGN_URL"])
    client = HTTPSConnection(signer.hostname, timeout=5)
    try:
        body = json.dumps({"reportId": report_id, "bytes": length, "contentType": "application/zip"})
        client.request("POST", signer.path or "/", body, {"Content-Type": "application/json"})
        response = client.getresponse()
        _check_response(response)
        ticket = json.loads(response.read(16384))
        if not isinstance(ticket, dict) or set(ticket) != {"url"}:
            raise ValueError("Invalid support ticket")
        url = _endpoint(ticket["url"])
    finally:
        client.close()
    if (url.netloc != UPLOAD_HOST or url.path != f"/support/{report_id}.zip" or not url.query):
        raise ValueError("Unexpected support destination")
    return url


def upload(stream, report_id, cancelled):
    length = stream.seek(0, os.SEEK_END)
    stream.seek(0)
    if cancelled.is_set() or not configured():
        raise InterruptedError()
    # The expiry limits when we can start, not how long a slow upload can run.
    start_by = time.monotonic() + 120
    url = _ticket(report_id, length)
    client = HTTPSConnection(url.hostname, timeout=5)
    try:
        client.connect()
        if cancelled.is_set() or time.monotonic() >= start_by:
            raise InterruptedError()
        client.putrequest("PUT", url.path + "?" + url.query)
        client.putheader("Content-Type", "application/zip")
        client.putheader("Content-Length", str(length))
        client.putheader("If-None-Match", "*")
        client.endheaders()
        while chunk := stream.read(256 * 1024):
            if cancelled.is_set():
                raise InterruptedError()
            client.send(chunk)
        _check_response(client.getresponse())
    finally:
        client.close()
