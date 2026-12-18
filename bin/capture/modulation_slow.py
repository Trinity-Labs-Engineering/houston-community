# SPDX-License-Identifier: GPL-2.0-or-later
"""Confirm slow, harmonically rich modulation before scheduling either pass."""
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
    if width != studio.SHORT or not 0 < bounds[0] < bounds[1] or n * width * bounds[0] <= studio.FS:
        raise ValueError("Insufficient pilot span")
    data = tiles - tiles.mean(axis=0)
    power = (abs(np.fft.rfft(data, 2 * n, axis=0)) ** 2).sum(axis=1)
    power[1:-1] *= 2
    freq = np.fft.rfftfreq(2 * n, width / studio.FS)
    if not np.isfinite(power.sum()) or power.sum() <= 0:
        raise ValueError("No modulation evidence")

    def loss(hz: float) -> float:
        return -float(np.cos((2 * np.pi / hz) * freq) @ power)

    chosen = minimize_scalar(loss, method="bounded", bounds=bounds, options={"xatol": 1e-12})
    rate = float(chosen.x)
    overlap = n - studio.FS / (width * rate)
    return rate, float(-chosen.fun / power.sum() * n / overlap)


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
    # A moving reflection can put most pilot power in high harmonics.
    # Derive harmonic orders from the observed peaks, never a pedal name.
    strongest = peaks.max()
    tiles = x.reshape(-1, studio.SHORT)[20:]
    for h in range(int(np.ceil(strongest / 0.15)), int(strongest / 0.105) + 1):
        guess = strongest / h
        orders = np.rint(peaks / guess).astype(int)
        if (len(set(orders)) < 4 or min(orders) < 1 or np.gcd.reduce(orders) != 1
                or max(abs(orders * guess - peaks)) > 0.009):
            continue
        center = float(orders @ peaks / (orders @ orders))
        bounds = (center - 0.00035, center + 0.00035)
        fits = [period_fit(part, bounds) for part in (tiles, tiles[:2320], tiles[-2320:])]
        rates, corr = np.asarray(fits).T
        if (0.105 <= rates[0] < 0.15 and min(corr) >= 0.90 and np.ptp(rates) <= 0.00002
                and max(abs(rates[0] * orders - peaks)) <= 0.005):
            return dict(hz=float(rates[0]), slow=True, peaks_hz=peaks.tolist(),
                        orders=orders.tolist(), fits=fits)
    return None


def plan(cfg: dict) -> studio.Plan:
    """Construct both passes at the verified fundamental, using original LTVIR spacing."""
    hz = cfg["clock"]["hz"]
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
