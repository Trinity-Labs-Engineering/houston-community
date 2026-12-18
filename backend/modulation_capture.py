"""Run the upstream mono LTVIR capture worker inside Houston's audio lease."""
from contextlib import ExitStack, contextmanager
import hashlib
import json
import math
import os
from pathlib import Path
import select
import shutil
import signal
import subprocess
import tempfile
from time import monotonic, time

from bin.launch.jack_graph import FastJackGraphClient
from .audio_session import resident_audio_session
from .capture import CaptureStopped, MODULATION_PROFILES
from .capture_audio import _HELPER, capture_route


@contextmanager
def _workspace(destination, required):
    """Keep raw recordings only when an operator explicitly requests a study."""
    export = os.environ.get("HOUSTON_LTVIR_DIAGNOSTICS")
    if export:
        root = Path(export)
        if not root.is_absolute() or not root.is_dir() or root.stat().st_dev != destination.parent.stat().st_dev:
            raise RuntimeError("Choose an existing absolute diagnostics directory on the capture volume.")
        # Extra ADC and DAC float WAVs for up to 900 seconds, pilot and probes.
        required += 384
    if shutil.disk_usage(destination.parent).free < required * 1024**2:
        raise RuntimeError(f"Free at least {required} MB before recording a modulation capture.")
    if export:
        folder = root / destination.stem
        folder.mkdir(mode=0o700)
        (folder / "gains.jsonl").touch()
        yield folder
    else:
        with tempfile.TemporaryDirectory(dir=destination.parent, prefix=".recording-") as tmp:
            yield Path(tmp)


def _check(cancel, deadline):
    if cancel.is_set():
        raise CaptureStopped("Capture cancelled.")
    if monotonic() >= deadline:
        raise RuntimeError("Modulation capture timed out. Check the audio connection and retry.")


def _worker(runtime, folder, action, cancel, progress):
    """Cancel the renderer as well as its parent during model selection."""
    adapter = Path(__file__).resolve().parents[1] / "bin/capture/modulation_worker.py"
    command = [runtime / ".venv/bin/python", adapter, action, folder,
               runtime / "data/audition/dry-guitar.wav", runtime / "bin/vir-render"]
    env = dict(os.environ, OPENBLAS_NUM_THREADS="1", OMP_NUM_THREADS="1")
    error = folder / "error.txt"
    error.unlink(missing_ok=True)
    with subprocess.Popen(command, env=env, start_new_session=True, stdout=subprocess.DEVNULL) as child:
        deadline = monotonic() + (600 if action == "fit" else 90)
        try:
            while child.poll() is None:
                _check(cancel, deadline)
                if action == "fit" and (folder / "status.txt").exists():
                    progress(detail=(folder / "status.txt").read_text()[:160])
                cancel.wait(0.15)
            if child.returncode:
                message = error.read_text().strip() if error.exists() else "Check the LTVIR installation."
                raise RuntimeError(message.replace(" WAVs retained.", "")[:400])
        finally:
            if child.poll() is None:
                os.killpg(child.pid, signal.SIGKILL)
                child.wait()


def _measure(folder, stage, ports, levels, cancel, progress, *, probe=None):
    # Give the fitter a unity reference. The helper applies the measured send
    # and return levels once, so a live model matches the auditioned chain.
    checking = stage == "levels"
    peak_level = 0.0
    source = folder / ("pilot-send.wav" if checking else f"{stage}-send.wav")
    destination = "--levels" if checking else folder / f"{stage}-return.wav"
    command = [_HELPER, "--measure", source, destination, *ports, *map(str, levels)]
    deadline = monotonic() + source.stat().st_size / (48000 * 4) + 15
    history = folder / "gains.jsonl"
    env = os.environ.copy()
    if checking and os.environ.get("HOUSTON_LTVIR_STOCK") != "1":
        env["HOUSTON_PROBE_RMS"] = "1"
    if history.exists():
        label = f"levels{len(list(folder.glob('levels*-adc.wav')))}" if checking else stage
        env.update(HOUSTON_DIAGNOSTIC_ADC=str(folder / f"{label}-adc.wav"),
                   HOUSTON_DIAGNOSTIC_DAC=str(folder / f"{label}-dac.wav"))
        with history.open("a") as log:
            print(json.dumps(dict(start=time(), stage=label, send_db=levels[0], return_db=levels[1])), file=log)
    with subprocess.Popen(command, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, bufsize=0) as child:
        try:
            while True:
                _check(cancel, deadline)
                if not select.select([child.stdout], [], [], 0.15)[0]:
                    continue
                line = child.stdout.readline()
                if not line:
                    break
                total, frames, peak, *extra = line.split()
                if probe is not None and extra:
                    probe["rms"] = float(extra[0])
                peak_level = max(peak_level, float(peak))
                progress(duration=int(total) / 48000, elapsed=int(frames) / 48000, peak=float(peak))
            _, diagnostic = child.communicate(timeout=5)
            if child.returncode:
                lines = diagnostic.decode(errors="replace").strip().splitlines()
                raise RuntimeError(lines[-1] if lines else "Measurement stopped unexpectedly.")
            if history.exists() and not all((folder / f"{label}-{side}.wav").is_file() for side in ("adc", "dac")):
                raise RuntimeError("The capture helper did not export raw audio. Rebuild houston-capture.")
            return peak_level
        finally:
            if child.poll() is None:
                child.kill()
                child.wait()


def _calibrate(folder, ports, levels, cancel, progress):
    # A digital gain reduction cannot repair ADC clipping. Start with a
    # conservative send and measure the raw return before adding any gain.
    ceiling = levels[0]
    send = min(-18, ceiling)
    reference = None
    compressed = False
    for _ in range(4):
        progress(stage="levels", sendDb=send, returnDb=0)
        probe = {}
        peak = _measure(folder, "levels", ports, (send, 0), cancel, progress, probe=probe)
        if peak < 0.001:
            raise RuntimeError("No usable pedal return. Check the loop, power and pedal output.")
        correction = -8 - 20 * math.log10(peak)
        if peak >= 1 or correction < -1:
            if send <= -24:
                raise RuntimeError("Lower the pedal output and try again. The return is too loud.")
            ceiling = send = max(-24, send - (6 if peak >= 1 else math.ceil(-correction)))
            continue
        # A clean ADC peak can hide compression inside the pedal. Require a
        # drop in both normalised peak and RMS across a substantial gain step.
        rms = probe.get("rms", 0)
        if rms > 0 and reference is None:
            reference = (send, peak, rms)
        if reference and rms > 0 and send - reference[0] >= 12 and not compressed:
            step = send - reference[0]
            if (step - 20 * math.log10(peak / reference[1]) > 1.5
                    and step - 20 * math.log10(rms / reference[2]) > 1):
                ceiling = send = reference[0] + 6
                compressed = True
                continue
        # Recover headroom on a quiet pedal before amplifying the converter
        # noise digitally. Re-probe at the new send and respect Check Levels.
        if correction > 12 and send < ceiling:
            send = min(ceiling, send + math.floor(correction - 6))
            continue
        if correction > 36:
            raise RuntimeError("Raise the pedal output and try again. The return is too quiet.")
        # Leave extra room for sustained notes on a level-dependent return.
        return send, round(correction - (3 if compressed else 0), 1)
    raise RuntimeError("The pedal level is unstable. Keep the settings still and try again.")


def _keep_recording(folder, candidate):
    """Keep the paired send and return beside the bank, without uploading audio."""
    source = candidate / "refinement"
    source.mkdir(mode=0o700)
    names = ["session.json"] + [f"{stage}-{side}.wav" for stage in ("loop", "pilot", "take")
                                for side in ("send", "return")]
    with (source / "SHA256SUMS").open("w") as hashes:
        for name in names:
            target = source / name
            os.link(folder / name, target)
            with target.open("rb") as stream:
                print(hashlib.file_digest(stream, "sha256").hexdigest(), name, sep="  ", file=hashes)


def record_modulation(context, loops, destination, *, profile, levels, cancel, progress, fit_mode="standard"):
    runtime = Path(os.environ.get("HOUSTON_LTVIR_ROOT", Path.home() / "ltvir"))
    if not all(path.is_file() for path in (_HELPER, runtime / ".venv/bin/python",
                                            runtime / "bin/vir-render", runtime / "data/audition/dry-guitar.wav")):
        raise RuntimeError("Modulation Capture is missing its recorder, LTVIR worker or reference guitar.")
    destination.parent.mkdir(parents=True, exist_ok=True)
    index, required = MODULATION_PROFILES[profile]
    if fit_mode != "standard":
        if os.environ.get("HOUSTON_LTVIR_STOCK") == "1":
            raise RuntimeError("Choose Standard when using the stock diagnostic worker.")
        required += 96  # Extra 157 seconds in both directions, plus working space.
    with _workspace(destination, required) as folder:
        session = folder / "session.json"
        session.write_text(json.dumps(dict(profile=index, grid=profile, fitMode=fit_mode, trim_db=0, external=True)))

        def worker(action):
            _check(cancel, float("inf"))
            _worker(runtime, folder, action, cancel, progress)

        worker("setup")
        routes = context.firmware_routes
        with ExitStack() as lease:
            lease.enter_context(resident_audio_session(context).serialized_recovery())
            graph = lease.enter_context(FastJackGraphClient(client_name="houston_ltvir_ctl"))
            ports = lease.enter_context(graph.capture_codec_ports(include_input=True, recording=True))
            lease.enter_context(routes.temporary_capture_route(capture_route(loops)))
            levels = _calibrate(folder, ports, levels, cancel, progress)
            routes.apply_structured(capture_route([]), group="capture", source="Calibrate Loop Latency")
            progress(stage="calibrating", sendDb=levels[0], returnDb=levels[1])
            _measure(folder, "loop", ports, (levels[0], 0), cancel, progress)
            worker("calibrate")
            routes.apply_structured(capture_route(loops), group="capture", source="Measure Modulation")
            progress(stage="detecting")
            _measure(folder, "pilot", ports, levels, cancel, progress)
            cfg = json.loads(session.read_text())
            cfg.update(send_db=levels[0], return_db=levels[1], ports=list(ports))
            session.write_text(json.dumps(cfg))
            progress(stage="scheduling")
            worker("schedule")
            cfg = json.loads(session.read_text())
            progress(stage="measuring", hz=cfg["clock"]["hz"])
            _measure(folder, "take", ports, levels, cancel, progress)
        # Release both the analogue and JACK routes before offline processing.
        progress(stage="fitting", hz=cfg["clock"]["hz"])
        worker("fit")
        _check(cancel, float("inf"))
        candidate = folder / "candidate.vir"
        scores = json.loads((folder / "scores.json").read_text())
        for name in ("original.wav", "model.wav", "scores.json"):
            if (folder / "gains.jsonl").exists():
                shutil.copyfile(folder / name, candidate / name)
            else:
                (folder / name).rename(candidate / name)
        if fit_mode == "refined":
            _keep_recording(folder, candidate)
        candidate.rename(destination)
        rates = scores.get("artemis", {}).get("rates_hz")
        enhanced = (scores.get("music", {}).get("selected", "standard") != "standard"
                    or scores.get("artemis", {}).get("compact_retry")
                    or cfg["clock"].get("slow"))
        result = "desktop" if fit_mode == "refined" else "enhanced" if enhanced else "standard"
        return dict(fitResult=result, hz=rates[0] if rates else cfg["clock"]["hz"],
                    sendDb=levels[0], returnDb=levels[1], delay=cfg["delay"],
                    noiseDb=scores["test_db"], guitarDb=scores["guitar_db"])
