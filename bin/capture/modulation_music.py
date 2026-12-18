# SPDX-License-Identifier: GPL-2.0-or-later
"""Paired mono DI acquisition and conservative CPU-only correction at 48 kHz."""
from dataclasses import replace
import hashlib
import json
from pathlib import Path
import tempfile
from time import monotonic

import numpy as np
from scipy.linalg import solve_toeplitz
from scipy.signal import correlate
import soundfile as sf
from vir.bank import read_vir, write_vir
from vir.characterise import finite_db
from vir.studio_worker import predict, read, store

if __package__:
    from .modulation_motion import estimate
    from .modulation_quality import filter_rows, passage
else:
    from modulation_motion import estimate
    from modulation_quality import filter_rows, passage

FS = 48000
PLAN_HASH = "55df1629635823a13261483230593f32d34c4a41509f94f8d591270e8c09d1fd"
SEED = 98731


def programme(guitar: Path):
    """Verify both the timing map and the exact private paired performance."""
    error = "Install the paired bass and guitar pack for this mode, or choose Standard."
    try:
        data = guitar.with_name("paired.json").read_bytes()
        audio = guitar.with_name("paired.wav")
        if hashlib.sha256(data).hexdigest() != PLAN_HASH:
            raise ValueError(error)
        plan = json.loads(data)
        with audio.open("rb") as stream:
            if hashlib.file_digest(stream, "sha256").hexdigest() != plan["reel_sha256"]:
                raise ValueError(error)
        return plan, audio
    except OSError as exc:
        raise ValueError(error) from exc


def extend(folder: Path, guitar: Path):
    """Append 157 s of guarded measurement material without moving the stock sections."""
    plan, audio = programme(guitar)
    cfg = json.loads((folder / "session.json").read_text())
    frames = cfg["frames"]
    rng = np.random.default_rng(SEED)
    extra = {}
    with sf.SoundFile(folder / "take-send.wav", "r+") as wave:
        if len(wave) != frames or wave.channels != 1 or wave.samplerate != FS:
            raise ValueError("Inconsistent modulation schedule")
        wave.seek(frames)
        for name, x in (("train", rng.normal(0, 0.035, 8 * FS)), ("bass", read(audio)),
                        ("fresh", rng.normal(0, 0.035, 2 * FS))):
            extra[name] = [frames, frames + len(x)]
            wave.write(x)
            wave.write(np.zeros(FS))
            frames += len(x) + FS
    cfg.update(frames=frames, extra=extra, extra_seed=SEED, instrument_reel=plan["name"],
               reel_sha256=plan["reel_sha256"])
    store(folder / "session.json", cfg)


def correction(pairs):
    """Estimate a common regularised 297-tap response, giving each source equal weight."""
    pre, post = 40, 256
    m = pre + post + 1
    auto, cross = np.zeros(m), np.zeros(m)
    for target, model in pairs:
        # Work one second at a time to bound FFT scratch on the Pi.
        a, b = np.zeros(m), np.zeros(m)
        for j in range(0, len(model), FS):
            z = model[j:j + FS]
            r = target[j:j + FS] - z
            a += correlate(z, z)[FS - 1:FS - 1 + m]
            b += correlate(r, z)[FS - 1 - pre:FS + post]
        if a[0] < 1e-12:
            return None
        auto += a / a[0]
        cross += b / a[0]
    auto[0] *= 1.002
    try:
        h = solve_toeplitz(auto, cross)
    except np.linalg.LinAlgError:
        return None
    h[pre] += 1
    if not np.isfinite(h).all() or np.max(abs(np.fft.rfft(h, 2048))) > 2:
        return None
    return h, pre


def improves(before, after):
    """Require both instrument gains and guard against broadband regressions."""
    return (all(after[k] <= before[k] - 0.05 for k in ("bass", "guitar"))
            and after["noise"] <= before["noise"] + 0.1)


def enhance(folder: Path, renderer: Path, guitar: Path):
    """Keep Standard unless a new fit generalises to both instruments and fresh noise."""
    started = monotonic()
    plan, _ = programme(guitar)
    path = folder / "candidate.vir"
    bank = read_vir(path)
    scores = json.loads((folder / "scores.json").read_text())
    cfg = scores["session"]
    scale = scores["artemis"]["playback_scale"]
    dc = scores["measurement"]["dc"]
    origin = scores["phase_origin_samples"]
    offset = cfg["extra"]["bass"][0]
    status = folder / "status.txt"
    baseline = {k: scores[k] for k in ("N", "L", "validation_db", "test_db", "guitar_db")}
    audit = {"selected": "standard", "standard": baseline}
    scores["music"] = audit

    def render(p, x, start):
        return predict(renderer, p, x, (start - origin) / bank.period_samples) / scale

    def pair(p, start, stop):
        x, _ = sf.read(folder / "take-send.wav", start=start, stop=stop)
        y, _ = sf.read(folder / "take-return.wav", start=start + cfg["delay"], stop=stop + cfg["delay"])
        return y - dc, render(p, x, start)

    def blocks(role, key):
        return [(offset + r["reel"][0], offset + r["reel"][1]) for r in plan["passages"]
                if r["role"] == role and r["instrument"] == key]

    def training():
        yield pair(path, *cfg["extra"]["train"])
        for key in ("bass", "guitar"):
            spans = blocks("train", key)
            yield pair(path, spans[0][0], spans[-1][1])

    def evaluate(p, role):
        result = {}
        for key in ("bass", "guitar"):
            parts = [pair(p, *bounds) for bounds in blocks(role, key)]
            target, predicted = (np.concatenate(items) for items in zip(*parts))
            result[key] = finite_db(target, predicted)
            power = np.mean(((target - predicted) * scale) ** 2)
            result[key + "_residual_dbfs"] = float(10 * np.log10(max(power, 1e-32)))
        if role == "check":
            result["noise"] = finite_db(*pair(p, *cfg["extra"]["fresh"]))
        else:
            result["noise"] = finite_db(*pair(p, cfg["sections"]["Select N and L"],
                                               cfg["sections"]["Select N and L"] + 2 * FS))
        return result

    def accept(trial):
        for role in ("select", "check"):
            status.write_text("Checking bass, guitar and noise" if role == "select" else "Checking unused passages")
            old, new = evaluate(path, role), evaluate(trial, role)
            audit[role] = {"standard": old, "candidate": new}
            if not improves(old, new):
                audit["reason"] = f"Did not pass {role} checks"
                return False
        # The saved controls and A/B clip must describe the actual chosen bank.
        metrics = {}
        for key, section, secs in (("test_db", "Test on new noise", 2),
                                   ("guitar_db", "Record guitar for A/B", 6)):
            x, y, elapsed = passage(folder, scores, section, secs)
            z = render(trial, x, origin + elapsed)
            metrics[key] = finite_db(y, z)
            if metrics[key] > scores[key] + 0.1 or metrics[key] >= (-12 if bank.mixing else 0):
                audit["reason"] = f"Did not pass {key} control"
                return False
        scores.update(metrics, validation_db=audit["select"]["candidate"]["noise"])
        sf.write(folder / "model.wav", z, FS, subtype="FLOAT")
        return True

    def propose():
        if bank.rates or bank.dial_hz is not None:
            audit["reason"] = "Protected rate model"
            return None
        if not bank.mixing:
            status.write_text("Checking for moving echoes")
            try:
                ir, audit["motion"] = estimate(folder, scores, bank.period_samples)
                return "moving feedback", ir
            except (ValueError, np.linalg.LinAlgError) as exc:
                audit["motion_skipped"] = str(exc)
        status.write_text("Fitting bass, guitar and broadband response")
        kernel = correction(training())
        if kernel is None:
            audit["reason"] = "Unsuitable correction"
            return None
        ir = filter_rows(bank.ir, *kernel)
        if bank.mixing:
            ir[bank.ir == 0] = 0
        return "paired FIR", ir

    # Choose a single hypothesis before opening the music checks. A failed
    # check keeps the untouched parent, never selects a second challenger.
    proposal = propose()
    if proposal is not None:
        method, ir = proposal
        audit["candidate"] = method
        with tempfile.TemporaryDirectory(dir=folder) as tmp:
            trial = Path(tmp) / "music.vir"
            source = dict(bank.source, artemis=dict(bank.source["artemis"], music=method))
            candidate = replace(bank, ir=ir, source=source)
            write_vir(trial, candidate)
            if accept(trial):
                scores.update(N=candidate.bins, L=ir.shape[-1])
                audit["selected"] = method
                path.rename(Path(tmp) / "standard.vir")
                trial.rename(path)
    audit["elapsed_s"] = monotonic() - started
    store(folder / "scores.json", scores)
