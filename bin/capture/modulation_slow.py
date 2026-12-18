# SPDX-License-Identifier: GPL-2.0-or-later
"""Confirm a hidden fundamental in harmonically rich modulation before scheduling either pass."""
from pathlib import Path

import numpy as np
from scipy.optimize import minimize_scalar
from vir import studio
from vir.measured import clocks
from vir.phase import interleaved_schedule
from vir.studio_worker import read, send, store


def period_fit(tiles: np.ndarray, bounds: tuple[float, float]) -> tuple[float, float]:
    """Measure Hz and overlap-normalised correlation of repeated 251-frame pilot tiles."""
    n, width = tiles.shape
    if width != studio.SHORT or not 0 < bounds[0] <= bounds[1] or n * width * bounds[0] <= studio.FS:
        raise ValueError("Insufficient pilot span")
    data = tiles - tiles.mean(axis=0)
    # A raw autocorrelation favours shorter lags. Normalise *inside*
    # the search by the actual energy of both overlapping segments.
    # Taper the finite record so the sub-tile shift has no hard edges.
    window = np.hanning(n)
    power = (abs(np.fft.rfft(data * window[:, None], 2 * n, axis=0)) ** 2).sum(axis=1)
    energy = np.fft.rfft((data ** 2).sum(axis=1) * window, 2 * n)
    norm = (energy * np.fft.rfft(window, 2 * n).conj()).real
    power[1:-1] *= 2
    norm[1:-1] *= 2
    freq = np.fft.rfftfreq(2 * n, width / studio.FS)
    if not np.isfinite(power.sum()) or power.sum() <= 0:
        raise ValueError("No modulation evidence")

    def loss(hz: float) -> float:
        phase = np.cos((2 * np.pi / hz) * freq)
        denom = float(phase @ norm)
        return -float(phase @ power) / denom if denom > 1e-12 * power.sum() else 1.0

    if bounds[0] == bounds[1]:
        return bounds[0], -loss(bounds[0])
    chosen = minimize_scalar(loss, method="bounded", bounds=bounds, options={"xatol": 1e-12})
    rate = float(chosen.x)
    return rate, float(-chosen.fun)


def peak_centres(tiles: np.ndarray, peaks: np.ndarray) -> np.ndarray:
    """Locate pilot lines in Hz to better than the coarse FFT bin spacing."""
    t = np.arange(len(tiles)) * (2 * np.pi * studio.SHORT / studio.FS)
    data = (tiles - tiles.mean(axis=0)) * np.hanning(len(tiles))[:, None]

    def loss(hz: float) -> float:
        phase = t * hz
        return -float(np.sum((np.cos(phase) @ data) ** 2 + (np.sin(phase) @ data) ** 2))

    return np.array([minimize_scalar(loss, method="bounded", bounds=(p - 0.006, p + 0.006),
                                     options={"xatol": 1e-10}).x for p in peaks])


def confirmed_period(tiles: np.ndarray, bounds: tuple[float, float]) -> tuple[list, list]:
    """Cross-check one-cycle estimates with broadband repeats on all three windows."""
    def windows(data):
        return data, data[:2320], data[-2320:]

    direct = [period_fit(part, bounds) for part in windows(tiles)]
    if min(c for _, c in direct) >= 0.90 or bounds[0] < 0.20:
        return direct, []
    # A steep sweep can move the treble by more than a cycle between
    # adjacent pilot tiles. Estimate timing below 9.6 kHz and require
    # the complete bandwidth to agree at twice that exact lag. A good
    # low-band fit alone must never qualify a measurement.
    spectrum = np.fft.rfft(tiles, axis=1)
    spectrum[:, 51:] = 0
    low = np.fft.irfft(spectrum, n=studio.SHORT, axis=1)
    fit = [period_fit(part, bounds) for part in windows(low)]
    if min(c for _, c in fit) < 0.98 or np.ptp([hz for hz, _ in fit]) > 0.00002:
        return direct, []
    half = fit[0][0] / 2
    repeat = [period_fit(part, (half, half))[1] for part in windows(tiles)]
    return (fit, repeat) if min(repeat) >= 0.90 else (direct, [])


def detect(wet: np.ndarray, delay: int) -> dict | None:
    """Require a unique fundamental, consistent repeated tiles and three agreeing windows."""
    studio.check_return(wet, 2 * studio.LEAD + studio.SHORT * studio.REPEATS)
    if not 0 <= delay < studio.MAX_LATENCY:
        return None
    start = studio.LEAD + delay
    x = wet[start:start + studio.SHORT * studio.REPEATS]
    evidence = {}
    clocks(x[:, None], evidence=evidence)
    peaks = np.asarray(evidence["peaks_hz"])
    if len(peaks) < 4:
        return None
    # A moving reflection or a stepped envelope can put nearly all pilot
    # power in overtones. Check the shortest plausible period first. Four
    # distinct positive harmonic orders imply a highest order of at least 4.
    # Derive harmonic orders from the observed peaks, never a pedal name.
    highest = peaks.max()
    tiles = x.reshape(-1, studio.SHORT)[20:]
    for h in range(4, int((highest + 0.005) / 0.105) + 1):
        guess = highest / h
        orders = np.rint(peaks / guess).astype(int)
        if (len(set(orders)) < 4 or min(orders) < 1 or np.gcd.reduce(orders) != 1
                or max(abs(orders * guess - peaks)) > 0.009):
            continue
        center = float(orders @ peaks / (orders @ orders))
        bounds = (center - 0.00035, center + 0.00035)
        fits, repeat = confirmed_period(tiles, bounds)
        rates, corr = np.asarray(fits).T
        if (0.105 <= rates[0] <= 12 and min(corr) >= 0.90 and np.ptp(rates) <= 0.00002
                and max(abs(rates[0] * orders - peaks)) <= 0.005):
            # Unrelated clocks can almost coincide for a single period.
            # Check the line centres across the entire pilot before accepting.
            lines = peak_centres(tiles, peaks)
            if max(abs(rates[0] * orders - lines)) > 0.001:
                continue
            hz = float(rates[0])
            return dict(hz=hz, slow=hz < 0.15, peaks_hz=peaks.tolist(),
                        lines_hz=lines.tolist(), orders=orders.tolist(), fits=fits,
                        double_period_correlation=repeat)
    return None


def plan(cfg: dict) -> studio.Plan:
    """Construct both passes at the verified fundamental, using original LTVIR spacing."""
    hz = cfg["clock"]["hz"]
    if hz >= 0.15:
        return studio.plan(cfg["profile"], hz, 10 ** (cfg["trim_db"] / 20))
    if not 0.105 <= hz < 0.15:
        raise ValueError("Invalid slow modulation rate")
    n, length = studio.PROFILES[cfg["profile"]]
    period = studio.FS / hz
    starts = studio.LEAD + interleaved_schedule(period, n, length + 64, 2).onsets
    first = int(starts[-1]) + length + studio.LEAD
    return studio.Plan(n, length, period, 10 ** (cfg["trim_db"] / 20), starts, first,
                       first + 2 * studio.FS + studio.LEAD, first + 5 * studio.FS,
                       first + 12 * studio.FS)


def schedule(folder: Path, guitar: Path, cfg: dict) -> bool:
    """Retry an ambiguous mono pilot without bypassing any click or holdout checks."""
    if not cfg.get("external") or cfg.get("channels", 1) != 1:
        return False
    clock = detect(read(folder / "pilot-return.wav"), cfg["delay"])
    if clock is None:
        return False
    cfg["clock"] = clock
    p = plan(cfg)
    cfg.update(N=p.n, L=p.length, fs=studio.FS, seed=studio.SEED, R=2,
               period_samples=p.period, sections=p.sections(), frames=p.frames,
               probe="interleaved clicks", amplitudes=[0.125 * p.trim, 0.25 * p.trim],
               onsets=p.starts.tolist())
    store(folder / "session.json", cfg)
    send(folder, "take", p.audio(read(guitar)))
    return True
