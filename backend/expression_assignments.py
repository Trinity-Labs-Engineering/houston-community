"""Persistent preset-scoped expression pedal routing.

The editor stores bindings with the preset, while this service owns their
runtime lifetime.  Keeping the listener here means a loaded preset continues
to react to expression input after the editor (or any other page) is closed.
"""

from __future__ import annotations

from copy import deepcopy
from dataclasses import dataclass
from math import isfinite
from threading import RLock
from time import monotonic
from typing import Any

from models.objects.base.mixer import RUNTIME_MIXER_STRIPS

from .artemis_acp_runtime import latest_expression_events, subscribe_expression_events, subscribe_midi_events
from .control_queue import LatestValueDispatcher
from .parameter_modifiers import ModifierAssignment, ModifierTarget, ParameterModifierRuntime, normalise_modifier
from .runtime_controls import mixer_strip_dispatch_target, set_mixer_strip_level


EXPRESSION_ASSIGNMENTS_METADATA_KEY = "expression_assignments"
MIDI_CLOCK_STATUS = 0xF8
MIDI_START_STATUS = 0xFA
MIDI_CONTINUE_STATUS = 0xFB
MIDI_STOP_STATUS = 0xFC
MIDI_CLOCK_PPQN = 24
MIDI_CLOCK_SAMPLE_INTERVALS = 24
MIDI_CLOCK_UPDATE_DIVISOR = 6
MIDI_CLOCK_LOST_SECONDS = 0.6
MIDI_CLOCK_SUBDIVISIONS = (0.0625, 0.125, 0.25, 0.5, 1, 2, 3, 4, 6, 8, 12)


def _expression_pedal(value: Any) -> int | None:
    if isinstance(value, str):
        token = value.strip().upper().replace(" ", "")
        if token.startswith("EXP"):
            token = token[3:]
        value = token
    try:
        pedal = int(value)
    except (TypeError, ValueError):
        return None
    return pedal if pedal in (1, 2) else None


@dataclass(frozen=True)
class _ExpressionParameterAssignment:
    pedal: int
    minimum: float | None = None
    maximum: float | None = None
    inverted: bool = False


@dataclass(frozen=True)
class _ClockParameterAssignment:
    subdivision: float = 1


_ParameterAssignment = _ExpressionParameterAssignment | _ClockParameterAssignment | ModifierAssignment


def _optional_finite_float(value: Any) -> float | None:
    if value in (None, ""):
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if isfinite(number) else None


def _parameter_assignment(value: Any) -> _ParameterAssignment | None:
    """Read legacy pedal numbers and the bounded assignment schema."""

    legacy_pedal = _expression_pedal(value)
    if legacy_pedal is not None:
        return _ExpressionParameterAssignment(pedal=legacy_pedal)
    if not isinstance(value, dict):
        return None
    if value.get("source") == "modifier":
        return normalise_modifier(value)
    if str(value.get("source") or "").strip().lower() == "clock":
        try:
            subdivision = float(value.get("subdivision", value.get("division", 1)))
        except (TypeError, ValueError):
            subdivision = 1
        return _ClockParameterAssignment(
            subdivision=subdivision if subdivision in MIDI_CLOCK_SUBDIVISIONS else 1
        )
    pedal = _expression_pedal(
        value.get("pedal", value.get("expressionPedal", value.get("source")))
    )
    if pedal is None:
        return None
    direction = str(value.get("direction") or "").strip().lower()
    return _ExpressionParameterAssignment(
        pedal=pedal,
        minimum=_optional_finite_float(value.get("minimum", value.get("min"))),
        maximum=_optional_finite_float(value.get("maximum", value.get("max"))),
        inverted=value.get("inverted") is True or direction in ("inverted", "reverse"),
    )


def _parameter_assignment_payload(assignment: _ParameterAssignment) -> dict[str, Any]:
    if isinstance(assignment, ModifierAssignment):
        return assignment.payload()
    if isinstance(assignment, _ClockParameterAssignment):
        return {"source": "clock", "subdivision": assignment.subdivision}
    payload: dict[str, Any] = {
        "pedal": assignment.pedal,
        "inverted": assignment.inverted,
    }
    if assignment.minimum is not None:
        payload["minimum"] = assignment.minimum
    if assignment.maximum is not None:
        payload["maximum"] = assignment.maximum
    return payload


def normalise_mixer_expression_assignments(source: Any) -> dict[str, int]:
    """Return valid stable-strip bindings from a preset mixer payload."""

    if not isinstance(source, dict):
        return {}
    valid_strips = {
        str(strip.get("strip_id") or "")
        for strip in RUNTIME_MIXER_STRIPS
    }
    output: dict[str, int] = {}
    for raw_strip_id, raw_pedal in source.items():
        strip_id = str(raw_strip_id or "").strip().lower()
        pedal = _expression_pedal(raw_pedal)
        if strip_id in valid_strips and pedal is not None:
            output[strip_id] = pedal
    return output


def mixer_expression_assignments_from_payload(source: Any) -> dict[str, int]:
    """Read mixer bindings from a compact, hydrated, or direct mapping."""

    if not isinstance(source, dict):
        return {}
    metadata = source.get("metadata")
    if isinstance(metadata, dict):
        candidate = metadata.get(EXPRESSION_ASSIGNMENTS_METADATA_KEY)
        if isinstance(candidate, dict):
            return normalise_mixer_expression_assignments(candidate)
    candidate = source.get(EXPRESSION_ASSIGNMENTS_METADATA_KEY, source.get("expressionAssignments"))
    return normalise_mixer_expression_assignments(candidate)


@dataclass(frozen=True)
class _VirtualTarget:
    pedal: int
    stack_id: str
    instance_id: str
    parameter: str
    minimum: float
    maximum: float
    step: float | None
    inverted: bool


@dataclass(frozen=True)
class _ClockTarget:
    stack_id: str
    instance_id: str
    parameter: str
    minimum: float
    maximum: float
    step: float | None
    subdivision: float


@dataclass(frozen=True)
class _MixerTarget:
    pedal: int
    strip_id: str


def _parameter_value(target: _VirtualTarget, raw_value: int) -> float:
    raw = max(0, min(127, int(raw_value)))
    position = (127 - raw if target.inverted else raw) / 127.0
    low = min(target.minimum, target.maximum)
    high = max(target.minimum, target.maximum)
    value = low + ((high - low) * position)
    if target.step is not None and target.step > 0:
        value = low + (round((value - low) / target.step) * target.step)
    return max(low, min(high, value))


def _clock_parameter_value(target: _ClockTarget, bpm: float) -> float | None:
    low = min(target.minimum, target.maximum)
    high = max(target.minimum, target.maximum)
    if not isfinite(bpm) or bpm <= 0 or bpm > max(360.0, high):
        return None
    available = [division for division in MIDI_CLOCK_SUBDIVISIONS if low <= bpm * division <= high]
    if not available:
        return None
    subdivision = max((division for division in available if division <= target.subdivision), default=min(available))
    value = bpm * subdivision
    if target.step is not None and target.step > 0:
        value = low + (round((value - low) / target.step) * target.step)
    return max(low, min(high, value))


def _is_clock_parameter(definition: dict[str, Any]) -> bool:
    """Keep clock routing restricted to controls that describe a BPM rate."""

    pot_type = str(definition.get("pot_type") or "").strip().lower()
    if pot_type == "tap pot":
        return True
    label = str(
        definition.get("display_name", definition.get("label", "")) or ""
    ).strip().lower()
    key = str(definition.get("key") or "").strip().lower().split(".")[-1]
    gtx_name = str(definition.get("gtx_name") or "").strip().lower().split(".")[-1]
    return (
        label in ("bpm", "tempo", "rate")
        or key in ("bpm", "tempo", "rate")
        or key.endswith("bpm")
        or gtx_name in ("bpm", "tempo", "rate")
        or gtx_name.endswith("bpm")
    )


class PresetExpressionAssignmentRuntime:
    """Apply active-scene expression events through bounded control lanes."""

    def __init__(self, context: Any, modifier_input_reader: Any = None) -> None:
        self._context = context
        self._lock = RLock()
        self._virtual_targets: tuple[_VirtualTarget, ...] = ()
        self._clock_targets: tuple[_ClockTarget, ...] = ()
        self._mixer_targets: tuple[_MixerTarget, ...] = ()
        self._expression_unsubscribe: Any = None
        self._midi_unsubscribe: Any = None
        self._clock_timestamps: list[float] = []
        self._clock_tick_count = 0
        self._dispatchers: dict[str, LatestValueDispatcher] = {}
        self._generation = 0
        self.modifiers = ParameterModifierRuntime(context, self._dispatcher, modifier_input_reader)

    def _dispatcher(self, lane: str) -> LatestValueDispatcher:
        with self._lock:
            dispatcher = self._dispatchers.get(lane)
            if dispatcher is None:
                dispatcher = LatestValueDispatcher(
                    f"preset-expression:{lane}",
                    minimum_interval=0.05,
                    max_keys=64,
                )
                self._dispatchers[lane] = dispatcher
            return dispatcher

    @staticmethod
    def _pedal_assignments(pedal: Any) -> dict[str, _ParameterAssignment]:
        metadata = getattr(pedal, "metadata", {})
        if not isinstance(metadata, dict):
            return {}
        source = metadata.get(EXPRESSION_ASSIGNMENTS_METADATA_KEY)
        if not isinstance(source, dict):
            return {}
        output: dict[str, _ParameterAssignment] = {}
        for raw_parameter, raw_assignment in source.items():
            if isinstance(raw_assignment, dict) and raw_assignment.get("bypassed") is True:
                continue
            parameter = str(raw_parameter or "").strip()
            assignment = _parameter_assignment(raw_assignment)
            if parameter and assignment is not None:
                output[parameter] = assignment
        return output

    @staticmethod
    def _parameter_definition(pedal: Any, parameter: str) -> dict[str, Any] | None:
        definitions = getattr(pedal, "parameter_defs", [])
        if not isinstance(definitions, list):
            return None
        for definition in definitions:
            if not isinstance(definition, dict):
                continue
            candidates = {
                str(definition.get("key") or "").strip(),
                str(definition.get("gtx_name") or "").strip(),
            }
            candidates.add(str(definition.get("gtx_name") or "").split(".")[-1].strip())
            if parameter in candidates:
                return definition
        return None

    def _virtual_targets_from_configs(
        self,
    ) -> tuple[tuple[_VirtualTarget, ...], tuple[_ClockTarget, ...], list[ModifierTarget]]:
        targets: list[_VirtualTarget] = []
        clock_targets: list[_ClockTarget] = []
        modifier_targets: list[ModifierTarget] = []
        with self._context.runtime_services_lock:
            configs = list(self._context.runtime_virtual_configs.items())
        for stack_id, config in configs:
            try:
                pedals = list(config)
            except Exception:
                continue
            for pedal in pedals:
                if getattr(pedal, "extra", {}).get("_runtime_resident_only", False):
                    continue
                for parameter, assignment in self._pedal_assignments(pedal).items():
                    definition = self._parameter_definition(pedal, parameter)
                    if definition is None:
                        continue
                    try:
                        definition_minimum = float(definition.get("min", 0.0))
                        definition_maximum = float(definition.get("max", 1.0))
                        raw_step = definition.get("step")
                        step = abs(float(raw_step)) if raw_step not in (None, "") else None
                    except (TypeError, ValueError):
                        continue
                    definition_low = min(definition_minimum, definition_maximum)
                    definition_high = max(definition_minimum, definition_maximum)
                    instance_id = str(getattr(pedal, "instance_id", "") or "").strip()
                    if not instance_id:
                        continue
                    if isinstance(assignment, _ClockParameterAssignment):
                        if not _is_clock_parameter(definition):
                            continue
                        clock_targets.append(
                            _ClockTarget(
                                stack_id=str(stack_id),
                                instance_id=instance_id,
                                parameter=parameter,
                                minimum=definition_low,
                                maximum=definition_high,
                                step=step,
                                subdivision=assignment.subdivision,
                            )
                        )
                        continue
                    requested_minimum = assignment.minimum if assignment.minimum is not None else definition_low
                    requested_maximum = assignment.maximum if assignment.maximum is not None else definition_high
                    minimum = max(definition_low, min(definition_high, min(requested_minimum, requested_maximum)))
                    maximum = max(definition_low, min(definition_high, max(requested_minimum, requested_maximum)))
                    if isinstance(assignment, ModifierAssignment):
                        if isfinite(minimum) and isfinite(maximum):
                            modifier_targets.append(ModifierTarget(
                                stack_id=str(stack_id), instance_id=instance_id, parameter=parameter,
                                minimum=minimum, maximum=maximum, step=step,
                                step_origin=definition_low, assignment=assignment, config=config,
                            ))
                        continue
                    targets.append(
                        _VirtualTarget(
                            pedal=assignment.pedal,
                            stack_id=str(stack_id),
                            instance_id=instance_id,
                            parameter=parameter,
                            minimum=minimum,
                            maximum=maximum,
                            step=step,
                            inverted=assignment.inverted,
                        )
                    )
        return tuple(targets), tuple(clock_targets), modifier_targets

    def _ensure_listeners(self) -> None:
        with self._lock:
            needs_expression = bool(self._virtual_targets or self._mixer_targets)
            needs_midi = bool(self._clock_targets)
            expression_missing = needs_expression and self._expression_unsubscribe is None
            midi_missing = needs_midi and self._midi_unsubscribe is None
        if expression_missing:
            try:
                unsubscribe = subscribe_expression_events(self._handle_event)
            except Exception:
                # Scene activation must remain successful if the hardware event
                # transport is temporarily unavailable. A later refresh retries.
                unsubscribe = None
            if unsubscribe is not None:
                with self._lock:
                    if self._expression_unsubscribe is None:
                        self._expression_unsubscribe = unsubscribe
                        unsubscribe = None
                if callable(unsubscribe):
                    unsubscribe()
        if midi_missing:
            try:
                unsubscribe = subscribe_midi_events(self._handle_midi_event)
            except Exception:
                unsubscribe = None
            if unsubscribe is not None:
                with self._lock:
                    if self._midi_unsubscribe is None:
                        self._midi_unsubscribe = unsubscribe
                        unsubscribe = None
                if callable(unsubscribe):
                    unsubscribe()

    def _drop_idle_listeners(self) -> None:
        with self._lock:
            expression_unsubscribe = None
            midi_unsubscribe = None
            if not (self._virtual_targets or self._mixer_targets):
                expression_unsubscribe = self._expression_unsubscribe
                self._expression_unsubscribe = None
            if not self._clock_targets:
                midi_unsubscribe = self._midi_unsubscribe
                self._midi_unsubscribe = None
                self._clock_timestamps = []
                self._clock_tick_count = 0
        for unsubscribe in (expression_unsubscribe, midi_unsubscribe):
            if not callable(unsubscribe):
                continue
            try:
                unsubscribe()
            except Exception:
                pass

    def install(self, mixer_assignments: Any = None) -> dict[str, Any]:
        """Replace bindings after a successful preset scene activation."""

        return self.refresh_virtual(mixer_assignments=mixer_assignments or {})

    def refresh_virtual(self, *, mixer_assignments: Any = None) -> dict[str, Any]:
        """Refresh effect bindings, retaining mixer bindings unless supplied."""

        virtual_targets, clock_targets, modifier_targets = self._virtual_targets_from_configs()
        with self._lock:
            self._generation += 1
            self._virtual_targets = virtual_targets
            self._clock_targets = clock_targets
            if mixer_assignments is not None:
                self._mixer_targets = tuple(
                    _MixerTarget(pedal=pedal, strip_id=strip_id)
                    for strip_id, pedal in normalise_mixer_expression_assignments(mixer_assignments).items()
                )
            needs_positions = bool(virtual_targets or self._mixer_targets)
        self.modifiers.replace(modifier_targets)
        self._ensure_listeners()
        self._drop_idle_listeners()
        if needs_positions:
            for event in latest_expression_events():
                self._handle_event(event)
        return self.status()

    def update_virtual_assignments(self, virtual_stacks: Any, *, mixer_assignments: Any = None) -> dict[str, Any]:
        """Apply editor binding metadata to resident pedals without reloading DSP."""

        if not isinstance(virtual_stacks, dict):
            return self.refresh_virtual(mixer_assignments=mixer_assignments)
        for stack_id in ("primary", "secondary"):
            raw_stack = virtual_stacks.get(stack_id)
            if not isinstance(raw_stack, list):
                continue
            assignments_by_instance: dict[str, dict[str, Any]] = {}
            for entry in raw_stack:
                if not isinstance(entry, dict):
                    continue
                instance_id = str(entry.get("instance_id", entry.get("instanceId", "")) or "").strip()
                metadata = entry.get("metadata")
                source = metadata.get(EXPRESSION_ASSIGNMENTS_METADATA_KEY) if isinstance(metadata, dict) else None
                if not instance_id:
                    continue
                if not isinstance(source, dict):
                    assignments_by_instance[instance_id] = {}
                    continue
                assignments: dict[str, Any] = {}
                for raw_parameter, raw_assignment in source.items():
                    parameter = str(raw_parameter or "").strip()
                    assignment = _parameter_assignment(raw_assignment)
                    if parameter and assignment is not None:
                        payload = _parameter_assignment_payload(assignment)
                        if isinstance(raw_assignment, dict) and raw_assignment.get("bypassed") is True:
                            payload["bypassed"] = True
                        assignments[parameter] = payload
                assignments_by_instance[instance_id] = assignments
            with self._context.runtime_services_lock:
                config = self._context.runtime_virtual_configs.get(stack_id)
            if config is None:
                continue
            try:
                with config._runtime_lock:
                    for pedal in config:
                        if getattr(pedal, "extra", {}).get("_runtime_resident_only", False):
                            continue
                        instance_id = str(getattr(pedal, "instance_id", "") or "").strip()
                        scene_instance = getattr(pedal, "extra", {}).get("_runtime_scene_instance_id")
                        if scene_instance in assignments_by_instance:
                            instance_id = scene_instance
                        if instance_id not in assignments_by_instance:
                            continue
                        metadata = getattr(pedal, "metadata", None)
                        if not isinstance(metadata, dict):
                            metadata = {}
                            pedal.metadata = metadata
                        assignments = assignments_by_instance[instance_id]
                        if assignments:
                            metadata[EXPRESSION_ASSIGNMENTS_METADATA_KEY] = assignments
                        else:
                            metadata.pop(EXPRESSION_ASSIGNMENTS_METADATA_KEY, None)
            except Exception:
                continue
        return self.refresh_virtual(mixer_assignments=mixer_assignments)

    def clear(self) -> None:
        self.modifiers.replace([])
        with self._lock:
            self._generation += 1
            self._virtual_targets = ()
            self._clock_targets = ()
            self._mixer_targets = ()
        self._drop_idle_listeners()

    def _apply_virtual(self, target: _VirtualTarget, raw_value: int, generation: int) -> None:
        with self._lock:
            if generation != self._generation:
                return
        with self._context.runtime_services_lock:
            config = self._context.runtime_virtual_configs.get(target.stack_id)
        if config is None:
            return
        value = _parameter_value(target, raw_value)
        result = config.set_parameter(target.instance_id, target.parameter, value)
        if result is None:
            return
        audio_session = getattr(self._context, "audio_session", None)
        if audio_session is not None:
            audio_session.stage_stack(target.stack_id, config.to_list())

    def _apply_clock(self, target: _ClockTarget, bpm: float, generation: int) -> None:
        with self._lock:
            if generation != self._generation:
                return
        with self._context.runtime_services_lock:
            config = self._context.runtime_virtual_configs.get(target.stack_id)
        if config is None:
            return
        value = _clock_parameter_value(target, bpm)
        if value is None:
            return
        result = config.set_parameter(target.instance_id, target.parameter, value)
        if result is None:
            return
        audio_session = getattr(self._context, "audio_session", None)
        if audio_session is not None:
            audio_session.stage_stack(target.stack_id, config.to_list())

    def _apply_mixer(self, target: _MixerTarget, raw_value: int, generation: int) -> None:
        with self._lock:
            if generation != self._generation:
                return
        level = round((max(0, min(127, int(raw_value))) / 127.0) * 100)

        def virtual_config_getter(stack_id: str) -> Any:
            with self._context.runtime_services_lock:
                config = self._context.runtime_virtual_configs.get(stack_id)
            if config is None:
                raise RuntimeError(f"Runtime virtual stack is unavailable: {stack_id}")
            return config

        set_mixer_strip_level(
            target.strip_id,
            level,
            virtual_config_getter=virtual_config_getter,
            preview=True,
        )

    def _handle_event(self, event: dict[str, Any]) -> None:
        pedal = _expression_pedal(event.get("pedal"))
        if pedal is None:
            return
        try:
            value = max(0, min(127, int(event.get("value", 0))))
            sequence = max(0, int(event.get("sequence", 0)))
        except (TypeError, ValueError):
            return
        with self._lock:
            self._dispatch_expression(pedal, value, sequence)

    def _dispatch_expression(self, pedal: int, value: int, sequence: int) -> None:
        # A held sample is new work for a new mapping. Within that mapping
        # the dispatcher's sequence check lets newer live input win a replay race.
        generation = self._generation
        interaction_id = f"preset-expression-{generation}-{pedal}"
        for target in self._virtual_targets:
            if target.pedal != pedal:
                continue
            lane = f"guitarix-{target.stack_id}"
            key = f"pedal:{target.instance_id}:{target.parameter}"
            self._dispatcher(lane).submit(
                key,
                lambda target=target: self._apply_virtual(target, value, generation),
                interaction_id=interaction_id,
                sequence=sequence,
            )
        for target in self._mixer_targets:
            if target.pedal != pedal:
                continue
            try:
                lane, key = mixer_strip_dispatch_target(target.strip_id)
            except ValueError:
                continue
            self._dispatcher(lane).submit(
                key,
                lambda target=target: self._apply_mixer(target, value, generation),
                interaction_id=interaction_id,
                sequence=sequence,
            )

    @staticmethod
    def _midi_status(event: dict[str, Any]) -> int | None:
        status = event.get("status")
        if isinstance(status, int):
            return status & 0xFF
        data = event.get("bytes")
        if isinstance(data, (list, tuple)) and data and isinstance(data[0], int):
            return data[0] & 0xFF
        return None

    def _handle_midi_event(self, event: dict[str, Any]) -> None:
        status = self._midi_status(event)
        kind = str(event.get("kind") or "").strip().lower()
        if status in (MIDI_START_STATUS, MIDI_CONTINUE_STATUS) or kind in ("start", "continue"):
            with self._lock:
                self._clock_timestamps = []
                self._clock_tick_count = 0
            return
        if status == MIDI_STOP_STATUS or kind == "stop":
            with self._lock:
                self._clock_timestamps = []
                self._clock_tick_count = 0
            return
        if status != MIDI_CLOCK_STATUS and kind not in ("clock", "timingclock"):
            return

        try:
            timestamp = float(event.get("timestamp", 0.0) or 0.0)
        except (TypeError, ValueError):
            timestamp = 0.0
        if not isfinite(timestamp) or timestamp <= 0:
            timestamp = monotonic()
        try:
            sequence = max(0, int(event.get("sequence", 0)))
        except (TypeError, ValueError):
            sequence = 0

        fields = event.get("fields") or {}
        system_bpm = _optional_finite_float(fields.get("bpm")) if (
            event.get("source") == "system-clock" and isinstance(fields, dict)
        ) else None
        with self._lock:
            if system_bpm is not None and system_bpm > 0:
                self._clock_tick_count += 1
                if self._clock_tick_count != 1 and self._clock_tick_count % MIDI_CLOCK_UPDATE_DIVISOR != 0:
                    return
                bpm = system_bpm
            else:
                previous = self._clock_timestamps[-1] if self._clock_timestamps else None
                if previous is not None and (
                    timestamp <= previous or timestamp - previous > MIDI_CLOCK_LOST_SECONDS
                ):
                    self._clock_timestamps = []
                    self._clock_tick_count = 0
                self._clock_timestamps.append(timestamp)
                if len(self._clock_timestamps) > MIDI_CLOCK_SAMPLE_INTERVALS + 1:
                    self._clock_timestamps.pop(0)
                self._clock_tick_count += 1
                if (
                    len(self._clock_timestamps) < MIDI_CLOCK_UPDATE_DIVISOR + 1
                    or self._clock_tick_count % MIDI_CLOCK_UPDATE_DIVISOR != 0
                ):
                    return
                elapsed = self._clock_timestamps[-1] - self._clock_timestamps[0]
                if elapsed <= 0:
                    return
                bpm = (
                    60.0 * (len(self._clock_timestamps) - 1)
                ) / (MIDI_CLOCK_PPQN * elapsed)
                if not isfinite(bpm) or bpm <= 0:
                    return
            targets = self._clock_targets
            generation = self._generation

        for target in targets:
            lane = f"guitarix-{target.stack_id}"
            key = f"clock:{target.instance_id}:{target.parameter}"
            self._dispatcher(lane).submit(
                key,
                lambda target=target: self._apply_clock(target, bpm, generation),
                interaction_id="preset-midi-clock",
                sequence=sequence,
            )

    def status(self) -> dict[str, Any]:
        with self._lock:
            status = {
                "active": bool(self._virtual_targets or self._clock_targets or self._mixer_targets),
                "virtualTargets": [deepcopy(target.__dict__) for target in self._virtual_targets],
                "clockTargets": [deepcopy(target.__dict__) for target in self._clock_targets],
                "mixerTargets": [deepcopy(target.__dict__) for target in self._mixer_targets],
            }

        modifiers = self.modifiers.status()
        return {**status, "active": status["active"] or modifiers["active"], "modifiers": modifiers}

    def shutdown_service(self) -> None:
        self.modifiers.shutdown_service()
        with self._lock:
            unsubscribers = (self._expression_unsubscribe, self._midi_unsubscribe)
            self._expression_unsubscribe = None
            self._midi_unsubscribe = None
            dispatchers = list(self._dispatchers.values())
            self._dispatchers.clear()
            self._virtual_targets = ()
            self._clock_targets = ()
            self._mixer_targets = ()
            self._clock_timestamps = []
            self._clock_tick_count = 0
            self._generation += 1
        for unsubscribe in unsubscribers:
            if callable(unsubscribe):
                try:
                    unsubscribe()
                except Exception:
                    pass
        for dispatcher in dispatchers:
            dispatcher.shutdown_service()
