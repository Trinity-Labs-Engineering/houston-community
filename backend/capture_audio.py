"""Play a canonical TONE3000 sweep through a temporary mono Bus A chain."""
from contextlib import ExitStack
import json
from pathlib import Path
import math
import os
import subprocess
import select
from threading import Event
from time import monotonic

from bin.launch.jack_graph import FastJackGraphClient
from .capture import CaptureStopped
from .audio_session import resident_audio_session


_HELPER = Path(__file__).resolve().parents[1] / "bin" / "build" / "houston-capture"


if not _HELPER.is_file():
    _HELPER = Path("/usr/local/libexec/houston-capture")


def _live_comparison_scale(path):
    """Match live monitoring to the new bank's gain without boosting either side."""
    if not path.endswith(".vir"):
        return 1.0
    metadata = Path(path) / "metadata.json"
    try:
        info = json.loads(metadata.read_bytes())
        scale = info["source"]["artemis"]["playback_scale"]
        if type(scale) in (int, float) and 0.0625 <= abs(scale) <= 2:
            return scale
    except (KeyError, OSError, TypeError, ValueError, RecursionError):
        pass
    return 1.0


def capture_route(loops: list[int], *, input_channel: int | None = None) -> dict:
    if (not isinstance(loops, list) or len(loops) > 5
            or any(type(loop) is not int or not 1 <= loop <= 5 for loop in loops)
            or len(set(loops)) != len(loops)):
        raise ValueError("Choose up to five distinct physical loops from L1 through L5.")
    route = {
        # Global mute acts at the outputs, downstream of A POST. Keep the
        # launcher's mute intact and prevent the dry Bus B from sounding.
        "globalMute": True,
        "busASlots": list(loops),
        "busBSlots": [],
        "virtualRoute": {"v1": 1, "v2": 3},
        "virtualLoop1Enabled": True,
        "virtualLoop2Enabled": True,
        "fixedLoop6Bypassed": True,
        "fixedLoop7Bypassed": True,
    }
    if input_channel is not None:
        # The monitor returns via VL2 at Bus A post, upstream of the bus mixer.
        # Pass that return to both outputs and keep the dry Bus B out of the mix.
        # The firmware treats the L6/L7 bits as insert-active despite the UI field names.
        route.update(
            globalMute=False,
            inputRouting={"A": input_channel, "B": input_channel},
            outputRouting={"A": "MIX", "B": "MIX"},
            outputBasePair="BUSA/BUSB",
            fixedLoop6Bypassed=False,
            fixedLoop7Bypassed=False,
            mixerTargets=[
                {"bus": "a", "attenuationDb": 0, "mute": False},
                {"bus": "b", "mute": True},
            ],
        )
    return route


def silence_audition(routes, route, source):
    # Replace any outstanding guard and isolate the codec before JACK teardown.
    silent = {**route, "virtualRoute": {"v1": 0, "v2": 0},
              "mixerTargets": [{"bus": bus, "mute": True} for bus in ("a", "b")]}
    guard = routes.prepare_structured(silent, group="capture", source=source)
    routes.commit_prepared(guard, group="capture", source=source)


def _finish_preview(child):
    # EOF lets the helper close its JACK client before leaving the graph.
    # Killing a connected client can cause several cycles of missed audio.
    child.stdin.close()
    try:
        child.wait(timeout=2)
    except subprocess.TimeoutExpired:
        child.kill()
        child.wait()


def preview_chain(context, loops, *, input_channel, cancel, levels, telemetry, changed):
    route = capture_route(loops, input_channel=input_channel)
    routes = context.firmware_routes
    with resident_audio_session(context).serialized_recovery(), routes.temporary_capture_route({**route, "globalMute": True}):
        with FastJackGraphClient(client_name="houston_preview_ctl") as graph, graph.capture_codec_ports(include_input=True) as ports:
            command = [str(_HELPER), "--preview", "-", *ports, *map(str, levels)]
            with subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, bufsize=0) as child:
                try:
                    live = False
                    deadline = monotonic() + 10
                    while not cancel.is_set():
                        if select.select([child.stdout], [], [], 0)[0]:
                            line = child.stdout.readline()
                            if not line:
                                raise RuntimeError("Guitar preview audio stopped.")
                            frames, peak = line.split()
                            updated = telemetry(int(frames), float(peak))
                            deadline = monotonic() + 10
                            if not live and not cancel.is_set():
                                guard = routes.prepare_structured(route, group="capture", source="Start Guitar Preview")
                                routes.commit_prepared(guard, group="capture", source="Start Guitar Preview")
                                live = True
                        else:
                            if monotonic() >= deadline:
                                raise RuntimeError("Guitar preview audio timed out.")
                            updated = telemetry(None, None)
                        if updated != levels:
                            levels = updated
                            child.stdin.write(f"{levels[0]} {levels[1]}\n".encode("ascii"))
                        changed.wait(0.05)
                finally:
                    try:
                        silence_audition(routes, route, "Stop Guitar Preview")
                    finally:
                        _finish_preview(child)


def compare_capture(context, loops, model, *, input_channel, cancel, levels, telemetry, comparison, changed, clips=False):
    """Keep VL1's model and the calibrated physical chain available to the VL2 monitor.

    Both returns stay connected throughout the audition. The firmware holds mute
    until the JACK callback acknowledges the selected return, then commits the route.
    """
    config, path = model
    gear = capture_route([] if clips else loops, input_channel=input_channel)
    modeled = capture_route([], input_channel=input_channel)
    muted = {**gear, "globalMute": True}
    routes = context.firmware_routes
    stack = [{"id": "amp-virtual-amp", "instance_id": "capture-compare", "type": "amp",
              "enabled": True, "metadata": {"amp_stage_config": {
                  "head": {"enabled": False}, "ir": {"enabled": False},
                  "nam": {"enabled": True, "fileA": path}}}}]
    if path.endswith(".vir"):
        stack = [{"id": "mod-ltvir", "instance_id": "capture-compare", "type": "mod",
                  "name": "Modulation Capture", "enabled": True,
                  "metadata": {"ltvir_path": path, "runtime_gtx_prefix": "ltvir"}}]
    with resident_audio_session(context).serialized_recovery(), routes.temporary_capture_route(muted):
        with FastJackGraphClient(client_name="houston_compare_ctl") as graph, ExitStack() as restore:
            if clips:
                ports = restore.enter_context(graph.capture_codec_ports(include_input=True))
                command = [str(_HELPER), "--clips", Path(path) / "original.wav", Path(path) / "model.wav",
                           *ports, "0", "0"]
            else:
                *ports, model_out = restore.enter_context(graph.capture_codec_ports(include_input=True, model_return=True))
                config.audition_stack("capture-compare", "start", stack)
                restore.callback(config.audition_stack, "capture-compare", "stop")
                if path.endswith(".vir"):
                    deadline = monotonic() + 1
                    # Guitarix publishes its validated player state every 100 ms.
                    while not cancel.wait(0.12):
                        state = config.get_amp_head_parameters(["ltvir.loaded", "ltvir.load_error"])
                        if state["ltvir.loaded"]:
                            break
                        if state["ltvir.load_error"] or monotonic() >= deadline:
                            raise RuntimeError("Guitarix could not load this mono modulation capture.")
                    if cancel.is_set():
                        return
                command = [str(_HELPER), "--compare", model_out, *ports, *map(str, levels)]
            env = dict(os.environ, HOUSTON_AB_SCALE=str(1.0 if clips else _live_comparison_scale(path)))
            with subprocess.Popen(command, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, bufsize=0) as child:
                try:
                    applied = None
                    renew = monotonic() + 8
                    # Read until the realtime client has connected and started its callback.
                    def read_meter():
                        if not select.select([child.stdout], [], [], 4)[0]:
                            raise RuntimeError("Comparison audio timed out.")
                        line = child.stdout.readline()
                        if not line:
                            raise RuntimeError("Comparison audio stopped.")
                        kind, value = line.decode("ascii").split()
                        if kind != "selected":
                            telemetry(int(kind), float(value))
                        return kind, value

                    read_meter()
                    while not cancel.is_set():
                        target = comparison(applied)
                        if cancel.is_set():
                            break
                        if target != applied:
                            side, trim = target
                            guard = None
                            if not applied or applied[0] != side:
                                guard = routes.prepare_structured(modeled if side == "model" else gear,
                                                                  group="capture", source="Compare Capture")
                            child.stdin.write(f"{int(side == 'model')} {trim}\n".encode("ascii"))
                            child.stdin.flush()
                            expected = ("selected", str(int(side == "model")))
                            deadline = monotonic() + 4
                            while read_meter() != expected:
                                if monotonic() >= deadline:
                                    raise RuntimeError("Comparison audio did not confirm the selected source.")
                            if guard:
                                routes.commit_prepared(guard, group="capture", source="Compare Capture")
                            applied = target
                            comparison(applied)
                        if not clips and monotonic() >= renew:
                            if not config.audition_stack("capture-compare", "keepalive"):
                                raise RuntimeError("Comparison audio expired.")
                            renew = monotonic() + 8
                        if select.select([child.stdout], [], [], 0)[0]:
                            read_meter()
                        changed.wait(0.01)
                finally:
                    try:
                        silence_audition(routes, gear, "End Comparison")
                    finally:
                        _finish_preview(child)


def record_capture(context, loops: list[int], input_path: Path | None, output_path: Path | None, *,
                   cancel: Event, levels=(0, 0), telemetry=None, calibrated=None) -> None:
    route = capture_route(loops)
    if not _HELPER.is_file():
        raise RuntimeError("Capture audio is missing from this installation. Reinstall the Artemis update.")
    session = resident_audio_session(context)
    # The resident scenes, effects and their parameters stay loaded. Only the
    # relay path and codec returns are borrowed, with reverse-order cleanup.
    with session.serialized_recovery(), FastJackGraphClient(client_name="houston_capture_ctl") as graph:
        with ExitStack() as restore:
            ports = restore.enter_context(graph.capture_codec_ports(include_input=True, recording=True))
            restore.enter_context(context.firmware_routes.temporary_capture_route(route))
            if cancel.is_set():
                raise CaptureStopped("Capture was interrupted.")
            def run(destination, levels, *, probe=False):
                maximum = 0.0
                command = [str(_HELPER), str(input_path), str(destination), *ports, *map(str, levels)]
                with subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True) as child:
                    deadline = monotonic() + (16 if probe else 215)
                    try:
                        while True:
                            if cancel.is_set():
                                raise CaptureStopped("Capture was interrupted.")
                            if monotonic() >= deadline:
                                raise RuntimeError("JACK timed out during capture audio.")
                            if select.select([child.stdout], [], [], 0.2)[0]:
                                line = child.stdout.readline()
                                if not line:
                                    break
                                frames, peak = line.split()
                                if probe:
                                    maximum = max(maximum, float(peak))
                                elif telemetry:
                                    telemetry(int(frames), float(peak))
                        _, error = child.communicate(timeout=3)
                        if child.returncode:
                            lines = (error or "").strip().splitlines()
                            raise RuntimeError(lines[-1] if lines else "Capture audio failed.")
                    finally:
                        if child.poll() is None:
                            child.kill()
                            child.communicate()
                return maximum

            if calibrated:
                send, gain = levels[0], 0
                for _ in range(8):
                    if cancel.is_set():
                        raise CaptureStopped("Capture stopped.")
                    measured = run("--probe", (send, gain), probe=True)
                    if measured >= 1 and gain <= 0:
                        if send <= -24:
                            raise RuntimeError("The return clips. Lower the pedal output and try again.")
                        send = max(-24, send - 6)
                        gain = 0
                        continue
                    if measured <= 0:
                        raise RuntimeError("No capture return. Check the pedal and loop connections.")
                    correction = -8 - 20 * math.log10(measured)
                    if abs(correction) <= 1:
                        break
                    adjusted = min(36, max(-24, round(gain + correction, 1)))
                    if adjusted == gain:
                        raise RuntimeError("Return outside calibration range. Adjust the pedal output and try again.")
                    gain = adjusted
                else:
                    raise RuntimeError("Return level is unstable. Check the pedal and retry calibration.")
                levels = send, gain
                calibrated(*levels)
            run(output_path, levels)
