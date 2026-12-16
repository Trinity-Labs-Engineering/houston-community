"""Temporary Rev-E recorder insertion for presets with no assigned virtual loops."""
from copy import deepcopy
from threading import RLock
from typing import Any


class RecorderAnalogRouting:
    def __init__(self, context: Any, audio_session: Any, *, read_levels: Any = None, apply_levels: Any = None) -> None:
        self.read_levels = read_levels
        self.apply_levels = apply_levels
        self.levels: dict[str, float] | None = None
        self.context = context
        self.audio_session = audio_session
        self.original: dict[str, Any] | None = None
        self.capture: dict[str, Any] | None = None
        self.generation: int | None = None

        self._owners: dict[str, str] = {}
        self._lock = RLock()

    def acquire(self, owner: str, source: str) -> None:
        with self._lock:
            # Playback-only clients use the recorder's chosen insertion point when sharing a return.
            self.prepare(self._owners.get('recorder', source) if owner != 'recorder' else source)
            self._owners[owner] = source

    def relinquish(self, owner: str) -> None:
        with self._lock:
            if owner not in self._owners:
                return
            if len(self._owners) == 1:
                self.release()
            del self._owners[owner]

    def _owns(self, current: dict[str, Any], generation: int) -> bool:
        return self.capture is not None and generation == self.generation and all(
            current.get(key) == self.capture.get(key)
            for key in ('routeIov', 'routeSlots', 'virtualRoute', 'physicalOrder')
        ) and (int(current.get('routeMisc', 0)) & ~3) == (int(self.capture.get('routeMisc', 0)) & ~3)

    def forget(self) -> None:
        self.original = self.capture = None
        self.levels = None
        self.generation = None

    def prepare(self, source: str) -> None:
        if source not in ('pre', 'post'):
            raise ValueError("Recorder routing source must be 'pre' or 'post'.")
        session = self.audio_session()
        with session.serialized_recovery() as generation:
            state = self.context.firmware_routes.status()
            current = state.get('applied')
            if state.get('status') != 'known' or not isinstance(current, dict):
                raise RuntimeError('Recorder requires a confirmed firmware route.')
            owned = self._owns(current, generation)
            if self.original is not None and not owned:
                self.forget()  # A newer preset owns the route now.
            if self.original is None:
                positions = current.get('virtualRoute')
                # Even bypassed, assigned loops belong to the preset. Never move them.
                if positions != {'v1': 0, 'v2': 0} or int(current['routeIov']) & 0x0A != 0x0A:
                    return
            original = self.original or deepcopy(current)
            target = {
                **current,
                'routeIov': int(current['routeIov']) & ~0x0A,
                'virtualRoute': {'v1': 1, 'v2': 4} if source == 'pre' else {'v1': 3, 'v2': 6},
            }
            if owned and target == current:
                return
            if owned:
                result = session.update_virtual_loops(
                    route_override=target, group='recorder', expected_generation=generation,
                )
            else:
                # A previous preset can leave amps, IRs and effects resident.
                # Commit empty pass-through chains under the firmware guard
                # before making either borrowed virtual loop audible.
                levels = self.read_levels() if self.read_levels else None
                def prepare_output(*, externally_muted: bool = True) -> None:
                    if levels is not None and self.apply_levels:
                        self.apply_levels({key: 100.0 for key in levels})
                kwargs = {'prepare_output': prepare_output} if levels is not None else {}
                try:
                    result = session.activate(target, primary=[], secondary=[], group='recorder', **kwargs)
                except Exception:
                    # A failed activation bypasses its virtual paths. Restore
                    # borrowed codec gains only while this request still owns
                    # the generation; a newer scene owns its own mixer values.
                    if levels is not None and self.apply_levels and session.status().get('generation') == generation + 1:
                        self.apply_levels(levels)
                    raise
                if not result.get('superseded'):
                    self.levels = levels
            if result.get('superseded'):
                raise RuntimeError('Recorder route was superseded by a preset change.')
            self.original = original
            self.capture = deepcopy(target)
            self.generation = result['generation']

    def release(self) -> None:
        if self.original is None:
            return
        session = self.audio_session()
        with session.serialized_recovery() as generation:
            current = self.context.firmware_routes.status().get('applied')
            if isinstance(current, dict) and self._owns(current, generation):
                restored = {
                    **self.original,
                    'routeMisc': (int(self.original['routeMisc']) & ~3) | (int(current['routeMisc']) & 3),
                }
                result = session.update_virtual_loops(
                    route_override=restored, group='recorder', expected_generation=generation,
                )
                if not result.get('superseded') and self.levels is not None and self.apply_levels:
                    self.apply_levels(self.levels)
            self.forget()
