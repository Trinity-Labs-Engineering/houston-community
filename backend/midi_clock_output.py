"""Device-wide MIDI clock output scheduler."""

from __future__ import annotations

import math
import threading
from time import monotonic
from types import SimpleNamespace
from typing import Any, Callable

MIDI_CLOCK_PPQN = 24
MIN_MIDI_CLOCK_BPM = 20.0
MAX_MIDI_CLOCK_BPM = 360.0


class MidiClockOutput:
    """Schedule firmware realtime sends from one monotonic backend thread."""

    def __init__(
        self,
        sender: Callable[[str], Any],
        publisher: Callable[[Any], None] | None = None,
    ) -> None:
        self._sender = sender
        self._publisher = publisher
        self._lock = threading.RLock()
        self._stop_event = threading.Event()
        self._thread: threading.Thread | None = None
        self._running = False
        self._bpm = 120.0
        self._ticks_sent = 0
        self._dropped_ticks = 0
        self._send_errors = 0
        self._last_error = ""
        self._started_at = 0.0

    @staticmethod
    def normalise_bpm(value: Any) -> float:
        try:
            bpm = float(value)
        except (TypeError, ValueError) as exc:
            raise ValueError("bpm must be a number.") from exc
        if not math.isfinite(bpm) or bpm < MIN_MIDI_CLOCK_BPM or bpm > MAX_MIDI_CLOCK_BPM:
            raise ValueError(
                f"bpm must be between {MIN_MIDI_CLOCK_BPM:g} and {MAX_MIDI_CLOCK_BPM:g}."
            )
        return bpm

    def status(self) -> dict[str, Any]:
        with self._lock:
            return {
                "running": self._running,
                "bpm": self._bpm,
                "ticksSent": self._ticks_sent,
                "droppedTicks": self._dropped_ticks,
                "sendErrors": self._send_errors,
                "lastError": self._last_error,
                "startedAt": self._started_at or None,
            }

    def set_tempo(self, bpm: Any) -> dict[str, Any]:
        """Update the shared tempo without changing clock transport."""
        resolved_bpm = self.normalise_bpm(bpm)
        with self._lock:
            self._bpm = resolved_bpm
            return self.status()

    def start(self, bpm: Any) -> dict[str, Any]:
        resolved_bpm = self.normalise_bpm(bpm)
        with self._lock:
            self._bpm = resolved_bpm
            if self._running and self._thread is not None and self._thread.is_alive():
                return self.status()
            self._stop_event = threading.Event()
            self._running = True
            self._ticks_sent = 0
            self._dropped_ticks = 0
            self._send_errors = 0
            self._last_error = ""
            self._started_at = monotonic()
            self._thread = threading.Thread(
                target=self._run,
                args=(self._stop_event,),
                name="houston-midi-clock-output",
                daemon=True,
            )
            self._thread.start()
            return self.status()

    def stop(self) -> dict[str, Any]:
        with self._lock:
            thread = self._thread
            self._stop_event.set()
        if thread is not None and thread is not threading.current_thread():
            thread.join(timeout=2.0)
        with self._lock:
            if thread is None or not thread.is_alive():
                self._running = False
                self._thread = None
            return self.status()

    def _send(self, command: str) -> bool:
        try:
            self._sender(command)
            return True
        except Exception as exc:
            with self._lock:
                self._send_errors += 1
                self._last_error = str(exc)
            return False

    def _publish(self, command: str) -> None:
        if self._publisher is None:
            return
        status = {"START": 0xFA, "CLOCK": 0xF8, "STOP": 0xFC}[command]
        with self._lock:
            bpm = self._bpm
        self._publisher(SimpleNamespace(
            source="system-clock",
            kind=command.lower(),
            status=status,
            data=(status,),
            timestamp=monotonic(),
            fields={"bpm": bpm},
        ))

    def _run(self, stop_event: threading.Event) -> None:
        started = self._send("START")
        deadline = monotonic()
        try:
            if started:
                self._publish("START")
            while started and not stop_event.is_set():
                with self._lock:
                    interval = 60.0 / (self._bpm * MIDI_CLOCK_PPQN)
                now = monotonic()
                wait_seconds = deadline - now
                if wait_seconds > 0 and stop_event.wait(wait_seconds):
                    break
                now = monotonic()
                if now - deadline >= interval:
                    skipped = int((now - deadline) // interval)
                    with self._lock:
                        self._dropped_ticks += skipped
                    deadline += skipped * interval
                if self._send("CLOCK"):
                    with self._lock:
                        self._ticks_sent += 1
                    self._publish("CLOCK")
                deadline += interval
        finally:
            if started:
                self._send("STOP")
                # Release the local clock even if the hardware STOP send fails.
                self._publish("STOP")
            with self._lock:
                self._running = False
                self._thread = None

