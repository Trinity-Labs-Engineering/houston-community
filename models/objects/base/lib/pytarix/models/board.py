'''models/board.py - legacy board API backed by `VirtualConfig`.'''

from __future__ import annotations

from json import dump, load
from pathlib import Path
from typing import Any

from ...virtual_config import VirtualConfig
from ._board_engine import NAM_AMPS_DIR, preset_load_candidates, preset_save_targets


class Pedalboard(VirtualConfig):
    '''Compatibility wrapper that preserves the old list-based board API.'''

    def to_dict(self) -> list[dict[str, Any]]:
        return self.to_list()

    def save(self, path: str | Path) -> None:
        payload = self.to_logical_list()
        for target in preset_save_targets(path):
            target.parent.mkdir(parents=True, exist_ok=True)
            with open(target, "w", encoding="utf-8") as stream:
                dump(payload, stream, indent=4)

    @classmethod
    def load(cls, path: str | Path) -> "Pedalboard":
        for candidate in preset_load_candidates(path):
            if not candidate.exists():
                continue
            with open(candidate, "r", encoding="utf-8") as stream:
                return cls.from_source(load(stream))
        return cls()
