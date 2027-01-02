"""Low-rate observation of live Guitarix state, independent of the PID supervisor."""
from collections import deque
from http.client import HTTPConnection
import json
import logging
import math
import os
from pathlib import Path
import threading
import time

from .audio_recovery import _env_bool
from .boot_audio_guard import boot_audio_guard_active
from .guitarix_meters import stereo_levels
from .guitarix_performance import _open_diagnostic_socket

_LOG = logging.getLogger(__name__)
_ENGINE = ("ok", "active", "engineReady", "engineState", "generation", "ampCallbackCount",
           "fxCallbackCount", "xrunCount", "overloadCount", "watchdogBypass", "lastOverload",
           "overloadAgeMs", "inputGateRequest", "inputGateAck", "outputGateRequest", "outputGateAck")
_SESSION = ("generation", "appliedGeneration", "transition", "virtualLoop1Enabled", "virtualLoop2Enabled",
            "outputReady", "analogueStandby", "pendingSceneRecovery", "gateReleaseRetries", "codecRestorePending")


def _pcm_triggers():
    """ALSA updates the stream start time even on a sub-second restart."""
    triggers = {}
    for side, device in (("capture", "pcm0c"), ("playback", "pcm0p")):
        path = Path("/proc/asound/CS4282P") / device / "sub0/status"
        try:
            for line in path.read_text().splitlines():
                if line.startswith("trigger_time:"):
                    triggers[side] = line.split(":", 1)[1].strip()
                    break
        except OSError:
            pass
    return triggers


def _meter(port):
    conn = HTTPConnection("127.0.0.1", port, timeout=.15)
    try:
        conn.request("GET", "/levels")
        response = conn.getresponse()
        if response.status == 200:
            meter = json.loads(response.read(8192))["meter"]
            return {k: v for k, v in meter.items()
                    if k in ("available", "peak_l", "peak_r", "rms_l", "rms_r", "clipped_l", "clipped_r")
                    and isinstance(v, (float, int)) and math.isfinite(v)}
    except Exception:
        pass
    finally:
        conn.close()
    return {}


def _engine(sock):
    raw = sock.request("jack_status", []).result
    return {k: raw[k] for k in (*_ENGINE, "meterPre", "meterPost") if k in raw}


def _gate_open(status, side):
    token = status.get(side + "GateRequest")
    return (isinstance(token, int) and token >= 0 and not token & 1
            and token == status.get(side + "GateAck"))


def _ready(status):
    return (status.get("ok") and status.get("active") and status.get("engineReady")
            and _gate_open(status, "input") and _gate_open(status, "output"))


def _watchdog(status):
    return (status.get("engineState") == "bypassed" and status.get("watchdogBypass") is True
            and status.get("overloadCount", 0) > 0)


def _advancing(old, new):
    return (old.get("generation") == new.get("generation")
            and all(new.get(key, 0) > old.get(key, math.inf)
                    for key in ("ampCallbackCount", "fxCallbackCount")))


class AudioHealth:
    def __init__(self, context):
        self.context = context
        self._stop = threading.Event()
        self._lock = threading.Lock()
        self._history = deque(maxlen=900)
        self._events = deque(maxlen=64)
        self._attempts = {}
        self._limited = set()
        self._faults = {}
        self._manual = None
        self._notices = {}
        self._quiet = {}
        self._last_quiet = {}
        self._serial = 0
        self._sockets = {}
        self._directory = Path(os.getenv("ARTEMIS_STATE_DIR") or context.root.parent / "state") / "audio-health"
        self._thread = threading.Thread(target=self._run, daemon=True, name="audio-health")

    def _current_notice(self):
        # A successful repair on the other VL must not hide a manual retry.
        return max(self._notices.values(), default={},
                   key=lambda item: (item["retry"], item["kind"] != "recovered", item["id"]))

    def status(self):
        with self._lock:
            return dict(self._current_notice())

    def retry(self):
        with self._lock:
            notice = self._current_notice()
            if notice.get("retry"):
                self._manual = (notice["lane"], notice["count"])

    def snapshot(self):
        with self._lock:
            return {"samples": list(self._history), "events": list(self._events)}

    def incidents(self):
        result = []
        for path in sorted(self._directory.glob("incident-*.json"))[-3:]:
            try:
                if not path.is_symlink() and path.stat().st_size < 512 * 1024:
                    result.append(json.loads(path.read_bytes()))
            except (OSError, ValueError):
                continue
        return result

    def _event(self, lane, kind, count=0, *, persist=False, retry=False):
        with self._lock:
            self._serial += 1
            event = dict(id=self._serial, time=time.time(), lane=lane, kind=kind, count=count, retry=retry)
            self._events.append(event)
            if kind not in ("quiet", "pcm-restart"):
                self._notices[lane] = event
            if not persist:
                return
            incident = {"event": event, "before": list(self._history)[-30:]}
        try:
            self._directory.mkdir(mode=0o700, parents=True, exist_ok=True)
            path = self._directory / f"incident-{time.time_ns()}.json"
            temp = path.with_suffix(".tmp")
            temp.write_text(json.dumps(incident, allow_nan=False), encoding="utf-8")
            temp.replace(path)
            for old in sorted(self._directory.glob("incident-*.json"))[:-3]:
                old.unlink(missing_ok=True)
        except (OSError, ValueError):
            _LOG.warning("Unable to persist audio incident", exc_info=True)

    def _close(self, lane):
        sock = self._sockets.pop(lane, None)
        if sock:
            sock.s.close()

    def sample(self):
        session = self.context.audio_session
        if not session:
            return
        view = session.status()
        frame = {key: view.get(key) for key in _SESSION}
        failure = view.get("lastSceneFailure") or {}
        frame.update(time=time.time(), pcmTriggers=_pcm_triggers(), failurePhase=failure.get("phase"),
                     route=self.context.firmware_routes.diagnostic_route())
        for lane, port in session._ports().items():
            try:
                if lane not in self._sockets:
                    self._sockets[lane] = _open_diagnostic_socket(port)
                frame[lane] = _engine(self._sockets[lane])
            except Exception:
                self._close(lane)
                frame[lane] = {}
        lanes = (frame.get("primary", {}), frame.get("secondary", {}))
        for key, tap, port in (("pre", "meterPre", 7712), ("post", "meterPost", 7713)):
            if any(tap in lane for lane in lanes):
                frame[key] = stereo_levels(lanes, tap)
                for lane in lanes:
                    lane.pop(tap, None)
            else:
                frame[key] = _meter(port)
        with self._lock:
            previous = self._history[-1] if self._history else {}
            self._history.append(frame)
            manual, self._manual = self._manual, None
        # A stream restart is evidence only. It cannot identify the failing
        # client or authorize changing the route, gain or watchdog state.
        old_triggers = previous.get("pcmTriggers", {})
        if any(side in old_triggers and old_triggers[side] != value
               for side, value in frame["pcmTriggers"].items()):
            self._event("codec", "pcm-restart")
        if frame["codecRestorePending"] and not previous.get("codecRestorePending"):
            self._event("outputs", "codec", persist=True)
        elif not frame["codecRestorePending"]:
            with self._lock:
                self._notices.pop("outputs", None)
        for lane, channel, loop in (("primary", "l", 1), ("secondary", "r", 2)):
            self._inspect(lane, previous, frame, manual)
            # A gate, tuner or volume pedal can do this intentionally. Save
            # evidence only, never change audio or warn based on levels.
            pre, post = frame["pre"], frame["post"]
            quiet = (frame[f"virtualLoop{loop}Enabled"] and frame["outputReady"]
                     and pre.get("available") and post.get("available")
                     and pre.get("peak_" + channel, 0) > .01
                     and post.get("peak_" + channel, 1) < .001)
            self._quiet[lane] = self._quiet.get(lane, 0) + 1 if quiet else 0
            if (self._quiet[lane] == 3 and lane not in self._faults
                    and time.monotonic() - self._last_quiet.get(lane, -math.inf) > 300):
                self._last_quiet[lane] = time.monotonic()
                self._event(lane, "quiet", persist=True)

    def _inspect(self, lane, previous, frame, manual):
        status = frame.get(lane, {})
        old = previous.get(lane, {})
        if not status or "watchdogBypass" not in status:
            return
        count = status["overloadCount"]
        gate = not _gate_open(status, "input") or not _gate_open(status, "output")
        if gate:
            tokens = ("inputGateRequest", "outputGateRequest")
            if (frame["route"].get("temporary") is False
                    and all(old.get(k) == status.get(k) for k in tokens)
                    and previous.get("generation") == frame["generation"]
                    and self._faults.get(lane) != "gate"):
                self._faults[lane] = "gate"
                self._event(lane, "gate", persist=True)
            return
        if not _watchdog(status):
            self._faults.pop(lane, None)
            self._limited.discard(lane)
            with self._lock:
                if self._notices.get(lane, {}).get("kind") != "recovered":
                    self._notices.pop(lane, None)
            return
        if self._faults.get(lane) != count:
            self._faults[lane] = count
            self._event(lane, "bypass", count, persist=True)
        requested = manual == (lane, count)
        if not (_ready(status) and _advancing(old, status) and status["overloadAgeMs"] >= 1000):
            if requested:
                self._event(lane, "blocked", count, retry=True)
            return
        attempts = self._attempts.setdefault(lane, deque(maxlen=2))
        if not requested and (lane in self._limited or
                              (len(attempts) == 2 and time.monotonic() - attempts[0] < 60)):
            if lane not in self._limited or self._notices.get(lane, {}).get("kind") == "bypass":
                self._limited.add(lane)
                self._event(lane, "limited", count, retry=True)
            return
        ctx = self.context

        def repair():
            sock = self._sockets[lane]
            fresh = _engine(sock)
            if (not _watchdog(fresh) or not _ready(fresh) or fresh["overloadCount"] != count
                    or fresh["generation"] != status["generation"] or self._stop.is_set()
                    or ctx.audio_session.status()["generation"] != frame["generation"]):
                return None
            attempts.append(time.monotonic())
            reply = sock.request("recover_overload", [count], timeout_seconds=.75).result
            result = _engine(sock)
            return (reply.get("recovered") is True and _ready(result)
                    and result["engineState"] == "running" and not result["watchdogBypass"]
                    and result["overloadCount"] == count)

        outcome = None
        allowed = requested or _env_bool("HOUSTON_MANAGED_AUDIO_RECOVERY", True)
        if allowed and ctx.tuner_lifecycle_lock.acquire(blocking=False):
            try:
                if (ctx.tuner_route_restore_state is None and ctx.tuner_capture_generation is None
                        and not boot_audio_guard_active(ctx.root)):
                    try:
                        ctx.begin_dispatch("runtime.audioHealth.retry")
                    except Exception:  # Capture or shutdown denied admission.
                        pass
                    else:
                        try:
                            outcome = ctx.audio_session.recover_watchdog(lane, frame["generation"], repair)
                        except Exception:
                            self._close(lane)
                            outcome = False
                        finally:
                            ctx.end_dispatch("runtime.audioHealth.retry")
            finally:
                ctx.tuner_lifecycle_lock.release()
        if outcome:
            self._faults.pop(lane, None)
            self._limited.discard(lane)
            self._event(lane, "recovered", count)
        elif requested or outcome is False or self._notices.get(lane, {}).get("kind") == "bypass":
            self._event(lane, "blocked", count, retry=True)

    def _run(self):
        try:
            while not self._stop.wait(1):
                try:
                    self.sample()
                except Exception:
                    _LOG.exception("Audio health sample failed")
        finally:
            for lane in list(self._sockets):
                self._close(lane)

    def shutdown_service(self):
        self._stop.set()
        self._thread.join()


def start_audio_health(context):
    if not _env_bool("ARTEMIS_GUITARIX_SERVICE_MANAGED", False):
        return
    with context.runtime_services_lock:
        if "audio-health" not in context.runtime_services:
            service = context.runtime_services["audio-health"] = AudioHealth(context)
            service._thread.start()
