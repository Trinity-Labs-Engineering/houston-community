# SPDX-License-Identifier: GPL-2.0-or-later
"""Recover a repeating moving reflection and bake its echoes into mono LTVIR.

The output-time path model follows NM2's sweep experiment. Only the offline
worker needs these calculations. Playback uses the existing direct engine.
"""
from pathlib import Path

import numpy as np
import soundfile as sf

FS = 48000


def basis(
    x: np.ndarray, frames: np.ndarray, origin: int, hz: float, lag: np.ndarray, offsets: np.ndarray
) -> np.ndarray:
    """Build [frames, paths × offsets] rows from mono x and absolute output frame indices."""
    if frames.min() < np.ceil(lag.max()) + offsets.max() or frames.max() >= len(x):
        raise ValueError("Insufficient history or invalid frame")
    if lag.min() + offsets.min() < 0:
        raise ValueError("Noncausal path")
    phase = ((frames - origin) * hz / FS % 1) * len(lag)
    ix = np.floor(phase).astype(int)
    weight = phase - ix
    out = np.zeros((len(frames), lag.shape[1], len(offsets)))
    for j, b in ((ix, 1 - weight), ((ix + 1) % len(lag), weight)):
        shift = lag[j]
        left = np.floor(shift).astype(int)
        r = shift - left
        lookup = frames[:, None, None] - left[:, :, None] - offsets
        for skip, w in ((0, 1 - r), (1, r)):
            out += x[lookup - skip] * (w * b[:, None])[:, :, None]
    return out.reshape(len(frames), -1)


def bake(lag: np.ndarray, offsets: np.ndarray, coeff: np.ndarray, length: int) -> np.ndarray:
    """Deposit [paths, coefficients] at fractional lags, yielding [phase, 1, length]."""
    if (
        coeff.shape != (lag.shape[1], len(offsets))
        or lag.min() + offsets.min() < 0
        or np.floor(lag.max()) + offsets.max() + 1 >= length
        or np.any(np.diff(offsets) != 1)
    ):
        raise ValueError("Invalid echo dimensions")
    ir = np.zeros((len(lag), 1, length))
    for j, b in enumerate(lag.T):
        left = np.floor(b).astype(int)
        r = b - left
        idx = left[:, None] + offsets
        for k, wt in ((0, 1 - r), (1, r)):
            ir[np.arange(len(lag))[:, None], 0, idx + k] += wt[:, None] * coeff[j]
    return ir


def fourier(phase: np.ndarray, orders: int) -> np.ndarray:
    """Real Fourier design matrix [time, DC + cosines + sines], phase in cycles."""
    w = np.exp(2j * np.pi * phase[:, None] * np.arange(1, orders + 1))
    return np.column_stack((np.ones(len(w)), w.real, w.imag))


def track(phase: np.ndarray, peaks: np.ndarray, dry: int, orders: int) -> tuple[np.ndarray, int]:
    """Robustly fit first-reflection delays in samples at their observed output phases."""
    a = fourier(phase, orders)
    target = peaks - dry
    keep = np.ones(len(peaks), dtype=bool)
    for _ in range(6):
        if keep.sum() < max(len(peaks) * 0.9, a.shape[1]):
            raise ValueError("Inconsistent first reflection")
        coeff = np.linalg.lstsq(a[keep], target[keep], rcond=None)[0]
        err = abs(target - a @ coeff)
        keep = err < max(1.5, 4 * np.median(err))
    if np.median(err) > 1 or not np.isfinite(coeff).all():
        raise ValueError("Unresolved first reflection")
    return coeff, int(keep.sum())


def feedback(coeff: np.ndarray, bins: int, count: int, dry: int, hz: float) -> np.ndarray:
    """Trace a varying feedback delay backwards to [output phase, path] input lags."""
    phase = np.arange(bins) / bins
    pos = np.zeros((bins, count))
    for j in range(1, count):
        previous = pos[:, j - 1]
        design = fourier((phase - previous * hz / FS) % 1, len(coeff) // 2)
        pos[:, j] = previous + design @ coeff
    if np.any(np.diff(pos, axis=1) <= 0):
        raise ValueError("Nonpositive feedback delay")
    return pos + dry


def reflections(clicks: np.ndarray, starts: np.ndarray, origin: int, hz: float, bins: int,
                length: int) -> tuple[np.ndarray, int]:
    """Find the fixed path and require a resolvable periodic sweep in [click, lag] data."""
    fixed = np.abs(np.median(clicks, axis=0))
    dry = int(fixed.argmax())
    first = dry + 64
    if dry < 12 or first + 3 >= clicks.shape[1] or fixed[dry] < 1e-6:
        raise ValueError("No separate direct path")
    if (starts[-1] - starts[0]) * hz < 2 * FS:
        raise ValueError("Fewer than two sweep periods")
    window = np.abs(clicks[:, first:])
    k = window[:, 1:-1].argmax(axis=1) + 1
    i = np.arange(len(k))
    a, b, c = (window[i, k + j] for j in (-1, 0, 1))
    if np.median(b) < 0.1 * fixed[dry] or np.std(k) < 4:
        raise ValueError("No strong moving reflection")
    denom = a - 2 * b + c
    fraction = np.divide(0.5 * (a - c), denom, out=np.zeros_like(b), where=denom < -1e-12)
    peaks = first + k + np.clip(fraction, -0.5, 0.5)
    phase = (starts - origin + peaks) * hz / FS % 1
    curve, kept = track(phase, peaks, dry, 12)
    lag = feedback(curve, bins, 9, dry, hz)
    lag = lag[:, lag.max(axis=0) < length - 36]
    if lag.shape[1] < 2 or np.ptp(lag[:, 1]) < 8:
        raise ValueError("Motion outside supported window")
    return lag, kept


def estimate(folder: Path, scores: dict, period: float) -> tuple[np.ndarray, dict]:
    """Fit 48 coefficients per path on the independent eight-second noise probe."""
    cfg = scores["session"]
    dc, origin = scores["measurement"]["dc"], scores["phase_origin_samples"]
    scale, hz = scores["artemis"]["playback_scale"], FS / period
    s = np.array(cfg["onsets"][:-1])
    n = cfg["N"]
    # Bound the legacy 4096-phase schedules to the same scratch as Extended.
    step = max(1, n // 1024)
    s = s[::step]
    amp = np.repeat(cfg["amplitudes"], n)[::step]
    with sf.SoundFile(folder / "take-return.wav") as wet:
        clicks = np.empty((len(s), cfg["L"]))
        for i, start in enumerate(s):
            wet.seek(start + cfg["delay"])
            clicks[i] = (wet.read(cfg["L"]) - dc) / amp[i]
    bins = min(n, 1024)
    length = 4096 if n >= 1024 else cfg["L"]
    lag, kept = reflections(clicks, s, origin, hz, bins, length)
    del clicks
    a, b = cfg["extra"]["train"]
    x, _ = sf.read(folder / "take-send.wav", start=a - length, stop=b)
    y, _ = sf.read(folder / "take-return.wav", start=a + cfg["delay"], stop=b + cfg["delay"])
    offsets = np.arange(-12, 36)
    size = lag.shape[1] * len(offsets)
    gram, rhs = np.zeros((size, size)), np.zeros(size)
    rows = np.arange(length, len(x), 8)
    for j in range(0, len(rows), 1024):
        frames = rows[j:j + 1024]
        g = basis(x, frames, origin - a + length, hz, lag, offsets)
        gram += g.T @ g
        rhs += g.T @ ((y[frames - length] - dc) * scale)
    gram.flat[::size + 1] += 0.001 * np.diag(gram).mean()
    coeff = np.linalg.solve(gram, rhs).reshape(lag.shape[1], -1)
    if not np.isfinite(coeff).all():
        raise ValueError("Unstable path fit")
    return bake(lag, offsets, coeff, length), dict(paths=len(coeff), kept_clicks=kept, hz=hz)
