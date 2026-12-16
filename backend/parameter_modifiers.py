"""Preset-owned control-rate modulation, independent of editor lifetime.

Output uses transient parameter previews: neither the saved base value nor the
resident scene snapshot is rewritten by an oscillator. Audio analysis runs on
a separate worker so an unavailable analyser cannot stall LFO/random sources.
"""
from __future__ import annotations

from dataclasses import asdict, dataclass, field
from math import cos, exp, isfinite, log2, pi
from random import Random
from threading import Event, RLock, Thread
from time import monotonic
from typing import Any, Callable


@dataclass(frozen=True)
class ModifierAssignment:
    kind: str
    enabled: bool = True
    minimum: float | None = None
    maximum: float | None = None
    inverted: bool = False
    settings: dict[str, Any] = field(default_factory=dict)

    def payload(self) -> dict[str, Any]:
        return {"source": "modifier", **asdict(self)}


def finite(value: Any, default: Any) -> Any:
    try:
        number = float(value)
        return number if isfinite(number) else default
    except (ValueError, TypeError, OverflowError):
        return default


def normalise_modifier(value: Any) -> ModifierAssignment | None:
    if not isinstance(value, dict) or value.get("source") != "modifier":
        return None
    kind = value.get("kind")
    if kind not in ("lfo", "envelope", "pitch", "random"):
        return None
    raw = value.get("settings")
    raw = raw if isinstance(raw, dict) else {}

    def number(key: str, default: float, low: float, high: float) -> float:
        return max(low, min(high, finite(raw.get(key), default)))

    low_hz = number("low_hz", 80, 20, 1999)
    waveform = raw.get("waveform", "sine")
    return ModifierAssignment(
        kind=kind, enabled=value.get("enabled") is not False,
        minimum=finite(value.get("minimum"), None), maximum=finite(value.get("maximum"), None),
        inverted=value.get("inverted") is True,
        settings={
            "rate_hz": number("rate_hz", 1, .05, 5),
            "waveform": waveform if waveform in ("sine", "triangle", "square", "saw") else "sine",
            "attack_ms": number("attack_ms", 20, 1, 2000),
            "release_ms": number("release_ms", 250, 10, 5000),
            "sensitivity": number("sensitivity", 4, .1, 20),
            "low_hz": low_hz,
            "high_hz": max(low_hz + 1, number("high_hz", 1000, 21, 2000)),
            "smoothing_ms": number("smoothing_ms", 80, 0, 2000),
        },
    )


@dataclass
class ModifierState:
    started: float
    previous: float
    value: float = 0
    random_cycle: int = -1
    random_value: float = 0
    random: Random = field(default_factory=Random)


def modifier_position(assignment: ModifierAssignment, state: ModifierState,
                      now: float, frame: dict[str, Any] | None = None) -> float | None:
    """Produce a unipolar source value; pitch holds when the note is unvoiced."""
    settings = assignment.settings
    dt = max(0, now - state.previous)
    state.previous = now
    phase = max(0, now - state.started) * settings["rate_hz"]
    smoothing = 0
    if assignment.kind == "lfo":
        phase %= 1
        wave = settings["waveform"]
        target = (1 - cos(2 * pi * phase)) / 2 if wave == "sine" else (
            1 - abs(2 * phase - 1) if wave == "triangle" else (
                float(phase >= .5) if wave == "square" else phase))
    elif assignment.kind == "random":
        cycle = int(phase)
        if cycle != state.random_cycle:
            state.random_cycle = cycle
            state.random_value = state.random.random()
        target = state.random_value
        smoothing = settings["smoothing_ms"]
    elif assignment.kind == "envelope":
        if frame is None:
            return None
        target = max(0, min(1, finite(frame.get("rms_level"), 0) * settings["sensitivity"]))
        smoothing = settings["attack_ms"] if target > state.value else settings["release_ms"]
    else:
        if frame is None or not frame.get("tracking_confident") or not frame.get("detected"):
            return None
        frequency = finite(frame.get("frequency_hz"), 0)
        if frequency <= 0:
            return None
        target = max(0, min(1, log2(frequency / settings["low_hz"]) /
                            log2(settings["high_hz"] / settings["low_hz"])))
        smoothing = settings["smoothing_ms"]
    state.value = target if smoothing <= 0 else state.value + (target - state.value) * (1 - exp(-dt * 1000 / smoothing))
    return 1 - state.value if assignment.inverted else state.value


@dataclass(frozen=True)
class ModifierTarget:
    stack_id: str
    instance_id: str
    parameter: str
    minimum: float
    maximum: float
    step: float | None
    step_origin: float
    assignment: ModifierAssignment
    config: Any = field(compare=False, repr=False)

    @property
    def key(self) -> tuple[str, str, str]:
        return self.stack_id, self.instance_id, self.parameter


def modifier_value(target: ModifierTarget, position: float) -> float:
    value = target.minimum + (target.maximum - target.minimum) * max(0, min(1, position))
    if target.step is not None and target.step > 0:
        value = target.step_origin + round((value - target.step_origin) / target.step) * target.step
    return max(target.minimum, min(target.maximum, value))


class ParameterModifierRuntime:
    def __init__(self, context: Any, dispatcher: Callable, input_reader: Callable | None = None) -> None:
        self._context, self._dispatcher, self._input_reader = context, dispatcher, input_reader
        self._lock = RLock()
        self._stop = Event()
        self._wake = Event()
        self._targets: dict[tuple[str, str, str], ModifierTarget] = {}
        self._states: dict[tuple[str, str, str], ModifierState] = {}
        self._last_values: dict[tuple[str, str, str], float] = {}
        self._applied_values: dict[tuple[str, str, str], dict[str, Any]] = {}
        self._threads: list[Thread] = []
        self._generation = 0
        self._sequence = 0
        self._frame: dict[str, Any] | None = None
        self._frame_at = 0.0
        self._input_error = ""
        self._output_error = ""

    def needs_input(self) -> bool:
        with self._lock:
            return any(t.assignment.kind in ("envelope", "pitch") for t in self._targets.values())

    def _current_pedal(self, target: ModifierTarget) -> Any:
        with self._context.runtime_services_lock:
            config = self._context.runtime_virtual_configs.get(target.stack_id)
        if config is not target.config:
            return None
        return next((pedal for pedal in config if getattr(pedal, "instance_id", None) == target.instance_id
                     and not getattr(pedal, "extra", {}).get("_runtime_resident_only", False)), None)

    def _restore(self, target: ModifierTarget) -> None:
        pedal = self._current_pedal(target)
        if pedal is None:
            return
        parameters = getattr(pedal, "parameters", {})
        value = parameters.get(target.parameter)
        if value is None:
            for definition in getattr(pedal, "parameter_defs", []):
                name = str(definition.get("gtx_name", ""))
                if target.parameter in (definition.get("key"), name, name.split(".")[-1]):
                    value = parameters.get(definition.get("key"), definition.get("default", definition.get("default_value")))
                    break
        if value is not None:
            target.config.preview_parameter(target.instance_id, target.parameter, value)

    def replace(self, targets: list[ModifierTarget]) -> None:
        with self._lock:
            self._generation += 1
            next_targets = {target.key: target for target in targets if target.assignment.enabled}
            for key, target in self._targets.items():
                if key not in next_targets:
                    try:
                        self._restore(target)
                    except Exception:
                        pass  # An unloaded engine is already outside this preset's ownership.
            now = monotonic()
            self._states = {key: self._states[key] if key in self._states
                            and target == self._targets.get(key)
                            and target.config is self._targets[key].config
                            else ModifierState(now, now) for key, target in next_targets.items()}
            self._targets = next_targets
            self._last_values = {}
            self._applied_values = {}
            self._frame = None
            if next_targets and not self._threads and not self._stop.is_set():
                self._threads = [Thread(target=self._run, name="houston-modifiers", daemon=True),
                                 Thread(target=self._read_input, name="houston-modifier-input", daemon=True)]
                for thread in self._threads:
                    thread.start()
            self._wake.set()

    def _apply(self, target: ModifierTarget, value: float, generation: int) -> None:
        with self._lock:
            if generation != self._generation or self._stop.is_set():
                return
            pedal = self._current_pedal(target)
            if pedal is None:
                self._applied_values.pop(target.key, None)
                return
            current = getattr(pedal, "metadata", {}).get("expression_assignments", {}).get(target.parameter)
            if normalise_modifier(current) != target.assignment:
                self._applied_values.pop(target.key, None)
                return
            # preview_parameter deliberately leaves the preset's base value intact.
            try:
                result = target.config.preview_parameter(target.instance_id, target.parameter, value)
                if result is None:
                    raise RuntimeError("Modifier target is unavailable")
                self._last_values[target.key] = value
                self._applied_values[target.key] = {
                    "value": result,
                    "instanceId": getattr(pedal, "extra", {}).get("_runtime_scene_instance_id") or target.instance_id,
                }
                self._output_error = ""
            except Exception as exc:
                self._applied_values.pop(target.key, None)
                self._output_error = str(exc)[:240]
                raise

    def tick(self, now: float | None = None) -> None:
        now = monotonic() if now is None else now
        with self._lock:
            self._sequence += 1
            frame = self._frame if now - self._frame_at < .5 else None
            for key, target in self._targets.items():
                position = modifier_position(target.assignment, self._states[key], now, frame)
                if position is None:
                    continue
                value = modifier_value(target, position)
                if self._last_values.get(key) == value:
                    continue
                generation = self._generation
                self._dispatcher(f"guitarix-{target.stack_id}").submit(
                    f"modifier:{target.instance_id}:{target.parameter}",
                    lambda target=target, value=value, generation=generation: self._apply(target, value, generation),
                    interaction_id=f"preset-modifier-{generation}", sequence=self._sequence,
                )

    def _run(self) -> None:
        while not self._stop.is_set():
            self._wake.wait(.05 if self._targets else None)
            self._wake.clear()
            if self._stop.is_set():
                break
            try:
                self.tick()
            except Exception:
                # Engine restarts must not kill the worker for the next preset.
                pass

    def _read_input(self) -> None:
        while not self._stop.wait(.05):
            if not self.needs_input() or self._input_reader is None:
                continue
            with self._lock:
                generation = self._generation
            try:
                frame = self._input_reader()
                if not isinstance(frame, dict):
                    raise RuntimeError("Clean input analyser unavailable")
                with self._lock:
                    if generation == self._generation and not self._stop.is_set():
                        self._frame, self._frame_at, self._input_error = frame, monotonic(), ""
            except Exception as exc:
                with self._lock:
                    self._frame, self._input_error = None, str(exc)[:240]
                self._stop.wait(1)

    def status(self) -> dict[str, Any]:
        with self._lock:
            return {"active": bool(self._targets), "inputAvailable": self._frame is not None and monotonic() - self._frame_at < .5,
                    "inputError": self._input_error, "outputError": self._output_error, "targets": [
                        {"stackId": t.stack_id, "instanceId": t.instance_id, "parameter": t.parameter,
                         "kind": t.assignment.kind, "assignment": t.assignment.payload(), "value": None,
                         **self._applied_values.get(t.key, {})} for t in self._targets.values()]}

    def shutdown_service(self) -> None:
        self._stop.set()
        self.replace([])
        self._wake.set()
        for thread in self._threads:
            thread.join(timeout=1)
