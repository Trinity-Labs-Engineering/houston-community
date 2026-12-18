# SPDX-License-Identifier: GPL-2.0-or-later
"""Fit two independent repeating motions in the existing mono LTVIR basis format."""

from copy import deepcopy
import json
import tempfile
from dataclasses import replace
from pathlib import Path
from time import monotonic

import numpy as np
import soundfile as sf
from scipy.optimize import minimize_scalar
from scipy.signal import lfilter
from vir import studio
from vir.bank import Bank, Mixing, write_vir
from vir.characterise import finite_db
from vir.measured import SHORT, clocks, harmonics
from vir.studio_worker import predict, read, send, store

if __package__:
    from .modulation_quality import calibration, colour_filter, filter_rows
else:
    from modulation_quality import calibration, colour_filter, filter_rows

FS = 48000
PROBE = "two independent clocks"


def detect(wet, delay):
    """Require two distinct recurring rates and independent low/high motion."""
    studio.check_return(wet, 2 * studio.LEAD + SHORT * studio.REPEATS)
    y = wet[studio.LEAD + delay :][: SHORT * studio.REPEATS]
    details = {}
    rates = clocks(y[:, None], evidence=details)
    if len(rates) != 2 or not all(0.15 <= r <= 12 for r in rates):
        return None
    if details["primary_fraction"] + details["secondary_improvement"] < 0.75:
        return None
    # Separate the low-frequency rotor from the faster moving treble path.
    tiles = y.reshape(-1, SHORT)[16:]
    t = np.arange(len(tiles)) * SHORT / FS
    spectrum = np.fft.rfft(tiles - tiles.mean(0), axis=1)
    window = np.hanning(len(t))

    def fraction(band, hz, orders):
        v = spectrum[:, band]
        data = np.c_[v.real, v.imag]
        weighted = data * window[:, None]
        energy = np.sum(data * weighted)
        if energy <= 1e-12:
            return 0.0
        terms = harmonics(t, hz * np.array(orders))
        return float(np.sum((terms.T @ weighted) ** 2) * 2 / window.sum() / energy)

    low = [fraction(slice(1, 5), r, [1]) for r in rates]
    i = int(np.argmax(low))
    drum = float(rates[i])
    horn = float(rates[1 - i])
    richness = fraction(slice(5, 25), horn, range(2, 13))
    if low[i] < 0.45 or richness < 0.25 or abs(drum - horn) < 0.025:
        return None
    return dict(
        details,
        hz=drum,
        detected=[drum, horn],
        bass_fraction=low[i],
        treble_fraction=richness,
    )


def schedule(folder, guitar):
    cfg = json.loads((folder / "session.json").read_text())
    if (
        cfg.get("grid") != "detail"
        or not cfg.get("external")
        or cfg.get("channels", 1) != 1
    ):
        return False
    clock = detect(read(folder / "pilot-return.wav"), cfg["delay"])
    if clock is None:
        return False
    # Irregular spacing samples both motions without synchronising to either.
    rng = np.random.default_rng(91774)
    n = 768
    length = 1536
    starts = studio.LEAD + np.r_[0, np.cumsum(rng.integers(1750, 2550, 2 * n))]
    first = int(starts[-1]) + length + studio.LEAD
    plan = studio.Plan(
        n,
        length,
        FS / clock["hz"],
        1,
        starts,
        first,
        first + 2 * FS + studio.LEAD,
        first + 5 * FS,
        first + 12 * FS,
    )
    cfg.update(
        clock=clock,
        N=n,
        L=length,
        fs=FS,
        seed=studio.SEED,
        R=2,
        period_samples=plan.period,
        sections=plan.sections(),
        frames=plan.frames,
        probe=PROBE,
        amplitudes=[0.125, 0.25],
        onsets=starts.tolist(),
    )
    store(folder / "session.json", cfg)
    send(folder, "take", plan.audio(read(guitar)))
    return True


def extract(p):
    cfg = json.loads((p / "session.json").read_text())
    x = read(p / "take-send.wav")
    wet = read(p / "take-return.wav")
    studio.check_return(wet, cfg["frames"])
    y = wet[cfg["delay"] :]
    dc = float(y[12000:24000].mean())
    y -= dc
    anchor = cfg["sections"]["Select N and L"]
    starts = np.array(cfg["onsets"][:-1])
    raw = y[starts[:, None] + np.arange(cfg["L"])]
    amp = x[starts]
    t = (starts - anchor) / FS
    return cfg, x, y, dc, t, raw, amp


def design(t, rates, counts):
    freqs = np.concatenate([r * np.arange(1, k + 1) for r, k in zip(rates, counts)])
    return np.column_stack((np.ones(len(t)), harmonics(t, freqs))), freqs


def tune(t, raw, amp, initial):
    # Use a small set of projections for rate estimation, leaving the scored passages untouched.
    rates = np.array(initial, dtype=float)
    spec = np.fft.rfft(raw, n=2304, axis=1)
    bass = spec[:, 1:41:2]
    treble = spec[:, 41:510:9]
    low = np.c_[bass.real, bass.imag]
    wide = np.c_[low, treble.real, treble.imag]
    for counts, width in [((5, 9), 0.009), ((7, 27), 0.00075), ((8, 46), 0.00008)]:
        for i in [1, 0]:
            center = rates[i]
            part = low if i == 0 else wide

            def loss(r, i=i, counts=counts, part=part):
                h = rates.copy()
                h[i] = r
                a = design(t, h, counts)[0] * amp[:, None]
                b = a.T @ part
                return -np.sum(b * np.linalg.solve(a.T @ a, b))

            # Resolve the main lobe before doing a local search.
            span = width if i == 0 else width / 5
            if width == 0.009:
                grid = np.linspace(center - span, center + span, 31)
                center = grid[np.argmin([loss(r) for r in grid])]
                span = span / 12
            fit = minimize_scalar(
                loss,
                bounds=(center - span, center + span),
                method="bounded",
                options={"xatol": 1e-11},
            )
            rates[i] = float(fit.x)
    return list(map(float, rates))


def solve(t, raw, amp, rates, counts):
    # A click starts at input phase. The player chooses its coefficients
    # at output time, so rotate each harmonic by the lag of that tap.
    A, f = design(t, rates, counts)
    A *= amp[:, None]
    gram = A.T @ A
    if np.linalg.cond(gram) > 1e7:
        raise ValueError("The two rotation speeds cannot be separated reliably.")
    coef = np.linalg.solve(gram, A.T @ raw)
    lag = np.arange(raw.shape[1]) / FS
    rot = (coef[1::2] - 1j * coef[2::2]) * np.exp(-2j * np.pi * f[:, None] * lag)
    coef[1::2], coef[2::2] = rot.real, -rot.imag
    return coef


def compress(coef, rates, counts, K, L, N):
    mat = coef[:, :L]
    u, s, v = np.linalg.svd(mat, full_matrices=False)
    basis = v[:K]
    w = u[:, :K] * s[:K]
    tables = []
    at = 1
    for i, k in enumerate(counts):
        orders = np.arange(1, k + 1)
        tab = harmonics(np.arange(N) / N, orders) @ (
            w[at : at + 2 * k] / np.repeat(np.sinc(orders / N) ** 2, 2)[:, None]
        )
        if i == 0:
            tab += w[0]
        tables.append(tab)
        at += 2 * k
    return Bank(
        basis[:, None, :].copy(),
        FS,
        FS / rates[0],
        mixing=Mixing(rates, [rates[0]], np.array([tables])),
    )


class PlaybackLimit(ValueError):
    """A rotation basis could not be shortened enough for the live player."""


def localize(bank):
    """Concentrate long tails into a few filters for the direct player.

    An orthogonal change of basis leaves the rendered response invariant.
    The player skips exact zero padding, so discard only low-energy edges.
    The final bank must still pass independent validation after trimming.
    """
    taps = bank.ir[:, 0]
    weights = bank.mixing.tables.reshape(-1, len(taps))
    energy = taps**2 * np.mean(weights**2, axis=0)[:, None]
    width = 224
    peak = int(np.convolve(energy.sum(0), np.ones(width), mode="valid").argmax())
    outside = np.r_[0:peak, peak + width : taps.shape[1]]
    rotation, _, _ = np.linalg.svd(taps[:, outside], full_matrices=False)
    taps[:] = rotation.T @ taps
    weights[:] = weights @ rotation
    power = taps**2 * np.mean(weights**2, axis=0)[:, None]
    threshold = 5e-5 * power.sum() / (2 * len(taps))
    left = np.cumsum(power, axis=1)
    right = np.cumsum(power[:, ::-1], axis=1)[:, ::-1]
    taps[(left < threshold) | (right < threshold)] = 0
    active = sum(int(np.ptp(np.flatnonzero(row))) + 1 for row in taps if np.any(row))
    if active > 24576:
        raise PlaybackLimit("Two moving responses are too long for live playback.")
    return active


def select(folder, renderer, raw, amp, t, rates, x, y, *, compact=False):
    """Rank candidates on independent full-band and bass-weighted validation."""
    best = None
    trials = []

    def score(z):
        def bass(v):
            return lfilter([1, -0.5], [1, -0.989], v)

        return finite_db(y[FS:], z[FS:]) + finite_db(bass(y[FS:]), bass(z[FS:]))

    def render(b):
        with tempfile.TemporaryDirectory(dir=folder) as tmp:
            path = Path(tmp) / "rotation.vir"
            write_vir(path, b)
            return predict(renderer, path, x, 0.0)

    for counts in [(5, 32), (8, 46)]:
        coef = solve(t, raw, amp, rates, counts)
        for rank in ([24, 32, 40, 56] if compact else [40, 56]):
            (folder / "status.txt").write_text(
                f"Checking two motions with {rank} filters"
            )
            bank = compress(coef, rates, counts, K=rank, L=1024, N=512)
            z = render(bank)
            candidates = [("original", bank, z)]
            kernel = colour_filter(y, z)
            if kernel is not None:
                corrected = replace(bank, ir=filter_rows(bank.ir, *kernel))
                candidates.append(("response", corrected, render(corrected)))
            for method, b, m in candidates:
                active = None
                if compact:
                    # Original and corrected candidates share mixing tables.
                    # The basis rotation must not mutate their siblings.
                    b = deepcopy(b)
                    try:
                        active = localize(b)
                    except PlaybackLimit:
                        continue
                    m = render(b)
                objective = score(m)
                row = {
                    "harmonics": list(counts),
                    "rank": rank,
                    "correction": method,
                    "objective": objective,
                    "validation_db": finite_db(y, m),
                    "second_db": finite_db(y[FS:], m[FS:]),
                }
                if compact:
                    row.update(active_taps=active)
                trials.append(row)
                if best is None or objective < best[0] - 0.05:
                    best = objective, b, row
    if best is None:
        raise PlaybackLimit("Two moving responses are too long for live playback.")
    return best[1], best[2], trials


def fit(folder, renderer):
    start = monotonic()
    cfg, x, y, dc, t, raw, amp = extract(folder)
    if len(x) != cfg["frames"] or not np.all(np.isfinite(x)):
        raise ValueError("Incomplete modulation recording.")
    (folder / "status.txt").write_text("Measuring both rotation speeds")
    anchor = cfg["sections"]["Select N and L"]
    rates = tune(t, raw, amp, cfg["clock"]["detected"])
    val = slice(anchor, anchor + 2 * FS)
    bank, winner, trials = select(folder, renderer, raw, amp, t, rates, x[val], y[val])
    if winner["second_db"] > -12:
        raise ValueError(
            "The two motions do not repeat reliably. Check rate and drive."
        )
    retry = False
    try:
        active = localize(bank)
        if cfg.get("fitMode") == "enhanced":
            with tempfile.TemporaryDirectory(dir=folder) as tmp:
                preview = Path(tmp) / "preview.vir"
                write_vir(preview, bank)
                check = finite_db(y[val], predict(renderer, preview, x[val], 0.0))
                if check > winner["validation_db"] + 0.5:
                    raise PlaybackLimit("The compact rotation model lost too much detail.")
    except PlaybackLimit:
        if cfg.get("fitMode") != "enhanced":
            raise
        bank, winner, alternatives = select(
            folder, renderer, raw, amp, t, rates, x[val], y[val], compact=True
        )
        trials.extend(alternatives)
        retry = True
        active = winner["active_taps"]
        if winner["second_db"] > -12:
            raise ValueError("The compressed motions do not repeat reliably.")
    scale = calibration(folder, cfg)
    bank.ir *= scale
    measurement = {
        "dc": dc,
        "noise_rms": float(y[12000:24000].std()),
        "return_peak": float(np.max(abs(y))),
    }
    details = {
        "method": "dual rotation",
        "playback_scale": scale,
        "rates_hz": rates,
        "active_taps": active,
        "compact_retry": retry,
        "selected": winner,
    }
    bank.source.update(
        session=cfg,
        measurement=measurement,
        phase_origin_samples=anchor,
        artemis=details,
    )
    scores = dict(**bank.source, N=bank.bins, L=bank.ir.shape[2], trials=trials)
    with tempfile.TemporaryDirectory(dir=folder) as tmp:
        path = Path(tmp) / "chosen.vir"
        write_vir(path, bank)
        for key, section, n in [
            ("validation_db", "Select N and L", 2),
            ("test_db", "Test on new noise", 2),
            ("guitar_db", "Record guitar for A/B", 6),
        ]:
            j = cfg["sections"][section]
            sl = slice(j, j + n * FS)
            # Keep whole cycles because the second clock is independent.
            predicted = (
                predict(renderer, path, x[sl], (j - anchor) / bank.period_samples)
                / scale
            )
            scores[key] = finite_db(y[sl], predicted)
            if key == "validation_db" and scores[key] > winner["validation_db"] + 0.5:
                raise ValueError("The compact rotation model lost too much detail.")
            if scores[key] > -12 or not np.isfinite(predicted).all():
                raise ValueError(
                    "The two motions did not match the independent recording."
                )
            if key == "guitar_db":
                for name, data in [("original", y[sl]), ("model", predicted)]:
                    sf.write(folder / (name + ".wav"), data, FS, subtype="FLOAT")
        scores["artemis"]["elapsed_s"] = monotonic() - start
        store(folder / "scores.json", scores)
        path.rename(folder / "candidate.vir")
