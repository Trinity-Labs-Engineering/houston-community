"""Opt-in delivery of a freshly generated support ZIP. No AWS keys on the device."""
from http.client import HTTPSConnection
import json
import os
import re
import time
from urllib.parse import urlsplit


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
    signer = _endpoint(os.environ["HOUSTON_SUPPORT_SIGN_URL"])
    client = HTTPSConnection(signer.hostname, timeout=5)
    try:
        body = json.dumps({"reportId": report_id, "bytes": length, "contentType": "application/zip"})
        client.request("POST", signer.path or "/", body, {"Content-Type": "application/json"})
        response = client.getresponse()
        if response.status != 200:
            raise OSError("Support ticket unavailable")
        url = _endpoint(json.loads(response.read(16384))["url"])
    finally:
        client.close()
    if (not re.fullmatch(r"[a-z0-9-]+\.s3\.[a-z0-9-]+\.amazonaws\.com", url.hostname)
            or url.path != f"/support/{report_id}.zip" or not url.query):
        raise ValueError("Unexpected support destination")
    return url


def upload(stream, report_id, cancelled):
    length = stream.tell()
    stream.seek(0)
    if cancelled.is_set() or not configured():
        raise InterruptedError()
    url = _ticket(report_id, length)
    client = HTTPSConnection(url.hostname, timeout=5)
    deadline = time.monotonic() + 600
    try:
        client.putrequest("PUT", url.path + "?" + url.query)
        client.putheader("Content-Type", "application/zip")
        client.putheader("Content-Length", str(length))
        client.putheader("If-None-Match", "*")
        client.endheaders()
        while chunk := stream.read(256 * 1024):
            if cancelled.is_set() or time.monotonic() >= deadline:
                raise InterruptedError()
            client.send(chunk)
        if client.getresponse().status != 200:
            raise OSError("Support upload unconfirmed")
    finally:
        client.close()
