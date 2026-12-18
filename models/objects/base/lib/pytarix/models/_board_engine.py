'''pedals/board.py - Pedalboard class backend for the Virtual Stack TODO - fix misnomer, change to rig.py or similar while maintaining functionality'''
from __future__ import annotations
from collections import OrderedDict
from contextvars import ContextVar
from copy import deepcopy
from functools import wraps
from ...modulation_bank import resolve_dual_banks, valid_modulation_bank
from ...tempo_control_migration import migrate_tempo_controls
from ...modulation_controls import refresh_modulation_definitions
from ...delay_controls import refresh_delay_definitions
from ...digital_delay_defaults import repair_digital_delay_defaults
from hashlib import sha256
from json import dump, dumps, load, loads
from os import environ
import re
from re import sub, split
from pathlib import Path
from threading import RLock
from time import perf_counter
from typing import Any, Callable, Dict, Iterable, Iterator, List, Optional
from .pedals.rpc.gtx import apply_scene_parameters, gtx_sock, prepare_mnam_models, prepare_ir_configs # Socket for communicating with Guitarix
from .pedals.pedal import Pedal as ModelPedal, VirtualPedal, CATEGORY_COLORS, parameter_key, parameter_token, normalise_parameter_definitions, materialise_parameters, safe_float, clamp, default_parameter_value, coerce_parameter_value, is_toggle_pot_type # TODO - collapse into single class
from . import amp_models, cab_models, nam_profile
from .amp import Amp as ModelAmp, AMP_BRAND_COLORS, is_standard_amp_image_path, resolve_amp_image_path
from .amp_layouts import STANDARD_AMP_IMAGE_ASPECT_RATIO, NINE_KNOB_IMAGES, amp_image_knob_positions, amp_image_knob_size, amp_trim_color

PYTARIX_ROOT = Path(__file__).resolve().parents[1]                                     # .../lib/pytarix
WORKSPACE_ROOT = PYTARIX_ROOT.parents[4]                                               # Repo root
PEDAL_DATA_DIR = (Path(__file__).resolve().parent / "pedals" / "lib").resolve()        # Pytarix' pedal information from Guitarix
AMP_DATA_PATH = (PEDAL_DATA_DIR / "Amp.json").resolve()                                # The Amp .json from PEDAL_DATA_DIR
LOCAL_DATA_DIR = Path(environ.get("HOUSTON_DATA_DIR", WORKSPACE_ROOT / "data")).expanduser().resolve()
LOCAL_NAM_DIR = (LOCAL_DATA_DIR / "NAM").resolve()
LOCAL_IR_DIR = (LOCAL_DATA_DIR / "IR").resolve()
NAM_AMPS_DIR = LOCAL_NAM_DIR                                                           # Legacy export for local NAM storage
DEFAULT_PEDAL_COLOR = "from-slate-600 to-slate-700"                                    # Default colour for pedals TODO - Tie this to theme
DEFAULT_AMP_COLOR = "from-zinc-800 to-zinc-950"                                        # Default colour for amps TODO - Tie this to theme
EFFECT_CATAGORIES = ["amp", "boost", "drive", "dist", "fuzz", "comp", "delay", "mod", "eq", "reverb", "neural", "wah"]
PITCH_EFFECT_NAMES = {
    "Pitch Shift",
    "Dual Pitch",
    "Harmoniser",
    "Dual Harmoniser",
    "Virtual Capo",
}
CATEGORY_ALIASES = {
    "compression": "comp",
    "compressor": "comp",
    "distortion": "dist",
    "modulation": "mod",
}
INPUT_GATE_TEMPLATE = loads((PEDAL_DATA_DIR.parent / "input-gate.json").read_text())
AMP_STAGE_CONFIG_KEY = "amp_stage_config"
RUNTIME_RESIDENT_ONLY_KEY = "_runtime_resident_only"
RUNTIME_SCENE_INSTANCE_KEY = "_runtime_scene_instance_id"
RUNTIME_PREPARED_AMP_MODULES_KEY = "_runtime_prepared_amp_modules"
# Mirrors Guitarix's PGNI_RESIDENT_TRACK_BYPASS registrations. These envelopes
# follow live input while bypassed and deliberately survive scene ownership.
RESIDENT_TRACKING_PLUGIN_PREFIXES = frozenset({
    "compressor", "expander", "studio_compressor", "fet_compressor", "opto_compressor",
})
DEFAULT_TUBE_INDEX = 18
NOAMP_TUBE_INDEX = 18
NAM_MODEL_EXTENSIONS = {".nam"}
NAM_SELECTOR_MODEL_LIMIT = 127  # Guitarix reserves selector 0 for None.
IR_FILE_EXTENSIONS = {".wav", ".wave", ".aif", ".aiff", ".flac"}
NAM_PLUGIN_PREFIX = "mnam"
LEGACY_RTNAM_PLUGIN_PREFIX = "mrtneural"
LEGACY_NAM_PARAMETER_ALIASES = {
    "nam_input": "mnam.input",
    "nam.input": "mnam.input",
    "nam_output": "mnam.output",
    "nam.output": "mnam.output",
}
MNAM_PARAMETER_KEY_BY_GTX = {
    "mnam.input": "mnam_gain_a",
    "mnam.inputb": "mnam_gain_b",
    "mnam.cdelay": "mnam_delta_delay",
    "mnam.mix": "mnam_a_b_mix",
    "mnam.output": "mnam_master",
}
MNAM_FILE_SLOT_PARAMETERS = {
    "fileA": {
        "loadPath": "mnam.loadapath",
        "fileList": "mnam.falist",
        "loadedFile": "mnam.loadafile",
        "size": "mnam.sizea",
    },
    "fileB": {
        "loadPath": "mnam.loadbpath",
        "fileList": "mnam.fblist",
        "loadedFile": "mnam.loadbfile",
        "size": "mnam.sizeb",
    },
}
STANDALONE_NAM_FILE_PARAMETERS = {
    "nam": {
        "loadPath": "nam.loadpath",
        "fileList": "nam.flist",
        "loadedFile": "nam.loadfile",
        "size": "nam.size",
    },
    "snam": {
        "loadPath": "snam.loadpath",
        "fileList": "snam.flist",
        "loadedFile": "snam.loadfile",
        "size": "snam.size",
    },
}
NAM_FILE_SELECTOR_PARAMETERS = {
    **MNAM_FILE_SLOT_PARAMETERS,
    **STANDALONE_NAM_FILE_PARAMETERS,
}
AMP_HEAD_PARAMETER_TARGET_ALIASES = {
    "snam.input": ("amp2.stage2.gain1",),
    "pre_gain": ("amp2.stage2.gain1",),
    "snam.output": ("amp.out_master",),
    "post_gain": ("amp.out_master",),
    "con.Level": ("con.level",),
    "bass_boost.on_off": ("amp.bass_boost.on_off",),
    "feed_on_off": ("amp.feed_on_off",),
}
AMP_AUXILIARY_MODULES = (
    ("noise_gate", False),
    ("amp.bass_boost", False),
    ("antyfizz", True),
)
AMP_AUXILIARY_ENABLE_PARAMETERS = (
    "noise_gate.on_off",
    "amp.highgain",
    "amp.bass_boost.on_off",
    "amp.feed_on_off",
    "antyfizz.on_off",
)
AMP_SCENE_RESIDENT_PREFIXES = (
    NAM_PLUGIN_PREFIX,
    "amp.tonestack",
    "ampstack",
    "jconv_mono",
    "cab",
    *(prefix for prefix, _has_ui_parameter in AMP_AUXILIARY_MODULES),
)
LEGACY_NOOP_GTX_PARAMETER_IDS = frozenset(
    {
        "ui.gxdistortion",
        "gxdistortion.position",
        "gxdistortion.on_off",
        "ui.noise_gate",
        "ui.bassbooster",
        "bassbooster.position",
        "ui.amp.bass_boost",
    }
)
RUNTIME_PLUGIN_PREFIX_OVERRIDES = {
    "low_high_pass": "low_highpass",
}

# Both Guitarix processes must have the same rack-output baseline regardless
# of whether an amp wrapper happens to contain an enabled Head/NAM/IR stage.
# The measured transparent ratio is 0.67 / 0.308, or +6.75 dB.  ``gain`` is a
# real, linear rack plugin in the deployed Guitarix parameter contract;
# ``amp.out_amp`` is not and silently had no effect on the transparent path.
VIRTUAL_LOOP_OUTPUT_GAIN_DB = 6.75
VIRTUAL_LOOP_OUTPUT_GAIN_PREFIX = "gain"
VIRTUAL_LOOP_OUTPUT_GAIN_MIN_DB = -40.0
VIRTUAL_LOOP_OUTPUT_GAIN_MAX_DB = 40.0
AMP_UTILITY_PEDAL_IDS = {"rig-amp-controls", "rig1", "rig2"}
AMP_UTILITY_PEDAL_NAMES = {"additional", "pre"}
AMP_UTILITY_PEDAL_ROLE = "amp_utility"
NAM_METADATA_SCAN_BYTES = 1024 * 1024
NAM_METADATA_TAIL_BYTES = 64 * 1024
NAM_METADATA_CACHE_SIZE = 32
NORMALIZED_SCENE_CACHE_ENTRIES = 16
NORMALIZED_SCENE_CACHE_SOURCE_BYTES = 512 * 1024
_SYNC_ASSET_MEMO: ContextVar[Optional[Dict[str, Any]]] = ContextVar("guitarix_sync_asset_memo", default=None)


def _with_sync_asset_memo(method):
    '''Validate each asset once per transaction, never across scene changes.'''
    @wraps(method)
    def scoped(*args, **kwargs):
        token = _SYNC_ASSET_MEMO.set({"paths": {}, "canonical": {}, "selectors": {}, "directories": {}, "parameter_definitions": {}})
        try:
            return method(*args, **kwargs)
        finally:
            _SYNC_ASSET_MEMO.reset(token)
    return scoped


def _is_asset_metadata_path(path: Path) -> bool:
    return path.name == ".DS_Store" or path.name.startswith("._") or "__MACOSX" in path.parts
# The container selects the first child whose threshold exceeds its size.
DEFAULT_NAM_SLIMMABLE_SIZE = 0.49 if nam_profile.MODE == "lite" else 1.0
STANDALONE_NAM_SLIMMABLE_SIZE = 0.49
NAM_SAMPLE_RATE_PATTERN = re.compile(rb'"sample_rate"\s*:\s*(-?[0-9]+(?:\.[0-9]+)?)')
NAM_ARCHITECTURE_PATTERN = re.compile(rb'"architecture"\s*:\s*"([^"\\]{1,64})"')
_A2_KERNEL_SIZES = [6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 15, 15, 6, 6, 6, 6, 6, 6, 6]
_A2_DILATIONS = [1, 3, 7, 17, 41, 101, 239, 1, 3, 7, 17, 41, 101, 239, 1, 13, 1, 3, 7, 17, 41, 101, 239]


def _inactive_a2_feature(value: Any) -> bool:
    if value is None:
        return True
    if isinstance(value, bool):
        return not value
    return isinstance(value, dict) and value.get("active") is not True


def _a2_compute_profile(config: Any) -> str | None:
    """Mirror NAM Core's strict A2 fast-path shape test for audit metadata."""
    if not isinstance(config, dict):
        return None
    layers = config.get("layers")
    if not isinstance(layers, list) or len(layers) != 1 or not isinstance(layers[0], dict):
        return None
    if config.get("head") is not None or not isinstance(config.get("head_scale"), (int, float)):
        return None
    if config.get("in_channels", 1) != 1:
        return None
    layer = layers[0]
    channels = layer.get("channels")
    if channels not in {3, 8} or layer.get("bottleneck") != channels:
        return None
    if layer.get("input_size") != 1 or layer.get("condition_size") != 1:
        return None
    if layer.get("kernel_sizes") != _A2_KERNEL_SIZES or layer.get("dilations") != _A2_DILATIONS:
        return None
    activations = layer.get("activation")
    if not isinstance(activations, list) or len(activations) != len(_A2_KERNEL_SIZES):
        return None
    for activation in activations:
        if not isinstance(activation, dict) or activation.get("type") != "LeakyReLU":
            return None
        try:
            if abs(float(activation.get("negative_slope")) - 0.01) > 1e-7:
                return None
        except (TypeError, ValueError):
            return None
    gating = layer.get("gating_mode")
    if gating is not None and (
        not isinstance(gating, list)
        or len(gating) != len(_A2_KERNEL_SIZES)
        or any(value != "none" for value in gating)
    ):
        return None
    secondary = layer.get("secondary_activation")
    if secondary is not None and (
        not isinstance(secondary, list)
        or len(secondary) != len(_A2_KERNEL_SIZES)
        or any(value is not None for value in secondary)
    ):
        return None
    head1x1 = layer.get("head1x1")
    if isinstance(head1x1, dict) and head1x1.get("active") is True:
        return None
    layer1x1 = layer.get("layer1x1")
    if not isinstance(layer1x1, dict) or layer1x1.get("active") is not True or layer1x1.get("groups", 1) != 1:
        return None
    head = layer.get("head")
    if not isinstance(head, dict) or head.get("out_channels") != 1 or head.get("kernel_size") != 16 or head.get("bias") is not True:
        return None
    if layer.get("groups_input", 1) != 1 or layer.get("groups_input_mixin", 1) != 1:
        return None
    if layer.get("slimmable") is not None:
        return None
    for key in (
        "conv_pre_film",
        "conv_post_film",
        "input_mixin_pre_film",
        "input_mixin_post_film",
        "activation_pre_film",
        "activation_post_film",
        "layer1x1_post_film",
        "head1x1_post_film",
    ):
        if not _inactive_a2_feature(layer.get(key)):
            return None
    return "a2-lite" if channels == 3 else "a2-standard"


def _nam_compute_metadata(document: Any) -> Dict[str, Any]:
    result: Dict[str, Any] = {
        "a2FastEligible": False,
        "availableComputeProfiles": [],
        "effectiveComputeProfile": "unknown",
        "slimmableSize": None,
        "computeProfileSource": "model-config",
        "expectedA2FastRuntimeClass": None,
    }
    if not isinstance(document, dict):
        return result
    architecture = str(document.get("architecture") or "")
    if architecture == "WaveNet":
        profile = _a2_compute_profile(document.get("config"))
        if profile:
            return {
                **result,
                "a2FastEligible": True,
                "availableComputeProfiles": [profile],
                "effectiveComputeProfile": profile,
                "a2FastRuntimeClass": "A2FastModel<3>" if profile == "a2-lite" else "A2FastModel<8>",
                "expectedA2FastRuntimeClass": (
                    "A2FastModel<3>" if profile == "a2-lite" else "A2FastModel<8>"
                ),
            }
        result["effectiveComputeProfile"] = "legacy-wavenet"
        return result
    if architecture != "SlimmableContainer":
        result["effectiveComputeProfile"] = architecture.lower() if architecture else "unknown"
        return result

    config = document.get("config")
    submodels = config.get("submodels") if isinstance(config, dict) else None
    if not isinstance(submodels, list):
        return result
    profiles: list[str] = []
    selected_profile = "unknown"
    selected = False
    for entry in submodels:
        if not isinstance(entry, dict):
            continue
        model = entry.get("model")
        profile = (
            _a2_compute_profile(model.get("config"))
            if isinstance(model, dict) and model.get("architecture") == "WaveNet"
            else None
        )
        profile = profile or "non-a2"
        if profile not in profiles:
            profiles.append(profile)
        try:
            max_value = float(entry.get("max_value"))
        except (TypeError, ValueError):
            max_value = 0.0
        if not selected and DEFAULT_NAM_SLIMMABLE_SIZE < max_value:
            selected_profile = profile
            selected = True
    if not selected and profiles:
        selected_profile = profiles[-1]
    return {
        **result,
        "a2FastEligible": selected_profile in {"a2-lite", "a2-standard"},
        "availableComputeProfiles": profiles,
        "effectiveComputeProfile": selected_profile,
        "a2FastRuntimeClass": (
            "A2FastModel<3>"
            if selected_profile == "a2-lite"
            else "A2FastModel<8>" if selected_profile == "a2-standard" else None
        ),
        "expectedA2FastRuntimeClass": (
            "A2FastModel<3>"
            if selected_profile == "a2-lite"
            else "A2FastModel<8>" if selected_profile == "a2-standard" else None
        ),
        "slimmableSize": DEFAULT_NAM_SLIMMABLE_SIZE,
        "computeProfileSource": "houston-forced-nam.size",
    }


def _nam_metadata_for_slimmable_size(
    metadata: Dict[str, Any],
    slimmable_size: float,
) -> Dict[str, Any]:
    '''Project cached container metadata onto the size selected for one plugin.'''
    result = deepcopy(metadata)
    profiles = result.get("availableComputeProfiles")
    if result.get("architecture") != "SlimmableContainer" or not isinstance(profiles, list) or not profiles:
        return result

    # The supported Artemis A2 containers expose Lite below the 0.5 boundary
    # and Full/Standard at the final boundary. The file was parsed once when it
    # was loaded; project that cached inventory separately for NAM and MNAM so
    # one shared model path can still report the plugin-specific selection.
    selected_profile = str(profiles[0] if slimmable_size < 0.5 else profiles[-1])
    runtime_class = (
        "A2FastModel<3>"
        if selected_profile == "a2-lite"
        else "A2FastModel<8>" if selected_profile == "a2-standard" else None
    )
    result.update(
        {
            "a2FastEligible": runtime_class is not None,
            "effectiveComputeProfile": selected_profile,
            "a2FastRuntimeClass": runtime_class,
            "expectedA2FastRuntimeClass": runtime_class,
            "slimmableSize": float(slimmable_size),
            "computeProfileSource": "houston-forced-plugin-size",
        }
    )
    return result

# Catalog definitions are derived entirely from static JSON/default metadata and
# the boot-time NAM inventory.  Keep one private process snapshot so creating a
# board (including the two runtime boards) never repeats filesystem parsing.
# Every board receives a deep copy, so legacy callers cannot mutate the shared
# snapshot through a catalog result or a resolved pedal template.
_PROCESS_PEDAL_CATALOG_LOCK = RLock()
_PROCESS_PEDAL_CATALOG: Optional[tuple[Dict[str, Any], ...]] = None

def _unique_paths(paths: Iterable[Path]) -> List[Path]:
    '''Finds all unique paths within a folder'''
    seen: set[Path] = set()
    output: List[Path] = []
    for path in paths:
        if path in seen:
            continue
        seen.add(path)
        output.append(path)
    return output

def _resolve_path(path: str | Path) -> Path:
    '''Resolves a path'''
    return Path(path).expanduser().resolve()

def _slug(value: str) -> str:
    '''Creates a filesystem-safe token'''
    cleaned = sub(r"[^a-zA-Z0-9]+", "-", str(value).strip().lower())
    cleaned = sub(r"-{2,}", "-", cleaned).strip("-")
    return cleaned or "item"

def _normalise_category(raw_name: str) -> str:
    '''Maps pedal data filenames to UI categories'''
    normalised = str(raw_name).strip().lower()
    if normalised in CATEGORY_ALIASES:
        return CATEGORY_ALIASES[normalised]
    normal = "virtual"
    for category in EFFECT_CATAGORIES:
        if normalised == category:
            normal = category
            break
    return normal

def _safe_bool(value: Any, default: bool) -> bool:
    '''Coerce one loose stage flag without treating absent values as false.'''
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        return bool(value)
    if isinstance(value, str):
        normalised = value.strip().lower()
        if normalised in {"1", "true", "yes", "on", "enabled"}:
            return True
        if normalised in {"0", "false", "no", "off", "disabled"}:
            return False
    return bool(default)

def _stage_mapping(source: Any, name: str) -> Dict[str, Any]:
    '''Return one stage config mapping from the amp metadata blob.'''
    if not isinstance(source, dict):
        return {}
    raw_stage = source.get(name)
    return dict(raw_stage) if isinstance(raw_stage, dict) else {}

def _metadata_has_amp_utility_role(source: Any) -> bool:
    '''Return whether one metadata blob marks a hidden amp utility helper.'''
    if not isinstance(source, dict):
        return False
    return (
        source.get("special_role") == AMP_UTILITY_PEDAL_ROLE
        or source.get("role") == AMP_UTILITY_PEDAL_ROLE
    )

def _is_amp_utility_payload(source: Any) -> bool:
    '''Return whether one pedal payload is the hidden amp utility helper.'''
    if not isinstance(source, dict):
        return False
    pedal_id = str(source.get("id") or "").strip().lower()
    pedal_name = str(source.get("name") or "").strip().lower()
    metadata = source.get("metadata")
    source_metadata = metadata.get("source_metadata") if isinstance(metadata, dict) else None
    source_id = str(metadata.get("source_id") or "").strip().lower() if isinstance(metadata, dict) else ""
    return (
        pedal_id in AMP_UTILITY_PEDAL_IDS
        or source_id in AMP_UTILITY_PEDAL_IDS
        or pedal_name in AMP_UTILITY_PEDAL_NAMES
        or _metadata_has_amp_utility_role(metadata)
        or _metadata_has_amp_utility_role(source_metadata)
    )

def default_amp_stage_config() -> Dict[str, Dict[str, Any]]:
    '''Default amp-stage metadata used by the new split amp UI.'''
    return {
        "head": {
            "enabled": True,
            "tubeIndex": DEFAULT_TUBE_INDEX,
        },
        "nam": {
            "enabled": True,
            "dualMode": False,
            "fileA": "",
            "fileB": "",
        },
        "ir": {
            "enabled": False,
            "cabFile": "",
            "micFile": "",
        },
    }

def normalise_amp_stage_config(source: Any, legacy_nam_path: str = "", *, copy_recipe: bool = True) -> Dict[str, Dict[str, Any]]:
    '''Normalise stage metadata while preserving unknown future keys.'''
    raw = dict(source) if isinstance(source, dict) else {}
    defaults = default_amp_stage_config()

    head = {**defaults["head"], **_stage_mapping(raw, "head")}
    raw_nam = _stage_mapping(raw, "nam")
    nam = {**defaults["nam"], **raw_nam}
    raw_ir = _stage_mapping(raw, "ir")
    ir = {**defaults["ir"], **raw_ir}

    head["enabled"] = _safe_bool(head.get("enabled"), True)
    try:
        head["tubeIndex"] = int(clamp(safe_float(head.get("tubeIndex"), DEFAULT_TUBE_INDEX), 0, NOAMP_TUBE_INDEX))
    except Exception:
        head["tubeIndex"] = DEFAULT_TUBE_INDEX

    head = amp_models.normalize_head(head, copy_recipe=copy_recipe)

    nam["enabled"] = _safe_bool(nam.get("enabled"), True)
    nam["dualMode"] = _safe_bool(nam.get("dualMode"), False)
    if legacy_nam_path and "fileA" not in raw_nam and not str(nam.get("fileA") or "").strip():
        nam["fileA"] = legacy_nam_path
    nam["fileA"] = str(nam.get("fileA") or "")
    nam["fileB"] = str(nam.get("fileB") or "")
    # A saved head + NAM chain is valid legacy sound data. Preserve both on
    # load, bypass and save. Replacement is handled explicitly in set_amp_stage.

    model_id = str(ir.get("modelId") or "")
    if model_id and not cab_models.model_for_id(model_id):
        raise ValueError(f"Unknown Guitarix cabinet model: {model_id}")
    ir["modelId"] = model_id
    cab_file = "" if model_id else str(ir.get("cabFile") or ir.get("micFile") or "")
    ir["enabled"] = _safe_bool(raw_ir.get("enabled"), bool(cab_file or model_id))
    ir["cabFile"] = cab_file
    ir["micFile"] = ""
    if model_id:
        raw_controls = cab_models.migrate_controls(ir.get("controls"))
        ir["controls"] = {
            definition["key"]: coerce_parameter_value(
                raw_controls.get(definition["key"], definition["default"]),
                definition["min"], definition["max"],
                definition.get("pot_type"), definition.get("step"),
            )
            for definition in cab_models.definitions()
        }
    else:
        ir.pop("controls", None)

    return {
        **raw,
        "head": head,
        "nam": nam,
        "ir": ir,
    }

def preset_save_targets(path: str | Path) -> List[Path]:
    '''Gets the preset save targets'''
    primary = _resolve_path(path)
    return [primary]

def preset_load_candidates(path: str | Path) -> List[Path]:
    '''Gets preset load candidates'''
    primary = _resolve_path(path)
    return _unique_paths([primary, *[]])
    
class Pedalboard:
    '''Pedalboard Class - Contains an amp, and a list of pedals TODO - fix misnomer (change to 'Rig' or similar)'''
    def __init__(
        self,
        pedals: Optional[Iterable[VirtualPedal]] = None,
        *,
        enable_runtime: bool = False,
        sock: Any = None,
    ) -> None:
        '''Initialise this instance with the provided configuration'''
        self.pedals: List[VirtualPedal] = list(pedals or [])            # List of pedals
        self._runtime_enabled = bool(enable_runtime)                    # Boolean, true if the runtime is enabled (initialised as false)
        self._sock = gtx_sock if sock is None else sock                 # Socket for communication with Guitarix
        self._runtime_socket_generation = getattr(self._sock, "connection_generation", None)
        self._runtime_sync_dirty = False                                # A partial transaction requires a cold replay before delta work
        self._runtime_uncertain_pedals: List[VirtualPedal] = []         # Plugins potentially touched by a failed transaction
        self._runtime_inventory_claimed = False                         # This process has authoritatively reconciled the live Guitarix rack
        self._retain_bypassed_plugins = False                           # Song scenes keep unused plugins materialised for fast switching
        self._virtual_library: List[Dict[str, Any]] = []                # Library of virtual effects from pytarix/models/pedals/lib
        self._catalog_by_id: Dict[str, Dict[str, Any]] = {}             # Catalog of virtual effects from pytarix/models/pedals/lib by id TODO - seems redundant if id's could be stored in the .jsons
        self._catalog_by_name: Dict[str, Dict[str, Any]] = {}           # Catalog of virtual effects from pytarix/models/pedals/lib by name TODO - seems redundant since names are be stored in the .jsons
        self._amp_controller: Optional[Any] = None                      # Amp controler TODO - Unsure if this is necccesary, since Guitarix treats pedals the same as amps
        self._amp_parameter_defs: Optional[List[Dict[str, Any]]] = None # Parameter definitions for amps
        self._amp_head_overrides: Dict[str, float] = {}                 # Mixer-owned amp-head values that survive amp swaps
        self._virtual_loop_output_gain_db: Optional[float] = None       # Effective hidden final-stage gain, including a visible Gain pedal
        self._virtual_loop_output_gain_position: Optional[int] = None  # A song pool can resize without changing the gain value
        self._preview_dirty_parameters: set[tuple[str, str]] = set()    # Engine values that differ from the authoritative pedal model
        self._amp_model_preview_values: Dict[tuple[str, str], float] = {} # Audible macros used by coupled output compensation
        self._preview_dirty_amp_head: set[str] = set()                  # Engine amp-head values that require an authoritative restore
        self._active_amp_model_modules: set[str] = set()
        self._prepared_amp_model_modules: set[str] = set()
        self._base_amp_chain_ready = False                              # Standard amp modules have been materialised once
        self._base_amp_chain_position = 0                               # Last applied first-stage position
        self._boot_amp_visible = False                                  # Boolean for if the amp is visible or not (i.e. if the user has chosen one)
        self._amp_stage_notice = ""
        self._amp_stage_culled_nam_path = ""
        self._nam_metadata_cache: Dict[str, Dict[str, Any]] = {}
        self._nam_selector_sources: Dict[Path, Path] = {}
        self._nam_selector_directory_limits: Dict[Path, tuple[int, bool]] = {}
        # Song preparation verifies the exact Guitarix selector index for each
        # resident mNAM model.  The map is valid only for the TCP connection
        # generation which acknowledged the prewarm request; a reconnect must
        # fall back to live discovery and loaded-file verification.
        self._prepared_mnam_generation = ""
        self._prepared_mnam_socket_generation: Optional[int] = None
        self._prepared_mnam_rapid_switch_ready = False
        self._prepared_mnam_targets: Dict[str, set[str]] = {
            key: set() for key in NAM_FILE_SELECTOR_PARAMETERS
        }
        self._prepared_mnam_selector_indexes: Dict[tuple[str, str], int] = {}
        self._scene_parameter_pairs: Optional[List[Any]] = None
        self._pending_owner_reset: List[Any] = []
        self._before_scene_commit: Optional[Callable[[], None]] = None
        self._scene_amp_controller_mirrors: Optional[List[tuple[Any, str, Any]]] = None
        self._scene_acknowledgements: List[Dict[str, Any]] = []
        self._scene_externally_muted = False
        self._scene_prepared_mnam_selector_hits = 0
        self._last_scene_ack: Optional[Dict[str, Any]] = None
        # Prepared scenes contain the same resident catalogue on every switch.
        # Resolve its UI metadata and parameter aliases once per source content,
        # while keeping the applied/edited objects separate from these templates.
        self._normalized_scene_cache: OrderedDict[str, List[VirtualPedal]] = OrderedDict()
        self._normalized_scene_cache_bytes = 0
        self._normalized_scene_cache_hit = False

    @staticmethod
    def _single_row_amp_order_rank(definition: Dict[str, Any]) -> int:
        '''Sort key for the preferred single-row amp knob order'''
        order = {
            "pre gain": 0,
            "drive mix": 1,
            "drive": 2,
            "bass": 3,
            "middle": 4,
            "treble": 5,
            "presence": 6,
            "post gain": 7,
            "master": 8,
        }
        display_name = str(definition.get("display_name") or definition.get("label") or "").strip().lower()
        return order.get(display_name, len(order))

    @classmethod
    def _reorder_amp_parameter_defs_for_image(cls, image_path: str, parameter_defs: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
        '''Applies the preferred pot order for single-row amp heads only'''
        image_name = Path(image_path).name.strip().lower()
        if not image_name or image_name in NINE_KNOB_IMAGES:
            return deepcopy(parameter_defs)
        return sorted(deepcopy(parameter_defs), key=cls._single_row_amp_order_rank)

    def __iter__(self) -> Iterator[VirtualPedal]:
        '''Iterates over the contained pedals'''
        return iter(self.pedals)

    def __len__(self) -> int:
        '''Returns the number of contained pedals'''
        return len(self.pedals)

    def __getitem__(self, index: int) -> VirtualPedal:
        '''Returns a pedal by index'''
        return self.pedals[index]

    def pop_amp_stage_notice(self) -> Dict[str, str]:
        '''Return and clear the last user-facing amp-stage notice.'''
        notice = {
            "message": self._amp_stage_notice,
            "culledNamPath": self._amp_stage_culled_nam_path,
        }
        self._amp_stage_notice = ""
        self._amp_stage_culled_nam_path = ""
        return notice if notice["message"] or notice["culledNamPath"] else {}

    def _set_amp_stage_notice(self, message: str, *, culled_nam_path: Path | str = "") -> None:
        '''Store one user-facing amp-stage runtime notice.'''
        self._amp_stage_notice = str(message or "")
        self._amp_stage_culled_nam_path = str(culled_nam_path or "")

    @classmethod
    def from_list(
        cls,
        source: Optional[Iterable[Any]],
        *,
        enable_runtime: bool = False,
        sock: Any = None,
    ) -> "Pedalboard":
        '''Create a Pedalboard instance from list TODO - Determine which of these are actually used'''
        pedals: List[VirtualPedal] = []
        for index, entry in enumerate(source or []):
            if isinstance(entry, VirtualPedal):
                pedals.append(entry)
                continue
            if isinstance(entry, dict):
                pedals.append(VirtualPedal.from_dict(entry, index))
                continue
            if hasattr(entry, "to_dict") and callable(entry.to_dict):
                payload = entry.to_dict()
                if isinstance(payload, dict):
                    pedals.append(VirtualPedal.from_dict(payload, index))
        return cls(pedals=pedals, enable_runtime=enable_runtime, sock=sock)

    @classmethod
    def from_dict(
        cls,
        source: Dict[str, Any],
        *,
        enable_runtime: bool = False,
        sock: Any = None,
    ) -> "Pedalboard":
        '''Create a Pedalboard instance from dict TODO - Determine which of these are actually used'''
        entries = source.get("pedals", source.get("virtual_stack", []))
        if not isinstance(entries, list):
            entries = []
        return cls.from_list(entries, enable_runtime=enable_runtime, sock=sock)

    @classmethod
    def from_source(
        cls,
        source: Any,
        *,
        enable_runtime: bool = False,
        sock: Any = None,
    ) -> "Pedalboard":
        '''Create a Pedalboard instance from source TODO - Determine which of these are actually used'''
        if isinstance(source, cls):
            return cls(source.pedals, enable_runtime=enable_runtime, sock=sock)
        if isinstance(source, list):
            return cls.from_list(source, enable_runtime=enable_runtime, sock=sock)
        if isinstance(source, dict):
            return cls.from_dict(source, enable_runtime=enable_runtime, sock=sock)
        return cls(enable_runtime=enable_runtime, sock=sock)

    def to_list(self) -> List[Dict[str, Any]]:
        '''Serialises Pedalboard to list'''
        return [pedal.to_dict() for pedal in self.pedals]

    def to_logical_list(self) -> List[Dict[str, Any]]:
        '''Serialise preset-owned pedals without song-pool cache entries.'''
        output: List[Dict[str, Any]] = []
        for pedal in self.pedals:
            if bool(pedal.extra.get(RUNTIME_RESIDENT_ONLY_KEY, False)):
                continue
            payload = pedal.to_dict()
            payload.pop(RUNTIME_RESIDENT_ONLY_KEY, None)
            payload.pop(RUNTIME_SCENE_INSTANCE_KEY, None)
            payload.pop(RUNTIME_PREPARED_AMP_MODULES_KEY, None)
            if "_runtime_song_amp_enabled" in payload:
                payload["enabled"] = payload.pop("_runtime_song_amp_enabled")
            output.append(payload)
        return output

    def to_dict(self) -> List[Dict[str, Any]]:
        '''Serialises Pedalboard to dict'''
        return self.to_list()

    def add(self, pedal: Any) -> VirtualPedal:
        '''Adds pedal to the board'''
        normalised = self._coerce_virtual_pedal(pedal, len(self.pedals))
        normalised = self._resolve_runtime_pedal(normalised, len(self.pedals))
        desired = [p for p in self.pedals if normalised.type != "amp" or p.type != "amp"] + [normalised]
        if self._runtime_enabled:
            self.sync(desired)
            return next(p for p in self.pedals if p.instance_id == normalised.instance_id)
        self._validate_amp_model_conflicts(desired)
        self.pedals = desired
        return normalised

    def remove(self, pedal_or_id: VirtualPedal | str) -> bool:
        '''Removes a pedal from the board'''
        if isinstance(pedal_or_id, VirtualPedal):
            target_id = pedal_or_id.instance_id
            id_fallback = pedal_or_id.id
        else:
            target_id = str(pedal_or_id)
            id_fallback = str(pedal_or_id)

        success_flag = False
        for index, pedal in enumerate(self.pedals):
            if pedal.instance_id == target_id or pedal.id == id_fallback:
                if self._runtime_enabled:
                    self.sync([p for p in self.pedals if p is not pedal])
                else:
                    del self.pedals[index]
                success_flag = True
                break
        return success_flag

    def clear(self) -> None:
        '''Clears the pedalboard'''
        if self._runtime_enabled:
            for pedal in self.pedals: # Deactivate in Guitarix (these off pedals are flushed regularly elsewhere)
                self._deactivate_pedal(pedal)
        self.pedals.clear()
        if self._runtime_enabled:
            self._apply_virtual_loop_output_gain(force=True)
        self._preview_dirty_parameters.clear()
        self._amp_model_preview_values.clear()
        self._preview_dirty_amp_head.clear()
        self._runtime_sync_dirty = False
        self._runtime_uncertain_pedals.clear()
        self._boot_amp_visible = False

    def get_virtual_pedal_library(self) -> List[Dict[str, Any]]:
        '''Returns the pedal definitions available to the UI from the VirtualPedal catalog'''
        self._ensure_catalog()
        return deepcopy([entry for entry in self._virtual_library
                         if nam_profile.MODE != "legacy" or entry["id"] not in {"neural-snam", "neural-inline-ir"}])

    def _runtime_plugin_identity(self, pedal: VirtualPedal) -> tuple[str, str, str]:
        '''Identify the physical Guitarix plugin represented by one slot.'''
        pedal_type = str(pedal.type or "").strip().lower()
        if pedal_type == "amp":
            return ("amp", str(pedal.id or ""), "")
        return (pedal_type, str(pedal.id or ""), self._extract_gtx_prefix(pedal))

    def _physical_effect_owners(self, pedals: List[VirtualPedal]) -> set[str]:
        '''Select one logical slot per physical Guitarix effect prefix.'''
        owners: Dict[str, VirtualPedal] = {}
        unaddressed: set[str] = set()
        for pedal in pedals:
            if pedal.type == "amp":
                continue
            prefix = self._extract_gtx_prefix(pedal)
            if not prefix:
                unaddressed.add(pedal.instance_id)
                continue
            previous = owners.get(prefix)
            if previous is None or (pedal.enabled and not previous.enabled):
                owners[prefix] = pedal
        return unaddressed | {pedal.instance_id for pedal in owners.values()}

    def _remember_uncertain_runtime(self, *groups: Iterable[VirtualPedal]) -> None:
        '''Fence a potentially partial graph until it is explicitly cleaned.'''
        merged: Dict[tuple[str, str], VirtualPedal] = {}
        candidates = list(self._runtime_uncertain_pedals)
        for group in groups:
            candidates.extend(group)
        for pedal in candidates:
            if pedal.type == "amp":
                key = ("amp", "")
            else:
                prefix = self._extract_gtx_prefix(pedal)
                key = ("effect", prefix or str(pedal.instance_id or pedal.id or ""))
            merged[key] = deepcopy(pedal)
        self._runtime_uncertain_pedals = list(merged.values())
        self._runtime_sync_dirty = True
        self._runtime_inventory_claimed = False
        self._base_amp_chain_ready = False
        self._base_amp_chain_position = 0
        self._amp_controller = None
        self._virtual_loop_output_gain_db = None

    def _cleanup_uncertain_runtime(self, pedals: Iterable[VirtualPedal]) -> None:
        '''Deactivate every plugin a failed transaction may have touched.'''
        seen_prefixes: set[str] = set()
        for pedal in pedals:
            if pedal.type == "amp":
                continue
            prefix = self._extract_gtx_prefix(pedal)
            if not prefix or prefix in seen_prefixes:
                continue
            seen_prefixes.add(prefix)
            self._deactivate_pedal(pedal)

        # The fixed amp/NAM/IR chain is present even for an empty stack. Reset
        # it as part of every uncertain recovery, then treat its cache as
        # unknown until the desired graph below is rebuilt successfully.
        self._deactivate_amp(reapply_base_chain=False)
        self._base_amp_chain_ready = False
        self._base_amp_chain_position = 0
        self._amp_controller = None
        self._virtual_loop_output_gain_db = None

    def _queue_authoritative_runtime_reset(
        self,
        pedals: Iterable[VirtualPedal],
    ) -> None:
        '''Queue a complete negative projection for every Houston-owned module.'''
        known_parameter_ids = getattr(self._sock, "parameter_ids", None)
        if not isinstance(known_parameter_ids, (set, frozenset)):
            raise RuntimeError(
                "Guitarix parameter catalogue is unavailable; cannot reconcile "
                "the complete runtime effect inventory"
            )

        self._ensure_catalog()
        prefixes = set(self._known_effect_prefixes())
        prefixes.update(AMP_SCENE_RESIDENT_PREFIXES)
        for pedal in pedals:
            if pedal.type == "amp":
                continue
            prefix = self._extract_gtx_prefix(pedal)
            if prefix:
                prefixes.add(prefix)

        def queue_if_known(parameter_name: str, value: Any) -> None:
            if parameter_name in known_parameter_ids:
                self._notify_set(parameter_name, value)

        # Clear residency first so an inactive module is removed from the next
        # processing-chain publication.  The following on/off and UI writes
        # make the live rack itself agree with Houston, including effects left
        # behind by a previous Houston process or a direct Guitarix control.
        for prefix in sorted(prefixes):
            queue_if_known(f"{prefix}.scene_resident", 0)
            queue_if_known(f"{prefix}.on_off", 0)
            queue_if_known(f"ui.{prefix}", 0)

        # These fixed amp controls are not all represented by user-selectable
        # pedal catalog entries, but they can process audio independently.
        for parameter_name in (
            "amp.tonestack.on_off",
            "noise_gate.on_off",
            "amp.highgain",
            "amp.bass_boost.on_off",
            "amp.feed_on_off",
            "antyfizz.on_off",
            "con.on_off",
            "jconv.on_off",
        ):
            queue_if_known(parameter_name, 0)
        queue_if_known("tube.select", NOAMP_TUBE_INDEX)

        self._base_amp_chain_ready = False
        self._base_amp_chain_position = 0
        self._amp_controller = None

    @property
    def last_scene_ack(self) -> Optional[Dict[str, Any]]:
        '''Return the latest per-lane Guitarix scene acknowledgement summary.'''
        return deepcopy(self._last_scene_ack)

    def _begin_scene_parameter_transaction(
        self,
        *,
        externally_muted: bool = False,
        before_scene_commit: Optional[Callable[[], None]] = None,
    ) -> None:
        '''Collect ordered runtime writes until this lane's scene is complete.'''
        if self._scene_parameter_pairs is not None:
            raise RuntimeError("Nested Guitarix scene parameter transaction")
        self._scene_parameter_pairs = []
        self._scene_amp_controller_mirrors = []
        self._scene_acknowledgements = []
        self._scene_externally_muted = bool(externally_muted)
        self._before_scene_commit = before_scene_commit
        self._scene_prepared_mnam_selector_hits = 0
        self._last_scene_ack = None

    def _flush_scene_parameter_transaction(self) -> Optional[Dict[str, Any]]:
        '''Apply queued writes at an ordering barrier and retain the acknowledgement.'''
        if self._pending_owner_reset:
            # Give the old processor its own acknowledged bypass cycle before
            # publishing the new owner's writes or servicing a live read.
            self._publish_scene_pairs(self._pending_owner_reset)
            self._pending_owner_reset = []
        if not self._scene_parameter_pairs:
            return None
        pairs = self._scene_parameter_pairs
        amp_controller_mirrors = self._scene_amp_controller_mirrors or []
        self._scene_parameter_pairs = []
        self._scene_amp_controller_mirrors = []
        acknowledgement = self._publish_scene_pairs(pairs)
        for controller, parameter_name, value in amp_controller_mirrors:
            controller.mirror_pot_value(parameter_name, value)
        return acknowledgement

    def _publish_scene_pairs(self, pairs: List[Any]) -> Dict[str, Any]:
        if self._before_scene_commit is not None:
            self._before_scene_commit()
        acknowledgement = apply_scene_parameters(
            self._sock, pairs, externally_muted=self._scene_externally_muted,
        )
        self._scene_acknowledgements.append(acknowledgement)
        return acknowledgement

    def _finish_scene_parameter_transaction(self) -> Dict[str, Any]:
        '''Flush and aggregate every acknowledged batch used by one scene sync.'''
        if self._scene_parameter_pairs is None:
            raise RuntimeError("No Guitarix scene parameter transaction is active")
        self._flush_scene_parameter_transaction()
        acknowledgements = list(self._scene_acknowledgements)
        self._scene_parameter_pairs = None
        self._pending_owner_reset = []
        self._scene_amp_controller_mirrors = None
        self._scene_acknowledgements = []
        self._scene_externally_muted = False
        self._before_scene_commit = None
        self._last_scene_ack = {
            "applied": sum(int(ack["applied"]) for ack in acknowledgements),
            "topologyChanged": any(bool(ack["topologyChanged"]) for ack in acknowledgements),
            "chainCommitted": any(bool(ack["chainCommitted"]) for ack in acknowledgements),
            "chainSettled": all(bool(ack["chainSettled"]) for ack in acknowledgements),
            "rampSuppressed": any(bool(ack.get("rampSuppressed", False)) for ack in acknowledgements),
            "audioReady": all(
                bool(ack.get("audioReady", True))
                for ack in acknowledgements
            ),
            "audioReadyCompatibilityHold": any(
                bool(ack.get("audioReadyCompatibilityHold", False))
                for ack in acknowledgements
            ),
            "legacyFallback": any(bool(ack["legacyFallback"]) for ack in acknowledgements),
            "sceneSettleReplays": sum(
                int(ack.get("sceneSettleReplays", 0))
                for ack in acknowledgements
            ),
            "batchCount": len(acknowledgements),
            "engineAcknowledgements": [
                deepcopy(engine_ack)
                for ack in acknowledgements
                for engine_ack in ack.get("engineAcknowledgements", [])
            ],
        }
        if self._scene_prepared_mnam_selector_hits:
            self._last_scene_ack["preparedNamSelectorHits"] = (
                self._scene_prepared_mnam_selector_hits
            )
        if any(
            "gainSmoothersSettled" in acknowledgement
            for acknowledgement in acknowledgements
        ):
            self._last_scene_ack.update(
                gainSmoothersSnapped=any(
                    bool(ack.get("gainSmoothersSnapped", False))
                    for ack in acknowledgements
                ),
                gainSmoothersPreset=any(
                    bool(ack.get("gainSmoothersPreset", False))
                    for ack in acknowledgements
                ),
                gainSmoothersSettled=all(
                    bool(ack.get("gainSmoothersSettled", True))
                    for ack in acknowledgements
                ),
                gainSmootherCompatibilityHold=any(
                    bool(ack.get("gainSmootherCompatibilityHold", False))
                    for ack in acknowledgements
                ),
            )
        return deepcopy(self._last_scene_ack)

    def _abort_scene_parameter_transaction(self) -> None:
        '''Discard writes which were not yet sent after a failed scene transaction.'''
        self._scene_parameter_pairs = None
        self._pending_owner_reset = []
        self._scene_amp_controller_mirrors = None
        self._scene_acknowledgements = []
        self._scene_externally_muted = False
        self._before_scene_commit = None
        self._scene_prepared_mnam_selector_hits = 0
        self._last_scene_ack = None

    @staticmethod
    def _clone_normalized_pedals(pedals: List[VirtualPedal]) -> List[VirtualPedal]:
        '''Copy mutable runtime state while cheaply cloning normalized definitions.'''
        memo = {}
        clones = []
        for pedal in pedals:
            clone = object.__new__(type(pedal))
            memo[id(pedal)] = clone
            clones.append(clone)
            # normalise_parameter_definitions emits flat scalar dictionaries.
            # A shallow dictionary copy is a complete defensive copy here and
            # avoids Python's recursive deepcopy dispatch for every UI field.
            for definitions in (
                pedal.parameter_defs,
                pedal.metadata.get("parameter_defs") if pedal.parameter_defs else None,
            ):
                if isinstance(definitions, list) and id(definitions) not in memo:
                    memo[id(definitions)] = [dict(definition) for definition in definitions]
        for pedal, clone in zip(pedals, clones):
            attributes = {}
            for key, value in vars(pedal).items():
                if key == "_firmware":
                    attributes[key] = type(value)(clone)
                elif key == "parameters":
                    # Runtime normalization guarantees scalar numeric values.
                    attributes[key] = dict(value)
                elif type(value) in (str, int, float, bool, type(None)):
                    attributes[key] = value
                else:
                    attributes[key] = deepcopy(value, memo)
            clone.__dict__ = attributes
        return clones

    def _normalized_sync_pedals(self, source: Any, *, prepare_only: bool = False) -> List[VirtualPedal]:
        '''Compile a source scene without caching any live Guitarix state.'''
        self._normalized_scene_cache_hit = False
        cache_key = None
        if isinstance(source, (list, dict)):
            try:
                cache_key = dumps(source, sort_keys=True, separators=(",", ":"), ensure_ascii=True)
            except (TypeError, ValueError):
                # Interactive callers may supply actual pedal objects. They
                # remain supported, but cannot use the JSON scene cache.
                pass
        if cache_key is not None and len(cache_key) > NORMALIZED_SCENE_CACHE_SOURCE_BYTES:
            cache_key = None
        cached = self._normalized_scene_cache.get(cache_key) if cache_key is not None else None
        if prepare_only and cached is not None:
            # A song can be prepared again after replacing an asset in place.
            del self._normalized_scene_cache[cache_key]
            self._normalized_scene_cache_bytes -= len(cache_key)
            cached = None
        if cached is not None:
            self._normalized_scene_cache_hit = True
            self._normalized_scene_cache.move_to_end(cache_key)
            pedals = self._clone_normalized_pedals(cached)
            # A gallery entry can disappear or be re-imported between preload and activation.
            for pedal in pedals:
                if hasattr(pedal, "_dual_banks"):
                    self._check_dual_support()
                    pedal._dual_banks = resolve_dual_banks(
                        LOCAL_DATA_DIR / "LTVIR", pedal.metadata, pedal.parameters)
            return pedals

        # from_source historically reused VirtualPedal instances and nested
        # payload data. A private copy prevents runtime edits or normalization
        # from changing the prepared scene (or its content fingerprint).
        source_pedals = source.pedals if isinstance(source, Pedalboard) else source
        desired_board = Pedalboard.from_source(deepcopy(source_pedals))
        desired_pedals: List[VirtualPedal] = []
        desired_amp: Optional[VirtualPedal] = None
        for index, pedal in enumerate(desired_board.pedals):
            if _is_amp_utility_payload(vars(pedal)):
                continue
            resolved = self._resolve_runtime_pedal(pedal, index)
            if _is_amp_utility_payload(vars(resolved)):
                continue
            if resolved.type == "amp":
                if desired_amp is None:
                    desired_amp = resolved
                continue
            desired_pedals.append(resolved)
        desired = [*desired_pedals, *([desired_amp] if desired_amp is not None else [])]
        if desired_amp:
            saved_nam = self._amp_stage_config(desired_amp)["nam"]
            desired_amp._profile_nam = nam_profile.amp_selection(saved_nam)
        for pedal in desired_pedals:
            prefix = self._extract_gtx_prefix(pedal)
            if prefix in {"nam", "snam", "inline_ir"}:
                pedal._profile_bypass = nam_profile.block_reason(
                    prefix, self._extract_nam_path(pedal))
        captures = [p for p in desired_pedals if self._extract_gtx_prefix(p) in {"ltvir", "ltvir_dual"}]
        if len(captures) > 1:
            raise ValueError("Only one Modulation Capture can run in each virtual loop.")
        if captures and self._extract_gtx_prefix(captures[0]) == "ltvir_dual":
            pedal = captures[0]
            self._check_dual_support()
            pedal._dual_banks = resolve_dual_banks(LOCAL_DATA_DIR / "LTVIR", pedal.metadata, pedal.parameters)
            if prepare_only and pedal.enabled:
                self._send_dual(pedal, prepare=True)
        elif prepare_only and captures and captures[0].enabled:
            path = self._modulation_bank(captures[0])
            self._notify_set("ltvir.prepare", "")
            self._notify_set("ltvir.prepare", path)
        self._validate_amp_model_conflicts(desired)
        if cache_key is not None:
            self._normalized_scene_cache[cache_key] = self._clone_normalized_pedals(desired)
            self._normalized_scene_cache_bytes += len(cache_key)
            while (
                len(self._normalized_scene_cache) > NORMALIZED_SCENE_CACHE_ENTRIES
                or self._normalized_scene_cache_bytes > NORMALIZED_SCENE_CACHE_SOURCE_BYTES
            ):
                old_key, _ = self._normalized_scene_cache.popitem(last=False)
                self._normalized_scene_cache_bytes -= len(old_key)
        return [] if prepare_only else desired

    def prepare_sync_source(self, source: Any) -> None:
        '''Warm scene normalization and prepare any pending modulation bank.'''
        self._normalized_sync_pedals(source, prepare_only=True)

    @_with_sync_asset_memo
    def sync(
        self,
        source: Any,
        *,
        retain_bypassed_plugins: Optional[bool] = None,
        reassert_bypassed_plugins: bool = False,
        reconcile_runtime_inventory: bool = False,
        externally_muted: bool = False,
        before_scene_commit: Optional[Callable[[], None]] = None,
        _generation_retry: int = 0,
    ) -> List[Dict[str, Any]]:
        '''Synchronises runtime pedal instances with a source stack payload'''
        sync_started = perf_counter()
        rpc_finish_ms = 0.0
        planning_finished = None
        retained_pool_was_active = self._retain_bypassed_plugins
        if retain_bypassed_plugins is not None:
            self._retain_bypassed_plugins = bool(retain_bypassed_plugins)
        retain_bypassed = self._retain_bypassed_plugins
        if self._runtime_enabled and self._boot_amp_visible:
            if before_scene_commit is not None:
                before_scene_commit()
            self.reset_runtime_state()

        desired = self._normalized_sync_pedals(source)
        normalization_finished = perf_counter()
        normalized_scene_cache_hit = self._normalized_scene_cache_hit
        desired_amp = next((pedal for pedal in desired if pedal.type == "amp"), None)
        allowed_amp_modules = {"cab", "amp.tonestack", *amp_models.MODEL_MODULES}
        raw_prepared_modules = desired_amp.extra.get(RUNTIME_PREPARED_AMP_MODULES_KEY) if desired_amp else None
        desired_prepared_amp_modules = {
            module for module in raw_prepared_modules
            if isinstance(module, str) and module in allowed_amp_modules
        } if retain_bypassed and isinstance(raw_prepared_modules, list) else set()

        # Materialise a lazy shared connection before sampling its generation.
        # Otherwise the first write changes the generation and makes the next
        # logically identical sync look like a reconnect.
        ensure_connected = getattr(self._sock, "ensure_connected", None)
        if self._runtime_enabled and callable(ensure_connected):
            ensure_connected()
        socket_generation = getattr(self._sock, "connection_generation", None)
        runtime_reconnected = (
            self._runtime_enabled
            and socket_generation is not None
            and self._runtime_socket_generation is not None
            and socket_generation != self._runtime_socket_generation
        )
        self._runtime_socket_generation = socket_generation
        dirty_recovery = self._runtime_sync_dirty
        parameter_ids = getattr(self._sock, "parameter_ids", None)
        inventory_contract_available = isinstance(parameter_ids, (set, frozenset))
        authoritative_reconcile = (
            self._runtime_enabled
            and inventory_contract_available
            and (
                bool(reconcile_runtime_inventory)
                or not self._runtime_inventory_claimed
                or runtime_reconnected
                or dirty_recovery
            )
        )
        if runtime_reconnected or dirty_recovery:
            self._runtime_inventory_claimed = False
        cold_replay = runtime_reconnected or dirty_recovery or authoritative_reconcile
        previous_pedals = [] if cold_replay else list(self.pedals)
        current_index_by_instance = {
            pedal.instance_id: index for index, pedal in enumerate(previous_pedals)
        }
        previous_effect_owners = self._physical_effect_owners(previous_pedals)
        desired_effect_owners = self._physical_effect_owners(desired)
        previous_pedals = [
            pedal for pedal in previous_pedals
            if pedal.type == "amp" or pedal.instance_id in previous_effect_owners
        ]
        if cold_replay:
            # The materialised state is unknown after either a socket reconnect
            # or a partially failed transaction.  The transaction below cleans
            # the known graph before treating the next sync as cold.
            self._base_amp_chain_ready = False
            self._base_amp_chain_position = 0
            self._amp_controller = None
            self._virtual_loop_output_gain_db = None
        current_by_instance = {pedal.instance_id: pedal for pedal in previous_pedals}
        previous_authoritative_pedals = list(self.pedals)
        desired_ids = {
            pedal.instance_id for pedal in desired
            if pedal.type == "amp" or pedal.instance_id in desired_effect_owners
        }
        previous_prepared_amp_modules = self._prepared_amp_model_modules
        self._prepared_amp_model_modules = desired_prepared_amp_modules
        self.pedals = desired
        self._amp_model_preview_values.clear()
        scene_transaction_started = False

        try:
            if self._runtime_enabled:
                self._begin_scene_parameter_transaction(
                    externally_muted=externally_muted,
                    before_scene_commit=before_scene_commit,
                )
                scene_transaction_started = True
                if authoritative_reconcile:
                    # The live Guitarix process outlives Houston. First publish
                    # a complete negative rack, then rebuild the desired graph
                    # in a second acknowledged batch. The barrier is deliberate:
                    # it clears stateful effects even when the same module is
                    # present in consecutive songs.
                    self._queue_authoritative_runtime_reset(
                        [*self._runtime_uncertain_pedals, *previous_authoritative_pedals, *desired]
                    )
                    self._flush_scene_parameter_transaction()
                elif cold_replay:
                    # A new TCP socket does not prove that the Guitarix process
                    # restarted: a timeout can reconnect to the same live engine,
                    # which may still contain the complete old graph.  Treat both
                    # transport reconnects and partial transactions as unknown
                    # engine state.  Disable every previously/next-known plugin
                    # before replay so removed or identity-changed effects cannot
                    # remain audible outside Houston's authoritative stack.
                    self._cleanup_uncertain_runtime(
                        [*self._runtime_uncertain_pedals, *previous_authoritative_pedals, *desired]
                    )

                elif retain_bypassed and retained_pool_was_active:
                    # Pool IDs identify allocated processors, not the logical
                    # effects which own their delay/filter histories. Publish
                    # a bypass before handing an active processor to another
                    # preset instance. Off/on in the final batch alone is
                    # coalesced by Guitarix and never clears the old history.
                    # Keep residency (and NAM's prepared model state) intact.
                    reset_instances = []
                    for pedal in desired:
                        previous = current_by_instance.get(pedal.instance_id)
                        if (
                            pedal.type == "amp"
                            or pedal.instance_id not in desired_effect_owners
                            or previous is None
                            or self._standalone_nam_prefix(pedal)
                            or self._extract_gtx_prefix(pedal) in RESIDENT_TRACKING_PLUGIN_PREFIXES
                            or not self._pedal_is_runtime_enabled(previous)
                            or not self._pedal_is_runtime_enabled(pedal)
                        ):
                            continue
                        previous_owner = previous.extra.get(
                            RUNTIME_SCENE_INSTANCE_KEY, previous.instance_id,
                        )
                        desired_owner = pedal.extra.get(
                            RUNTIME_SCENE_INSTANCE_KEY, pedal.instance_id,
                        )
                        if previous_owner != desired_owner:
                            self._set_resident_effect_enabled(previous, False)
                            reset_instances.append(pedal.instance_id)
                    if reset_instances:
                        # This barrier also waits for the firmware mute guard.
                        # The final scene then re-enables each processor using
                        # its existing resident re-entry/reset lifecycle.
                        if before_scene_commit is None:
                            self._flush_scene_parameter_transaction()
                        else:
                            # Only enable/residency writes have been queued.
                            # Prepare the new owner's values while firmware
                            # establishes its guard, keeping the batches distinct.
                            self._pending_owner_reset = self._scene_parameter_pairs
                            self._scene_parameter_pairs = []
                        for instance_id in reset_instances:
                            previous = deepcopy(current_by_instance[instance_id])
                            previous.enabled = False
                            current_by_instance[instance_id] = previous

                # Removal is part of the transaction. If it fails after one
                # plugin was disabled, the exception path below keeps the
                # previous authoritative snapshot and forces explicit cleanup.
                for pedal in previous_pedals:
                    if pedal.instance_id not in desired_ids:
                        if self._pedal_is_runtime_enabled(pedal) or retained_pool_was_active:
                            self._deactivate_pedal(pedal)

                for index, pedal in enumerate(self.pedals):
                    if pedal.type != "amp" and pedal.instance_id not in desired_effect_owners:
                        # Multiple editor slots can refer to the same Guitarix
                        # module. A bypassed duplicate must not undo the
                        # active slot's file selection or on/off state.
                        continue
                    previous = current_by_instance.get(pedal.instance_id)
                    if previous and self._runtime_plugin_identity(previous) != self._runtime_plugin_identity(pedal):
                        if self._pedal_is_runtime_enabled(previous) or retained_pool_was_active:
                            self._deactivate_pedal(previous)
                        previous = None

                    pedal_runtime_enabled = self._pedal_is_runtime_enabled(pedal)
                    previous_runtime_enabled = (
                        self._pedal_is_runtime_enabled(previous)
                        if previous is not None
                        else False
                    )

                    if previous is None:
                        if pedal_runtime_enabled:
                            self._activate_pedal(pedal, index)
                            self._apply_pedal_parameters(pedal)
                        elif retain_bypassed:
                            self._materialize_bypassed_pedal(pedal, index)
                        elif pedal.type != "amp":
                            self._deactivate_pedal(pedal)
                    else:
                        if previous_runtime_enabled != pedal_runtime_enabled:
                            if pedal_runtime_enabled:
                                if retained_pool_was_active and retain_bypassed and pedal.type != "amp":
                                    previous_index = current_index_by_instance.get(pedal.instance_id, index)
                                    if previous_index != index:
                                        self._set_pedal_position(pedal, index)
                                    if self._standalone_nam_prefix(pedal):
                                        # Bypassed metadata can change without loading the model.
                                        # Reassert the selection before enabling; prepared selectors
                                        # keep this in the existing scene transaction.
                                        self._apply_standalone_nam_file(pedal)
                                    self._set_resident_effect_enabled(pedal, True)
                                else:
                                    self._activate_pedal(pedal, index)
                                self._apply_pedal_parameters(pedal)
                            elif retain_bypassed:
                                if pedal.type == "amp":
                                    self._set_amp_scene_resident(True)
                                    self._bypass_pedal(pedal)
                                else:
                                    if current_index_by_instance[pedal.instance_id] != index:
                                        self._set_pedal_position(pedal, index)
                                    self._set_resident_effect_enabled(pedal, False)
                            else:
                                self._deactivate_pedal(pedal)
                        elif pedal_runtime_enabled:
                            if retain_bypassed and (
                                not retained_pool_was_active
                                or reassert_bypassed_plugins
                            ):
                                if pedal.type == "amp":
                                    self._set_amp_scene_resident(True)
                                else:
                                    prefix = self._extract_gtx_prefix(pedal)
                                    if prefix:
                                        self._set_scene_resident(prefix, True)
                            previous_index = current_index_by_instance.get(pedal.instance_id, index)
                            if previous_index != index:
                                self._set_pedal_position(pedal, index)
                            if pedal.type == "amp":
                                self._apply_amp_stage_delta(previous, pedal)
                            elif (
                                self._standalone_nam_prefix(pedal)
                                and str(previous.metadata.get("nam_path") or "")
                                != str(pedal.metadata.get("nam_path") or "")
                            ):
                                resolved_path = self._apply_standalone_nam_file(pedal)
                                self._set_standalone_nam_enabled(
                                    pedal,
                                    bool(pedal.enabled) and bool(resolved_path),
                                )
                            elif self._extract_gtx_prefix(pedal) == "ltvir_dual" and (
                                getattr(previous, "_dual_banks", None) != pedal._dual_banks
                            ):
                                self._send_dual(pedal)
                            elif self._extract_gtx_prefix(pedal) == "ltvir" and previous.metadata.get("ltvir_path") != pedal.metadata.get("ltvir_path"):
                                self._set_modulation_bank(pedal)
                            elif self._extract_gtx_prefix(pedal) == "inline_ir" and previous.metadata.get("ir_path") != pedal.metadata.get("ir_path"):
                                self._set_inline_ir(pedal)
                            self._apply_changed_pedal_parameters(previous, pedal)
                        elif retain_bypassed:
                            if not retained_pool_was_active:
                                self._materialize_bypassed_pedal(pedal, index)
                            else:
                                previous_index = current_index_by_instance.get(pedal.instance_id, index)
                                if previous_index != index:
                                    self._set_pedal_position(pedal, index)
                                if reassert_bypassed_plugins:
                                    # Guitarix UI/MIDI/direct-RPC changes are
                                    # not consumed by Houston's listen loop.
                                    # Scene boundaries therefore reassert both
                                    # residency and bypass, including every amp
                                    # stage, before the firmware guard releases.
                                    if pedal.type == "amp":
                                        self._set_amp_scene_resident(True)
                                        self._bypass_pedal(pedal)
                                    else:
                                        self._set_resident_effect_enabled(pedal, False)
                if not any(pedal.type == "amp" for pedal in self.pedals):
                    base_position = max(1, len(self.pedals) + 1)
                    if self._base_amp_chain_ready and self._base_amp_chain_position != base_position:
                        self._set_amp_stage_positions(base_position)
                    elif not self._base_amp_chain_ready:
                        self._apply_base_amp_chain(base_position)
                self._apply_virtual_loop_output_gain(
                    force=cold_replay or reassert_bypassed_plugins,
                )
                self._apply_prepared_amp_modules(
                    previous_prepared_amp_modules,
                    force=cold_replay or reassert_bypassed_plugins,
                )
                planning_finished = perf_counter()
                self._finish_scene_parameter_transaction()
                rpc_finish_ms = (perf_counter() - planning_finished) * 1000.0
                scene_transaction_started = False
        except Exception:
            # A partially failed transport transaction must not poison the
            # authoritative snapshot or suppress the next retry.
            if scene_transaction_started:
                self._abort_scene_parameter_transaction()
            self.pedals = previous_authoritative_pedals
            self._prepared_amp_model_modules = previous_prepared_amp_modules
            self._remember_uncertain_runtime(previous_authoritative_pedals, desired)
            raise

        end_generation = getattr(self._sock, "connection_generation", None)
        if (
            self._runtime_enabled
            and socket_generation is not None
            and end_generation is not None
            and end_generation != socket_generation
        ):
            # A reconnect during the command sequence can leave the new engine
            # with only a suffix of the desired graph. Keep the canonical
            # Houston stack intact while forcing the recursive attempt to
            # compare against an empty applied graph. Bound retries so a
            # flapping engine cannot recurse indefinitely.
            self._runtime_socket_generation = end_generation
            self._remember_uncertain_runtime(previous_authoritative_pedals, desired)
            if _generation_retry >= 2:
                self.pedals = desired
                raise ConnectionError("Guitarix connection changed repeatedly during stack sync")
            return self.sync(
                source,
                retain_bypassed_plugins=retain_bypassed,
                reassert_bypassed_plugins=reassert_bypassed_plugins,
                reconcile_runtime_inventory=reconcile_runtime_inventory,
                externally_muted=externally_muted,
                before_scene_commit=before_scene_commit,
                _generation_retry=_generation_retry + 1,
            )
        self._runtime_socket_generation = end_generation
        self._runtime_sync_dirty = False
        self._runtime_uncertain_pedals.clear()
        if authoritative_reconcile:
            self._runtime_inventory_claimed = True

        serialization_started = perf_counter()
        result = self.to_list()
        sync_finished = perf_counter()
        if isinstance(self._last_scene_ack, dict):
            self._last_scene_ack["pythonPhaseTimingsMs"] = {
                "normalizationMs": round((normalization_finished - sync_started) * 1000.0, 3),
                "planningMs": round(((planning_finished or serialization_started) - normalization_finished) * 1000.0, 3),
                "sceneRpcFinishMs": round(rpc_finish_ms, 3),
                "serializationMs": round((sync_finished - serialization_started) * 1000.0, 3),
                "totalMs": round((sync_finished - sync_started) * 1000.0, 3),
            }
            self._last_scene_ack["normalizedSceneCacheHit"] = normalized_scene_cache_hit
        return result

    def reset_runtime_state(self) -> None:
        '''Resets Guitarix And The Board Completely'''
        self._prepared_amp_model_modules.clear()
        if self._runtime_enabled:
            self._retain_bypassed_plugins = False
            self._ensure_catalog()
            for prefix in sorted(self._known_effect_prefixes()):
                self._set_scene_resident(prefix, False)
                self._notify_set(f"{prefix}.on_off", 0)
                self._notify_set(f"ui.{prefix}", 0)
            self._deactivate_amp()

        self.pedals.clear()
        self._preview_dirty_parameters.clear()
        self._amp_model_preview_values.clear()
        self._preview_dirty_amp_head.clear()
        self._runtime_sync_dirty = False
        self._runtime_uncertain_pedals.clear()
        self._runtime_inventory_claimed = False
        self._boot_amp_visible = False
        self._virtual_loop_output_gain_db = None

    def prime_default_amp_view(self, nam_path: str, position: int = 1) -> None:
        '''Shows the selected MNAM + tonestack in Guitarix while leaving them disabled.'''
        if not self._runtime_enabled:
            return

        safe_position = max(1, int(position))
        resolved_nam_path = str(nam_path or "").strip()
        self._notify_set(f"ui.{NAM_PLUGIN_PREFIX}", 1)
        self._notify_set(f"{NAM_PLUGIN_PREFIX}.position", safe_position)
        self._notify_set(f"{NAM_PLUGIN_PREFIX}.mix", 0.0)
        self._notify_set(f"{NAM_PLUGIN_PREFIX}.sizea", DEFAULT_NAM_SLIMMABLE_SIZE)
        self._notify_nam_stage_file("fileA", nam_profile.amp_selection({"fileA": resolved_nam_path})["fileA"])
        self._notify_nam_stage_file("fileB", "")
        self._notify_set(f"{NAM_PLUGIN_PREFIX}.on_off", 0)
        self._notify_set("ui.amp.tonestack", 1)
        self._notify_set("amp.tonestack.on_off", 0)
        self._notify_set("tube.select", DEFAULT_TUBE_INDEX)
        self._notify_set("ampstack.on_off", 0)
        self._boot_amp_visible = True

    def ensure_amp_target(self, instance_id: str = "") -> Optional[VirtualPedal]:
        '''Ensure the runtime stack has one amp target for first-touch amp-page commands.'''
        target_id = str(instance_id or "").strip()
        for pedal in self.pedals:
            if (
                pedal.type == "amp"
                and not bool(pedal.extra.get(RUNTIME_RESIDENT_ONLY_KEY, False))
                and (not target_id or pedal.instance_id == target_id or pedal.id == target_id)
            ):
                return pedal

        payload = self._generic_amp_entry(used_ids=set())
        if payload is None:
            parameter_defs = self._load_virtual_amp_parameter_defs()
            if not parameter_defs:
                return None
            payload = {
                "id": "amp-virtual-amp",
                "name": "Virtual Amp",
                "type": "amp",
                "color": DEFAULT_AMP_COLOR,
                "shape": "rectangle",
                "is_virtual": True,
                "enabled": True,
                "parameters": self._build_default_parameter_map(parameter_defs),
                "parameter_defs": deepcopy(parameter_defs),
                "metadata": {
                    "source_id": "amp-virtual-amp",
                    AMP_STAGE_CONFIG_KEY: default_amp_stage_config(),
                },
            }

        payload["instance_id"] = target_id or f"{payload.get('id') or 'amp-virtual-amp'}-{len(self.pedals) + 1}"
        # The amp is one fixed physical Guitarix chain. A resident-only amp is
        # merely cached metadata from another song scene, so replace that
        # logical placeholder rather than exposing or duplicating it.
        self.pedals = [pedal for pedal in self.pedals if pedal.type != "amp"]
        index = len(self.pedals)
        amp = self._resolve_runtime_pedal(VirtualPedal.from_dict(payload, index), index)
        self.pedals.append(amp)
        if self._runtime_enabled:
            if self._pedal_is_runtime_enabled(amp):
                self._activate_pedal(amp, index)
                self._apply_pedal_parameters(amp)
            self._apply_virtual_loop_output_gain()
        return amp

    def is_amp_parameter(self, parameter_name: str) -> bool:
        '''Return whether a parameter token belongs to the split amp-stage model.'''
        resolved_name = LEGACY_NAM_PARAMETER_ALIASES.get(
            str(parameter_name or "").strip().lower(),
            parameter_name,
        )
        needle = parameter_token(resolved_name)
        if not needle:
            return False
        for definition in self._load_virtual_amp_parameter_defs():
            candidates = (
                str(definition.get("key") or ""),
                str(definition.get("display_name") or ""),
                str(definition.get("label") or ""),
                str(definition.get("gtx_name") or ""),
                str(definition.get("gtx_name") or "").split(".")[-1],
            )
            if any(parameter_token(candidate) == needle for candidate in candidates):
                return True
        return False

    def _prepare_runtime_control_generation(self) -> Optional[int]:
        '''Replay authoritative state before control traffic after a reconnect.'''
        if not self._runtime_enabled:
            return None
        generation = getattr(self._sock, "connection_generation", None)
        if (
            self._runtime_sync_dirty
            or (
                generation is not None
                and self._runtime_socket_generation is not None
                and generation != self._runtime_socket_generation
            )
        ):
            # Preserve resolved parameter definitions. The public legacy
            # serialisation intentionally omits them and is insufficient for
            # rebuilding an unknown/custom plugin after a reconnect.
            self.sync(deepcopy(self.pedals))
            generation = getattr(self._sock, "connection_generation", None)
        return generation

    def _finish_runtime_control_generation(self, started_generation: Optional[int]) -> None:
        '''Recover the whole graph when a control write reconnects mid-command.'''
        if not self._runtime_enabled or started_generation is None:
            return
        generation = getattr(self._sock, "connection_generation", None)
        if generation is not None and generation != started_generation:
            self.sync(deepcopy(self.pedals))

    def set_parameter(
        self,
        instance_id: str,
        parameter_name: str,
        value: float,
        *,
        _force: bool = False,
    ) -> Optional[float]:
        '''Sets one parameter for a runtime pedal instance TODO - length of this method seems excessive'''
        control_generation = None if _force else self._prepare_runtime_control_generation()
        target = None
        for pedal in self.pedals:
            if pedal.instance_id == instance_id or pedal.id == instance_id:
                target = pedal
                break
        if target is None:
            return None

        model = self._runtime_amp_model(target) if target.type == "amp" else None
        macro = amp_models.control_for_parameter(model, parameter_name) if model else None
        if macro is not None:
            try:
                result = self._set_amp_model_control(target, model, macro, value, preview=False, force=_force)
            except Exception:
                self._remember_uncertain_runtime(self.pedals)
                raise
            self._finish_runtime_control_generation(control_generation)
            return result
        if str(parameter_name).startswith(("amp_model.", "amp_model_")):
            return None
        if model is not None:
            allowed = self._find_parameter_definition(target, parameter_name)
            if allowed is None or not str(allowed.get("gtx_name", "")).startswith(("mnam.", "jconv_mono.", "cab.")):
                return None
        definition = self._find_parameter_definition(target, parameter_name)
        numeric_value = safe_float(value, 0.0)

        if definition is None:
            if "." in parameter_name:
                dirty_key = (target.instance_id, parameter_name)
                if not (_force or dirty_key in self._preview_dirty_parameters) and target.parameters.get(parameter_name) == numeric_value:
                    return numeric_value
                self._notify_set(parameter_name, self._amp_auxiliary_runtime_value(target, parameter_name, numeric_value))
                target.parameters[parameter_name] = numeric_value
                self._preview_dirty_parameters.discard(dirty_key)
                self._finish_runtime_control_generation(control_generation)
                return numeric_value
            return None

        minimum = safe_float(definition.get("min"), 0.0)
        maximum = safe_float(definition.get("max"), 1.0)
        bounded = coerce_parameter_value(
            numeric_value,
            minimum,
            maximum,
            definition.get("pot_type"),
            definition.get("step"),
        )
        parameter_key_name = str(definition.get("key"))
        dirty_key = (target.instance_id, parameter_key_name)
        if not (_force or dirty_key in self._preview_dirty_parameters) and target.parameters.get(parameter_key_name) == bounded:
            return bounded
        gtx_name = str(definition.get("gtx_name") or "").strip()
        if gtx_name and not (target.type != "amp" and self._amp_owns_module(self._extract_gtx_prefix(target))):
            runtime_value = bounded
            if (
                target.type == "amp"
                and gtx_name == f"{NAM_PLUGIN_PREFIX}.mix"
                and not bool(self._runtime_amp_config(target)["nam"].get("dualMode", False))
            ):
                runtime_value = 0.0
            elif (
                target.type != "amp"
                and gtx_name == f"{VIRTUAL_LOOP_OUTPUT_GAIN_PREFIX}.gain"
            ):
                runtime_value = clamp(
                    VIRTUAL_LOOP_OUTPUT_GAIN_DB + self._visible_gain_pedal_db(
                        override_instance_id=target.instance_id,
                        override_db=bounded,
                    ) + self._curated_amp_level_db(),
                    VIRTUAL_LOOP_OUTPUT_GAIN_MIN_DB,
                    VIRTUAL_LOOP_OUTPUT_GAIN_MAX_DB,
                )
            payload_value = int(runtime_value) if is_toggle_pot_type(definition.get("pot_type")) else runtime_value
            if target.type == "amp":
                controller = self._ensure_amp_controller(self._extract_nam_path(target))
                restore_dirty_transport = dirty_key in self._preview_dirty_parameters
                force_transport = restore_dirty_transport or self._scene_parameter_pairs is not None
                for runtime_name in self._amp_parameter_targets(target, gtx_name):
                    runtime_payload_value = self._amp_auxiliary_runtime_value(target, runtime_name, payload_value)
                    if (
                        controller is not None
                        and self._scene_parameter_pairs is not None
                        and not restore_dirty_transport
                    ):
                        runtime_payload_value = self._amp_controller_transport_value(
                            controller,
                            runtime_name,
                            runtime_payload_value,
                        )
                    if controller is not None and not force_transport:
                        try:
                            controller.set_pot(runtime_name, runtime_payload_value)
                            continue
                        except Exception:
                            pass
                    self._notify_set(runtime_name, runtime_payload_value)
                    if controller is not None:
                        self._mirror_amp_controller_write(
                            controller,
                            runtime_name,
                            runtime_payload_value,
                        )
            else:
                self._notify_set(gtx_name, payload_value)

        # Update the authoritative model only after every required engine write
        # succeeds. A failed preview/commit must remain retryable.
        target.parameters[parameter_key_name] = bounded
        if target.type == "amp" and gtx_name.startswith("cab."):
            config = self._amp_stage_config(target)
            ir = config["ir"]
            ir["controls"] = {**ir.get("controls", {}), parameter_key_name: bounded}
            target.metadata[AMP_STAGE_CONFIG_KEY] = config
        self._preview_dirty_parameters.discard(dirty_key)
        if gtx_name == f"{VIRTUAL_LOOP_OUTPUT_GAIN_PREFIX}.gain":
            self._apply_virtual_loop_output_gain(force=True)
        self._finish_runtime_control_generation(control_generation)
        return bounded

    def preview_parameter(self, instance_id: str, parameter_name: str, value: float) -> Optional[float]:
        '''Send one engine-only value without changing authoritative model state.'''
        control_generation = self._prepare_runtime_control_generation()
        target = next(
            (
                pedal
                for pedal in self.pedals
                if pedal.instance_id == instance_id or pedal.id == instance_id
            ),
            None,
        )
        if target is None:
            return None

        model = self._runtime_amp_model(target) if target.type == "amp" else None
        macro = amp_models.control_for_parameter(model, parameter_name) if model else None
        if macro is not None:
            try:
                result = self._set_amp_model_control(target, model, macro, value, preview=True)
            except Exception:
                self._remember_uncertain_runtime(self.pedals)
                raise
            self._finish_runtime_control_generation(control_generation)
            return result
        if str(parameter_name).startswith(("amp_model.", "amp_model_")):
            return None
        if model is not None:
            allowed = self._find_parameter_definition(target, parameter_name)
            if allowed is None or not str(allowed.get("gtx_name", "")).startswith(("mnam.", "jconv_mono.", "cab.")):
                return None
        definition = self._find_parameter_definition(target, parameter_name)
        numeric_value = safe_float(value, 0.0)
        if definition is None:
            if "." not in parameter_name:
                return None
            # Mark the value dirty before transport. Even a failed notification
            # can have reached Guitarix, so the authoritative commit must force
            # a restore instead of trusting Houston's local duplicate cache.
            self._preview_dirty_parameters.add((target.instance_id, parameter_name))
            self._notify_set(parameter_name, self._amp_auxiliary_runtime_value(target, parameter_name, numeric_value))
            self._finish_runtime_control_generation(control_generation)
            return numeric_value

        bounded = coerce_parameter_value(
            numeric_value,
            safe_float(definition.get("min"), 0.0),
            safe_float(definition.get("max"), 1.0),
            definition.get("pot_type"),
            definition.get("step"),
        )
        gtx_name = str(definition.get("gtx_name") or "").strip()
        if gtx_name and not (target.type != "amp" and self._amp_owns_module(self._extract_gtx_prefix(target))):
            runtime_value = bounded
            if (
                target.type == "amp"
                and gtx_name == f"{NAM_PLUGIN_PREFIX}.mix"
                and not bool(self._runtime_amp_config(target)["nam"].get("dualMode", False))
            ):
                runtime_value = 0.0
            elif (
                target.type != "amp"
                and gtx_name == f"{VIRTUAL_LOOP_OUTPUT_GAIN_PREFIX}.gain"
            ):
                runtime_value = clamp(
                    VIRTUAL_LOOP_OUTPUT_GAIN_DB + self._visible_gain_pedal_db(
                        override_instance_id=target.instance_id,
                        override_db=bounded,
                    ) + self._curated_amp_level_db(),
                    VIRTUAL_LOOP_OUTPUT_GAIN_MIN_DB,
                    VIRTUAL_LOOP_OUTPUT_GAIN_MAX_DB,
                )
            payload_value: Any = int(runtime_value) if is_toggle_pot_type(definition.get("pot_type")) else runtime_value
            targets = self._amp_parameter_targets(target, gtx_name) if target.type == "amp" else (gtx_name,)
            # Set the dirty fence before the first alias is written. A later
            # alias may fail after an earlier one was already applied.
            self._preview_dirty_parameters.add((target.instance_id, str(definition.get("key"))))
            for runtime_name in targets:
                self._notify_set(runtime_name, self._amp_auxiliary_runtime_value(target, runtime_name, payload_value))
        self._finish_runtime_control_generation(control_generation)
        return bounded

    def set_enabled(self, instance_id: str, enabled: bool) -> Optional[bool]:
        '''Toggles one runtime pedal instance on or off'''
        control_generation = self._prepare_runtime_control_generation()
        target = None
        for pedal in self.pedals:
            if pedal.instance_id == instance_id or pedal.id == instance_id:
                target = pedal
                break
        if target is None:
            self._finish_runtime_control_generation(control_generation)
            return None

        if "_runtime_song_amp_enabled" in target.extra and target.type == "amp":
            target.extra["_runtime_song_amp_enabled"] = bool(enabled)
            self._finish_runtime_control_generation(control_generation)
            return bool(enabled)
        previous_enabled = bool(target.enabled)
        next_enabled = bool(enabled)
        if next_enabled and not previous_enabled:
            candidate = deepcopy(target)
            candidate.enabled = True
            self._validate_amp_model_conflicts([candidate if p is target else p for p in self.pedals])
        if next_enabled == previous_enabled:
            self._finish_runtime_control_generation(control_generation)
            return next_enabled
        amp_changes_pedal_budget = (target.type == "amp" and nam_profile.MODE == "legacy"
                                    and any(self._standalone_nam_prefix(p) == "nam" for p in self.pedals))
        if self._runtime_enabled and (amp_changes_pedal_budget or self._extract_gtx_prefix(target) in {"nam", "snam", "inline_ir"} and target.type != "amp"):
            desired = deepcopy(self.pedals)
            for pedal in desired:
                if pedal.instance_id == target.instance_id:
                    pedal.enabled = next_enabled
                    pedal.metadata["enabled"] = next_enabled
                elif next_enabled and target.type != "amp" and self._extract_gtx_prefix(pedal) == self._extract_gtx_prefix(target):
                    pedal.enabled = False
                    pedal.metadata["enabled"] = False
            self.sync(desired)
            return next_enabled
        previous_metadata_enabled = target.metadata.get("enabled")
        prefix = self._extract_gtx_prefix(target) if target.type != "amp" else ""
        siblings = [
            pedal for pedal in self.pedals
            if pedal is not target and prefix and self._extract_gtx_prefix(pedal) == prefix
        ]
        previous_sibling_states = [
            (pedal, pedal.enabled, pedal.metadata.get("enabled")) for pedal in siblings
        ]
        target.enabled = next_enabled
        target.metadata["enabled"] = next_enabled
        if next_enabled:
            for sibling in siblings:
                sibling.enabled = False
                sibling.metadata["enabled"] = False
        try:
            if self._runtime_enabled:
                target_index = next(
                    (index for index, pedal in enumerate(self.pedals) if pedal.instance_id == target.instance_id),
                    0,
                )
                if target.enabled:
                    self._activate_pedal(target, target_index)
                    self._apply_pedal_parameters(target)
                else:
                    replacement = next((sibling for sibling in siblings if sibling.enabled), None)
                    if replacement is None:
                        self._deactivate_pedal(target)
                    else:
                        replacement_index = self.pedals.index(replacement)
                        self._activate_pedal(replacement, replacement_index)
                        self._apply_pedal_parameters(replacement)
                if target.type == "amp" or self._extract_gtx_prefix(target) == VIRTUAL_LOOP_OUTPUT_GAIN_PREFIX:
                    self._apply_virtual_loop_output_gain(force=True)
        except Exception:
            target.enabled = previous_enabled
            if previous_metadata_enabled is None:
                target.metadata.pop("enabled", None)
            else:
                target.metadata["enabled"] = previous_metadata_enabled
            for sibling, sibling_enabled, sibling_metadata_enabled in previous_sibling_states:
                sibling.enabled = sibling_enabled
                if sibling_metadata_enabled is None:
                    sibling.metadata.pop("enabled", None)
                else:
                    sibling.metadata["enabled"] = sibling_metadata_enabled
            self._remember_uncertain_runtime(self.pedals)
            raise
        self._finish_runtime_control_generation(control_generation)
        return bool(target.enabled)

    def set_nam_file(self, instance_id: str, path: str) -> Optional[str]:
        '''Set the persisted model and live selector for one NAM/SNAM pedal.'''
        control_generation = self._prepare_runtime_control_generation()
        target = next(
            (
                pedal
                for pedal in self.pedals
                if pedal.instance_id == instance_id or pedal.id == instance_id
            ),
            None,
        )
        if target is None or not self._standalone_nam_prefix(target):
            self._finish_runtime_control_generation(control_generation)
            return None

        requested_path = str(path or "").strip()
        if requested_path:
            resolved_path = self._resolve_stage_file(requested_path, NAM_MODEL_EXTENSIONS)
            if not resolved_path:
                self._finish_runtime_control_generation(control_generation)
                raise ValueError(f"Invalid NAM model path: {requested_path}")
        else:
            resolved_path = ""

        if self._runtime_enabled:
            desired = deepcopy(self.pedals)
            desired[self.pedals.index(target)].metadata["nam_path"] = resolved_path
            self.sync(desired)
            return resolved_path
        target.metadata["nam_path"] = resolved_path
        self._finish_runtime_control_generation(control_generation)
        return resolved_path

    def set_amp_stage(
        self,
        instance_id: str,
        stage: str,
        values: Dict[str, Any],
    ) -> Optional[Dict[str, Dict[str, Any]]]:
        '''Update split amp-stage metadata for one amp and apply it immediately.'''
        stage_name = str(stage or "").strip().lower()
        if stage_name not in {"head", "nam", "ir"}:
            return None
        if not isinstance(values, dict):
            values = {}
        control_generation = self._prepare_runtime_control_generation()
        self._amp_stage_notice = ""
        self._amp_stage_culled_nam_path = ""

        target = None
        for pedal in self.pedals:
            if pedal.type != "amp":
                continue
            if bool(pedal.extra.get(RUNTIME_RESIDENT_ONLY_KEY, False)):
                continue
            if pedal.instance_id == instance_id or pedal.id == instance_id or not instance_id:
                target = pedal
                break
        if target is None:
            self._finish_runtime_control_generation(control_generation)
            return None

        previous_config = self._amp_stage_config(target)
        config = deepcopy(previous_config)
        stage_config = dict(config.get(stage_name, {}))
        if stage_name == "head" and "modelId" in values and values["modelId"] != stage_config.get("modelId"):
            stage_config.pop("controls", None)
        elif stage_name == "head" and isinstance(values.get("controls"), dict):
            values = {**values, "controls": {**stage_config.get("controls", {}), **values["controls"]}}
        if stage_name == "ir":
            # A cabinet model and a file IR are mutually exclusive selections.
            if values.get("modelId"):
                stage_config.update(cabFile="", micFile="")
                if values.get("modelId") != stage_config.get("modelId"):
                    stage_config["controls"] = {
                        definition["key"]: definition["default"]
                        for definition in cab_models.definitions()
                    }
            elif "cabFile" in values or "micFile" in values:
                stage_config["modelId"] = ""
                path = values.get("cabFile", values.get("micFile")) or ""
                if path != stage_config.get("cabFile", "") and "artworkId" not in values:
                    stage_config["artworkId"] = "ir"
        stage_config.update(deepcopy(values))
        has_head = bool(previous_config["head"].get("modelId") or previous_config["head"]["tubeIndex"] != NOAMP_TUBE_INDEX)
        has_nam = bool(previous_config["nam"].get("fileA") or previous_config["nam"].get("fileB"))
        if not has_head and stage_name == "head" and values.get("modelId"):
            config["nam"] = {"enabled": False, "dualMode": False, "fileA": "", "fileB": ""}
        if not has_nam and stage_name == "nam" and (values.get("fileA") or values.get("fileB")):
            config["head"] = {"enabled": False, "tubeIndex": NOAMP_TUBE_INDEX}
        config[stage_name] = normalise_amp_stage_config({**config, stage_name: stage_config}).get(stage_name, stage_config)
        next_config = normalise_amp_stage_config(config, self._extract_nam_path(target))
        if (self._runtime_enabled and nam_profile.MODE == "legacy" and previous_config["nam"] != next_config["nam"]
                and any(self._standalone_nam_prefix(p) == "nam" for p in self.pedals)):
            desired = deepcopy(self.pedals)
            desired[self.pedals.index(target)].metadata[AMP_STAGE_CONFIG_KEY] = next_config
            self.sync(desired)
            return deepcopy(next_config)
        previous_pedal = deepcopy(target)
        previous_metadata = deepcopy(target.metadata.get(AMP_STAGE_CONFIG_KEY))
        target.metadata[AMP_STAGE_CONFIG_KEY] = next_config
        target._profile_nam = nam_profile.amp_selection(next_config["nam"])

        try:
            self._configure_amp_model_parameters(target, prefer_parameters=False)
            self._validate_amp_model_conflicts(self.pedals)

            if self._runtime_enabled and target.enabled and previous_config != next_config:
                self._apply_amp_stage_delta(previous_pedal, target)
        except Exception:
            target.parameters = previous_pedal.parameters
            target.parameter_defs = previous_pedal.parameter_defs
            target.metadata = previous_pedal.metadata
            target._profile_nam = getattr(previous_pedal, "_profile_nam", None)
            if previous_metadata is None:
                target.metadata.pop(AMP_STAGE_CONFIG_KEY, None)
            else:
                target.metadata[AMP_STAGE_CONFIG_KEY] = previous_metadata
            self._remember_uncertain_runtime(self.pedals)
            raise
        self._finish_runtime_control_generation(control_generation)
        return deepcopy(target.metadata[AMP_STAGE_CONFIG_KEY])

    def get_amp_stage_state(self, instance_id: str = "") -> Optional[Dict[str, Dict[str, Any]]]:
        '''Return cached split amp-stage metadata without runtime reads or mutation.'''
        for pedal in self.pedals:
            if pedal.type != "amp":
                continue
            if bool(pedal.extra.get(RUNTIME_RESIDENT_ONLY_KEY, False)):
                continue
            if pedal.instance_id == instance_id or pedal.id == instance_id or not instance_id:
                return deepcopy(self._amp_stage_config(pedal))
        return None

    def cached_nam_models_metadata(self) -> List[Dict[str, Any]]:
        '''Return cached NAM identities for every standalone and amp-stage slot.'''
        models: List[Dict[str, Any]] = []

        def cached_path_metadata(raw_path: Any, slimmable_size: float) -> Dict[str, Any]:
            path = str(raw_path or "").strip()
            try:
                cache_key = str(Path(path).expanduser().resolve())
            except (OSError, RuntimeError, ValueError):
                cache_key = path
            cached = self._nam_metadata_cache.get(cache_key)
            if cached is None:
                return {
                    "path": cache_key,
                    "available": False,
                    "reason": "metadata-not-cached",
                    "slimmableSize": float(slimmable_size),
                }
            return {
                **_nam_metadata_for_slimmable_size(cached, slimmable_size),
                "path": cache_key,
            }

        for pedal in self.pedals:
            standalone_prefix = self._standalone_nam_prefix(pedal)
            if standalone_prefix:
                raw_path = str(
                    pedal.metadata.get("nam_path") or pedal.extra.get("nam_path") or ""
                ).strip()
                if raw_path:
                    enabled = bool(pedal.enabled and not getattr(pedal, "_profile_bypass", ""))
                    models.append(
                        {
                            **cached_path_metadata(raw_path, STANDALONE_NAM_SLIMMABLE_SIZE),
                            "pluginId": standalone_prefix,
                            "modelRole": "pedal",
                            "instanceId": pedal.instance_id or pedal.id,
                            "enabled": enabled,
                            "pedalEnabled": bool(pedal.enabled),
                            "effectiveEnabled": enabled,
                        }
                    )
                continue

            if pedal.type != "amp":
                continue

            nam = normalise_amp_stage_config(
                pedal.metadata.get(AMP_STAGE_CONFIG_KEY),
                self._extract_nam_path(pedal),
            ).get("nam", {})
            if nam_profile.MODE == "lite":
                nam = getattr(pedal, "_profile_nam", None) or nam_profile.amp_selection(nam)
            elif nam_profile.MODE == "single":
                nam = nam_profile.amp_selection(nam)
            stage_enabled = bool(nam.get("enabled", True))
            pedal_enabled = bool(pedal.enabled)
            dual_mode = bool(nam.get("dualMode", False))
            for file_key, plugin_id in (("fileA", "mnam.a"), ("fileB", "mnam.b")):
                raw_path = str(nam.get(file_key) or "").strip()
                if not raw_path:
                    continue
                slot_enabled = file_key == "fileA" or dual_mode
                models.append(
                    {
                        **cached_path_metadata(raw_path, DEFAULT_NAM_SLIMMABLE_SIZE),
                        "pluginId": plugin_id,
                        "modelRole": "amp",
                        "instanceId": pedal.instance_id or pedal.id,
                        "enabled": stage_enabled and slot_enabled,
                        "pedalEnabled": pedal_enabled,
                        "effectiveEnabled": pedal_enabled and stage_enabled and slot_enabled,
                        "dualMode": dual_mode,
                    }
                )
        return models

    def cached_nam_model_metadata(self, instance_id: str = "") -> Optional[Dict[str, Any]]:
        '''Return legacy amp-slot-A metadata captured during structural loading.'''
        for metadata in self.cached_nam_models_metadata():
            if metadata.get("pluginId") != "mnam.a":
                continue
            if instance_id and metadata.get("instanceId") != instance_id:
                continue
            return deepcopy(metadata)
        return None

    def invalidate_missing_nam_assets(self) -> List[str]:
        '''Drop cached NAM metadata and disable stages whose files were deleted.'''
        missing: List[str] = []
        for cache_key in list(self._nam_metadata_cache):
            if not Path(cache_key).is_file():
                self._nam_metadata_cache.pop(cache_key, None)

        for pedal in self.pedals:
            if pedal.type != "amp":
                continue
            raw_config = normalise_amp_stage_config(
                pedal.metadata.get(AMP_STAGE_CONFIG_KEY),
                self._extract_nam_path(pedal),
            )
            nam = dict(raw_config.get("nam", {}))
            culled: List[str] = []
            culled_keys: List[str] = []
            active_culled = False
            for file_key in ("fileA", "fileB"):
                raw_path = str(nam.get(file_key) or "").strip()
                if raw_path and not self._resolve_stage_file(raw_path, NAM_MODEL_EXTENSIONS):
                    culled.append(raw_path)
                    culled_keys.append(file_key)
                    active_culled = active_culled or file_key == "fileA" or bool(nam.get("dualMode", False))
                    nam[file_key] = ""
                    try:
                        self._nam_metadata_cache.pop(str(Path(raw_path).expanduser().resolve()), None)
                    except (OSError, RuntimeError, ValueError):
                        self._nam_metadata_cache.pop(raw_path, None)
            if not culled:
                continue
            missing.extend(culled)
            if active_culled:
                nam["enabled"] = False
            raw_config["nam"] = nam
            pedal.metadata[AMP_STAGE_CONFIG_KEY] = raw_config
            if self._runtime_enabled and pedal.enabled:
                for file_key in culled_keys:
                    self._notify_nam_stage_file(file_key, "")
                if active_culled:
                    self._notify_set(f"{NAM_PLUGIN_PREFIX}.mix", 0.0)
                    self._notify_set(f"{NAM_PLUGIN_PREFIX}.on_off", 0)
            if not bool(pedal.extra.get(RUNTIME_RESIDENT_ONLY_KEY, False)):
                self._set_amp_stage_notice(
                    (
                        "A NAM model used by the current preset was deleted, so the NAM stage was disabled."
                        if active_culled
                        else "The inactive NAM B model used by the current preset was deleted and cleared."
                    ),
                    culled_nam_path=culled[0],
                )
        return missing

    def refresh_amp_stage_state(self, instance_id: str = "") -> Optional[Dict[str, Dict[str, Any]]]:
        '''Refresh split amp-stage enabled flags from the live Guitarix runtime.'''
        target = None
        for pedal in self.pedals:
            if pedal.type != "amp":
                continue
            if bool(pedal.extra.get(RUNTIME_RESIDENT_ONLY_KEY, False)):
                continue
            if pedal.instance_id == instance_id or pedal.id == instance_id or not instance_id:
                target = pedal
                break
        if target is None:
            return None

        config = self._amp_stage_config(target)
        if self._runtime_enabled and target.enabled:
            nam = dict(config.get("nam", {}))
            ir = dict(config.get("ir", {}))
            nam_fallback = 1.0 if bool(nam.get("enabled", True)) else 0.0
            ir_fallback = 1.0 if bool(ir.get("enabled", False)) else 0.0
            if nam_profile.MODE != "lite" or self._amp_nam_runtime_enabled(self._runtime_amp_config(target)["nam"]):
                nam["enabled"] = self._runtime_query_parameter(f"{NAM_PLUGIN_PREFIX}.on_off", nam_fallback) >= 0.5
            ir["enabled"] = self._runtime_query_parameter("cab.on_off" if ir.get("modelId") else "jconv_mono.on_off", ir_fallback) >= 0.5
            config["nam"] = nam
            config["ir"] = ir

        target.metadata[AMP_STAGE_CONFIG_KEY] = normalise_amp_stage_config(config, self._extract_nam_path(target))
        return deepcopy(target.metadata[AMP_STAGE_CONFIG_KEY])

    def set_amp_head_parameters(
        self,
        values: Dict[str, Any],
        *,
        externally_muted: bool = False,
    ) -> Dict[str, float]:
        '''Set mixer-owned Guitarix amp-head parameters outside the visible amp slot.'''
        if not isinstance(values, dict):
            return {}

        control_generation = self._prepare_runtime_control_generation()
        applied: Dict[str, float] = {}
        controller = self._ensure_amp_controller("")
        scene_transaction_started = False
        try:
            if externally_muted and self._runtime_enabled:
                self._begin_scene_parameter_transaction(externally_muted=True)
                scene_transaction_started = True
            for raw_name, raw_value in values.items():
                parameter_name = str(raw_name or "").strip()
                if not parameter_name:
                    continue
                numeric_value = safe_float(raw_value, 0.0)
                if (
                    parameter_name not in self._preview_dirty_amp_head
                    and self._amp_head_overrides.get(parameter_name) == numeric_value
                ):
                    applied[parameter_name] = numeric_value
                    continue
                self._set_amp_head_parameter(
                    parameter_name,
                    numeric_value,
                    controller=controller,
                    force_transport=parameter_name in self._preview_dirty_amp_head,
                )
                self._amp_head_overrides[parameter_name] = numeric_value
                self._preview_dirty_amp_head.discard(parameter_name)
                applied[parameter_name] = numeric_value
            if scene_transaction_started:
                self._finish_scene_parameter_transaction()
                scene_transaction_started = False
        except Exception:
            if scene_transaction_started:
                self._abort_scene_parameter_transaction()
            raise
        self._finish_runtime_control_generation(control_generation)
        return applied

    def _invalidate_prepared_mnam_selectors(self) -> None:
        '''Discard selector indexes which are no longer proven for this lane.'''
        self._prepared_mnam_generation = ""
        self._prepared_mnam_socket_generation = None
        self._prepared_mnam_rapid_switch_ready = False
        self._prepared_mnam_targets = {key: set() for key in NAM_FILE_SELECTOR_PARAMETERS}
        self._prepared_mnam_selector_indexes.clear()

    def _prepared_mnam_cache_is_current(self) -> bool:
        '''Return whether prewarm and selector evidence belongs to this socket.'''
        if not self._prepared_mnam_rapid_switch_ready:
            return False
        current_generation = getattr(self._sock, "connection_generation", None)
        if (
            current_generation is None
            or self._prepared_mnam_socket_generation is None
            or current_generation != self._prepared_mnam_socket_generation
        ):
            self._invalidate_prepared_mnam_selectors()
            return False
        return True

    def _configure_prepared_mnam_selectors(
        self,
        generation: str,
        descriptors: List[Dict[str, Any]],
        result: Dict[str, Any],
    ) -> None:
        '''Remember the slot-affine song set acknowledged by Guitarix.'''
        self._invalidate_prepared_mnam_selectors()
        socket_generation = getattr(self._sock, "connection_generation", None)
        if (
            socket_generation is None
            or not bool(result.get("supported"))
            or not bool(result.get("rapidSwitchReady"))
        ):
            return

        targets: Dict[str, set[str]] = {key: set() for key in NAM_FILE_SELECTOR_PARAMETERS}
        for descriptor in descriptors:
            slot = str(descriptor.get("slot") or "").strip().upper()
            file_key = {"A": "fileA", "B": "fileB", "NAM": "nam", "SNAM": "snam"}.get(slot)
            if file_key is None:
                continue
            raw_path = str(descriptor.get("path") or "").strip()
            if not raw_path:
                continue
            try:
                source = Path(raw_path).expanduser()
                source = (
                    source.resolve()
                    if source.is_absolute()
                    else (WORKSPACE_ROOT / source).resolve()
                )
            except (OSError, RuntimeError, ValueError):
                continue
            if (
                source.suffix.lower() in NAM_MODEL_EXTENSIONS
                and not _is_asset_metadata_path(source)
            ):
                # Guitarix's rapidSwitchReady acknowledgement is the proof of
                # residency. Keep the target in the denominator even if the
                # file disappears immediately afterwards; that must report an
                # incomplete selector fast path, never a vacuous success.
                targets[file_key].add(str(source))

        self._prepared_mnam_generation = str(generation or "").strip()
        self._prepared_mnam_socket_generation = socket_generation
        self._prepared_mnam_rapid_switch_ready = True
        self._prepared_mnam_targets = targets

    def _cache_prepared_mnam_file_list(
        self,
        file_key: str,
        source_parent: Path,
        entries: Optional[List[str]],
    ) -> int:
        '''Cache exact one-based indexes from Guitarix's live selector table.'''
        if not entries or not self._prepared_mnam_cache_is_current():
            return 0
        targets = self._prepared_mnam_targets.get(file_key, set())
        try:
            resolved_parent = source_parent.expanduser().resolve()
        except (OSError, RuntimeError, ValueError):
            return 0

        # Refreshing a directory invalidates older evidence for that same
        # directory before the newly observed table is installed.
        for key in tuple(self._prepared_mnam_selector_indexes):
            cached_file_key, cached_path = key
            if cached_file_key != file_key:
                continue
            try:
                source = Path(cached_path)
                if self._nam_selector_sources.get(source, source).parent == resolved_parent:
                    del self._prepared_mnam_selector_indexes[key]
            except (OSError, RuntimeError, ValueError):
                del self._prepared_mnam_selector_indexes[key]

        cached = 0
        for target in targets:
            source = Path(target)
            source = self._nam_selector_sources.get(source, source)
            if source.parent != resolved_parent:
                continue
            list_index = self._nam_runtime_file_list_index(source, entries)
            if list_index > 0:
                self._prepared_mnam_selector_indexes[(file_key, target)] = list_index
                cached += 1
        return cached

    def prime_prepared_mnam_selectors(self, *, allow_directory_changes: bool = True) -> Dict[str, Any]:
        '''Read selector tables after song materialisation, off the switch path.'''
        target_count = sum(len(paths) for paths in self._prepared_mnam_targets.values())
        if not self._prepared_mnam_cache_is_current():
            return {
                "generation": self._prepared_mnam_generation,
                "rapidSwitchReady": False,
                "selectorCount": 0,
                "selectorTargetCount": target_count,
                "selectorFastPathReady": target_count == 0,
            }

        started_generation = self._prepare_runtime_control_generation()
        for file_key in NAM_FILE_SELECTOR_PARAMETERS:
            if not self._prepared_mnam_targets.get(file_key):
                continue
            slot_parameters = NAM_FILE_SELECTOR_PARAMETERS[file_key]
            runtime_load_path = self._runtime_query_value(
                slot_parameters["loadPath"],
                "",
            )
            if not isinstance(runtime_load_path, str) or not runtime_load_path.strip():
                continue
            try:
                source_parent = Path(runtime_load_path).expanduser().resolve()
            except (OSError, RuntimeError, ValueError):
                continue
            runtime_entries = self._runtime_nam_file_list(file_key)
            self._cache_prepared_mnam_file_list(
                file_key,
                source_parent,
                runtime_entries,
            )
            # Large libraries use immutable single-model directories. Verify
            # every prepared directory at song load, then restore the current
            # slot, so switches still use one acknowledged parameter batch.
            other_directories = {
                self._nam_selector_sources[Path(target)].parent
                for target in self._prepared_mnam_targets[file_key]
                if Path(target) in self._nam_selector_sources
            } - {source_parent}
            if other_directories and allow_directory_changes:
                original_index = self._runtime_query_value(slot_parameters["fileList"], 0)
                try:
                    self._notify_set(slot_parameters["fileList"], 0)
                    for directory in sorted(other_directories):
                        self._notify_set(slot_parameters["loadPath"], str(directory))
                        self._cache_prepared_mnam_file_list(
                            file_key, directory, self._runtime_nam_file_list(file_key),
                        )
                finally:
                    self._notify_set(slot_parameters["loadPath"], runtime_load_path)
                    self._notify_set(slot_parameters["fileList"], original_index)
                    self._runtime_query_value(slot_parameters["loadedFile"], None)
        self._finish_runtime_control_generation(started_generation)
        ready = self._prepared_mnam_cache_is_current()
        selector_count = (
            len(self._prepared_mnam_selector_indexes) if ready else 0
        )
        return {
            "generation": self._prepared_mnam_generation,
            "rapidSwitchReady": ready,
            "selectorCount": selector_count,
            "selectorTargetCount": target_count,
            "selectorFastPathReady": ready and selector_count == target_count,
        }

    def _prepared_mnam_selector_index(self, file_key: str, source: Path) -> int:
        '''Return a verified song-scoped selector during an acknowledged scene.'''
        if (
            self._scene_parameter_pairs is None
            or not self._prepared_mnam_cache_is_current()
        ):
            return 0
        try:
            resolved = str(source.expanduser().resolve())
        except (OSError, RuntimeError, ValueError):
            return 0
        if resolved not in self._prepared_mnam_targets.get(file_key, set()):
            return 0
        return int(
            self._prepared_mnam_selector_indexes.get((file_key, resolved), 0)
        )

    def prepare_mnam_models(
        self,
        generation: str,
        descriptors: List[Dict[str, Any]],
    ) -> Dict[str, Any]:
        '''Prewarm this lane's amp and standalone NAM working set at song load.'''
        self._invalidate_prepared_mnam_selectors()
        control_generation = self._prepare_runtime_control_generation()
        runtime_descriptors = deepcopy(descriptors)
        for descriptor in runtime_descriptors:
            resolved = self._resolve_stage_file(descriptor.get("path"), NAM_MODEL_EXTENSIONS)
            if resolved and self._is_nam_selector_source(Path(resolved)):
                descriptor["path"] = str(self._nam_selector_source(Path(resolved)))
        # Guitarix keys its resident model cache by the exact runtime path.
        # Prewarm the same alias used by selection, retaining canonical paths
        # in Houston's saved presets and prepared-target bookkeeping.
        result = prepare_mnam_models(self._sock, generation, runtime_descriptors)
        self._finish_runtime_control_generation(control_generation)
        self._configure_prepared_mnam_selectors(generation, descriptors, result)
        return {
            **result,
            "preparedSelectorCount": 0,
            "preparedSelectorTargetCount": sum(
                len(paths) for paths in self._prepared_mnam_targets.values()
            ),
            "selectorFastPathReady": not any(
                self._prepared_mnam_targets.values()
            ),
        }

    def prepare_ir_configs(self, generation: str, paths: List[str], *, inline: bool = False) -> Dict[str, Any]:
        control_generation = self._prepare_runtime_control_generation()
        configs = [self._build_jconv_payload(path) for path in paths]
        result = prepare_ir_configs(self._sock, generation, configs, inline=inline)
        self._finish_runtime_control_generation(control_generation)
        return result

    def preview_amp_head_parameters(self, values: Dict[str, Any]) -> Dict[str, float]:
        '''Send mixer amp-head previews without mutating authoritative overrides.'''
        if not isinstance(values, dict):
            return {}

        control_generation = self._prepare_runtime_control_generation()
        applied: Dict[str, float] = {}
        for raw_name, raw_value in values.items():
            parameter_name = str(raw_name or "").strip()
            if not parameter_name:
                continue
            numeric_value = safe_float(raw_value, 0.0)
            # Do not use Pot/controller caches for transient previews: their
            # duplicate suppression represents authoritative engine state.
            # Fence restoration before the first alias write in case transport
            # fails after partially applying the preview.
            self._preview_dirty_amp_head.add(parameter_name)
            for runtime_name in self._runtime_parameter_targets(parameter_name):
                self._notify_set(runtime_name, numeric_value)
            applied[parameter_name] = numeric_value
        self._finish_runtime_control_generation(control_generation)
        return applied

    def get_amp_head_parameters(self, parameter_names: Iterable[str]) -> Dict[str, float]:
        '''Read live Guitarix amp-head parameters with mixer override fallbacks.'''
        values: Dict[str, float] = {}
        for raw_name in parameter_names:
            parameter_name = str(raw_name or "").strip()
            if not parameter_name:
                continue
            fallback = self._amp_head_overrides.get(parameter_name, 0.0)
            values[parameter_name] = self._runtime_query_parameter(parameter_name, fallback)
        return values

    def cached_amp_head_parameters(self, parameter_names: Iterable[str]) -> Dict[str, float]:
        '''Return authoritative mixer overrides without synchronous Guitarix reads.'''
        values: Dict[str, float] = {}
        for raw_name in parameter_names:
            parameter_name = str(raw_name or "").strip()
            if parameter_name:
                values[parameter_name] = safe_float(self._amp_head_overrides.get(parameter_name), 0.0)
        return values

    def _runtime_query_parameter(self, gtx_name: str, fallback: float) -> float:
        '''Reads one live Guitarix value with a safe fallback'''
        safe_fallback = safe_float(fallback, 0.0)
        value = self._runtime_query_value(gtx_name, safe_fallback)
        if isinstance(value, (int, float)):
            parsed = float(value)
            if parsed == parsed:
                return parsed
        return safe_fallback

    def _runtime_query_value(self, gtx_name: str, fallback: Any = None) -> Any:
        '''Reads one live Guitarix value with a safe fallback.'''
        name = str(gtx_name or "").strip()
        if not name:
            return fallback
        if not self._runtime_enabled:
            return fallback
        if self._sock is None:
            return fallback

        # NAM selector discovery/verification is an ordering barrier: writes
        # queued before the read must be acknowledged by Guitarix first.
        self._flush_scene_parameter_transaction()
        try:
            if hasattr(self._sock, "request"):
                response = self._sock.request("get", [name])
            elif hasattr(self._sock, "call") and hasattr(self._sock, "receive"):
                self._sock.call("get", [name])
                response = self._sock.receive()
            else:
                return fallback
            if response is None or not hasattr(response, "result"):
                return fallback
            result = response.result
            if not isinstance(result, dict):
                return fallback
            if name in result:
                return result.get(name)
        except Exception:
            return fallback
        return fallback

    def _resolve_default_parameter_value(
        self,
        gtx_name: str,
        minimum: float,
        maximum: float,
        pot_type: str = "",
        step: Any = None,
    ) -> float:
        '''Resolve a declared metadata default without touching the runtime.'''
        del gtx_name  # Kept in the signature for legacy callers.
        fallback = default_parameter_value(minimum, maximum, pot_type, step)
        return coerce_parameter_value(fallback, minimum, maximum, pot_type, step)

    def _build_default_parameter_map(self, parameter_defs: List[Dict[str, Any]]) -> Dict[str, float]:
        '''Create a deterministic default parameter payload from metadata.'''
        defaults: Dict[str, float] = {}
        for definition in parameter_defs:
            key = str(definition.get("key") or "").strip()
            if not key:
                continue
            minimum = safe_float(definition.get("min"), 0.0)
            maximum = safe_float(definition.get("max"), 1.0)
            gtx_name = str(definition.get("gtx_name") or "").strip()
            explicit_default = definition.get("default_value")
            defaults[key] = coerce_parameter_value(
                explicit_default
                if isinstance(explicit_default, (int, float))
                else self._resolve_default_parameter_value(
                    gtx_name,
                    minimum,
                    maximum,
                    str(definition.get("pot_type") or ""),
                    definition.get("step"),
                ),
                minimum,
                maximum,
                str(definition.get("pot_type") or ""),
                definition.get("step"),
            )
        return defaults

    def _load_named_pot_defs(self, json_name: str, pedal_name: str, key_prefix: str = "") -> List[Dict[str, Any]]:
        '''Load and normalise one named plugin's pot metadata from the Guitarix JSON store.'''
        data_path = (PEDAL_DATA_DIR / json_name).resolve()
        if not data_path.exists():
            return []
        with open(data_path, "r", encoding="utf-8") as stream:
            payload = load(stream)

        entries: List[Dict[str, Any]]
        if isinstance(payload, list):
            entries = [entry for entry in payload if isinstance(entry, dict)]
        elif isinstance(payload, dict):
            entries = [payload]
        else:
            entries = []

        target_name = str(pedal_name or "").strip().lower()
        raw_entry = next(
            (
                entry
                for entry in entries
                if str(entry.get("name") or "").strip().lower() == target_name
            ),
            {},
        )
        pot_defs = self._from_pot_list(raw_entry.get("pots", []))
        if not key_prefix:
            return normalise_parameter_definitions(pot_defs)

        prefixed_defs: List[Dict[str, Any]] = []
        for index, definition in enumerate(pot_defs):
            label = str(definition.get("display_name") or definition.get("label") or f"Param {index + 1}")
            prefixed_defs.append(
                {
                    **definition,
                    "key": f"{key_prefix}_{parameter_key(label, f'param_{index + 1}')}",
                }
            )
        return normalise_parameter_definitions(prefixed_defs)

    def _load_amp_parameter_defs(self) -> List[Dict[str, Any]]:
        '''Loads amp knob metadata from Amp.json'''
        if self._amp_parameter_defs is not None:
            return deepcopy(self._amp_parameter_defs)
        if not AMP_DATA_PATH.exists():
            self._amp_parameter_defs = []
            return []

        with open(AMP_DATA_PATH, "r", encoding="utf-8") as stream:
            payload = load(stream)
        if isinstance(payload, list):
            amp_payload = next(
                (
                    item
                    for item in payload
                    if isinstance(item, dict) and str(item.get("name", "")).strip().lower() == "amp"
                ),
                payload[0] if payload and isinstance(payload[0], dict) else {},
            )
        elif isinstance(payload, dict):
            amp_payload = payload
        else:
            amp_payload = {}

        parameter_defs = normalise_parameter_definitions(self._from_pot_list(amp_payload.get("pots", [])))
        self._amp_parameter_defs = parameter_defs
        return deepcopy(parameter_defs)

    def _load_virtual_amp_parameter_defs(self) -> List[Dict[str, Any]]:
        '''Load the combined Head, MNAM, and Mono J-Conv amp-stage controls.'''
        return [
            *self._load_amp_parameter_defs(),
            *self._load_named_pot_defs("Neural.json", "Multi NAM", "mnam"),
            *self._load_named_pot_defs("Reverb.json", "Mono J-Conv", "ir"),
        ]

    @staticmethod
    def _amp_color_for_brand(brand: str, instrument: str) -> str:
        '''Resolves UI gradient for known amp brands TODO - Replace with .png heads'''
        normalised_brand = str(brand or "").strip().lower()
        normalised_instrument = str(instrument or "").strip().lower()
        if normalised_instrument == "bass" or "ampeg" in normalised_brand:
            return AMP_BRAND_COLORS["ampeg"]
        if "marshall" in normalised_brand:
            return AMP_BRAND_COLORS["marshall"]
        if "orange" in normalised_brand:
            return AMP_BRAND_COLORS["orange"]
        if "vox" in normalised_brand:
            return AMP_BRAND_COLORS["vox"]
        return DEFAULT_AMP_COLOR

    def _generic_amp_entry(
        self,
        *,
        used_ids: set[str],
        name: str = "Virtual Amp",
        nam_path: str = "",
        category_source: str = "data/NAM",
        metadata: Optional[Dict[str, Any]] = None,
    ) -> Optional[Dict[str, Any]]:
        '''Build one amp picker entry for the split virtual-amp workflow.'''
        parameter_defs = self._load_virtual_amp_parameter_defs()
        if not parameter_defs:
            return None

        display_name = str(name or "Virtual Amp").strip() or "Virtual Amp"
        pedal_id_base = f"amp-{_slug(display_name)}"
        pedal_id = pedal_id_base
        suffix = 2
        while pedal_id in used_ids:
            pedal_id = f"{pedal_id_base}-{suffix}"
            suffix += 1
        used_ids.add(pedal_id)

        image_path = resolve_amp_image_path(display_name, nam_path)
        ordered_parameter_defs = deepcopy(parameter_defs)
        default_parameters = self._build_default_parameter_map(ordered_parameter_defs)
        brand = ""
        if isinstance(metadata, dict):
            brand = str(metadata.get("brand") or "").strip()
        color = self._amp_color_for_brand(brand, "Guitar")
        knob_positions = amp_image_knob_positions(brand, image_path, len(ordered_parameter_defs))
        uses_standard_amp_image = is_standard_amp_image_path(image_path)
        stage_config = normalise_amp_stage_config({}, nam_path)
        entry_metadata: Dict[str, Any] = {
            "source_id": pedal_id,
            "color": color,
            "category_source": category_source,
            "model_name": display_name,
            "nam_path": str(nam_path or "").strip(),
            AMP_STAGE_CONFIG_KEY: stage_config,
        }
        if isinstance(metadata, dict):
            entry_metadata.update(deepcopy(metadata))
            entry_metadata[AMP_STAGE_CONFIG_KEY] = normalise_amp_stage_config(
                entry_metadata.get(AMP_STAGE_CONFIG_KEY),
                str(entry_metadata.get("nam_path") or nam_path or ""),
            )
        if image_path:
            entry_metadata["image_path"] = image_path
            entry_metadata["image_trim_color"] = amp_trim_color(brand, image_path)
        if knob_positions:
            entry_metadata["image_knob_positions"] = knob_positions
            entry_metadata["image_aspect_ratio"] = STANDARD_AMP_IMAGE_ASPECT_RATIO if uses_standard_amp_image else 1.5
            entry_metadata["image_knob_size"] = amp_image_knob_size(brand, image_path, 0.12)

        return {
            "id": pedal_id,
            "name": display_name,
            "type": "amp",
            "color": color,
            "shape": "rectangle",
            "is_virtual": True,
            "enabled": True,
            "parameters": dict(default_parameters),
            "parameter_defs": deepcopy(ordered_parameter_defs),
            "metadata": entry_metadata,
        }

    def _local_nam_files(self) -> List[Path]:
        '''Return amp/unassigned NAM models without exposing pedal captures as amps.'''
        if not LOCAL_NAM_DIR.exists():
            return []
        files: List[Path] = []
        for path in sorted(LOCAL_NAM_DIR.rglob("*")):
            if not path.is_file() or _is_asset_metadata_path(path) or path.suffix.lower() not in NAM_MODEL_EXTENSIONS:
                continue
            try:
                relative_parts = path.relative_to(LOCAL_NAM_DIR).parts
            except ValueError:
                relative_parts = ()
            if len(relative_parts) > 1 and relative_parts[0].lower() == "pedals":
                continue
            files.append(path)
        return files

    def _build_nam_amp_catalog(self, used_ids: set[str]) -> List[Dict[str, Any]]:
        '''Build amp picker entries from local NAM models plus one generic amp.'''
        amp_entries: List[Dict[str, Any]] = []

        default_entry = self._generic_amp_entry(used_ids=used_ids)
        if default_entry is not None:
            amp_entries.append(default_entry)

        for nam_path in self._local_nam_files():
            if not nam_path.is_file():
                continue

            relative: Optional[Path]
            try:
                relative = nam_path.relative_to(LOCAL_NAM_DIR)
                parts = relative.parts
            except Exception:
                relative = None
                parts = ()

            instrument = "Guitar"
            raw_brand = parts[-3] if len(parts) > 2 else nam_path.parent.name
            brand_tokens = [token for token in split(r"[^a-zA-Z0-9]+", raw_brand) if token]
            brand = brand_tokens[0] if brand_tokens else raw_brand
            family = parts[-2] if len(parts) > 1 else nam_path.parent.name
            model_name = nam_path.stem
            display_name = model_name
            if brand and brand.lower() not in model_name.lower():
                display_name = f"{brand} {model_name}"

            metadata = {
                "category_source": "data/NAM",
                "instrument": instrument,
                "brand": brand,
                "family": family,
                "model_name": model_name,
                "nam_path": str(nam_path.resolve()),
                "nam_relative_path": str(relative) if relative is not None else str(nam_path.name),
                AMP_STAGE_CONFIG_KEY: normalise_amp_stage_config(
                    {"nam": {"enabled": True, "fileA": str(nam_path.resolve()), "fileB": ""}},
                    str(nam_path.resolve()),
                ),
            }
            entry = self._generic_amp_entry(
                used_ids=used_ids,
                name=display_name,
                nam_path=str(nam_path.resolve()),
                category_source="data/NAM",
                metadata=metadata,
            )
            if entry is not None:
                amp_entries.append(entry)
        return amp_entries

    @staticmethod
    def _extract_nam_path(pedal: VirtualPedal) -> str:
        '''Returns the selected NAM path from pedal metadata when present'''
        metadata_path = pedal.metadata.get("nam_path")
        if isinstance(metadata_path, str) and metadata_path.strip():
            return metadata_path.strip()
        extra_path = pedal.extra.get("nam_path")
        if isinstance(extra_path, str) and extra_path.strip():
            return extra_path.strip()
        return ""

    @staticmethod
    def _amp_stage_config(pedal: VirtualPedal, *, copy_recipe: bool = True) -> Dict[str, Dict[str, Any]]:
        '''Resolve the split amp stage config for one pedal.'''
        legacy_nam_path = Pedalboard._extract_nam_path(pedal)
        config = normalise_amp_stage_config(pedal.metadata.get(AMP_STAGE_CONFIG_KEY), legacy_nam_path, copy_recipe=copy_recipe)
        nam = config.get("nam", {})
        ir = config.get("ir", {})
        nam["fileA"] = Pedalboard._resolve_stage_file(nam.get("fileA"), NAM_MODEL_EXTENSIONS)
        nam["fileB"] = Pedalboard._resolve_stage_file(nam.get("fileB"), NAM_MODEL_EXTENSIONS)
        ir["cabFile"] = Pedalboard._resolve_stage_file(ir.get("cabFile"), IR_FILE_EXTENSIONS)
        ir["micFile"] = ""
        if not ir["cabFile"] and not ir.get("modelId"):
            ir["enabled"] = False
        return config

    def _runtime_amp_config(self, pedal):
        config = self._amp_stage_config(pedal, copy_recipe=False)
        projected = getattr(pedal, "_profile_nam", None)
        if projected is None:
            projected = nam_profile.amp_selection(config["nam"])
        config["nam"] = {**config["nam"], **{key: projected[key] for key in ("fileA", "fileB", "dualMode")}}
        return config

    @staticmethod
    def _resolve_stage_file(path: Any, allowed_extensions: set[str]) -> str:
        '''Return an absolute existing asset path, or an empty string.'''
        raw_path = str(path or "").strip()
        if not raw_path:
            return ""
        memo = _SYNC_ASSET_MEMO.get()
        key = (raw_path, frozenset(allowed_extensions))
        if memo is not None and key in memo["paths"]:
            return memo["paths"][key]
        candidate = Path(raw_path).expanduser()
        if not candidate.is_absolute():
            candidate = (WORKSPACE_ROOT / candidate).resolve()
        else:
            candidate = candidate.resolve()
        resolved = ""
        if (not _is_asset_metadata_path(candidate)
                and candidate.suffix.lower() in allowed_extensions
                and candidate.is_file()):
            resolved = str(candidate)
        if memo is not None and len(memo["paths"]) < 256:
            memo["paths"][key] = resolved
            if resolved:
                memo["paths"][(resolved, key[1])] = resolved
                memo["canonical"][resolved] = candidate
        return resolved

    def _cache_nam_model_metadata(self, path: str) -> Dict[str, Any]:
        '''Inspect bounded NAM header data once, outside the audio callback.'''
        try:
            memo = _SYNC_ASSET_MEMO.get()
            resolved = str(path) if memo is not None and str(path) in memo["canonical"] else str(Path(path).expanduser().resolve())
        except (OSError, RuntimeError, ValueError):
            resolved = str(path or "")
        existing = self._nam_metadata_cache.get(resolved)
        if existing is not None:
            return deepcopy(existing)

        metadata: Dict[str, Any] = {
            "path": resolved,
            "available": False,
            "declaredSampleRate": None,
            "expectedSampleRate": None,
            "sampleRateSource": "unknown",
            "architecture": "unknown",
            "fileSizeBytes": None,
            "metadataScanTruncated": False,
            **_nam_compute_metadata(None),
        }
        try:
            source = Path(resolved)
            file_size = source.stat().st_size
            with source.open("rb") as stream:
                header = stream.read(NAM_METADATA_SCAN_BYTES)
                tail = b""
                if file_size > len(header):
                    stream.seek(max(len(header), file_size - NAM_METADATA_TAIL_BYTES))
                    tail = stream.read(NAM_METADATA_TAIL_BYTES)
            inspected = header + tail
            # Header and tail may overlap or leave an unseen middle; only a
            # header that contains the complete file is safe to JSON-decode.
            scan_truncated = file_size > len(header)
            sample_rate_match = NAM_SAMPLE_RATE_PATTERN.search(inspected)
            architecture_match = NAM_ARCHITECTURE_PATTERN.search(header)
            if sample_rate_match is not None:
                declared_rate = int(round(float(sample_rate_match.group(1))))
                if declared_rate > 0:
                    metadata["declaredSampleRate"] = declared_rate
                    metadata["expectedSampleRate"] = declared_rate
                    metadata["sampleRateSource"] = "model"
            elif not scan_truncated:
                # This mirrors Guitarix/NeuralAmpModelerCore only when the
                # bounded scan covered the complete document.
                metadata["expectedSampleRate"] = 48000
                metadata["sampleRateSource"] = "guitarix-default"
            if architecture_match is not None:
                metadata["architecture"] = architecture_match.group(1).decode(
                    "utf-8", errors="replace"
                )[:64]
            if not scan_truncated:
                try:
                    metadata.update(_nam_compute_metadata(loads(header.decode("utf-8"))))
                except (UnicodeDecodeError, ValueError, TypeError):
                    metadata["computeProfileSource"] = "model-config-unavailable"
            try:
                host_rate = int(environ.get("JACK_SAMPLE_RATE", "48000"))
            except (TypeError, ValueError):
                host_rate = 48000
            metadata.update(
                {
                    "available": True,
                    "fileSizeBytes": max(0, int(file_size)),
                    "metadataScanTruncated": scan_truncated,
                    "hostSampleRate": host_rate,
                    "resamplingRequired": (
                        int(metadata["expectedSampleRate"]) != host_rate
                        if isinstance(metadata["expectedSampleRate"], int)
                        else None
                    ),
                }
            )
        except (OSError, ValueError) as exc:
            metadata["reason"] = type(exc).__name__

        self._nam_metadata_cache[resolved] = metadata
        while len(self._nam_metadata_cache) > NAM_METADATA_CACHE_SIZE:
            self._nam_metadata_cache.pop(next(iter(self._nam_metadata_cache)))
        return deepcopy(metadata)

    @staticmethod
    def _build_jconv_payload(ir_path: str) -> Dict[str, Any]:
        '''Build a conservative Mono J-Conv payload from one absolute IR file.'''
        memo = _SYNC_ASSET_MEMO.get()
        resolved = memo["canonical"].get(ir_path) if memo is not None else None
        if resolved is None:
            resolved = Path(ir_path).expanduser().resolve()
        return {
            "jconv.IRFile": resolved.name,
            "jconv.IRDir": str(resolved.parent),
            "jconv.Gain": 1,
            "jconv.GainCor": 1,
            "jconv.Normalize": 1,
            "jconv.Offset": 0,
            "jconv.Length": 0,
            "jconv.Delay": 0,
            "jconv.gainline": [[0, 0], [-1, 0]],
        }

    def _notify_amp_stage_file(self, parameter_name: str, path: Any, allowed_extensions: set[str]) -> str:
        '''Send one file-load command only for a real local asset path.'''
        if not str(path or "").strip():
            self._notify_set(parameter_name, "")
            return ""
        resolved = self._resolve_stage_file(path, allowed_extensions)
        if resolved:
            self._notify_set(parameter_name, resolved)
        return resolved

    @staticmethod
    def _guitarix_nam_files(root: Path) -> List[Path]:
        '''Return NAM files in the same directory enumeration order as Guitarix.'''
        if not root.exists() or not root.is_dir():
            return []
        files: List[Path] = []
        for path in root.iterdir():
            if not path.is_file() or path.suffix.lower() not in NAM_MODEL_EXTENSIONS:
                continue
            if path.name.startswith("."):
                continue
            files.append(path.resolve())
        return files

    def _nam_file_list_index(self, source: Path) -> int:
        '''Return a local fallback index when live Guitarix list data is unavailable.'''
        resolved = source.expanduser().resolve()
        if not self._is_nam_selector_source(resolved):
            return 0
        files = self._guitarix_nam_files(resolved.parent)
        try:
            return files.index(resolved) + 1
        except ValueError:
            return 0

    @staticmethod
    def _is_nam_selector_source(source: Path) -> bool:
        '''Allow legacy flat NAM files and the managed NAM/Amps or NAM/Pedals libraries.'''
        parent = source.parent
        if parent.name == "NAM":
            return True
        return parent.name in {"Amps", "Pedals"} and parent.parent.name == "NAM"

    def _nam_selector_source(self, source: Path) -> Path:
        '''Keep every model addressable despite Guitarix's 127-file selector.'''
        memo = _SYNC_ASSET_MEMO.get()
        if memo is not None and source in memo["selectors"]:
            return memo["selectors"][source]
        cached = self._nam_selector_sources.get(source)
        if cached is not None and cached.is_symlink() and cached.resolve() == source:
            if memo is not None:
                memo["selectors"][source] = cached
            return cached

        # Once created, keep the runtime path stable across restarts, imports
        # and library pruning. These links never enter saved preset metadata.
        directory = source.parent / ".houston-guitarix" / "selectors" / sha256(
            str(source).encode("utf-8")
        ).hexdigest()
        selector_source = directory / (source.stem + ".nam")
        if not selector_source.is_symlink():
            stamp = memo["directories"].get(source.parent) if memo is not None else None
            if stamp is None:
                stamp = source.parent.stat().st_mtime_ns
                if memo is not None:
                    memo["directories"][source.parent] = stamp
            limit_state = self._nam_selector_directory_limits.get(source.parent)
            if limit_state is None or limit_state[0] != stamp:
                # Stop at the first overflowing entry; no model data is read.
                count = 0
                for entry in source.parent.iterdir():
                    if entry.suffix == ".nam":
                        count += 1
                        if count > NAM_SELECTOR_MODEL_LIMIT:
                            break
                limit_state = (stamp, count > NAM_SELECTOR_MODEL_LIMIT)
                self._nam_selector_directory_limits[source.parent] = limit_state
            if not limit_state[1] and source.suffix == ".nam":
                if memo is not None:
                    memo["selectors"][source] = source
                return source
            directory.mkdir(parents=True, exist_ok=True)
            try:
                selector_source.symlink_to(source)
            except FileExistsError:
                pass  # Another lane may have created the same immutable link.
        if not selector_source.is_symlink() or selector_source.resolve() != source:
            raise RuntimeError(f"Invalid Guitarix NAM selector link for {source.name}")
        if any(str(source) in targets for targets in self._prepared_mnam_targets.values()):
            # An import can push a previously prepared direct directory over
            # the limit. Its old indexes and resident paths no longer apply.
            self._invalidate_prepared_mnam_selectors()
        self._nam_selector_sources[source] = selector_source
        if memo is not None:
            memo["selectors"][source] = selector_source
        return selector_source

    def _runtime_nam_file_list(self, file_key: str) -> Optional[List[str]]:
        '''Read one live NAM-family selector table without trusting local order.'''
        if not self._runtime_enabled or self._sock is None:
            return None
        slot_parameters = NAM_FILE_SELECTOR_PARAMETERS.get(file_key)
        if slot_parameters is None:
            raise ValueError(f"Unknown NAM file selector: {file_key}")
        list_parameter = slot_parameters["fileList"]
        # Directory-list reads may depend on a load-path write from this same
        # scene. Flush that ordered prefix before asking Guitarix for its view.
        self._flush_scene_parameter_transaction()
        try:
            if hasattr(self._sock, "request"):
                response = self._sock.request("get_file_list", [list_parameter])
            elif hasattr(self._sock, "call") and hasattr(self._sock, "receive"):
                self._sock.call("get_file_list", [list_parameter])
                response = self._sock.receive()
            else:
                return None
            result = getattr(response, "result", None)
            if not isinstance(result, list):
                return None
            return [str(entry) for entry in result]
        except Exception:
            return None

    @staticmethod
    def _nam_runtime_file_list_index(source: Path, entries: Optional[List[str]]) -> int:
        '''Find a model by basename in Guitarix's one-based selector table.'''
        if not entries:
            return 0
        expected_name = source.name
        for index, entry in enumerate(entries):
            raw_entry = str(entry or "").strip()
            if raw_entry and Path(raw_entry).name == expected_name:
                return index
        return 0

    def _notify_nam_stage_file(self, file_key: str, path: Any) -> str:
        '''Select one Houston NAM asset in an independent NAM-family slot.'''
        slot_parameters = NAM_FILE_SELECTOR_PARAMETERS.get(file_key)
        if slot_parameters is None:
            raise ValueError(f"Unknown NAM file selector: {file_key}")
        load_path_parameter = slot_parameters["loadPath"]
        list_parameter = slot_parameters["fileList"]
        loaded_file_parameter = slot_parameters["loadedFile"]
        if not str(path or "").strip():
            self._notify_set(list_parameter, 0)
            return ""

        resolved = self._resolve_stage_file(path, NAM_MODEL_EXTENSIONS)
        if not resolved:
            self._notify_set(list_parameter, 0)
            return ""

        source = Path(resolved)  # _resolve_stage_file already canonicalized and validated it.
        if not self._is_nam_selector_source(source):
            self._notify_set(list_parameter, 0)
            return ""

        selector_source = self._nam_selector_source(source)
        source_parent = str(selector_source.parent)
        prepared_index = self._prepared_mnam_selector_index(file_key, source)
        if prepared_index > 0:
            # Song load already proved both model residency and Guitarix's
            # exact selector table. Reassert the authoritative directory and
            # index in the surrounding set_scene transaction, avoiding
            # every synchronous get/flush/verify barrier on the hot path.
            # Ordinary set_scene retains Guitarix's model ownership barriers
            # and ramps; selector validity is independent of hardware mute.
            self._notify_set(load_path_parameter, source_parent)
            self._notify_set(list_parameter, prepared_index)
            self._scene_prepared_mnam_selector_hits += 1
            return str(source)

        runtime_load_path = self._runtime_query_value(load_path_parameter, "")
        try:
            runtime_parent_matches = (
                isinstance(runtime_load_path, str)
                and bool(runtime_load_path.strip())
                and Path(runtime_load_path).expanduser().resolve() == selector_source.parent
            )
        except (OSError, RuntimeError, ValueError):
            runtime_parent_matches = False

        runtime_entries = self._runtime_nam_file_list(file_key) if runtime_parent_matches else None
        if runtime_entries is not None:
            self._cache_prepared_mnam_file_list(
                file_key,
                selector_source.parent,
                runtime_entries,
            )
        list_index = self._nam_runtime_file_list_index(selector_source, runtime_entries)
        if list_index <= 0:
            # Guitarix keeps its directory enumeration for the lifetime of the
            # plugin and ignores a repeated loadpath value. Force a refresh if
            # the selected file is absent (for example after the NAM directory
            # was pruned while the systemd-managed engine stayed alive).
            self._notify_set(list_parameter, 0)
            if runtime_parent_matches:
                self._notify_set(load_path_parameter, "")
            self._notify_set(load_path_parameter, source_parent)
            runtime_entries = self._runtime_nam_file_list(file_key)
            if runtime_entries is not None:
                self._cache_prepared_mnam_file_list(
                    file_key,
                    selector_source.parent,
                    runtime_entries,
                )
            list_index = self._nam_runtime_file_list_index(selector_source, runtime_entries)

        # Test doubles and older Guitarix RPC builds may not expose
        # get_file_list. Preserve a deterministic local fallback for them.
        if list_index <= 0 and runtime_entries is None:
            list_index = (
                1 if selector_source != source else self._nam_file_list_index(source)
            )
        if list_index <= 0:
            self._notify_set(list_parameter, 0)
            raise RuntimeError(f"Guitarix did not expose NAM model in selector list: {source.name}")

        loaded_before = self._runtime_query_value(loaded_file_parameter, None)
        selector_before = self._runtime_query_value(list_parameter, None)
        loaded_before_matches = False
        if isinstance(loaded_before, str) and loaded_before.strip() and loaded_before != "None":
            try:
                loaded_before_matches = Path(loaded_before).expanduser().resolve() == source
            except (OSError, RuntimeError, ValueError):
                loaded_before_matches = False
        try:
            selector_before_matches = int(float(selector_before)) == list_index
        except (TypeError, ValueError):
            selector_before_matches = False
        if selector_before_matches and not loaded_before_matches:
            # Re-selecting the same numeric value emits no Guitarix change
            # signal. Move through None so an empty/failed model is retried.
            self._notify_set(list_parameter, 0)
        self._notify_set(list_parameter, list_index)

        loaded_after = self._runtime_query_value(loaded_file_parameter, None)
        if isinstance(loaded_after, str):
            try:
                loaded_after_matches = (
                    bool(loaded_after.strip())
                    and loaded_after != "None"
                    and Path(loaded_after).expanduser().resolve() == source
                )
            except (OSError, RuntimeError, ValueError):
                loaded_after_matches = False
            if not loaded_after_matches:
                target_label = (
                    f"MNAM {file_key[-1]}"
                    if file_key in MNAM_FILE_SLOT_PARAMETERS
                    else file_key.upper()
                )
                raise RuntimeError(
                    f"Guitarix failed to load NAM model {source.name} into {target_label}; "
                    f"reported {loaded_after or '<empty>'}"
                )
        return str(source)

    def _standalone_nam_prefix(self, pedal: VirtualPedal) -> str:
        '''Return the dedicated NAM-family plugin owned by one virtual pedal.'''
        if pedal.type == "amp":
            return ""
        prefix = self._extract_gtx_prefix(pedal)
        if prefix in {"ltvir", "ltvir_dual"}:
            return ""
        if prefix in STANDALONE_NAM_FILE_PARAMETERS:
            return prefix
        # SNAM is no longer offered in the catalog, but saved stacks from older
        # releases must remain loadable and removable without losing state.
        name = str(pedal.name or "").strip().lower()
        source_id = str(pedal.metadata.get("source_id") or "").strip().lower()
        for candidate in (name, source_id.removeprefix("neural-")):
            if candidate in STANDALONE_NAM_FILE_PARAMETERS:
                return candidate
        return ""

    def _apply_standalone_nam_file(self, pedal: VirtualPedal) -> str:
        '''Load or clear the model selected by one standalone NAM/SNAM pedal.'''
        prefix = self._standalone_nam_prefix(pedal)
        if not prefix or getattr(pedal, "_profile_bypass", ""):
            return ""
        raw_path = str(pedal.metadata.get("nam_path") or pedal.extra.get("nam_path") or "").strip()
        if raw_path:
            self._notify_set(
                STANDALONE_NAM_FILE_PARAMETERS[prefix]["size"],
                STANDALONE_NAM_SLIMMABLE_SIZE,
            )
        resolved = self._notify_nam_stage_file(prefix, raw_path)
        pedal.metadata["nam_path"] = resolved
        if resolved:
            self._cache_nam_model_metadata(resolved)
        return resolved

    def _set_standalone_nam_enabled(self, pedal: VirtualPedal, enabled: bool) -> None:
        '''Enable a NAM-family wrapper only when it owns a usable model.'''
        prefix = self._standalone_nam_prefix(pedal)
        if prefix:
            self._notify_set(f"{prefix}.on_off", 1 if enabled else 0)

    @staticmethod
    def _amp_nam_runtime_enabled(nam_config: Dict[str, Any]) -> bool:
        '''Return whether the configured mNAM stage has an active model slot.'''
        if not bool(nam_config.get("enabled", True)):
            return False
        if str(nam_config.get("fileA") or "").strip():
            return True
        return bool(
            nam_config.get("dualMode", False)
            and str(nam_config.get("fileB") or "").strip()
        )

    def _apply_nam_stage_files(self, nam_config: Dict[str, Any], only_keys: Optional[set[str]] = None) -> None:
        '''Apply MNAM selections, keeping slot B unloaded in single mode.'''
        requested_keys = only_keys or {"fileA", "fileB"}
        dual_mode = bool(nam_config.get("dualMode", False))
        for file_key in ("fileA", "fileB"):
            if file_key not in requested_keys:
                continue
            slot_parameters = MNAM_FILE_SLOT_PARAMETERS[file_key]
            if file_key == "fileB" and not dual_mode:
                self._notify_nam_stage_file(file_key, "")
                continue
            # Select the configured A2 child before Guitarix loads the file so
            # every Houston structural load is deterministic and cannot inherit
            # a stale selector value from Guitarix state.
            if str(nam_config.get(file_key) or "").strip():
                self._notify_set(slot_parameters["size"], DEFAULT_NAM_SLIMMABLE_SIZE)
            nam_config[file_key] = self._notify_nam_stage_file(file_key, nam_config.get(file_key))
            if nam_config[file_key]:
                self._cache_nam_model_metadata(str(nam_config[file_key]))

    def _amp_parameter_targets(self, pedal: VirtualPedal, parameter: str) -> tuple[str, ...]:
        if nam_profile.MODE == "single":
            nam = pedal.metadata.get(AMP_STAGE_CONFIG_KEY, {}).get("nam", {})
            if not nam.get("fileA") and nam.get("fileB"):
                if parameter.startswith("mnam.tone_b_"):
                    return (parameter.replace("tone_b_", "tone_a_"),)
                if parameter.startswith("mnam.tone_a_"):
                    return ()
                if parameter == "mnam.inputb":
                    return ("mnam.input",)
                if parameter == "mnam.input":
                    return ()
        return self._runtime_parameter_targets(parameter)

    def _amp_auxiliary_runtime_value(self, pedal: VirtualPedal, parameter: str, value: Any) -> Any:
        '''Translate stored amp-stage controls to their native runtime values.'''
        if nam_profile.MODE == "single" and pedal.type == "amp" and parameter == "mnam.mix":
            return 0.0
        if pedal.type == "amp" and parameter == "cab.output":
            ir = pedal.metadata.get(AMP_STAGE_CONFIG_KEY, {}).get("ir", {})
            return cab_models.output_db(ir.get("modelId"), value)
        if pedal.type != "amp" or parameter not in AMP_AUXILIARY_ENABLE_PARAMETERS:
            return value
        # This check runs for every control write; the normalized metadata is
        # authoritative and avoids resolving NAM/IR files on the switch path.
        head = pedal.metadata.get(AMP_STAGE_CONFIG_KEY, {}).get("head", {})
        if not pedal.enabled or not head.get("enabled", True) or (
            not head.get("modelId") and head.get("tubeIndex") == NOAMP_TUBE_INDEX
        ):
            return 0
        return value

    def _set_amp_auxiliary_modules(self, enabled: bool, position: int) -> None:
        '''Make amp-side auxiliary modules available only when the amp head is active.'''
        value = 1 if enabled else 0
        for offset, (prefix, has_ui_parameter) in enumerate(AMP_AUXILIARY_MODULES, start=3):
            if has_ui_parameter:
                self._notify_set(f"ui.{prefix}", value)
            self._notify_set(f"{prefix}.position", position + offset)
        if not enabled:
            for parameter_name in AMP_AUXILIARY_ENABLE_PARAMETERS:
                self._notify_set(parameter_name, 0)

    def _apply_amp_stage_toggle(self, stage_name: str, enabled: bool) -> None:
        '''Apply a single independent amp-stage bypass toggle.'''
        value = 1 if enabled else 0
        if stage_name == "nam":
            self._notify_set(f"{NAM_PLUGIN_PREFIX}.on_off", value)
        elif stage_name == "ir":
            self._notify_set("jconv_mono.on_off", value)

    def _apply_interactive_tube_selection(self, tube_index: int) -> None:
        '''Commit an interactive head topology change before reporting success.'''
        safe_index = int(clamp(tube_index, 0, NOAMP_TUBE_INDEX))
        # ``tube.select`` only changes the active child while Guitarix's
        # ampstack selector plugin is enabled. With ampstack bypassed the enum
        # changes, but ModuleSelectorFromList leaves every valve module off.
        if safe_index == NOAMP_TUBE_INDEX:
            scene_pairs = [
                "tube.select", safe_index,
                "ampstack.on_off", 0,
                "amp.tonestack.on_off", 0,
            ]
        else:
            scene_pairs = [
                "amp.tonestack.on_off", 1,
                "ampstack.on_off", 1,
                "tube.select", safe_index,
            ]
        if self._scene_parameter_pairs is not None:
            # Preset/scene loads already provide one acknowledgement and must
            # keep this write in their existing batch.
            for parameter_name, value in zip(scene_pairs[::2], scene_pairs[1::2]):
                self._notify_set(parameter_name, value)
            return
        if not self._runtime_enabled or self._sock is None:
            return
        apply_scene_parameters(self._sock, scene_pairs)

    def _curated_amp_pedal(self) -> Optional[VirtualPedal]:
        # Ownership is metadata-only. Resolving the three NAM/IR file paths
        # here repeated filesystem work for every parameter of every effect.
        for pedal in self.pedals:
            if pedal.type != "amp" or not pedal.enabled:
                continue
            stage = pedal.metadata.get(AMP_STAGE_CONFIG_KEY)
            head = stage.get("head", {}) if isinstance(stage, dict) else {}
            if isinstance(head, dict) and _safe_bool(head.get("enabled"), True) and amp_models.model_for_id(head.get("modelId")):
                return pedal
        return None

    def _configure_amp_model_parameters(self, pedal: VirtualPedal, *, prefer_parameters: bool) -> None:
        """Replace raw head controls with this voice's stable, scoped macros."""
        head = self._amp_stage_config(pedal).get("head", {})
        model = amp_models.model_for_id(head.get("modelId"))
        had_model = any(str(d.get("gtx_name", "")).startswith("amp_model.") for d in pedal.parameter_defs)
        has_cab = bool(pedal.metadata[AMP_STAGE_CONFIG_KEY]["ir"].get("modelId"))
        had_cab = any(str(d.get("gtx_name", "")).startswith("cab.") for d in pedal.parameter_defs)
        if model is None and not had_model and not has_cab and not had_cab:
            return
        stage_defs = self._load_virtual_amp_parameter_defs()
        if model is not None:
            stage_defs = [d for d in stage_defs if str(d.get("gtx_name", "")).startswith(("mnam.", "jconv_mono.", "cab."))]
            stage_defs.extend(amp_models.definitions(model))
            for c in model["controls"]:
                key = amp_models.parameter_key(model["id"], c["id"])
                value = head["controls"][c["id"]]
                if prefer_parameters and key in pedal.parameters:
                    value = amp_models.normalized_value(pedal.parameters[key], value)
                head["controls"][c["id"]] = value
                pedal.parameters[key] = value
            pedal.metadata[AMP_STAGE_CONFIG_KEY]["head"] = head
        if has_cab:
            stage_defs.extend(cab_models.definitions())
            pedal.parameters = cab_models.migrate_controls(pedal.parameters)
        pedal.parameter_defs = normalise_parameter_definitions(stage_defs)
        # Compact presets can store the live Guitarix name alongside a stale
        # display-key default. Resolve it before filtering to this head's keys.
        for definition in pedal.parameter_defs:
            name = definition["gtx_name"]
            if name.startswith(("jconv_mono.", "cab.")) and name in pedal.parameters:
                pedal.parameters[definition["key"]] = pedal.parameters[name]
        keys = {d["key"] for d in pedal.parameter_defs}
        pedal.parameters = {k: v for k, v in pedal.parameters.items() if k in keys}
        for definition in pedal.parameter_defs:
            key = definition["key"]
            if has_cab and str(definition.get("gtx_name", "")).startswith("cab."):
                ir = pedal.metadata[AMP_STAGE_CONFIG_KEY]["ir"]
                controls = ir.setdefault("controls", {})
                value = controls.get(key, definition.get("default", 0.5))
                if prefer_parameters and key in pedal.parameters:
                    value = pedal.parameters[key]
                value = coerce_parameter_value(value, definition["min"], definition["max"],
                                               definition.get("pot_type"), definition.get("step"))
                controls[key] = pedal.parameters[key] = value
            elif definition["gtx_name"].startswith("jconv_mono."):
                pedal.parameters.setdefault(key, definition["default_value"])
            else:
                pedal.parameters.setdefault(key, definition.get("default", 0.5))
        pedal.metadata["parameter_defs"] = deepcopy(pedal.parameter_defs)

    def _validate_amp_model_conflicts(self, pedals: List[VirtualPedal]) -> None:
        """One physical Guitarix module cannot simultaneously belong to two controls."""
        for amp in pedals:
            if amp.type != "amp" or not amp.enabled:
                continue
            head = self._amp_stage_config(amp, copy_recipe=False).get("head", {})
            if not bool(head.get("enabled", True)):
                continue
            model = amp_models.model_for_id(head.get("modelId"))
            if not model:
                continue
            owned = set(model["modules"])
            for effect in pedals:
                if effect.type != "amp" and effect.enabled and self._extract_gtx_prefix(effect) in owned:
                    raise ValueError(f'{model["name"]} uses {self._extract_gtx_prefix(effect)} internally; bypass the conflicting {effect.name} effect first.')

    @staticmethod
    def _runtime_amp_model(pedal: VirtualPedal):
        # Runtime pedals already carry the validated, migrated head recipe.
        # Looking up its ID needs no NAM paths, IR controls or recipe copy.
        head = pedal.metadata.get(AMP_STAGE_CONFIG_KEY, {}).get("head", {})
        return amp_models.model_for_id(head.get("modelId"))

    def _amp_owns_module(self, prefix: str) -> bool:
        amp = self._curated_amp_pedal()
        if amp is None:
            return False
        model = self._runtime_amp_model(amp)
        return prefix in model["modules"]

    def _amp_model_control_values(self, pedal: VirtualPedal, model: Dict[str, Any], controls: Dict[str, float], *, previews: bool = True) -> Dict[str, float]:
        values = dict(controls)
        if previews:
            for control in model["controls"]:
                key = (pedal.instance_id, amp_models.parameter_key(model["id"], control["id"]))
                if key in self._amp_model_preview_values:
                    values[control["id"]] = self._amp_model_preview_values[key]
        return values

    def _curated_amp_level_db(self) -> float:
        pedal = self._curated_amp_pedal()
        if pedal is None:
            return 0.0
        head = pedal.metadata[AMP_STAGE_CONFIG_KEY]["head"]
        model = amp_models.model_for_id(head["modelId"])
        return amp_models.shared_output_level_db(model, self._amp_model_control_values(pedal, model, head["controls"]))

    def _set_amp_model_control(self, pedal: VirtualPedal, model: Dict[str, Any], control: Dict[str, Any], value: Any, *, preview: bool, force: bool = False) -> float:
        bounded = amp_models.normalized_value(value, control["default"])
        key = amp_models.parameter_key(model["id"], control["id"])
        dirty_key = (pedal.instance_id, key)
        if not preview and not force and dirty_key not in self._preview_dirty_parameters and pedal.parameters.get(key) == bounded:
            return bounded
        self._preview_dirty_parameters.add(dirty_key)
        # A bypassed wrapper must retain control edits without changing a module
        # currently owned by another active logical effect.
        head = pedal.metadata[AMP_STAGE_CONFIG_KEY]["head"]
        if pedal.enabled and bool(head.get("enabled", True)):
            mapped = amp_models.mapped_values(control, bounded)
            shared_level = "houston.amp_level" in mapped
            # Full scenes publish the compensation through their existing final
            # gain write; avoid extra writes/RPCs during model or preset loads.
            affects_output = shared_level or (
                self._scene_parameter_pairs is None
                and control["id"] in model.get("outputCompensation", {}).get("controls", [])
            )
            if affects_output:
                values = self._amp_model_control_values(pedal, model, head["controls"], previews=not force)
                previous_db = amp_models.shared_output_level_db(model, values)
                values[control["id"]] = bounded
                next_db = amp_models.shared_output_level_db(model, values)
                total = clamp(VIRTUAL_LOOP_OUTPUT_GAIN_DB + self._visible_gain_pedal_db() + next_db,
                              VIRTUAL_LOOP_OUTPUT_GAIN_MIN_DB, VIRTUAL_LOOP_OUTPUT_GAIN_MAX_DB)
                # Attenuate before raising drive; lower drive before restoring
                # output during live knob/expression updates.
                if next_db < previous_db:
                    self._notify_set("gain.gain", total)
            for parameter, value in mapped.items():
                if parameter != "houston.amp_level":
                    self._notify_set(parameter, value)
            if affects_output:
                if next_db >= previous_db:
                    self._notify_set("gain.gain", total)
                self._virtual_loop_output_gain_db = total
        if preview:
            self._amp_model_preview_values[dirty_key] = bounded
        if not preview:
            self._amp_model_preview_values.pop(dirty_key, None)
            pedal.parameters[key] = bounded
            pedal.metadata[AMP_STAGE_CONFIG_KEY]["head"]["controls"][control["id"]] = bounded
            self._preview_dirty_parameters.discard(dirty_key)
        return bounded

    def _disable_amp_model_modules(self) -> None:
        for prefix in self._active_amp_model_modules:
            if any(p.type != "amp" and p.enabled and self._extract_gtx_prefix(p) == prefix for p in self.pedals):
                continue
            self._notify_set(f"{prefix}.on_off", 0)
            self._set_scene_resident(prefix, False)
        self._active_amp_model_modules.clear()

    def _apply_amp_head_enabled(self, pedal: VirtualPedal, enabled: bool, position: int) -> None:
        """Toggle only the amp-head stage while retaining its selected recipe."""
        head = self._amp_stage_config(pedal, copy_recipe=False).get("head", {})
        model = amp_models.model_for_id(head.get("modelId"))
        tube_index = int(clamp(
            safe_float(head.get("tubeIndex"), DEFAULT_TUBE_INDEX),
            0,
            NOAMP_TUBE_INDEX,
        ))
        if enabled:
            if model:
                self._apply_curated_amp_head(pedal, position)
            else:
                self._apply_interactive_tube_selection(tube_index)
                self._set_amp_auxiliary_modules(tube_index != NOAMP_TUBE_INDEX, position)
                if tube_index != NOAMP_TUBE_INDEX:
                    # Bypass retains the requested values. Restore them only
                    # when the head becomes audible again, including a delta
                    # activation which does not replay all pedal parameters.
                    for definition in pedal.parameter_defs:
                        if definition.get("gtx_name") in AMP_AUXILIARY_ENABLE_PARAMETERS:
                            key = definition["key"]
                            if key in pedal.parameters:
                                self.set_parameter(pedal.instance_id, key, pedal.parameters[key], _force=True)
            return

        self._disable_amp_model_modules()
        if model:
            for prefix in model["modules"]:
                if any(
                    p.type != "amp"
                    and p.enabled
                    and self._extract_gtx_prefix(p) == prefix
                    for p in self.pedals
                ):
                    continue
                self._notify_set(f"{prefix}.on_off", 0)
                self._set_scene_resident(prefix, False)
        self._notify_set("amp.tonestack.on_off", 0)
        self._notify_set("ampstack.on_off", 0)
        self._notify_set("tube.select", NOAMP_TUBE_INDEX)
        self._set_amp_auxiliary_modules(False, position)
        self._apply_virtual_loop_output_gain(force=True)

    def _apply_curated_amp_head(self, pedal: VirtualPedal, position: int) -> None:
        """Commit a complete, named recipe through Guitarix's existing scene barrier."""
        head = self._amp_stage_config(pedal, copy_recipe=False)["head"]
        model = amp_models.model_for_id(head["modelId"])
        for control in model["controls"]:
            self._amp_model_preview_values.pop((pedal.instance_id, amp_models.parameter_key(model["id"], control["id"])), None)
        self._base_amp_chain_position = position
        known = getattr(self._sock, "parameter_ids", None)
        if not isinstance(known, (set, frozenset)):
            raise ValueError("Guitarix amp models require a verified runtime parameter inventory")
        selectors = {"tube.select": amp_models.selector_index(self._sock, "tube.select", model["tube"])}
        if model["tonestack"]:
            selectors["amp.tonestack.select"] = amp_models.selector_index(self._sock, "amp.tonestack.select", model["tonestack"])
        if model["poweramp"]:
            selectors["poweramp.mode"] = amp_models.selector_index(self._sock, "poweramp.mode", model["poweramp"])
        modules = list(model["modules"])
        fixed = dict(model["fixed"])
        # Nonlinear stages not in any baseline, when the host exposes them.
        for parameter in ("amp.clip.on_off",):
            if parameter in known:
                fixed[parameter] = 0
        required = set(fixed) | set(selectors) | {"ampstack.on_off", "amp.tonestack.on_off"}
        for prefix in modules:
            required.update((f"ui.{prefix}", f"{prefix}.on_off", f"{prefix}.position", f"{prefix}.pp"))
        for c in model["controls"]:
            required.update(t["parameter"] for t in c["targets"] if not t["parameter"].startswith("houston."))
        missing = required - known
        if missing:
            raise ValueError("Guitarix cannot load " + model["name"] + ": missing " + ", ".join(sorted(missing)))
        own_transaction = self._scene_parameter_pairs is None
        if own_transaction:
            self._begin_scene_parameter_transaction()
        try:
            self._disable_amp_model_modules()
            self._notify_set("ampstack.on_off", 0)
            self._notify_set("amp.tonestack.on_off", 0)
            for parameter, value in fixed.items():
                self._notify_set(parameter, value)
            # Ordinary effects precede the fixed main tube, while the curated
            # rack stages all follow it. Never trust a previous preset's pp.
            for index, effect in enumerate(self.pedals):
                if effect.type != "amp":
                    prefix = self._extract_gtx_prefix(effect)
                    if prefix and f"{prefix}.pp" in known and prefix != "gain":
                        self._notify_set(f"{prefix}.pp", 1)
            for offset, prefix in enumerate(modules):
                self._notify_set(f"ui.{prefix}", 1)
                self._notify_set(f"{prefix}.pp", 0)
                self._notify_set(f"{prefix}.position", position + offset)
                self._set_scene_resident(prefix, self._retain_bypassed_plugins)
                self._notify_set(f"{prefix}.on_off", 1)
            if model["tube"] != "noamp":
                self._notify_set("ampstack.on_off", 1)
            for parameter, value in selectors.items():
                self._notify_set(parameter, value)
            # Cabinet selection remains independent of the shared amp slot.
            self._notify_set("mnam.pp", 0)
            self._notify_set("mnam.position", position + len(modules) + 1)
            self._notify_set("jconv_mono.pp", 0)
            self._notify_set("jconv_mono.position", position + len(modules) + 2)
            if self._amp_stage_config(pedal, copy_recipe=False)["ir"].get("modelId"):
                self._notify_set("cab.pp", 0)
                self._notify_set("cab.position", position + len(modules) + 2)
            for control in model["controls"]:
                self._set_amp_model_control(pedal, model, control, head["controls"][control["id"]], preview=False, force=True)
            self._active_amp_model_modules = set(modules) - {"amp.tonestack"}
            self._apply_virtual_loop_output_gain(force=True)
            if own_transaction:
                self._finish_scene_parameter_transaction()
        except Exception:
            if own_transaction:
                self._abort_scene_parameter_transaction()
            self._remember_uncertain_runtime(self.pedals)
            raise

    def _stored_mnam_mix(self, pedal: VirtualPedal) -> float:
        '''Return the persisted dual-mode mix without changing pedal state.'''
        definition = self._find_parameter_definition(pedal, f"{NAM_PLUGIN_PREFIX}.mix")
        if definition is None:
            return 0.5
        key = str(definition.get("key") or "")
        return coerce_parameter_value(
            pedal.parameters.get(key, 0.5),
            safe_float(definition.get("min"), 0.0),
            safe_float(definition.get("max"), 1.0),
            definition.get("pot_type"),
            definition.get("step"),
        )

    def _apply_base_amp_chain(self, position: int = 1) -> None:
        '''Load the standard amp/NAM/IR modules bypassed for a Guitarix instance.'''
        safe_position = max(1, int(position))
        self._disable_amp_model_modules()
        self._set_amp_scene_resident(self._retain_bypassed_plugins)
        # ``gxdistortion`` is a parameter group embedded in the selected
        # built-in amp model, not the separately rackable ``gx_distortion``
        # plugin. ``tube.select`` owns that model's lifecycle; the embedded
        # group has no ui/position/on_off parameters of its own.
        self._notify_set(f"ui.{NAM_PLUGIN_PREFIX}", 1)
        self._notify_set(f"{NAM_PLUGIN_PREFIX}.position", safe_position)
        self._notify_set(f"{NAM_PLUGIN_PREFIX}.on_off", 0)
        self._notify_set(f"{NAM_PLUGIN_PREFIX}.mix", 0.0)
        self._notify_set(f"{LEGACY_RTNAM_PLUGIN_PREFIX}.on_off", 0)
        self._notify_set(f"ui.{LEGACY_RTNAM_PLUGIN_PREFIX}", 0)
        self._notify_set("ui.amp.tonestack", 1)
        self._notify_set("amp.tonestack.position", safe_position + 1)
        self._notify_set("amp.tonestack.on_off", 0)
        # ``tube.select`` owns the built-in head's processing-chain lifecycle.
        # Tonestack bypass alone does not remove that head, so a base chain
        # advertised as bypassed must explicitly select Guitarix's No Amp
        # entry as well.
        self._notify_set("tube.select", NOAMP_TUBE_INDEX)
        self._notify_set("ampstack.on_off", 0)
        self._notify_set("ui.jconv_mono", 1)
        self._notify_set("jconv_mono.position", safe_position + 2)
        if "cab.position" in (getattr(self._sock, "parameter_ids", None) or set()):
            self._notify_set("cab.pp", 0)
            self._notify_set("cab.position", safe_position + 2)
        self._notify_set("jconv_mono.on_off", 0)
        if "cab.on_off" in (getattr(self._sock, "parameter_ids", None) or set()):
            self._notify_set("cab.on_off", 0)
        self._set_amp_auxiliary_modules(False, safe_position)
        self._base_amp_chain_ready = True
        self._base_amp_chain_position = safe_position
        # Mixer-owned amp values remain authoritative even when the visible
        # stack has no amp pedal, including after a Guitarix reconnect.
        self._apply_amp_head_overrides()

    def _amp_has_audible_stage(self, pedal: VirtualPedal) -> bool:
        '''Return whether an enabled amp wrapper is doing any audio processing.'''
        if pedal.type != "amp" or not pedal.enabled:
            return False
        config = self._runtime_amp_config(pedal)
        head = config.get("head", {})
        if head.get("enabled", True) and amp_models.model_for_id(head.get("modelId")):
            return True
        tube_index = int(clamp(
            safe_float(head.get("tubeIndex"), DEFAULT_TUBE_INDEX),
            0,
            NOAMP_TUBE_INDEX,
        ))
        if head.get("enabled", True) and tube_index != NOAMP_TUBE_INDEX:
            return True
        if self._amp_nam_runtime_enabled(config.get("nam", {})):
            return True
        ir = config.get("ir", {})
        return bool(ir.get("enabled", False) and (ir.get("modelId") or str(ir.get("cabFile") or "").strip()))

    def _pedal_is_runtime_enabled(self, pedal: VirtualPedal) -> bool:
        '''Separate logical editor presence from actual DSP audibility.'''
        if not pedal.enabled or getattr(pedal, '_profile_bypass', ''):
            return False
        return pedal.type != "amp" or self._amp_has_audible_stage(pedal)

    def _visible_gain_pedal_db(
        self,
        *,
        override_instance_id: Optional[str] = None,
        override_db: Optional[float] = None,
    ) -> float:
        '''Sum enabled logical Gain pedals before applying the lane trim.'''
        requested_db = 0.0
        for pedal in self.pedals:
            if (
                pedal.enabled
                and not bool(pedal.extra.get(RUNTIME_RESIDENT_ONLY_KEY, False))
                and self._extract_gtx_prefix(pedal) == VIRTUAL_LOOP_OUTPUT_GAIN_PREFIX
            ):
                if pedal.instance_id == override_instance_id and override_db is not None:
                    requested_db += override_db
                    continue
                definition = self._find_parameter_definition(pedal, "gain.gain")
                if definition is None:
                    requested_db += safe_float(
                        pedal.parameters.get("gain.gain", pedal.parameters.get("gain")),
                        0.0,
                    )
                else:
                    key = str(definition.get("key") or "gain")
                    requested_db += coerce_parameter_value(
                        pedal.parameters.get(key, 0.0),
                        safe_float(definition.get("min"), -10.0),
                        safe_float(definition.get("max"), 20.0),
                        definition.get("pot_type"),
                        definition.get("step"),
                    )
        return requested_db

    def _apply_virtual_loop_output_gain(self, *, force: bool = False) -> None:
        '''Keep a linear, hidden final-stage calibration active on this lane.'''
        effective_db = clamp(
            VIRTUAL_LOOP_OUTPUT_GAIN_DB + self._visible_gain_pedal_db() + self._curated_amp_level_db(),
            VIRTUAL_LOOP_OUTPUT_GAIN_MIN_DB,
            VIRTUAL_LOOP_OUTPUT_GAIN_MAX_DB,
        )
        prefix = VIRTUAL_LOOP_OUTPUT_GAIN_PREFIX
        # The split amp can occupy six rack positions after its logical slot.
        # Keep calibration beyond it so a blank rack and an amp rack share the
        # same output reference. A user-visible Gain pedal is folded into this
        # one physical module because Guitarix exposes only one ``gain`` slot.
        curated = self._curated_amp_pedal()
        gain_position = len(self.pedals) + 7
        if curated is not None:
            model = self._runtime_amp_model(curated)
            gain_position = self._base_amp_chain_position + len(model["modules"])
        if (
            not force
            and self._virtual_loop_output_gain_db == effective_db
            and self._virtual_loop_output_gain_position == gain_position
        ):
            return
        # Adjacent songs can shrink and then grow the resident rack while the
        # calibration gain stays constant. Its placement must follow the rack:
        # leaving it before a newly moved NAM changes the audible preset.
        self._notify_set(f"ui.{prefix}", 1)
        if curated is not None:
            self._notify_set(f"{prefix}.pp", 0)
        self._notify_set(f"{prefix}.position", gain_position)
        self._set_scene_resident(prefix, True)
        self._notify_set(f"{prefix}.gain", effective_db)
        self._notify_set(f"{prefix}.on_off", 1)
        self._virtual_loop_output_gain_db = effective_db
        self._virtual_loop_output_gain_position = gain_position

    def _set_amp_stage_positions(self, position: int) -> None:
        '''Move an existing amp chain without reloading models or parameters.'''
        safe_position = max(1, int(position))
        self._notify_set(f"{NAM_PLUGIN_PREFIX}.position", safe_position)
        self._notify_set("amp.tonestack.position", safe_position + 1)
        self._notify_set("jconv_mono.position", safe_position + 2)
        if "cab.position" in (getattr(self._sock, "parameter_ids", None) or set()):
            self._notify_set("cab.pp", 0)
            self._notify_set("cab.position", safe_position + 2)
        for offset, (prefix, _) in enumerate(AMP_AUXILIARY_MODULES, start=3):
            self._notify_set(f"{prefix}.position", safe_position + offset)
        self._base_amp_chain_position = safe_position

    def _apply_amp_stage_delta(self, previous: VirtualPedal, pedal: VirtualPedal) -> None:
        '''Apply only changed Head/NAM/IR stage fields.'''
        previous_config = self._runtime_amp_config(previous)
        next_config = self._runtime_amp_config(pedal)

        previous_head = previous_config.get("head", {})
        next_head = next_config.get("head", {})
        previous_head_enabled = bool(previous_head.get("enabled", True))
        next_head_enabled = bool(next_head.get("enabled", True))
        previous_tube = int(clamp(safe_float(previous_head.get("tubeIndex"), DEFAULT_TUBE_INDEX), 0, NOAMP_TUBE_INDEX))
        next_tube = int(clamp(safe_float(next_head.get("tubeIndex"), DEFAULT_TUBE_INDEX), 0, NOAMP_TUBE_INDEX))
        previous_model = amp_models.model_for_id(previous_head.get("modelId"))
        next_model = amp_models.model_for_id(next_head.get("modelId"))
        if (
            (next_model or next_tube != NOAMP_TUBE_INDEX)
            and self._amp_nam_runtime_enabled(previous_config.get("nam", {}))
            and not self._amp_nam_runtime_enabled(next_config.get("nam", {}))
        ):
            # Retire the old NAM before making its replacement audible.
            self._apply_amp_stage_toggle("nam", False)
            self._notify_set(f"{LEGACY_RTNAM_PLUGIN_PREFIX}.on_off", 0)
        if previous_head_enabled != next_head_enabled:
            self._apply_amp_head_enabled(
                pedal,
                next_head_enabled,
                max(1, self._base_amp_chain_position),
            )
        elif next_head_enabled and next_model and previous_head != next_head:
            self._apply_curated_amp_head(pedal, self._base_amp_chain_position)
        elif next_head_enabled and previous_model and not next_model:
            self._disable_amp_model_modules()
            self._apply_amp_head_enabled(pedal, True, max(1, self._base_amp_chain_position))
            self._apply_virtual_loop_output_gain(force=True)
        elif next_head_enabled and previous_tube != next_tube:
            self._apply_amp_head_enabled(pedal, True, max(1, self._base_amp_chain_position))

        previous_nam = previous_config.get("nam", {})
        next_nam = next_config.get("nam", {})
        previous_nam_enabled = self._amp_nam_runtime_enabled(previous_nam)
        next_nam_enabled = self._amp_nam_runtime_enabled(next_nam)
        if nam_profile.MODE == "single":
            # Switching between A and a saved B-only scene can change the gain
            # feeding native A even when both saved gain controls are identical.
            previous_gain_slot = self._amp_parameter_targets(previous, "mnam.inputb")
            gain_slot = self._amp_parameter_targets(pedal, "mnam.inputb")
            if previous_gain_slot != gain_slot:
                key = "mnam_gain_b" if gain_slot == ("mnam.input",) else "mnam_gain_a"
                self._notify_set("mnam.input", pedal.parameters.get(key, 0.0))
                slot = "b" if gain_slot == ("mnam.input",) else "a"
                for band in ("bass", "middle", "treble"):
                    self._notify_set(f"mnam.tone_a_{band}", pedal.parameters.get(f"mnam_tone_{slot}_{band}", 0.0))
        previous_dual_mode = bool(previous_nam.get("dualMode", False))
        next_dual_mode = bool(next_nam.get("dualMode", False))
        retain_scene_resources = bool(
            self._scene_parameter_pairs is not None and self._retain_bypassed_plugins
        )

        if next_nam_enabled or not retain_scene_resources:
            # A disabled resident scene deliberately leaves the physical model
            # selectors untouched. Consequently disabled -> enabled must force
            # the complete requested selection even when the two logical preset
            # payloads happen to carry equal filenames.
            force_assets = next_nam_enabled and not previous_nam_enabled
            if force_assets or str(previous_nam.get("fileA") or "") != str(
                next_nam.get("fileA") or ""
            ):
                self._apply_nam_stage_files(next_nam, only_keys={"fileA"})

            if next_dual_mode:
                if not previous_dual_mode:
                    # Keep a newly selected B graph inaudible until its model
                    # selection is complete. This matters for interactive
                    # edits outside the hardware-muted prepared-scene path.
                    self._notify_set(f"{NAM_PLUGIN_PREFIX}.mix", 0.0)
                if (
                    force_assets
                    or not previous_dual_mode
                    or str(previous_nam.get("fileB") or "")
                    != str(next_nam.get("fileB") or "")
                ):
                    self._apply_nam_stage_files(next_nam, only_keys={"fileB"})
                if force_assets or not previous_dual_mode:
                    self._notify_set(
                        f"{NAM_PLUGIN_PREFIX}.mix",
                        self._stored_mnam_mix(pedal),
                    )
            elif previous_dual_mode:
                # At the A endpoint mNAM skips B completely. A prepared song
                # scene may therefore leave B resident instead of paying a
                # synchronous ownership barrier simply to park it in the same
                # bounded cache. Interactive edits retain their old unload
                # semantics.
                self._notify_set(f"{NAM_PLUGIN_PREFIX}.mix", 0.0)
                if previous_dual_mode and not retain_scene_resources:
                    self._apply_nam_stage_files(next_nam, only_keys={"fileB"})

        if (
            previous_nam_enabled
            and not next_nam_enabled
            and previous_dual_mode
            and not next_dual_mode
        ):
            # Disabled prepared stages retain their selected graphs. Park the
            # physical mix at A when the logical target leaves dual mode so a
            # later single-model enable cannot inherit stale B contribution.
            self._notify_set(f"{NAM_PLUGIN_PREFIX}.mix", 0.0)

        # Disabled prepared scenes change audibility only. Do not let hidden
        # editor filenames churn the active/cache model set; the next enabled
        # scene is forced through the asset branch above.
        next_nam_enabled = self._amp_nam_runtime_enabled(next_nam)
        if previous_nam_enabled != next_nam_enabled:
            self._apply_amp_stage_toggle("nam", next_nam_enabled)

        previous_ir = previous_config.get("ir", {})
        next_ir = next_config.get("ir", {})
        if next_ir.get("modelId"):
            if previous_ir != next_ir:
                self._apply_builtin_cabinet(pedal)
            return
        if previous_ir.get("modelId"):
            self._notify_set("cab.on_off", 0)
        previous_ir_path = self._resolve_stage_file(
            previous_ir.get("cabFile") or previous_ir.get("micFile"),
            IR_FILE_EXTENSIONS,
        )
        next_ir_path = self._resolve_stage_file(
            next_ir.get("cabFile") or next_ir.get("micFile"),
            IR_FILE_EXTENSIONS,
        )
        previous_ir_enabled = bool(previous_ir.get("enabled", False)) and bool(
            previous_ir_path
        )
        next_ir_enabled = bool(next_ir.get("enabled", False)) and bool(next_ir_path)
        ir_asset_changed = previous_ir_path != next_ir_path
        configure_ir = bool(next_ir_path) and (
            (
                next_ir_enabled
                and (not previous_ir_enabled or ir_asset_changed)
            )
            or (ir_asset_changed and not retain_scene_resources)
        )
        if configure_ir:
            # As with NAM, disabled scenes do not own the physical prepared
            # resource, so re-enable always publishes the complete target.
            self._apply_file_ir(pedal, next_ir_path, next_ir_enabled)
        if previous_ir_enabled != next_ir_enabled:
            self._notify_set("jconv_mono.on_off", 1 if next_ir_enabled else 0)

    def _apply_file_ir(self, pedal: VirtualPedal, path: str, enabled: bool) -> None:
        # A different preset or native session can have left this shared
        # module fully wet or boosted. Set the target controls before loading.
        if enabled:
            for definition in pedal.parameter_defs:
                name = definition["gtx_name"]
                if name in ("jconv_mono.gain", "jconv_mono.wet_dry"):
                    self._notify_set(name, pedal.parameters[definition["key"]])
        self._notify_set("jconv_mono.convolver", self._build_jconv_payload(path))

    def _apply_builtin_cabinet(self, pedal: VirtualPedal) -> None:
        """Select an embedded cabinet by its live enum ID, never a guessed index."""
        ir = self._amp_stage_config(pedal, copy_recipe=False)["ir"]
        model = cab_models.model_for_id(ir.get("modelId"))
        known = getattr(self._sock, "parameter_ids", None)
        required = {"cab.select", "cab.on_off", "ui.cab", "cab.pp", "cab.position", "cab.Level",
                    *(definition["gtx_name"] for definition in cab_models.definitions())}
        if not isinstance(known, (set, frozenset)) or required - known:
            raise ValueError("This Guitarix version does not support calibrated cabinet levels; update Guitarix and Houston together")
        selection = amp_models.selector_index(self._sock, "cab.select", model["selectorId"])
        own_transaction = self._scene_parameter_pairs is None
        if own_transaction:
            self._begin_scene_parameter_transaction()
        try:
            self._notify_set("jconv_mono.on_off", 0)
            self._notify_set("ui.cab", 1)
            self._notify_set("cab.pp", 0)
            head = self._amp_stage_config(pedal, copy_recipe=False)["head"]
            head_model = amp_models.model_for_id(head.get("modelId")) if head.get("enabled") else None
            position = self._base_amp_chain_position + (len(head_model["modules"]) if head_model else 0) + 2
            self._notify_set("cab.position", position)
            self._set_scene_resident("cab", self._retain_bypassed_plugins)
            self._notify_set("cab.select", selection)
            self._notify_set("cab.Level", 1.0)
            for definition in cab_models.definitions():
                name = definition["gtx_name"]
                value = pedal.parameters.get(definition["key"], definition["default"])
                self._notify_set(name, self._amp_auxiliary_runtime_value(pedal, name, value))
            self._notify_set("cab.on_off", 1 if ir.get("enabled") else 0)
            if own_transaction:
                self._finish_scene_parameter_transaction()
        except Exception:
            if own_transaction:
                self._abort_scene_parameter_transaction()
            raise

    def _apply_amp_stage_config(self, pedal: VirtualPedal, index: int) -> None:
        '''Apply split Head/NAM/IR stage metadata to the Guitarix runtime.'''
        if not self._runtime_enabled:
            return

        pedal.metadata[AMP_STAGE_CONFIG_KEY] = normalise_amp_stage_config(
            pedal.metadata.get(AMP_STAGE_CONFIG_KEY), self._extract_nam_path(pedal))
        stage_config = self._runtime_amp_config(pedal)
        position = max(1, int(index + 1))
        self._apply_base_amp_chain(position)

        head = stage_config.get("head", {})
        tube_index = int(clamp(safe_float(head.get("tubeIndex"), DEFAULT_TUBE_INDEX), 0, NOAMP_TUBE_INDEX))
        head_enabled = bool(head.get("enabled", True))
        if not head_enabled:
            self._apply_amp_head_enabled(pedal, False, position)
        elif amp_models.model_for_id(head.get("modelId")):
            self._apply_curated_amp_head(pedal, position)
        else:
            tube_enabled = tube_index != NOAMP_TUBE_INDEX
            self._notify_set("amp.tonestack.on_off", 1 if tube_enabled else 0)
            self._set_amp_auxiliary_modules(tube_enabled, position)
            self._notify_set("ampstack.on_off", 1 if tube_enabled else 0)
            self._notify_set("tube.select", tube_index)

        nam = stage_config.get("nam", {})
        self._notify_set(f"{NAM_PLUGIN_PREFIX}.mix", 0.0)
        self._apply_nam_stage_files(nam)
        self._notify_set(
            f"{NAM_PLUGIN_PREFIX}.on_off",
            1 if self._amp_nam_runtime_enabled(nam) else 0,
        )

        ir = stage_config.get("ir", {})
        if ir.get("modelId"):
            self._apply_builtin_cabinet(pedal)
            return
        ir_enabled = bool(ir.get("enabled", False))
        cab_path = self._resolve_stage_file(ir.get("cabFile"), IR_FILE_EXTENSIONS)
        mic_path = self._resolve_stage_file(ir.get("micFile"), IR_FILE_EXTENSIONS)
        active_ir_path = cab_path or mic_path
        if active_ir_path:
            self._apply_file_ir(pedal, active_ir_path, ir_enabled)
        self._notify_set("jconv_mono.on_off", 1 if ir_enabled and active_ir_path else 0)

    def _ensure_amp_controller(self, nam_path: str = "") -> Optional[Any]:
        '''Creates/grabs cached amp runtime helper for NAM control'''
        if ModelAmp is None:
            return None

        if self._amp_controller is None:
            if not AMP_DATA_PATH.exists():
                return None
            try:
                self._amp_controller = ModelAmp.from_json(
                    str(AMP_DATA_PATH),
                    name="amp",
                    mtype="Amp",
                    path=str(nam_path or ""),
                    sock=self._sock,
                )
            except Exception:
                self._amp_controller = None
                return None

        if self._amp_controller is not None and nam_path:
            self._amp_controller.nam_path = str(nam_path)
        return self._amp_controller

    def _clear_catalog_cache(self) -> None:
        '''Detach this board's catalog copy without invalidating the process snapshot.'''
        self._virtual_library = []
        self._catalog_by_id = {}
        self._catalog_by_name = {}

    def _known_effect_prefixes(self) -> set[str]:
        '''Collect every owned effect, including supported legacy NAM wrappers.'''
        # Guitarix outlives Houston and can retain a pedal removed from today's
        # catalogue. Legacy scenes can still address these wrappers, so both a
        # full reset and an authoritative rack claim must explicitly clear them.
        prefixes: set[str] = set(amp_models.MODEL_MODULES)
        # Both the retired graphic EQ and the fixed input gate live outside the drawer.
        prefixes.update(("graphiceq", "loop_input_gate"))
        prefixes.update(STANDALONE_NAM_FILE_PARAMETERS)
        for entry in self._virtual_library:
            if str(entry.get("type") or "").strip().lower() == "amp":
                continue
            metadata = entry.get("metadata")
            explicit_runtime_prefix = str(
                (metadata.get("runtime_gtx_prefix") or "")
                if isinstance(metadata, dict)
                else ""
            ).strip()
            if explicit_runtime_prefix:
                prefixes.add(explicit_runtime_prefix)
                continue
            for definition in entry.get("parameter_defs", []):
                if not isinstance(definition, dict):
                    continue
                gtx_name = str(definition.get("gtx_name") or "").strip()
                if "." not in gtx_name:
                    continue
                prefix = gtx_name.split(".", maxsplit=1)[0].strip()
                if prefix:
                    prefixes.add(RUNTIME_PLUGIN_PREFIX_OVERRIDES.get(prefix, prefix))
        return prefixes

    @staticmethod
    def _write_json(path: Path, payload: Any) -> None:
        '''Writes Pedalboard instance to .json'''
        path.parent.mkdir(parents=True, exist_ok=True)
        with open(path, "w", encoding="utf-8") as stream:
            dump(payload, stream, indent=4)

    def save(self, path: str | Path) -> None:
        '''Saves a Pedalboard instance'''
        payload = self.to_logical_list()
        for target in preset_save_targets(path):
            self._write_json(target, payload)

    @classmethod
    def load(cls, path: str | Path) -> "Pedalboard":
        '''Loads a pedalboard instance'''
        for candidate in preset_load_candidates(path):
            if not candidate.exists():
                continue
            with open(candidate, "r", encoding="utf-8") as stream:
                return cls.from_source(load(stream))
        return cls()

    def _coerce_virtual_pedal(self, source: Any, index: int) -> VirtualPedal:
        '''Converts supported pedal payloads to VirtualPedal TODO - Adding to the .jsons might make this redundant'''
        if isinstance(source, VirtualPedal):
            return source

        if isinstance(source, dict):
            return VirtualPedal.from_dict(dict(source), index)

        if ModelPedal is not None and isinstance(source, ModelPedal):
            payload = self._model_pedal_to_payload(source, index)
            return VirtualPedal.from_dict(payload, index)

        if hasattr(source, "to_dict") and callable(source.to_dict):
            payload = source.to_dict()
            if isinstance(payload, dict):
                payload = dict(payload)
                if "name" not in payload and hasattr(source, "name"):
                    payload["name"] = str(getattr(source, "name"))
                if "pots" not in payload and hasattr(source, "pots"):
                    payload["pots"] = list(getattr(source, "pots"))
                if "metadata" not in payload and hasattr(source, "metadata"):
                    payload["metadata"] = dict(getattr(source, "metadata"))
                return VirtualPedal.from_dict(payload, index)

        raise TypeError(f"Unsupported pedal payload type: {type(source)!r}")

    def _model_pedal_to_payload(self, model: Any, index: int) -> Dict[str, Any]:
        '''Normalises models/pedals/pedal.py objects to board payload format'''
        payload = model.to_dict() if hasattr(model, "to_dict") else {}
        if not isinstance(payload, dict):
            payload = {}

        metadata = dict(payload.get("metadata", {})) if isinstance(payload.get("metadata"), dict) else {}
        pots_source = payload.get("pots", getattr(model, "pots", []))
        pot_defs_with_values = self._from_pot_list(pots_source)

        parameter_defs = [
            {
                "key": entry["key"],
                "display_name": entry["display_name"],
                "label": entry["label"],
                "gtx_name": entry["gtx_name"],
                "pot_type": entry["pot_type"],
                "min": entry["min"],
                "max": entry["max"],
                "step": entry.get("step"),
            }
            for entry in pot_defs_with_values
        ]

        parameters: Dict[str, float] = {}
        for definition in pot_defs_with_values:
            minimum = safe_float(definition.get("min"), 0.0)
            maximum = safe_float(definition.get("max"), 1.0)
            gtx_name = str(definition.get("gtx_name") or "").strip()
            value = safe_float(
                definition.get("value"),
                self._resolve_default_parameter_value(
                    gtx_name,
                    minimum,
                    maximum,
                    str(definition.get("pot_type") or ""),
                    definition.get("step"),
                ),
            )
            parameters[str(definition.get("key"))] = coerce_parameter_value(
                value,
                minimum,
                maximum,
                definition.get("pot_type"),
                definition.get("step"),
            )

        gtx_prefix = str(payload.get("gtx_name") or getattr(model, "gtx_name", "")).strip()
        if gtx_prefix:
            metadata.setdefault("gtx_name", gtx_prefix)
        image_path = str(payload.get("image_path") or getattr(model, "image_path", "")).strip()
        if image_path:
            metadata.setdefault("image_path", image_path)

        pedal_name = str(payload.get("name") or getattr(model, "name", f"Pedal {index + 1}")).strip()
        pedal_id = str(payload.get("id") or metadata.get("source_id") or _slug(pedal_name))

        metadata.setdefault("source_id", pedal_id)
        metadata.setdefault("parameter_defs", deepcopy(parameter_defs))

        return {
            "id": pedal_id,
            "name": pedal_name,
            "type": str(payload.get("type") or "virtual"),
            "color": str(payload.get("color") or DEFAULT_PEDAL_COLOR),
            "shape": str(payload.get("shape") or "rounded"),
            "is_virtual": bool(payload.get("is_virtual", True)),
            "instance_id": str(payload.get("instance_id") or f"{pedal_id}-{index + 1}"),
            "parameters": parameters,
            "parameter_defs": parameter_defs,
            "metadata": metadata,
        }

    def _build_catalog_definitions(self) -> List[Dict[str, Any]]:
        '''Build the process catalog from JSON/default metadata exactly once.'''
        definitions: List[Dict[str, Any]] = []
        used_ids: set[str] = set()

        if PEDAL_DATA_DIR.exists():
            for path in sorted(PEDAL_DATA_DIR.glob("*.json")):
                category = _normalise_category(path.stem)
                if category == "amp":
                    continue
                color = CATEGORY_COLORS.get(category, DEFAULT_PEDAL_COLOR)
                with open(path, "r", encoding="utf-8") as stream:
                    payload = load(stream)

                entries: List[Dict[str, Any]]
                if isinstance(payload, list):
                    entries = [entry for entry in payload if isinstance(entry, dict)]
                elif isinstance(payload, dict):
                    entries = [payload]
                else:
                    entries = []

                for index, entry in enumerate(entries):
                    name = str(entry.get("name") or f"{path.stem} {index + 1}").strip()
                    if not name:
                        continue
                    display_category = "pitch" if name in PITCH_EFFECT_NAMES else category

                    parameter_defs = normalise_parameter_definitions(
                        self._from_pot_list(entry.get("pots"))
                    )
                    parameters = materialise_parameters(
                        self._build_default_parameter_map(parameter_defs),
                        parameter_defs,
                    )

                    base_id = entry.get("source_id") or f"{category}-{_slug(name)}"
                    pedal_id = base_id
                    suffix = 2
                    while pedal_id in used_ids:
                        pedal_id = f"{base_id}-{suffix}"
                        suffix += 1
                    used_ids.add(pedal_id)

                    entry_metadata = entry.get("metadata")
                    runtime_gtx_prefix = str(
                        entry.get("runtime_gtx_prefix")
                        or (
                            entry_metadata.get("runtime_gtx_prefix")
                            if isinstance(entry_metadata, dict)
                            else ""
                        )
                        or ""
                    ).strip()
                    if not runtime_gtx_prefix:
                        for definition in parameter_defs:
                            gtx_name = str(definition.get("gtx_name") or "").strip()
                            if "." not in gtx_name:
                                continue
                            parameter_prefix = gtx_name.split(".", maxsplit=1)[0].strip()
                            runtime_gtx_prefix = RUNTIME_PLUGIN_PREFIX_OVERRIDES.get(
                                parameter_prefix,
                                parameter_prefix,
                            )
                            if runtime_gtx_prefix:
                                break
                    metadata = {
                        "source_id": pedal_id,
                        "color": color,
                        "enabled": True,
                        "category_source": path.stem,
                    }
                    if not runtime_gtx_prefix:
                        raise ValueError(
                            f"Virtual effect {name!r} has no Guitarix runtime prefix"
                        )
                    metadata["runtime_gtx_prefix"] = runtime_gtx_prefix

                    definitions.append(
                        {
                            "id": pedal_id,
                            "name": name,
                            "type": display_category,
                            "color": color,
                            "shape": "rounded",
                            "is_virtual": True,
                            "enabled": True,
                            "parameters": parameters,
                            "parameter_defs": parameter_defs,
                            "metadata": metadata,
                        }
                    )

        definitions.extend(self._build_nam_amp_catalog(used_ids))

        return definitions

    def _ensure_catalog(self) -> None:
        '''Attach an isolated copy of the process-wide pedal metadata catalog.'''
        global _PROCESS_PEDAL_CATALOG

        if self._virtual_library:
            return

        with _PROCESS_PEDAL_CATALOG_LOCK:
            if _PROCESS_PEDAL_CATALOG is None:
                # The outer tuple prevents accidental resizing of the canonical
                # snapshot. Nested dictionaries remain private and are never
                # handed to callers; every board receives the deep copy below.
                _PROCESS_PEDAL_CATALOG = tuple(
                    deepcopy(entry) for entry in self._build_catalog_definitions()
                )
            definitions = list(deepcopy(_PROCESS_PEDAL_CATALOG))

        self._virtual_library = definitions
        self._catalog_by_id = {entry["id"]: entry for entry in self._virtual_library}
        # Fixed slot: resolve compact preset data without offering it in the drawer.
        self._catalog_by_id[INPUT_GATE_TEMPLATE["id"]] = INPUT_GATE_TEMPLATE
        self._catalog_by_name = {
            str(entry["name"]).strip().lower(): entry
            for entry in self._virtual_library
        }

    def _from_pot_list(self, source: Any) -> List[Dict[str, Any]]:
        '''Normalises pot list payloads into parameter definition dictionaries'''
        if not isinstance(source, list):
            return []
        output: List[Dict[str, Any]] = []
        seen_keys: set[str] = set()
        for index, pot in enumerate(source):
            if isinstance(pot, dict):
                explicit_key = str(pot.get("key") or "").strip()
                display_name = str(pot.get("display_name") or pot.get("name") or f"Param {index + 1}")
                gtx_name = str(pot.get("gtx_name") or "").strip()
                pot_type = str(pot.get("pot_type") or pot.get("type") or "Pot")
                step = pot.get("step")
                min_value = safe_float(pot.get("min_val", pot.get("min", 0.0)), 0.0)
                max_value = safe_float(pot.get("max_val", pot.get("max", 1.0)), 1.0)
                raw_default = pot.get("default_value", pot.get("default_val"))
                default_value = coerce_parameter_value(
                    raw_default
                    if isinstance(raw_default, (int, float))
                    else self._resolve_default_parameter_value(
                        gtx_name,
                        min_value,
                        max_value,
                        pot_type,
                        step,
                    ),
                    min_value,
                    max_value,
                    pot_type,
                    step,
                )
                if "value" in pot:
                    current_value = safe_float(pot.get("value"), default_value)
                else:
                    current_value = default_value
            else:
                if not hasattr(pot, "gtx_name") and not hasattr(pot, "display_name"):
                    continue
                explicit_key = str(getattr(pot, "key", "") or "").strip()
                display_name = str(getattr(pot, "display_name", getattr(pot, "name", f"Param {index + 1}")))
                gtx_name = str(getattr(pot, "gtx_name", "")).strip()
                pot_type = str(getattr(pot, "type", "Pot"))
                step = getattr(pot, "step", None)
                min_value = safe_float(getattr(pot, "min", 0.0), 0.0)
                max_value = safe_float(getattr(pot, "max", 1.0), 1.0)
                default_value = self._resolve_default_parameter_value(
                    gtx_name,
                    min_value,
                    max_value,
                    pot_type,
                    step,
                )
                if hasattr(pot, "get_actual_val") and callable(getattr(pot, "get_actual_val")):
                    current_value = safe_float(pot.get_actual_val(), default_value)
                elif hasattr(pot, "value"):
                    current_value = safe_float(getattr(pot, "value"), default_value)
                else:
                    current_value = default_value

            # Catalog JSON may deliberately use a stable UI/storage key that
            # differs from the display label (for example Dual Pitch's
            # `level1` is labelled "V1 Level"). Preserve that contract rather
            # than silently creating a second backend-only key.
            base_key = parameter_key(explicit_key or display_name, f"param_{index + 1}")
            key = base_key
            suffix = 2
            while key in seen_keys:
                key = f"{base_key}_{suffix}"
                suffix += 1
            seen_keys.add(key)
            output.append(
                {
                    "key": key,
                    "display_name": display_name,
                    "label": display_name,
                    "gtx_name": gtx_name,
                    "pot_type": pot_type,
                    "min": min_value,
                    "max": max_value,
                    "default_value": default_value,
                    "step": safe_float(step, 1.0) if step is not None else None,
                    "value": coerce_parameter_value(current_value, min_value, max_value, pot_type, step),
                    "steps": int(pot.get("positions", 128)) if isinstance(pot, dict) else int(getattr(pot, "positions", 128)),
                    **({"hidden": True} if (
                        pot.get("hidden") is True if isinstance(pot, dict) else getattr(pot, "hidden", False) is True
                    ) else {}),
                }
            )
        return output

    def _resolve_template(self, pedal: VirtualPedal) -> Optional[Dict[str, Any]]:
        '''Resolves catalog metadata for a pedal'''
        self._ensure_catalog()
        source_id = str(pedal.metadata.get("source_id") or pedal.id or "").strip()
        if source_id in self._catalog_by_id:
            return self._catalog_by_id[source_id]
        if pedal.id in self._catalog_by_id:
            return self._catalog_by_id[pedal.id]
        name_key = pedal.name.strip().lower()
        if name_key and name_key in self._catalog_by_name:
            return self._catalog_by_name[name_key]
        return None

    def _resolve_runtime_pedal(self, pedal: VirtualPedal, index: int) -> VirtualPedal:
        '''Merges runtime metadata (defs/defaults) into a pedal instance'''
        template = self._resolve_template(pedal)
        if template is not None:
            pedal.id = pedal.id or str(template.get("id") or f"virtual-{index + 1}")
            pedal.name = pedal.name or str(template.get("name") or f"Virtual {index + 1}")
            if pedal.type in ("", "virtual"):
                pedal.type = str(template.get("type") or "virtual")
            if pedal.color == DEFAULT_PEDAL_COLOR or not pedal.color:
                pedal.color = str(template.get("color") or DEFAULT_PEDAL_COLOR)
            pedal.shape = pedal.shape or str(template.get("shape") or "rounded")
            if not pedal.parameter_defs:
                pedal.parameter_defs = normalise_parameter_definitions(template.get("parameter_defs", []))
            elif pedal.id in {"neural-nam", "neural-snam", "neural-inline-ir"}:
                # Some older exports include an explicit list of the original controls.
                present = {d.get("gtx_name") for d in pedal.parameter_defs}
                pedal.parameter_defs.extend(deepcopy(d) for d in template.get("parameter_defs", [])
                                            if ".tone_" in d["gtx_name"] and d["gtx_name"] not in present)
            pedal.parameter_defs, pedal.parameters, pedal.metadata = migrate_tempo_controls(
                pedal.parameter_defs, pedal.parameters, pedal.metadata
            )
            pedal.parameter_defs = refresh_modulation_definitions(pedal.parameter_defs)
            pedal.parameter_defs = refresh_delay_definitions(pedal.parameter_defs)
            pedal.parameters = repair_digital_delay_defaults(pedal.parameter_defs, pedal.parameters)
            pedal.metadata.setdefault("source_id", str(template.get("id") or pedal.id))
            pedal.metadata.setdefault("color", pedal.color)
            pedal.enabled = bool(pedal.metadata.get("enabled", pedal.enabled))
            template_metadata = template.get("metadata")
            if isinstance(template_metadata, dict):
                for key, value in template_metadata.items():
                    pedal.metadata.setdefault(str(key), deepcopy(value))
        elif not pedal.parameter_defs and (
            str(pedal.name or "").strip().lower() == "snam"
            or str(pedal.metadata.get("source_id") or "").strip().lower() == "neural-snam"
        ):
            # SNAM was removed from the placement catalog, but old presets
            # retain enough transport metadata to remain editable.
            pedal.parameter_defs = normalise_parameter_definitions([
                {
                    "key": "input",
                    "display_name": "Input",
                    "label": "Input",
                    "gtx_name": "snam.input",
                    "pot_type": "Pot",
                    "min": -20.0,
                    "max": 6.0,
                },
                {
                    "key": "output",
                    "display_name": "Output",
                    "label": "Output",
                    "gtx_name": "snam.output",
                    "pot_type": "Pot",
                    "min": -20.0,
                    "max": 6.0,
                },
            ])
        elif not pedal.parameter_defs and pedal.parameters:
            fallback_defs: List[Dict[str, Any]] = []
            amp_keys = {d["key"] for d in self._load_virtual_amp_parameter_defs()} if pedal.type == "amp" else set()
            for key in sorted(pedal.parameters.keys()):
                if key in amp_keys:
                    continue
                fallback_defs.append(
                    {
                        "key": parameter_key(key, "param"),
                        "display_name": key.replace("_", " ").title(),
                        "label": key.replace("_", " ").title(),
                        "gtx_name": key if "." in key else "",
                        "pot_type": "Pot",
                        "min": 0.0,
                        "max": 1.0,
                    }
                )
            pedal.parameter_defs = normalise_parameter_definitions(fallback_defs)

        if not pedal.instance_id.strip():
            pedal.instance_id = f"{pedal.id or 'virtual'}-{index + 1}"

        if pedal.type == "amp":
            legacy_nam_path = self._extract_nam_path(pedal)
            pedal.metadata[AMP_STAGE_CONFIG_KEY] = normalise_amp_stage_config(
                pedal.metadata.get(AMP_STAGE_CONFIG_KEY),
                legacy_nam_path,
            )
            raw_parameters = dict(pedal.parameters)
            raw_tokens = {parameter_token(key) for key in raw_parameters}
            for transport_name, canonical_key in MNAM_PARAMETER_KEY_BY_GTX.items():
                if transport_name in raw_parameters:
                    raw_parameters[canonical_key] = raw_parameters[transport_name]
            if not raw_tokens.intersection({"mnaminput", "mnamgaina", "gaina"}):
                for legacy_name in ("nam.input", "nam_input"):
                    if legacy_name in raw_parameters:
                        raw_parameters["mnam_gain_a"] = raw_parameters[legacy_name]
                        break
            if not raw_tokens.intersection({"mnamoutput", "mnammaster"}):
                for legacy_name in ("nam.output", "nam_output"):
                    if legacy_name in raw_parameters:
                        raw_parameters["mnam_master"] = raw_parameters[legacy_name]
                        break
            pedal.parameters = {
                key: value
                for key, value in raw_parameters.items()
                if (
                    str(key).strip().lower() not in LEGACY_NAM_PARAMETER_ALIASES
                    and str(key).strip().lower() not in MNAM_PARAMETER_KEY_BY_GTX
                )
            }
            amp_stage_defs = self._load_virtual_amp_parameter_defs()
            pedal.parameter_defs = [
                deepcopy(definition)
                for definition in pedal.parameter_defs
                if (
                    not str(definition.get("gtx_name") or "").strip().lower().startswith("nam.")
                    and str(definition.get("key") or "").strip().lower() not in {"nam_input", "nam_output"}
                )
            ]
            existing_tokens = {
                str(definition.get("gtx_name") or definition.get("key") or "").strip()
                for definition in pedal.parameter_defs
                if str(definition.get("gtx_name") or definition.get("key") or "").strip()
            }
            next_defs = deepcopy(pedal.parameter_defs)
            for definition in amp_stage_defs:
                token = str(definition.get("gtx_name") or definition.get("key") or "").strip()
                if token and token in existing_tokens:
                    continue
                next_defs.append(deepcopy(definition))
                if token:
                    existing_tokens.add(token)
            pedal.parameter_defs = next_defs

        if pedal.type == "amp":
            self._configure_amp_model_parameters(pedal, prefer_parameters=True)
        pedal.parameter_defs = normalise_parameter_definitions(pedal.parameter_defs)
        pedal.metadata["enabled"] = bool(pedal.enabled)
        # materialise_parameters supplies definition defaults itself. Feeding
        # synthetic defaults into its raw input can mask a legacy alias with a
        # real saved value (for example level1=61 behind old v1_level metadata).
        pedal.parameters = materialise_parameters(
            pedal.parameters, pedal.parameter_defs, split_amp=pedal.type == "amp",
        )
        if pedal.parameter_defs:
            pedal.metadata["parameter_defs"] = deepcopy(pedal.parameter_defs)
        return pedal

    def _notify_set(self, parameter_name: str, value: Any) -> None: # TODO: Length seems excessive
        '''Queue a scene write, or send a legacy notification outside scene sync.'''
        if not self._runtime_enabled:
            return
        if self._sock is None:
            return
        # The input gate uses normal scene bypass/residency, but its native
        # input position is fixed and it has no Guitarix rack window.
        if parameter_name in {"ui.loop_input_gate", "loop_input_gate.position", "loop_input_gate.pp"}:
            return
        if parameter_name in LEGACY_NOOP_GTX_PARAMETER_IDS:
            return
        if isinstance(value, bool):
            payload_value: Any = 1 if value else 0
        elif isinstance(value, int):
            payload_value = int(value)
        elif isinstance(value, float):
            payload_value = float(value)
        else:
            payload_value = value
        if self._scene_parameter_pairs is not None:
            self._scene_parameter_pairs.extend((parameter_name, payload_value))
            return
        if not hasattr(self._sock, "notify"):
            return
        self._sock.notify("set", [parameter_name, payload_value])

    @staticmethod
    def _runtime_parameter_targets(parameter_name: str) -> tuple[str, ...]:
        '''Return all Guitarix parameters that should receive one logical value.'''
        name = str(parameter_name or "").strip()
        if not name:
            return ()
        if name.startswith("jconv_mono.tone_"):
            return (name, name.replace("jconv_mono.", "cab."))
        return AMP_HEAD_PARAMETER_TARGET_ALIASES.get(name, (name,))

    @staticmethod
    def _amp_controller_transport_value(controller: Any, parameter_name: str, value: Any) -> Any:
        '''Preserve the amp controller's existing 7-bit pot quantisation in a batch.'''
        try:
            quantize = getattr(controller, "quantize_pot_value")
            return quantize(parameter_name, value)
        except (AttributeError, TypeError, ValueError):
            return value

    def _mirror_amp_controller_write(
        self,
        controller: Any,
        parameter_name: str,
        value: Any,
    ) -> None:
        '''Mirror an amp write locally only after its transport has succeeded.'''
        mirror = getattr(controller, "mirror_pot_value", None)
        if not callable(mirror):
            return
        if self._scene_parameter_pairs is not None:
            if self._scene_amp_controller_mirrors is None:
                raise RuntimeError("Missing amp mirrors for active Guitarix scene transaction")
            self._scene_amp_controller_mirrors.append((controller, parameter_name, value))
            return
        mirror(parameter_name, value)

    def _set_amp_head_parameter(
        self,
        parameter_name: str,
        value: float,
        *,
        controller: Any = None,
        force_transport: bool = False,
    ) -> None:
        '''Set a Guitarix amp-head parameter through the controller when available.'''
        active_controller = controller if controller is not None else self._ensure_amp_controller("")
        for runtime_name in self._runtime_parameter_targets(parameter_name):
            payload_value = value
            if (
                active_controller is not None
                and self._scene_parameter_pairs is not None
                and not force_transport
            ):
                payload_value = self._amp_controller_transport_value(
                    active_controller,
                    runtime_name,
                    value,
                )
            if (
                active_controller is not None
                and not force_transport
                and self._scene_parameter_pairs is None
            ):
                try:
                    active_controller.set_pot(runtime_name, value)
                    continue
                except Exception:
                    pass
            self._notify_set(runtime_name, payload_value)
            if active_controller is not None:
                self._mirror_amp_controller_write(
                    active_controller,
                    runtime_name,
                    payload_value,
                )

    def _apply_amp_head_overrides(self) -> None:
        '''Reapply mixer-owned amp-head settings after amp activation/default loads.'''
        if not self._runtime_enabled or not self._amp_head_overrides:
            return
        controller = self._ensure_amp_controller("")
        for parameter_name, value in self._amp_head_overrides.items():
            if self._curated_amp_pedal() is not None and set(self._runtime_parameter_targets(parameter_name)).intersection({"amp2.stage1.Pregain", "amp2.stage2.gain1"}):
                continue
            self._set_amp_head_parameter(
                parameter_name,
                value,
                controller=controller,
                force_transport=parameter_name in self._preview_dirty_amp_head,
            )
            self._preview_dirty_amp_head.discard(parameter_name)

    def _extract_gtx_prefix(self, pedal: VirtualPedal) -> str:
        '''Extracts the Guitarix plugin prefix for a pedal'''
        explicit_runtime_prefix = str(
            pedal.metadata.get("runtime_gtx_prefix")
            or pedal.extra.get("runtime_gtx_prefix")
            or ""
        ).strip()
        if explicit_runtime_prefix:
            return explicit_runtime_prefix

        def runtime_prefix(parameter_prefix: str) -> str:
            clean_prefix = str(parameter_prefix or "").strip()
            return RUNTIME_PLUGIN_PREFIX_OVERRIDES.get(clean_prefix, clean_prefix)

        for definition in pedal.parameter_defs:
            gtx_name = str(definition.get("gtx_name") or "").strip()
            if "." in gtx_name:
                return runtime_prefix(gtx_name.split(".", maxsplit=1)[0])
        for key in pedal.parameters:
            if "." in key:
                return runtime_prefix(key.split(".", maxsplit=1)[0])
        metadata_gtx = str(pedal.metadata.get("gtx_name") or "").strip()
        if metadata_gtx:
            return runtime_prefix(metadata_gtx.split(".", maxsplit=1)[0])
        extra_gtx = str(pedal.extra.get("gtx_name") or "").strip()
        if extra_gtx:
            return runtime_prefix(extra_gtx.split(".", maxsplit=1)[0])
        name = str(pedal.name or "").strip().lower()
        source_id = str(pedal.metadata.get("source_id") or "").strip().lower()
        for candidate in (name, source_id.removeprefix("neural-")):
            if candidate in STANDALONE_NAM_FILE_PARAMETERS:
                return candidate
        return ""

    def _set_scene_resident(self, prefix: str, resident: bool) -> None:
        '''Keep a prepared module in Guitarix's transparent resident chain.'''
        parameter_name = f"{str(prefix or '').strip()}.scene_resident"
        if parameter_name.startswith("."):
            return
        known = getattr(self._sock, "parameter_ids", None)
        if not isinstance(known, (set, frozenset)) or parameter_name not in known:
            # Mixed-version deployment: retain the existing ramping path until
            # the matching Guitarix build is installed. An unavailable
            # parameter-list handshake is not positive feature detection.
            return
        self._notify_set(parameter_name, 1 if resident or (
            self._retain_bypassed_plugins and prefix in self._prepared_amp_model_modules
        ) else 0)

    def _apply_prepared_amp_modules(self, previous: set[str], *, force: bool) -> None:
        '''Materialise all built-in recipes in the song without enabling them.'''
        known = getattr(self._sock, "parameter_ids", None) or set()
        effect_prefixes = {
            self._extract_gtx_prefix(pedal) for pedal in self.pedals if pedal.type != "amp"
        }
        for prefix in sorted(previous - self._prepared_amp_model_modules):
            if prefix not in self._active_amp_model_modules and prefix not in effect_prefixes:
                self._set_scene_resident(prefix, False)
        additions = self._prepared_amp_model_modules if force else self._prepared_amp_model_modules - previous
        for offset, prefix in enumerate(sorted(additions)):
            if f"{prefix}.scene_resident" not in known:
                continue
            # Existing logical effects and the currently selected recipe keep
            # their order and audible state. New recipes are bypassed, warm
            # objects in the same resident chain as ordinary song effects.
            if prefix not in self._active_amp_model_modules and prefix not in effect_prefixes and prefix not in AMP_SCENE_RESIDENT_PREFIXES:
                self._notify_set(f"ui.{prefix}", 1)
                self._notify_set(f"{prefix}.pp", 0)
                self._notify_set(f"{prefix}.position", max(1, self._base_amp_chain_position) + offset)
                self._notify_set(f"{prefix}.on_off", 0)
            self._set_scene_resident(prefix, True)

    def _set_amp_scene_resident(self, resident: bool) -> None:
        '''Apply song residency to the complete split amp processing chain.'''
        for prefix in (*AMP_SCENE_RESIDENT_PREFIXES, *self._active_amp_model_modules):
            self._set_scene_resident(prefix, resident)

    def _activate_pedal(self, pedal: VirtualPedal, index: int) -> None:
        '''Enables a pedal plugin inside Guitarix'''
        if pedal.type == "amp":
            self._activate_amp(pedal, index)
            return

        prefix = self._extract_gtx_prefix(pedal)
        if not prefix:
            return
        # Some Guitarix modules only become editable after UI + on_off are explicit.
        self._notify_set(f"ui.{prefix}", 1)
        self._notify_set(f"{prefix}.position", int(index + 1))
        if self._curated_amp_pedal() is not None:
            self._notify_set(f"{prefix}.pp", 1)
        if self._retain_bypassed_plugins:
            self._set_scene_resident(prefix, True)
        if self._standalone_nam_prefix(pedal):
            resolved_path = self._apply_standalone_nam_file(pedal)
            self._set_standalone_nam_enabled(pedal, bool(resolved_path))
        elif prefix == "ltvir_dual":
            self._send_dual(pedal)
        elif prefix == "ltvir":
            self._set_modulation_bank(pedal)
        elif prefix == "inline_ir":
            self._set_inline_ir(pedal)
        else:
            self._notify_set(f"{prefix}.on_off", 1)
        if prefix == "smbPitchShift":
            self._notify_set("smbPitchShift.latency", 1)

    @staticmethod
    def _modulation_bank(pedal):
        path = Path(str(pedal.metadata.get("ltvir_path") or ""))
        if (path.parent.resolve() != (LOCAL_DATA_DIR / "LTVIR").resolve()
                or not valid_modulation_bank(path)):
            raise ValueError(f"Missing or incomplete modulation capture: {pedal.name}. Restore it or select another.")
        return str(path.resolve())

    def _check_dual_support(self) -> None:
        known = getattr(self._sock, "parameter_ids", None) or ()
        if not {"ltvir_dual.prepare", "ltvir_dual.commit"}.issubset(known):
            raise ValueError("This Guitarix build does not support Dual Modulation Capture.")

    def _send_dual(self, pedal: VirtualPedal, *, prepare: bool = False) -> None:
        """Activate both capture paths and their controls in one generation."""
        self._check_dual_support()
        self._dual_generation = getattr(self, "_dual_generation", 0) % 16777215 + 1
        descriptor = dict(pedal._dual_banks, version=1, generation=self._dual_generation,
                          controls=pedal.parameters)
        self._notify_set("ltvir_dual.prepare" if prepare else "ltvir_dual.commit",
                         dumps(descriptor, allow_nan=False, separators=(",", ":")))
        if not prepare:
            self._notify_set("ltvir_dual.on_off", 1)

    def _set_modulation_bank(self, pedal):
        known = getattr(self._sock, "parameter_ids", None)
        if known and "ltvir.bank" not in known:
            raise ValueError("This Guitarix build does not support Modulation Capture.")
        self._notify_set("ltvir.bank", self._modulation_bank(pedal))
        self._notify_set("ltvir.on_off", 1)

    def _set_inline_ir(self, pedal):
        path = self._resolve_stage_file(pedal.metadata.get("ir_path"), IR_FILE_EXTENSIONS)
        if path and not getattr(pedal, "_profile_bypass", ""):
            self._notify_set("inline_ir.convolver", self._build_jconv_payload(path))
            self._notify_set("inline_ir.on_off", 1)
        else:
            self._notify_set("inline_ir.on_off", 0)

    def _bypass_pedal(self, pedal: VirtualPedal) -> None:
        '''Bypass a resident plugin without removing its Guitarix object.'''
        if pedal.type == "amp":
            self._disable_amp_model_modules()
            self._notify_set("amp.tonestack.on_off", 0)
            self._notify_set(f"{NAM_PLUGIN_PREFIX}.on_off", 0)
            self._notify_set("jconv_mono.on_off", 0)
            if "cab.on_off" in (getattr(self._sock, "parameter_ids", None) or set()):
                self._notify_set("cab.on_off", 0)
            # The selected built-in head is independent of the rackable
            # tonestack/MNAM/IR stages.  Without this write, bypassing an amp
            # whose head is not already ``No Amp`` leaves that head audible in
            # the next resident scene.
            self._notify_set("tube.select", NOAMP_TUBE_INDEX)
            self._notify_set("ampstack.on_off", 0)
            self._set_amp_auxiliary_modules(False, max(1, self._base_amp_chain_position))
            return
        prefix = self._extract_gtx_prefix(pedal)
        if self._amp_owns_module(prefix):
            return
        if not prefix:
            return
        self._notify_set(f"ui.{prefix}", 1)
        self._notify_set(f"{prefix}.on_off", 0)

    def _set_resident_effect_enabled(self, pedal: VirtualPedal, enabled: bool) -> None:
        '''Toggle an already materialised pooled effect without replaying UI/order writes.'''
        prefix = self._extract_gtx_prefix(pedal)
        if self._amp_owns_module(prefix):
            return
        if not prefix or pedal.type == "amp":
            return
        self._set_scene_resident(prefix, True)
        if prefix == "ltvir_dual" and enabled:
            self._send_dual(pedal)
            return
        if prefix == "ltvir" and enabled:
            self._set_modulation_bank(pedal)
            return
        if prefix == "inline_ir" and enabled:
            self._set_inline_ir(pedal)
            return
        if self._standalone_nam_prefix(pedal):
            has_model = bool(
                str(
                    pedal.metadata.get("nam_path")
                    or pedal.extra.get("nam_path")
                    or ""
                ).strip()
            )
            self._set_standalone_nam_enabled(
                pedal,
                bool(enabled) and has_model,
            )
        else:
            self._notify_set(f"{prefix}.on_off", 1 if enabled else 0)

    def _materialize_bypassed_pedal(self, pedal: VirtualPedal, index: int) -> None:
        '''Create one pooled plugin in Guitarix and leave it bypassed.'''
        if pedal.type == "amp":
            if amp_models.model_for_id(self._amp_stage_config(pedal)["head"].get("modelId")) and not pedal.enabled:
                return
            self._apply_amp_stage_config(pedal, index)
            self._bypass_pedal(pedal)
            return
        prefix = self._extract_gtx_prefix(pedal)
        if self._amp_owns_module(prefix):
            return
        if not prefix:
            return
        self._notify_set(f"ui.{prefix}", 1)
        self._notify_set(f"{prefix}.position", int(index + 1))
        if self._curated_amp_pedal() is not None:
            self._notify_set(f"{prefix}.pp", 1)
        self._set_scene_resident(prefix, True)
        if self._standalone_nam_prefix(pedal):
            self._apply_standalone_nam_file(pedal)
        self._notify_set(f"{prefix}.on_off", 0)
        if prefix == "smbPitchShift":
            self._notify_set("smbPitchShift.latency", 1)

    def _set_pedal_position(self, pedal: VirtualPedal, index: int) -> None:
        '''Updates pedal order position in Guitarix'''
        if pedal.type == "amp":
            if amp_models.model_for_id(self._amp_stage_config(pedal)["head"].get("modelId")):
                if not pedal.enabled:
                    return
                self._apply_curated_amp_head(pedal, index + 1)
            else:
                self._set_amp_stage_positions(index + 1)
            return

        prefix = self._extract_gtx_prefix(pedal)
        if not prefix or self._amp_owns_module(prefix):
            return
        self._notify_set(f"{prefix}.position", int(index + 1))
        if self._curated_amp_pedal() is not None:
            self._notify_set(f"{prefix}.pp", 1)

    def _deactivate_pedal(self, pedal: VirtualPedal) -> None:
        '''Disables a pedal plugin inside Guitarix'''
        if pedal.type == "amp":
            self._deactivate_amp()
            return

        prefix = self._extract_gtx_prefix(pedal)
        if self._amp_owns_module(prefix):
            return
        if not prefix:
            return
        self._set_scene_resident(prefix, False)
        self._notify_set(f"{prefix}.on_off", 0)
        self._notify_set(f"ui.{prefix}", 0)

    def _activate_amp(self, pedal: VirtualPedal, index: int) -> None:
        '''Enables amp modules and applies split stage configuration.'''
        self._boot_amp_visible = False
        self._notify_set(f"{NAM_PLUGIN_PREFIX}.on_off", 0)
        self._notify_set(f"ui.{NAM_PLUGIN_PREFIX}", 0)
        self._notify_set(f"{LEGACY_RTNAM_PLUGIN_PREFIX}.on_off", 0)
        self._notify_set(f"ui.{LEGACY_RTNAM_PLUGIN_PREFIX}", 0)
        self._apply_amp_stage_config(pedal, index)

    def _deactivate_amp(self, *, reapply_base_chain: bool = True) -> None:
        '''Disables amp modules'''
        self._boot_amp_visible = False
        self._disable_amp_model_modules()
        controller = self._ensure_amp_controller("")
        if controller is not None:
            # This legacy helper sends notifications directly instead of
            # joining our batch. It must obey the same firmware mute barrier.
            if self._pending_owner_reset:
                self._flush_scene_parameter_transaction()
            if self._before_scene_commit is not None:
                self._before_scene_commit()
            try:
                controller.remove()
            except Exception:
                pass

        self._notify_set("jconv.on_off", 0)
        self._notify_set("ui.jconv", 0)
        if "cab.on_off" in (getattr(self._sock, "parameter_ids", None) or set()):
            self._notify_set("cab.on_off", 0)
        if not reapply_base_chain:
            self._set_amp_scene_resident(False)
        if reapply_base_chain:
            self._apply_base_amp_chain(1)

    def _find_parameter_definition(self, pedal: VirtualPedal, parameter_name: str) -> Optional[Dict[str, Any]]:
        '''Matches a parameter key/label/gtx name to its definition'''
        resolved_name = parameter_name
        if pedal.type == "amp":
            resolved_name = LEGACY_NAM_PARAMETER_ALIASES.get(
                str(parameter_name or "").strip().lower(),
                parameter_name,
            )
        needle = parameter_token(resolved_name)
        if not needle:
            return None

        def tokens(definition):
            gtx_name = str(definition.get("gtx_name") or "")
            return (parameter_token(str(name or "")) for name in (
                definition.get("key"), definition.get("display_name"),
                definition.get("label"), gtx_name, gtx_name.rsplit(".", 1)[-1],
            ))

        definitions = pedal.parameter_defs
        memo = _SYNC_ASSET_MEMO.get()
        if memo is None:
            return next((definition for definition in definitions if needle in tokens(definition)), None)

        # The board can write every parameter during one sync. Build the same
        # first-match alias lookup once, separately for each definition list.
        indexes = memo["parameter_definitions"]
        key = id(definitions)
        if key not in indexes:
            by_token = {}
            for definition in definitions:
                for token in tokens(definition):
                    by_token.setdefault(token, definition)
            # Retaining the list prevents object ID reuse within this sync.
            indexes[key] = (definitions, by_token)
        return indexes[key][1].get(needle)

    def _apply_changed_pedal_parameters(self, previous: VirtualPedal, pedal: VirtualPedal) -> None:
        '''Apply only parameter values that changed between two stack snapshots.'''
        changed = False
        for key, value in list(pedal.parameters.items()):
            dirty_key = (pedal.instance_id, key)
            if previous.parameters.get(key) == value and dirty_key not in self._preview_dirty_parameters:
                continue
            self.set_parameter(pedal.instance_id, key, value, _force=True)
            changed = True
        if changed and pedal.type == "amp":
            # A changed amp pot can share a Guitarix control with the mixer.
            # Preserve the same mixer precedence as a complete amp load.
            self._apply_amp_head_overrides()

    def _apply_pedal_parameters(self, pedal: VirtualPedal) -> None:
        '''Applies a pedal's current parameter values to Guitarix'''
        for key, value in list(pedal.parameters.items()):
            self.set_parameter(pedal.instance_id, key, value, _force=True)
        if pedal.type == "amp":
            self._apply_amp_head_overrides()
