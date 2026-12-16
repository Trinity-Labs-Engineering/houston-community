'''virtual_amp.py - HoustonObject-native NAM amp model.'''

from __future__ import annotations

from copy import deepcopy
from dataclasses import dataclass
from json import load
from pathlib import Path
from typing import Any

from .virtual_pedal import (
    CATEGORY_COLORS,
    VirtualPedal,
    clamp,
    coerce_parameter_value,
    default_parameter_value,
    materialise_parameters,
    normalise_parameter_definitions,
    parameter_key,
    safe_float,
)
from .pytarix.models.pedals.pot import Pot, bound
from .pytarix.models.pedals.rpc.gtx import gtx_sock


AMP_BRAND_COLORS = {
    "ampeg": "from-blue-600 to-indigo-700",
    "marshall": "from-zinc-800 to-black",
    "orange": "from-orange-500 to-amber-700",
    "vox": "from-emerald-800 to-green-950",
}

_WORKSPACE_ROOT = Path(__file__).resolve().parents[4]
_LEGACY_PROJECT_AMP_ASSET_DIR = (_WORKSPACE_ROOT / "0.8" / "project" / "assets" / "amps").resolve()
_CURRENT_UI_AMP_ASSET_DIR = (_WORKSPACE_ROOT / "ui" / "assets" / "amps").resolve()
PROJECT_AMP_ASSET_DIR = _CURRENT_UI_AMP_ASSET_DIR if _CURRENT_UI_AMP_ASSET_DIR.exists() else _LEGACY_PROJECT_AMP_ASSET_DIR

AMP_IMAGE_PATHS = {
    "b-15": str((PROJECT_AMP_ASSET_DIR / "B-15.jpg").resolve()),
    "blackstar": str((PROJECT_AMP_ASSET_DIR / "Blackstar.png").resolve()),
    "fender": str((PROJECT_AMP_ASSET_DIR / "Fender.jpg").resolve()),
    "hiwatt": str((PROJECT_AMP_ASSET_DIR / "Hiwatt.png").resolve()),
    "jtm 45": str((PROJECT_AMP_ASSET_DIR / "JTM-45.png").resolve()),
    "markbass": str((PROJECT_AMP_ASSET_DIR / "Markbass.jpg").resolve()),
    "matamp": str((PROJECT_AMP_ASSET_DIR / "Matamp.png").resolve()),
    "orange": str((PROJECT_AMP_ASSET_DIR / "Orange.jpg").resolve()),
    "peavey": str((PROJECT_AMP_ASSET_DIR / "Peavey.png").resolve()),
    "silver jubilee": str((PROJECT_AMP_ASSET_DIR / "Silver Jubilee.jpg").resolve()),
    "svt": str((PROJECT_AMP_ASSET_DIR / "SVT.png").resolve()),
    "vox": str((PROJECT_AMP_ASSET_DIR / "Vox.png").resolve()),
}
AMP_IMAGE_RULES = [
    (("silver jubilee", "silverjubilee", "jubilee"), AMP_IMAGE_PATHS["silver jubilee"]),
    (("jtm 45", "jtm45", "jtm-45"), AMP_IMAGE_PATHS["jtm 45"]),
    (("b-15", "b15"), AMP_IMAGE_PATHS["b-15"]),
    (("svt",), AMP_IMAGE_PATHS["svt"]),
    (("markbass",), AMP_IMAGE_PATHS["markbass"]),
    (("blackstar",), AMP_IMAGE_PATHS["blackstar"]),
    (("hiwatt",), AMP_IMAGE_PATHS["hiwatt"]),
    (("matamp",), AMP_IMAGE_PATHS["matamp"]),
    (("orange",), AMP_IMAGE_PATHS["orange"]),
    (("peavey", "6505", "5150"), AMP_IMAGE_PATHS["peavey"]),
    (("fender",), AMP_IMAGE_PATHS["fender"]),
    (("ampeg",), AMP_IMAGE_PATHS["svt"]),
    (("vox",), AMP_IMAGE_PATHS["vox"]),
    (("marshall",), AMP_IMAGE_PATHS["silver jubilee"]),
]
DEFAULT_AMP_IMAGE_PATH = AMP_IMAGE_PATHS["hiwatt"]
NAM_AMP_MODEL_TYPES = ["Amp", "Cab", "Stack"]
NAM_PLUGIN_PREFIX = "mnam"
LEGACY_RTNAM_PLUGIN_PREFIX = "mrtneural"


def model_type_is_kosher(model_type: str) -> str:
    '''Validate one NAM model type token.'''
    if model_type in NAM_AMP_MODEL_TYPES:
        return model_type
    raise ValueError(f"Neural Amp Init ERROR - {model_type} not one of {NAM_AMP_MODEL_TYPES}")


def resolve_amp_image_path(name: str = "", path: str = "") -> str:
    '''Resolve one known amp image path from amp name or NAM path.'''
    lookup = f"{name} {path}".strip().lower()
    for keywords, image_path in AMP_IMAGE_RULES:
        if any(keyword in lookup for keyword in keywords):
            return image_path
    return DEFAULT_AMP_IMAGE_PATH


def is_standard_amp_image_path(path: str = "") -> bool:
    '''Return whether one path points at a bundled amp image.'''
    normalised = str(path or "").strip()
    if not normalised:
        return False
    return normalised == DEFAULT_AMP_IMAGE_PATH or normalised in AMP_IMAGE_PATHS.values()


@dataclass
class VirtualAmp(VirtualPedal):
    '''HoustonObject-backed amp entry with NAM runtime helpers.'''

    model_type: str = "Amp"
    model_path: str = ""

    def __post_init__(self) -> None:
        super().__post_init__()
        self.type = "amp"
        self.model_type = str(self.model_type or self.metadata.get("model_type") or self.extra.get("mtype") or "Amp")
        try:
            self.model_type = model_type_is_kosher(self.model_type)
        except ValueError:
            self.model_type = "Amp"
        self.model_path = str(
            self.model_path
            or self.metadata.get("nam_path")
            or self.extra.get("path")
            or self.extra.get("nam_path")
            or ""
        ).strip()
        if self.color == CATEGORY_COLORS["amp"] or not self.color:
            self.color = AMP_BRAND_COLORS.get(str(self.metadata.get("brand") or "").strip().lower(), CATEGORY_COLORS["amp"])
        if not str(self.metadata.get("image_path") or "").strip():
            self.metadata["image_path"] = resolve_amp_image_path(self.name, self.model_path)
        self.metadata["nam_path"] = self.model_path
        self.metadata["model_type"] = self.model_type
        self._sock = gtx_sock
        self._pots_cache: list[Pot] | None = None
        self._pots_by_gtx_name_cache: dict[str, Pot] | None = None
        self.is_active = False

    @property
    def amp_id(self) -> str:
        '''Compatibility alias for the amp identifier.'''
        return self.id

    @amp_id.setter
    def amp_id(self, value: str) -> None:
        self.id = str(value or "").strip()

    @property
    def mtype(self) -> str:
        '''Compatibility alias for legacy amp model type.'''
        return self.model_type

    @mtype.setter
    def mtype(self, value: str) -> None:
        self.model_type = str(value or "").strip()

    @property
    def nam_path(self) -> str:
        '''Compatibility alias for the active NAM model path.'''
        return self.model_path

    @nam_path.setter
    def nam_path(self, value: str) -> None:
        self.model_path = str(value or "").strip()
        self.metadata["nam_path"] = self.model_path

    @property
    def image_path(self) -> str:
        '''Return the UI image path used for this amp.'''
        return str(self.metadata.get("image_path") or "").strip()

    @image_path.setter
    def image_path(self, value: str) -> None:
        self.metadata["image_path"] = str(value or "").strip()

    def attach_socket(self, sock: Any = None) -> "VirtualAmp":
        '''Attach one runtime socket to this amp helper.'''
        self._sock = gtx_sock if sock is None else sock
        self._pots_cache = None
        self._pots_by_gtx_name_cache = None
        return self

    @classmethod
    def from_dict(cls, source: dict[str, Any], index: int = 0) -> "VirtualAmp":
        '''Build one amp from HoustonObject or legacy payload data.'''
        pedal = super().from_dict(source, index=index)
        payload = source if isinstance(source, dict) else {}
        metadata = dict(pedal.metadata)
        metadata.setdefault("nam_path", str(payload.get("model_path") or payload.get("nam_path") or metadata.get("nam_path") or ""))
        metadata.setdefault("image_path", str(payload.get("image_path") or metadata.get("image_path") or ""))
        model_type = str(payload.get("model_type") or payload.get("mtype") or metadata.get("model_type") or "Amp")
        return cls(
            name=pedal.name,
            creation_time=pedal.creation_time,
            last_save_time=pedal.last_save_time,
            type="amp",
            path=pedal.path,
            c1=pedal.c1,
            c2=pedal.c2,
            data=pedal.data,
            firm_data=pedal.firm_data,
            id=pedal.id,
            color=pedal.color,
            shape=pedal.shape or "rectangle",
            is_virtual=pedal.is_virtual,
            enabled=pedal.enabled,
            instance_id=pedal.instance_id,
            parameters=dict(pedal.parameters),
            parameter_defs=deepcopy(pedal.parameter_defs),
            metadata=metadata,
            extra=deepcopy(pedal.extra),
            model_type=model_type,
            model_path=str(payload.get("model_path") or payload.get("nam_path") or metadata.get("nam_path") or ""),
        )

    @classmethod
    def from_json(
        cls,
        json_path: str,
        name: str,
        mtype: str,
        path: str,
        sock: Any = None,
        image_path: str = "",
    ) -> "VirtualAmp":
        '''Construct one amp from `Amp.json` metadata and runtime pot definitions.'''
        with open(json_path, "r", encoding="utf-8") as file:
            raw = load(file)

        if isinstance(raw, list):
            amp_data = next(
                (item for item in raw if item.get("name", "").lower() == "amp"),
                raw[0] if raw else {},
            )
        else:
            amp_data = raw

        pot_defs = amp_data.get("pots", []) if isinstance(amp_data, dict) else []
        parameter_defs = normalise_parameter_definitions(pot_defs)
        parameters = materialise_parameters({}, parameter_defs)
        amp = cls(
            name=name,
            type="amp",
            id=parameter_key(name or "amp", "amp"),
            color=CATEGORY_COLORS["amp"],
            shape="rectangle",
            enabled=True,
            instance_id=f"{parameter_key(name or 'amp', 'amp')}-1",
            parameters=parameters,
            parameter_defs=parameter_defs,
            metadata={
                "source_id": parameter_key(name or "amp", "amp"),
                "color": CATEGORY_COLORS["amp"],
                "image_path": image_path or resolve_amp_image_path(name, path),
                "nam_path": str(path or "").strip(),
                "model_type": mtype,
            },
            model_type=mtype,
            model_path=str(path or "").strip(),
        )
        return amp.attach_socket(sock)

    def _pot_dicts(self) -> list[dict[str, Any]]:
        '''Convert parameter definitions into `Pot` constructor payloads.'''
        output: list[dict[str, Any]] = []
        for definition in self.parameter_defs:
            output.append(
                {
                    "display_name": str(definition.get("display_name") or definition.get("label") or "Parameter"),
                    "gtx_name": str(definition.get("gtx_name") or ""),
                    "pot_type": str(definition.get("pot_type") or "Pot"),
                    "min_val": float(safe_float(definition.get("min"), 0.0)),
                    "max_val": float(safe_float(definition.get("max"), 1.0)),
                    "value": self.parameters.get(str(definition.get("key") or "")),
                }
            )
        return output

    @property
    def pots(self) -> list[Pot]:
        '''Expose live `Pot` helper objects derived from parameter definitions.'''
        if self._pots_cache is None:
            self._pots_cache = [Pot.from_dict(payload, sock=self._sock) for payload in self._pot_dicts()]
        return self._pots_cache

    @property
    def pots_by_gtx_name(self) -> dict[str, Pot]:
        '''Return one lookup from Guitarix id to Pot helper.'''
        if self._pots_by_gtx_name_cache is None:
            self._pots_by_gtx_name_cache = {
                pot.gtx_name: pot
                for pot in self.pots
                if str(pot.gtx_name or "").strip()
            }
        return self._pots_by_gtx_name_cache

    def _update_parameter_from_gtx_name(self, gtx_name: str, value: float) -> None:
        '''Mirror a runtime pot update back into the serialised parameter payload.'''
        for definition in self.parameter_defs:
            if str(definition.get("gtx_name") or "").strip() != str(gtx_name or "").strip():
                continue
            key = str(definition.get("key") or "")
            if not key:
                continue
            self.parameters[key] = coerce_parameter_value(
                value,
                safe_float(definition.get("min"), 0.0),
                safe_float(definition.get("max"), 1.0),
                definition.get("pot_type"),
                definition.get("step"),
            )
            return

    def quantize_pot_value(self, gtx_name: str, value: float) -> float:
        '''Return one pot's transport value without sending or changing local state.'''
        pot = self.pots_by_gtx_name.get(gtx_name)
        if pot is None:
            return float(value)
        return pot.quantize_val(float(value))

    def mirror_pot_value(self, gtx_name: str, value: float) -> float:
        '''Mirror one successfully applied runtime value without sending transport.'''
        pot = self.pots_by_gtx_name.get(gtx_name)
        actual_value = float(value) if pot is None else pot.mirror_val(float(value))
        self._update_parameter_from_gtx_name(gtx_name, actual_value)
        return actual_value

    def set_pot(self, gtx_name: str, value: float) -> None:
        '''Set one amp pot by Guitarix id using pot metadata when available.'''
        pot = self.pots_by_gtx_name.get(gtx_name)
        if pot is None:
            self._sock.notify("set", [gtx_name, float(value)])
            self._update_parameter_from_gtx_name(gtx_name, float(value))
            return

        bounded = bound(float(value), (pot.min, pot.max))
        actual = pot.set_val(bounded)
        self._update_parameter_from_gtx_name(gtx_name, float(actual))

    def set_pot_from_ratio(self, gtx_name: str, ratio: float) -> None:
        '''Convert a 0..1 ratio from UI into the target pot range.'''
        pot = self.pots_by_gtx_name.get(gtx_name)
        if pot is None:
            self.set_pot(gtx_name, ratio)
            return

        bounded_ratio = bound(float(ratio), (0.0, 1.0))
        mapped_value = pot.min + bounded_ratio * (pot.max - pot.min)
        self.set_pot(gtx_name, mapped_value)

    def set_pot_from_step(self, gtx_name: str, step: int, steps: int) -> None:
        '''Convert one stepped UI value into the target pot range.'''
        total_steps = max(2, int(steps))
        bounded_step = int(bound(step, (0, total_steps - 1)))
        ratio = bounded_step / float(total_steps - 1)
        self.set_pot_from_ratio(gtx_name, ratio)

    def get_pot_ratio(self, gtx_name: str) -> float:
        '''Get one pot's current ratio between its min and max.'''
        pot = self.pots_by_gtx_name.get(gtx_name)
        if pot is None:
            return 0.0

        value = pot.get_val()
        span = pot.max - pot.min
        if span == 0:
            return 0.0

        ratio = (value - pot.min) / span
        return float(bound(ratio, (0.0, 1.0)))

    def _nam_commands(self) -> list[list[Any]]:
        '''Build NAM file commands only when a usable model path is present.'''
        if not self.model_path:
            return []

        nam_path = Path(self.model_path).expanduser()
        if not nam_path.is_absolute():
            nam_path = nam_path.resolve()
        source = nam_path if nam_path.suffix == ".nam" else nam_path.with_suffix(".nam")
        files = [
            path.resolve()
            for path in source.parent.iterdir()
            if path.is_file() and path.suffix.lower() == ".nam" and not path.name.startswith(".")
        ]
        try:
            file_index = files.index(source.resolve()) + 1
        except ValueError:
            return []
        return [
            [f"{NAM_PLUGIN_PREFIX}.mix", 0.0],
            [f"{NAM_PLUGIN_PREFIX}.fblist", 0],
            [f"{NAM_PLUGIN_PREFIX}.loadapath", str(source.parent)],
            [f"{NAM_PLUGIN_PREFIX}.falist", file_index],
        ]

    def load_nam(self, path: str) -> None:
        '''Load one NAM file path immediately and store it as the current model.'''
        self.model_path = str(path or "").strip()
        self.metadata["nam_path"] = self.model_path
        self.image_path = resolve_amp_image_path(self.name, self.model_path)
        for command in self._nam_commands():
            self._sock.notify("set", command)

    def set_position(self, position: int) -> None:
        '''Set amp position in the Guitarix signal chain.'''
        self._sock.notify("set", [f"{NAM_PLUGIN_PREFIX}.position", max(1, int(position))])

    def save_state(self) -> dict[str, Any]:
        '''Serialise runtime amp state for rig persistence.'''
        return {
            "name": self.name,
            "mtype": self.model_type,
            "path": self.model_path,
            "active": bool(self.is_active),
            "pots": {
                str(definition.get("gtx_name") or ""): float(self.parameters.get(str(definition.get("key") or ""), 0.0))
                for definition in self.parameter_defs
                if str(definition.get("gtx_name") or "").strip()
            },
        }

    def load_state(self, amp_state: dict[str, Any]) -> None:
        '''Restore runtime amp state from serialised rig data.'''
        if not isinstance(amp_state, dict):
            return

        path = str(amp_state.get("path", "")).strip()
        if path:
            self.load_nam(path)

        pot_values = amp_state.get("pots", {})
        if isinstance(pot_values, dict):
            for gtx_name, raw_value in pot_values.items():
                try:
                    self.set_pot(str(gtx_name), float(raw_value))
                except Exception:
                    continue

        want_active = bool(amp_state.get("active", True))
        if want_active and not self.is_active:
            self.activate()
        elif not want_active and self.is_active:
            self.deactivate()

    def activate(self, position: int = 1) -> None:
        '''Enable amp modules and the selected NAM model.'''
        set_params = [
            [f"ui.{LEGACY_RTNAM_PLUGIN_PREFIX}", 0],
            [f"{LEGACY_RTNAM_PLUGIN_PREFIX}.on_off", 0],
            [f"ui.{NAM_PLUGIN_PREFIX}", 1],
            [f"{NAM_PLUGIN_PREFIX}.on_off", 1],
            [f"{NAM_PLUGIN_PREFIX}.position", max(1, int(position))],
            *self._nam_commands(),
            ["ui.amp.tonestack", 1],
            ["amp.tonestack.on_off", 1],
        ]
        for param in set_params:
            self._sock.notify("set", param)
        self.is_active = True

    def deactivate(self) -> None:
        '''Disable amp modules.'''
        set_params = [
            [f"ui.{NAM_PLUGIN_PREFIX}", 0],
            [f"{NAM_PLUGIN_PREFIX}.on_off", 0],
            [f"ui.{LEGACY_RTNAM_PLUGIN_PREFIX}", 0],
            [f"{LEGACY_RTNAM_PLUGIN_PREFIX}.on_off", 0],
            ["ui.amp.tonestack", 0],
            ["amp.tonestack.on_off", 0],
            ["con.on_off", 0],
            ["ui.jconv_mono", 0],
            ["jconv_mono.on_off", 0],
        ]
        for param in set_params:
            self._sock.notify("set", param)
        self.is_active = False

    def toggle(self) -> None:
        '''Toggle amp active state.'''
        return self.deactivate() if self.is_active else self.activate()

    def to_dict(self) -> dict[str, Any]:
        '''Serialise this amp as a compact schema 2.0 document.'''
        payload = super().to_dict()
        if self.model_type != "Amp":
            payload["model_type"] = self.model_type
        if self.model_path:
            payload["model_path"] = self.model_path
        return payload

    def to_storage_dict(self) -> dict[str, Any]:
        '''Serialise the functional amp state without catalog presentation.'''
        payload = super().to_storage_dict()
        if self.model_type != "Amp":
            payload["model_type"] = self.model_type
        if self.model_path:
            payload["model_path"] = self.model_path
            metadata = payload.get("metadata")
            if isinstance(metadata, dict) and metadata.get("nam_path") == self.model_path:
                metadata.pop("nam_path", None)
                if not metadata:
                    payload.pop("metadata", None)
        return payload

    def to_legacy_dict(self) -> dict[str, Any]:
        '''Serialise this object in the original virtual-stack runtime shape.'''
        payload = super().to_legacy_dict()
        payload["type"] = "amp"
        return payload
