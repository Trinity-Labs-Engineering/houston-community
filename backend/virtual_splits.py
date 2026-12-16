"""Preset-owned taps between the two codec/Guitarix loops."""

from dataclasses import dataclass
from threading import RLock
from typing import Any, Mapping

from models.objects.base.route_contract import normalise_virtual_route


@dataclass(frozen=True)
class SplitInput:
    taps: tuple[str, ...] = ()
    blend: int = 50


def split_inputs(value: Any) -> dict[int, SplitInput]:
    if value is None:
        return {}
    if not isinstance(value, dict):
        raise ValueError("Virtual split inputs must be an object")
    result = {}
    for key, entry in value.items():
        if key not in ("1", "2") or not isinstance(entry, dict):
            raise ValueError("Expected a VL1 or VL2 split input")
        taps = entry.get("taps", [])
        blend = entry.get("blend", 50)
        if not isinstance(taps, list) or any(t not in ("pre", "post") for t in taps):
            raise ValueError("Virtual split taps must be pre or post")
        if type(blend) is not int or not 0 <= blend <= 100:
            raise ValueError("Virtual input blend must be an integer percentage")
        if taps:
            result[int(key)] = SplitInput(tuple(t for t in ("pre", "post") if t in taps), blend)
    if len(result) == 2 and all("post" in s.taps for s in result.values()):
        raise ValueError("Two post taps would feed the loops back into each other")
    return result


def available_inputs(inputs: dict[int, SplitInput], route: Mapping[str, Any]) -> dict[int, SplitInput]:
    sites = normalise_virtual_route(route.get("virtualRoute", route.get("virtual_route")))
    if not sites or not all(sites):
        return {}
    # On the same analogue bus, returning even a pre tap upstream closes a loop.
    if (sites[0] - 1) // 3 == (sites[1] - 1) // 3:
        return {loop: entry for loop, entry in inputs.items() if sites[loop - 1] > sites[2 - loop]}
    return inputs


class VirtualSplitMixer:
    def __init__(self, graph, set_blend):
        self._graph = graph
        self._set_blend = set_blend
        self._lock = RLock()
        self._parallel_buses = False
        self._configured: dict[int, SplitInput] = {}
        self._applied: dict[int, SplitInput] | None = {}

    def apply(self, route, inputs=None, *, refresh=False, guarded=False):
        """Retain bypassed cables and restore unity dry gain whenever either relay is out."""
        with self._lock:
            configured = self._configured if inputs is None else inputs
            bypassed = route.get("routeIov", 0x0a) & 0x0a
            active = {} if bypassed else available_inputs(configured, route)
            sites = normalise_virtual_route(route.get("virtualRoute", route.get("virtual_route")))
            parallel = bool(sites and all(sites) and (sites[0] - 1) // 3 != (sites[1] - 1) // 3)
            previous = self._applied
            try:
                align_changed = parallel != self._parallel_buses and any("post" in entry.taps for entry in active.values())
                if refresh or previous is None or active != previous or align_changed:
                    self._mix(active, previous, refresh or previous is None, parallel, align_changed, guarded)
            except Exception:
                # JACK or an RPC may have applied part of the edit before failing.
                self._applied = None
                if previous is not None:
                    # A relay move may have made the previous cable feed back.
                    safe = {} if bypassed else available_inputs(previous, route)
                    self._mix(safe, None, True, parallel)
                    self._parallel_buses = parallel
                    self._applied = safe
                raise
            self._parallel_buses = parallel
            self._applied = active
            self._configured = configured

    def _mix(self, active, previous, refresh, parallel, align_changed=False, guarded=False):
        previous = previous or {}
        taps = {loop: entry.taps for loop, entry in active.items()}
        old_taps = {loop: entry.taps for loop, entry in previous.items()}
        receivers = active.keys() | previous.keys()
        rewire = refresh or align_changed or taps != old_taps
        if guarded and rewire and not refresh:
            # Under firmware mute, send gains before JACK notifies Guitarix of
            # new connections. Both acknowledgements precede the relay commit.
            self._set_gains(receivers, active, previous, refresh)
            self._graph().set_split_taps(taps, parallel_buses=parallel)
            return
        if rewire:
            receivers = self._graph().set_split_taps(taps, parallel_buses=parallel)
        self._set_gains(receivers, active, previous, refresh)

    def _set_gains(self, receivers, active, previous, refresh):
        for loop in receivers:
            gain = active[loop].blend if loop in active else 0
            old_gain = previous[loop].blend if loop in previous else 0
            if refresh or gain != old_gain:
                self._set_blend(loop, gain)
