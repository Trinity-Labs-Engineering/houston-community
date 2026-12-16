'''models/pedals/pedal.py - legacy pedal helpers backed by Houston objects.'''

from __future__ import annotations

from json import loads
from typing import Any

from .rpc.rpc import debug_log
from .rpc.gtx import gtx_sock
from ....virtual_pedal import (
    CATEGORY_COLORS,
    VirtualPedal as _HoustonVirtualPedal,
    clamp,
    coerce_parameter_value,
    default_parameter_value,
    is_toggle_pot_type,
    materialise_parameters,
    normalise_parameter_definitions,
    parameter_key,
    parameter_token,
    safe_float,
)


class Pedal:
    '''Pedal model with JSON-friendly serialization.'''

    def __init__(self, name: str, pots: list[Any] | None = None, sock=gtx_sock, metadata: dict[str, Any] | None = None):
        self.name = str(name or "Unnamed Pedal")
        self.pots = list(pots or [])
        self.sock = sock
        self.metadata = dict(metadata or {})
        self.gtx_name = self._extract_gtx_name()
        debug_log(f"PEDAL DEBUG: {self}")

    def __str__(self) -> str:
        return str([self.name, self.gtx_name])

    def _extract_gtx_name(self) -> str | None:
        if not self.pots:
            return None

        first_pot = self.pots[0]
        raw_name = None

        if isinstance(first_pot, dict):
            raw_name = first_pot.get("gtx_name")
        elif hasattr(first_pot, "gtx_name"):
            raw_name = getattr(first_pot, "gtx_name")

        if not isinstance(raw_name, str):
            return None
        if "." not in raw_name:
            return raw_name.strip() or None
        return raw_name.split(".", maxsplit=1)[0].strip() or None

    def format(self) -> str:
        pot_names: list[str] = []
        for pot in self.pots:
            if isinstance(pot, dict):
                pot_names.append(str(pot.get("display_name", "Unknown")))
            elif hasattr(pot, "display_name"):
                pot_names.append(str(getattr(pot, "display_name")))
            else:
                pot_names.append("Unknown")
        return f"{self.name} ({len(pot_names)}): {', '.join(pot_names)}"

    @classmethod
    def from_dict(cls, source: dict[str, Any]) -> "Pedal":
        return cls(
            name=source.get("name", "Unnamed Pedal"),
            pots=source.get("pots", []),
            metadata=source.get("metadata", {}),
        )

    @staticmethod
    def recall(pedal_json: dict[str, Any] | str) -> "Pedal":
        pedal_data = loads(pedal_json) if isinstance(pedal_json, str) else pedal_json
        if not isinstance(pedal_data, dict):
            pedal_data = {}
        return Pedal.from_dict(pedal_data)

    def to_dict(self) -> dict[str, Any]:
        serialised_pots: list[Any] = []
        for pot in self.pots:
            if hasattr(pot, "to_dict") and callable(pot.to_dict):
                serialised_pots.append(pot.to_dict())
            elif isinstance(pot, dict):
                serialised_pots.append(dict(pot))
            else:
                serialised_pots.append(pot)

        payload: dict[str, Any] = {
            "name": self.name,
            "pots": serialised_pots,
            "metadata": dict(self.metadata),
        }
        if self.gtx_name:
            payload["gtx_name"] = self.gtx_name
        return payload

    def save(self) -> dict[str, Any]:
        return self.to_dict()


class VirtualPedal(_HoustonVirtualPedal):
    '''Legacy-named wrapper for the HoustonObject-backed virtual pedal.'''

    @classmethod
    def from_dict(cls, source: dict[str, Any], index: int = 0) -> "VirtualPedal":
        return super().from_dict(source, index=index)

    def to_dict(self) -> dict[str, Any]:
        return self.to_legacy_dict()

    def save(self) -> dict[str, Any]:
        return self.to_dict()
