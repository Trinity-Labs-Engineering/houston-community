# SPDX-License-Identifier: GPL-2.0-or-later
"""Validate mono refinements and remove measurement gain from new Artemis banks."""

import json
import shutil
import tempfile
from dataclasses import replace
from pathlib import Path
from time import monotonic

import numpy as np
import soundfile as sf
from scipy.linalg import solve_toeplitz
from scipy.ndimage import gaussian_filter1d
from scipy.signal import correlate, fftconvolve
from vir.bank import read_vir, write_vir
from vir.characterise import finite_db
from vir.studio_worker import predict, store

FS = 48000


def loop_gain(dry, wet, delay):
    """Estimate signed gain through the two timing bursts, ignoring filter edges."""
    freq = np.fft.rfftfreq(4096, 1 / FS)
    band = (freq >= 200) & (freq <= 1200)
    gains = []
    for start in (4800, 24000):
        x = np.fft.rfft(dry[start : start + 4096])[band]
        y = np.fft.rfft(wet[start + delay : start + delay + 4096])[band]
        keep = abs(x) > 0.2 * np.median(abs(x))
        if keep.sum() < 32:
            return None
        ratio = y[keep] / x[keep]
        magnitude = np.median(abs(ratio))
        signed = np.median(ratio.real)
        if not np.isfinite(magnitude) or abs(signed) < 0.9 * magnitude or magnitude < 1e-6:
            return None
        gains.append(float(np.copysign(magnitude, signed)))
    if abs(gains[0] / gains[1] - 1) > 0.05:
        return None
    return sum(gains) / 2


def calibration(folder, session):
    # The loop send WAV is unity reference. Its return already includes send
    # attenuation, but has no post-ADC trim. Do not apply the send twice.
    dry, _ = sf.read(folder / "loop-send.wav")
    wet, _ = sf.read(folder / "loop-return.wav")
    gain = loop_gain(dry, wet, session["delay"])
    if gain is None:
        return 1.0
    scale = 1 / (gain * 10 ** (session["return_db"] / 20))
    # A healthy loop measures about -0.46 at unity send. With little
    # return trim, even this can need slightly more than 2x correction.
    # Allow that only when the measured loop supports it. Keep the bound
    # on gain and never compensate the bank for send attenuation twice.
    unity_gain = abs(gain) * 10 ** (-session.get("send_db", 0) / 20)
    limit = 2.25 if 0.4 <= unity_gain <= 0.55 else 2.0
    return scale if 0.0625 <= abs(scale) <= limit else 1.0


def passage(folder, scores, name, seconds):
    cfg = scores["session"]
    start = cfg["sections"][name]
    with sf.SoundFile(folder / "take-send.wav") as dry, sf.SoundFile(folder / "take-return.wav") as wet:
        dry.seek(start)
        wet.seek(start + cfg["delay"])
        x = dry.read(FS * seconds)
        y = wet.read(FS * seconds) - scores["measurement"]["dc"]
    return x, y, start - scores["phase_origin_samples"]


def colour_filter(reference, model):
    """Fit a short regularised correction on the first validation second only."""
    # Allow small phase advances, but keep the measured transfer causal.
    pre, post = 40, 256
    z = model[:FS]
    residual = reference[:FS] - z
    auto = correlate(z, z)[FS - 1 : FS + pre + post].copy()
    cross = correlate(residual, z)[FS - 1 - pre : FS + post]
    if auto[0] <= 1e-12:
        return None
    auto[0] *= 1.0005
    try:
        kernel = solve_toeplitz(auto, cross)
    except np.linalg.LinAlgError:
        return None
    kernel[pre] += 1
    if not np.all(np.isfinite(kernel)) or np.max(abs(np.fft.rfft(kernel, 2048))) > 5:
        return None
    return kernel, pre


def filter_rows(ir, kernel, pre):
    """Convolve taps in bounded batches without moving the bank's time origin."""
    out = np.empty_like(ir)
    for start in range(0, len(ir), 64):
        rows = ir[start : start + 64]
        result = fftconvolve(rows, kernel[None, None, :], axes=2)
        out[start : start + 64] = result[:, :, pre : pre + ir.shape[2]]
    return out


def alternatives(bank, reference, model):
    # A mixing basis is not a phase grid. Avoid modifying specialised clocks
    # or unvalidated rate slices using only nominal-speed validation audio.
    if bank.mixing or bank.rates or bank.dial_hz is not None:
        return
    h = bank.ir
    yield "circular", (np.roll(h, 1, 0) + 2 * h + np.roll(h, -1, 0)) / 4
    yield "gaussian", gaussian_filter1d(h, 2.0, axis=0, mode="wrap")
    correction = colour_filter(reference, model)
    if correction is not None:
        yield "response", filter_rows(h, *correction)


def validate_candidate(folder, renderer, bank, scores):
    """Select with validation noise only, leaving the original bank on ties."""
    x, y, elapsed = passage(folder, scores, "Select N and L", 2)
    phase = (elapsed / bank.period_samples) % 1
    stock = predict(renderer, folder / "candidate.vir", x, phase)

    def errors(z):
        return [finite_db(y[:FS], z[:FS]), finite_db(y[FS:], z[FS:]), finite_db(y, z)]

    trials = {"stock": errors(stock)}
    selected, best = "stock", bank
    for name, h in alternatives(bank, y, stock):
        trial = replace(bank, ir=h)
        with tempfile.TemporaryDirectory(dir=folder) as tmp:
            path = Path(tmp) / "trial.vir"
            write_vir(path, trial)
            trials[name] = errors(predict(renderer, path, x, phase))
        first, second, total = trials[name]
        # The response kernel has seen the first second. Require a larger
        # independent improvement before accepting that extra freedom.
        margin = 0.5 if name == "response" else 0.10
        if (
            first < trials["stock"][0] - 0.02
            and second < trials["stock"][1] - margin
            and second < trials[selected][1]
            and total < trials["stock"][2]
        ):
            selected, best = name, trial
    return best, selected, trials


def refine(folder: Path, renderer: Path):
    """Publish a phase- and level-consistent bank, reference and fresh scores."""
    started = monotonic()
    path = folder / "candidate.vir"
    scores = json.loads((folder / "scores.json").read_text())
    bank = read_vir(path)
    if bank.layout != "mono" or not scores["session"].get("external"):
        return
    (folder / "status.txt").write_text("Checking response and playback level")
    chosen, method, trials = validate_candidate(folder, renderer, bank, scores)
    scale = calibration(folder, scores["session"])
    details = {"method": method, "playback_scale": scale, "validation_halves_and_full_db": trials}
    chosen.source["artemis"] = {"method": method, "playback_scale": scale}
    chosen.ir *= scale
    with tempfile.TemporaryDirectory(dir=folder) as tmp:
        result = Path(tmp) / "refined.vir"
        write_vir(result, chosen)
        scores["validation_db"] = trials[method][2]
        for key, section, seconds in [
            ("test_db", "Test on new noise", 2),
            ("guitar_db", "Record guitar for A/B", 6),
        ]:
            x, y, elapsed = passage(folder, scores, section, seconds)
            model = predict(renderer, result, x, (elapsed / chosen.period_samples) % 1)
            scores[key] = finite_db(y * scale, model)
            # Apply the upstream rejection rule to the exported bank too.
            # A failed holdout must never be used to choose a different filter.
            if key == "test_db" and scores[key] >= 0:
                raise ValueError("Model no better than silence on noise. Check clock, drive and IR length.")
            if key == "guitar_db":
                # Preserve the calibrated A/B listening level for both clips.
                sf.write(folder / "model.wav", model / scale, FS, subtype="FLOAT")
        details["elapsed_s"] = monotonic() - started
        scores["artemis"] = details
        store(folder / "scores.json", scores)
        shutil.rmtree(path)
        result.rename(path)
