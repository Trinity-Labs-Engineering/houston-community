'''models/amp.py - legacy amp helpers backed by Houston objects.'''

from __future__ import annotations

from typing import Any

from ...virtual_amp import (
    AMP_BRAND_COLORS,
    NAM_AMP_MODEL_TYPES,
    VirtualAmp as _HoustonVirtualAmp,
    is_standard_amp_image_path,
    model_type_is_kosher,
    resolve_amp_image_path,
)


class Amp(_HoustonVirtualAmp):
    '''Legacy-named wrapper for the HoustonObject-backed amp model.'''

    @classmethod
    def from_dict(cls, source: dict[str, Any], index: int = 0) -> "Amp":
        return super().from_dict(source, index=index)

    @classmethod
    def from_json(
        cls,
        json_path: str,
        name: str,
        mtype: str,
        path: str,
        sock: Any = None,
        image_path: str = "",
    ) -> "Amp":
        return super().from_json(
            json_path=json_path,
            name=name,
            mtype=mtype,
            path=path,
            sock=sock,
            image_path=image_path,
        )

    def add(self, position: int = 1) -> None:
        return self.activate(position=position)

    def remove(self) -> None:
        return self.deactivate()

    def save(self) -> dict[str, Any]:
        return self.save_state()
