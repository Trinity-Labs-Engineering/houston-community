'''models/pedals/pot.py - potentiometer model with JSON helpers'''
from __future__ import annotations
from os import environ
from typing import Any, Dict
from .rpc.rpc import debug_log
from .rpc.gtx import gtx_sock

def bound(value, bounds):
    '''Caps value within tuple bounds (min, max)'''
    if (value >= bounds[0] and value <= bounds[1]):
        ret_val = value
    else:
        if value < bounds[0]:
            ret_val = bounds[0]
        else:
            ret_val = bounds[1]
    return ret_val

BOUNDS_LARGE_NO = 1000 # Large number for bounds function
ERROR_FLOAT = -314.159 # Float error value - recognisable, within bounds
MIDI_CC_MAX = 127      # 7-bit ceiling for internal pot state
POT_POSITIONS = 128    # Total finite positions available to the UI
POT_DEBUG = environ.get("PYTARIX_POT_DEBUG", "0") == "1" # Opt-in quantised pot logging

# Pot Class
class Pot:
    '''Potentiometer class - also allows toggles, sliders, and later choose lists'''
    def __init__(
        self,
        display_name: str,
        gtx_name: str,
        pot_type: str,
        min_val: float,
        max_val: float,
        sock=gtx_sock,
        *,
        initial_value: float | None = None,
        ):
        '''Initialise local metadata without querying Guitarix.

        Pot helpers are created while catalogues and amp controllers are being
        materialised.  Performing a blocking ``get`` here used to turn that
        otherwise local operation into hundreds of RPC round trips.  The local
        value starts from the declared/default value, but is deliberately
        marked unknown so the first explicit write is never deduplicated.
        '''
        self.display_name = display_name # Name that the UI will use
        self.gtx_name = gtx_name         # Name recognised by Guitarix
        self.type = pot_type             # Eg. Toggle, Pot, Selector, Slider
        self.min = min_val               # Lowest Value
        self.max = max_val               # Maximum Value
        self.positions = POT_POSITIONS   # Total available positions for this pot
        self.sock = sock                 # Pass the socket for access
        default_value = (
            float(initial_value)
            if isinstance(initial_value, (int, float))
            else float(self.min) + ((float(self.max) - float(self.min)) / 2.0)
        )
        self.value = self._value_to_step(default_value) # Internal 7-bit value
        self._value_known = False        # Set by an explicit read or successful write
        debug_log("POT DEBUG " + str(self)) # Debug line

    def __str__(self):
        '''TODO - REMOVE FOR PRODUCTION - for logging only'''
        return str([self.display_name, self.gtx_name, self.value]) # Print for debugging

    def _step_to_value(self, step: int):
        '''Maps a 7-bit step into this pot range'''
        bounded_step = int(bound(int(step), (0, MIDI_CC_MAX)))
        span = float(self.max) - float(self.min)
        if span == 0:
            return float(self.min)
        return float(self.min) + (span * (bounded_step / MIDI_CC_MAX))

    def _value_to_step(self, value: float):
        '''Maps a raw pot value into the nearest 7-bit step'''
        bounded_value = float(bound(float(value), (self.min, self.max)))
        span = float(self.max) - float(self.min)
        if span == 0:
            return 0
        ratio = (bounded_value - float(self.min)) / span
        return int(bound(round(ratio * MIDI_CC_MAX), (0, MIDI_CC_MAX)))

    def _debug_quantised_value(self, action: str, raw_value: float, step: int, actual_value: float):
        '''Logs quantised pot activity when explicitly enabled'''
        if POT_DEBUG:
            debug_log(
                f"POT DEBUG [{action}] {self.gtx_name} raw={raw_value:.6f} step={step} actual={actual_value:.6f}"
            )

    def get_internal_val(self):
        '''Gets the current internal 7-bit value '''
        return int(self.value)

    def get_actual_val(self):
        '''Gets the current quantised value mapped into the pot range '''
        return float(self._step_to_value(self.value))

    def quantize_val(self, value: float) -> float:
        '''Return the transport value for one raw value without changing local state.'''
        next_step = self._value_to_step(value)
        return float(self._step_to_value(next_step))

    def mirror_val(self, value: float) -> float:
        '''Mirror a successfully applied value locally without sending transport.'''
        next_step = self._value_to_step(value)
        actual_value = self._step_to_value(next_step)
        self.value = next_step
        self._value_known = True
        self._debug_quantised_value("mirror", float(value), next_step, actual_value)
        return float(actual_value)

    def get_val(self):
        '''Gets current GTX pot value '''
        if hasattr(self.sock, "request"):
            result = self.sock.request("get", [self.gtx_name])
        elif hasattr(self.sock, "call") and hasattr(self.sock, "receive"):
            self.sock.call("get", [self.gtx_name])
            result = self.sock.receive()
        else:
            return self.get_actual_val()
        if result is None or not hasattr(result, "result"):
            return self.get_actual_val()

        val = result.result.get(self.gtx_name, 0.0)

        # Guitarix may return "unknown"
        if isinstance(val, (int, float)):
            self.value = self._value_to_step(float(val))
            self._value_known = True
            self._debug_quantised_value("read", float(val), self.value, self.get_actual_val())
            return self.get_actual_val()

        return self.get_actual_val() # safe fallback

    def set_val(self, value: float):
        '''Sets the value of the pot'''
        next_step = self._value_to_step(value)
        actual_value = self._step_to_value(next_step)
        if self._value_known and next_step == self.value:
            self._debug_quantised_value("skip", float(value), next_step, actual_value)
            return actual_value
        if hasattr(self.sock, "notify"):
            self.sock.notify("set", [self.gtx_name, actual_value]) # Sets quantised value for the pot
        self.value = next_step # Match internal value field
        self._value_known = True
        self._debug_quantised_value("set", float(value), next_step, actual_value)
        return actual_value

    def adj_val(self, delta: float):
        '''Adjusts value by delta'''
        new_val = self.get_actual_val() + delta # Compute Once
        self.set_val(new_val)                   # Adjusts value by delta (fixed call)

    @classmethod
    def from_dict(cls, source: Dict[str, Any], sock=gtx_sock):
        '''Creates a Pot instance from dict'''
        return cls(
            display_name=str(source.get("display_name", "Parameter")),
            gtx_name=str(source.get("gtx_name", "")),
            pot_type=str(source.get("pot_type", "Pot")),
            min_val=float(source.get("min_val", 0.0)),
            max_val=float(source.get("max_val", 1.0)),
            initial_value=(
                float(source["value"])
                if isinstance(source.get("value"), (int, float))
                else float(source["default_val"])
                if isinstance(source.get("default_val"), (int, float))
                else None
            ),
            sock=sock,
        )

    def to_dict(self) -> Dict[str, Any]:
        '''Serialises Pot to dict'''
        return {
            "display_name": self.display_name,
            "gtx_name": self.gtx_name,
            "pot_type": self.type,
            "min_val": float(self.min),
            "max_val": float(self.max),
            "positions": int(POT_POSITIONS),
            "internal_value": int(self.value),
            "value": float(self.get_actual_val()),
        }
