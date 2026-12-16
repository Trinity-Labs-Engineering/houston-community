"""Per-device expression ranges. Only load or save on setup, never in the event path."""
from collections import deque
from dataclasses import dataclass, field
import json
import os
from pathlib import Path
import tempfile
from time import monotonic

IDENTITY = (0, 127)
MIN_SPAN = 32


def correct(value, limits):
    low, high = limits
    span = high - low
    return (2 * min(span, max(0, value - low)) * 127 + span) // (2 * span)


def valid(pair):
    return (isinstance(pair, (list, tuple)) and len(pair) == 2
            and all(type(n) is int and 0 <= n <= 127 for n in pair)
            and pair[1] - pair[0] >= MIN_SPAN)


class Ranges:
    def __init__(self, path=Path("/data/artemis/state/expression-calibration.json")):
        self.path = path
        self.values = {1: IDENTITY, 2: IDENTITY}
        try:
            doc = json.loads(path.read_text())
            if isinstance(doc, dict) and doc.get("version") == 1:
                for jack in (1, 2):
                    pair = doc.get(f"EXP{jack}")
                    if valid(pair):
                        self.values[jack] = tuple(pair)
        except (OSError, ValueError, RecursionError):
            pass

    def save(self, pedal, limits):
        if pedal not in (1, 2) or not valid(limits):
            raise ValueError("Invalid pedal range.")
        values = {**self.values, pedal: limits}
        doc = {"version": 1, "EXP1": values[1], "EXP2": values[2]}
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile("w", dir=self.path.parent, delete=False) as out:
            temp = Path(out.name)
            try:
                json.dump(doc, out)
                out.flush()
                os.fsync(out.fileno())
                os.replace(temp, self.path)
            finally:
                temp.unlink(missing_ok=True)
        self.values = values


@dataclass
class Capture:
    owner: object
    client: object
    pedal: int
    expires: float = field(default_factory=lambda: monotonic() + 90)
    samples: deque = field(default_factory=lambda: deque(maxlen=4))
    heel: int | None = None
    toe: int | None = None
    # Current position is independent of the four samples used for learning.
    raw: int | None = None
    event_revision: int = 0

    def observe(self, raw):
        if type(raw) is int and 0 <= raw <= 127:
            self.raw = raw
            self.event_revision += 1

    def read(self, raw, saved):
        self.raw = raw
        self.samples.append(raw)
        stable = len(self.samples) == 4 and max(self.samples) - min(self.samples) <= 2
        if stable:
            median = sum(sorted(self.samples)[1:3]) // 2
            if self.heel is None:
                self.heel = median
                self.samples.clear()
            elif abs(median - self.heel) >= MIN_SPAN:
                self.toe = median
        # A partial sweep can look valid. Require a held endpoint at review.
        if self.toe is not None and (not stable or abs(self.toe - raw) > 2):
            self.toe = None
        limits = self.limits() if self.toe is not None else saved
        return dict(raw=raw, corrected=correct(raw, limits), heel=self.heel, toe=self.toe,
                    low=saved[0], high=saved[1], minimum=MIN_SPAN)

    def limits(self):
        if self.heel is None or self.toe is None:
            raise ValueError("Hold both ends of a full sweep before saving.")
        return tuple(sorted((self.heel, self.toe)))
