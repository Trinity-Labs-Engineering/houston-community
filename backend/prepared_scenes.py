"""Revisioned, song-scoped preset scenes prepared for the runtime hot path.

The browser-facing RPC layer owns storage/path policy and supplies merged
presets to this module.  This module owns the atomic bank lifetime, immutable
activation snapshots, and the small amount of compilation needed to turn a
merged :class:`Preset` payload into the existing preset-scene activation
contract.
"""

from __future__ import annotations

from collections import OrderedDict
from copy import deepcopy
from dataclasses import dataclass, replace
from datetime import datetime, timezone
from hashlib import sha256
import json
from pathlib import Path
import threading
from time import perf_counter
from typing import Any, Callable, Iterable

from models.objects.base.mixer import Mixer
from models.objects.base.lib.modulation_bank import refinement_folder
from .artemis_acp_runtime import midi_send_commands_from_preset
from .preset_firmware import preset_settings_from_payload
from .virtual_splits import split_inputs


MAX_PREPARED_SCENE_SLOTS = 5
# Five current presets plus the previous/next defaults fit the 32-resource
# preparation protocol even with four distinct NAM graphs in every scene.
# Whole-setlist residency grows without bound on the 2 GB production device.
MAX_PREPARED_ADJACENT_SCENES = 2
MAX_CACHED_PREPARED_SCENES = 256
MAX_CACHED_RESOURCE_IDENTITIES = 256
SceneStackCompiler = Callable[
    [dict[str, list[dict[str, Any]]], dict[str, list[list[dict[str, Any]]]]],
    dict[str, Any],
]
_PREPARED_AMP_RESOURCE_FIELDS = {
    "nam": ("fileA", "fileB"),
    "ir": ("cabFile", "micFile"),
}


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


def _normalise_path(value: Any) -> str:
    text = str(value or "").strip()
    if not text:
        return ""
    return str(Path(text).expanduser().resolve())


def _normalise_revision(value: Any) -> str | int:
    if isinstance(value, bool) or not isinstance(value, (str, int)):
        raise ValueError("revision must be a non-empty string or integer.")
    if isinstance(value, str):
        value = value.strip()
        if not value:
            raise ValueError("revision must be a non-empty string or integer.")
    return value


def _normalise_song_id(value: Any) -> str:
    song_id = str(value or "").strip()
    if not song_id:
        raise ValueError("songId is required.")
    return song_id


def _normalise_slots(values: Iterable[Any]) -> tuple[str, ...]:
    paths = [_normalise_path(value) for value in values]
    if len(paths) > MAX_PREPARED_SCENE_SLOTS:
        raise ValueError(
            f"presetPaths may contain at most {MAX_PREPARED_SCENE_SLOTS} entries."
        )
    paths.extend("" for _ in range(MAX_PREPARED_SCENE_SLOTS - len(paths)))
    return tuple(paths)


def _normalise_deleted_slots(values: Iterable[Any]) -> frozenset[int]:
    deleted: set[int] = set()
    for value in values:
        try:
            slot = int(value)
        except (TypeError, ValueError) as exc:
            raise ValueError("deletedSlots entries must be integers.") from exc
        if slot < 1 or slot > MAX_PREPARED_SCENE_SLOTS:
            raise ValueError(
                f"deletedSlots entries must be in the range 1..{MAX_PREPARED_SCENE_SLOTS}."
            )
        deleted.add(slot)
    return frozenset(deleted)


@dataclass(frozen=True)
class _AdjacentSceneRequest:
    song_id: str
    revision: str | int
    slot: int
    path: str
    preset_paths: tuple[str, ...]
    deleted_slots: frozenset[int]


def _normalise_adjacent_scenes(values: Iterable[Any]) -> tuple[_AdjacentSceneRequest, ...]:
    """Validate the other songs prepared with a setlist generation."""

    requests: list[_AdjacentSceneRequest] = []
    seen: set[tuple[str, str | int, int]] = set()
    for value in values:
        if not isinstance(value, dict):
            raise ValueError("adjacentScenes entries must be objects.")
        song_id = _normalise_song_id(value.get("songId", value.get("song_id")))
        revision = _normalise_revision(value.get("revision"))
        try:
            slot = int(value.get("slot"))
        except (TypeError, ValueError) as exc:
            raise ValueError(
                "adjacentScenes slot must be an integer in the range 1..5."
            ) from exc
        if slot < 1 or slot > MAX_PREPARED_SCENE_SLOTS:
            raise ValueError(
                "adjacentScenes slot must be an integer in the range 1..5."
            )
        raw_paths = value.get("presetPaths", value.get("preset_paths"))
        if raw_paths is None:
            raw_paths = ["" for _ in range(MAX_PREPARED_SCENE_SLOTS)]
        if not isinstance(raw_paths, list):
            raise ValueError("adjacentScenes presetPaths must be an array.")
        preset_paths = list(_normalise_slots(raw_paths))
        deleted_slots = _normalise_deleted_slots(
            value.get("deletedSlots", value.get("deleted_slots", []))
        )
        path = _normalise_path(value.get("presetPath", value.get("preset_path")))
        if not path and preset_paths[slot - 1]:
            path = preset_paths[slot - 1]
        if not path:
            raise ValueError("adjacentScenes presetPath is required.")
        if not preset_paths[slot - 1]:
            preset_paths[slot - 1] = path
        elif preset_paths[slot - 1] != path:
            raise ValueError(
                "adjacentScenes presetPath must match presetPaths at its active slot."
            )
        if slot in deleted_slots:
            raise ValueError("adjacentScenes active slot cannot be deleted.")
        key = (song_id, revision, slot)
        if key in seen:
            continue
        seen.add(key)
        requests.append(
            _AdjacentSceneRequest(
                song_id=song_id,
                revision=revision,
                slot=slot,
                path=path,
                preset_paths=tuple(preset_paths),
                deleted_slots=deleted_slots,
            )
        )
    if len(requests) > MAX_PREPARED_ADJACENT_SCENES:
        raise ValueError(
            "adjacentScenes may contain at most "
            f"{MAX_PREPARED_ADJACENT_SCENES} entries."
        )
    return tuple(requests)


def _stack(source: Any) -> list[dict[str, Any]]:
    if isinstance(source, dict):
        source = source.get("virtual_stack", source.get("pedals", []))
    if not isinstance(source, list):
        return []
    return [deepcopy(entry) for entry in source if isinstance(entry, dict)]


def _virtual_stacks(merged: dict[str, Any]) -> dict[str, list[dict[str, Any]]]:
    """Resolve both lanes from merged dependencies with legacy fallbacks."""

    configs = merged.get("virtual_configs")
    configs = configs if isinstance(configs, dict) else {}
    stored = merged.get("virtual_stacks")
    stored = stored if isinstance(stored, dict) else {}

    primary_config = configs.get("primary")
    primary = _stack(primary_config)
    if not primary:
        primary = _stack(merged.get("virtual_stack"))
    if not primary:
        primary = _stack(stored.get("primary"))

    # Schema-1 used a separate fixed stack.  Newer dependency documents may
    # expose the same lane as a named virtual config.
    fixed = _stack(configs.get("fixed"))
    if not fixed:
        fixed = _stack(merged.get("virtual_stack_fixed"))
    primary.extend(fixed)

    secondary = _stack(configs.get("secondary"))
    if not secondary:
        secondary = _stack(stored.get("secondary"))
    if not secondary:
        metadata = merged.get("metadata")
        metadata = metadata if isinstance(metadata, dict) else {}
        ui_state = metadata.get("ui_state")
        ui_state = ui_state if isinstance(ui_state, dict) else {}
        secondary = _stack(ui_state.get("virtual_loop_2_stack"))

    return {"primary": primary, "secondary": secondary}


def _channel_by_strip(
    channels: list[dict[str, Any]],
    strip_id: str,
    fallback_index: int,
) -> dict[str, Any]:
    for channel in channels:
        if str(channel.get("strip_id", "")).strip().lower() == strip_id:
            return channel
    if 0 <= fallback_index < len(channels):
        return channels[fallback_index]
    return {}


def _is_simple_preset(merged: dict[str, Any]) -> bool:
    """Whether the preset intentionally has no Bus B signal path."""

    metadata = merged.get("metadata")
    metadata = metadata if isinstance(metadata, dict) else {}
    ui_state = metadata.get("ui_state")
    ui_state = ui_state if isinstance(ui_state, dict) else {}
    return ui_state.get("path_b_mode", metadata.get("path_b_mode")) == "choose"


def _mixer_projection(
    merged: dict[str, Any],
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], dict[str, bool]]:
    simple_preset = _is_simple_preset(merged)
    source = merged.get("mixer")
    if not isinstance(source, dict):
        return [], ([{"bus": "b", "mute": True}] if simple_preset else []), {}

    mixer = Mixer.from_dict(source)
    channels = [entry for entry in mixer.channels if isinstance(entry, dict)]
    virtual_levels: list[dict[str, Any]] = []
    for fallback_index, strip_id in (
        (0, "virtual-loop-in-1"),
        (1, "virtual-loop-in-2"),
        (4, "virtual-loop-out-1"),
        (5, "virtual-loop-out-2"),
    ):
        channel = _channel_by_strip(channels, strip_id, fallback_index)
        if channel:
            virtual_levels.append(
                {
                    "stripId": strip_id,
                    "level": channel.get("level", 0),
                }
            )

    mixer_targets: list[dict[str, Any]] = []
    bus_b_target_added = False
    for fallback_index, strip_id, bus in (
        (2, "bus-a-gain", "a"),
        (3, "bus-b-gain", "b"),
    ):
        channel = _channel_by_strip(channels, strip_id, fallback_index)
        if not channel:
            if bus == "b" and simple_preset:
                mixer_targets.append({"bus": "b", "mute": True})
                bus_b_target_added = True
            continue
        try:
            db_value = float(channel.get("db"))
        except (TypeError, ValueError):
            db_value = Mixer.runtime_level_to_display_db(
                strip_id,
                channel.get("level", 0),
            )
        mixer_targets.append(
            {
                "bus": bus,
                "attenuationDb": round(max(0.0, -db_value), 2),
                "mute": bool(channel.get("mute", False)) or (simple_preset and bus == "b"),
            }
        )
        bus_b_target_added = bus_b_target_added or bus == "b"

    if simple_preset and not bus_b_target_added:
        mixer_targets.append({"bus": "b", "mute": True})

    metadata = mixer.metadata if isinstance(mixer.metadata, dict) else {}
    route_flags = {
        "globalMute": bool(mixer.global_mute),
        "busBPhaseInvert": bool(metadata.get("bus_b_phase_invert", False)),
    }
    return virtual_levels, mixer_targets, route_flags


def _expression_assignments(merged: dict[str, Any]) -> dict[str, Any]:
    """Project preset-scoped expression bindings for the activation hot path."""

    source = merged.get("mixer")
    if not isinstance(source, dict):
        return {"mixer": {}}
    mixer = Mixer.from_dict(source)
    metadata = mixer.metadata if isinstance(mixer.metadata, dict) else {}
    assignments = metadata.get("expression_assignments")
    return {
        "mixer": deepcopy(assignments) if isinstance(assignments, dict) else {},
    }


def _control_outputs(merged: dict[str, Any]) -> dict[int, bool]:
    metadata = merged.get("metadata")
    metadata = metadata if isinstance(metadata, dict) else {}
    ui_state = metadata.get("ui_state")
    ui_state = ui_state if isinstance(ui_state, dict) else {}
    source = ui_state.get("control_outputs", metadata.get("control_outputs", {}))
    if isinstance(source, list):
        return {
            1: len(source) > 0 and source[0] is True,
            2: len(source) > 1 and source[1] is True,
        }
    source = source if isinstance(source, dict) else {}
    return {1: source.get("1") is True, 2: source.get("2") is True}


def _midi_projection(merged: dict[str, Any]) -> dict[str, Any]:
    """Retain only fields consumed by ``send_preset_midi`` on activation."""

    projected: dict[str, Any] = {}
    midi = merged.get("midi")
    if isinstance(midi, dict):
        projected["midi"] = deepcopy(midi)
    metadata = merged.get("metadata")
    metadata = metadata if isinstance(metadata, dict) else {}
    ui_state = metadata.get("ui_state")
    ui_state = ui_state if isinstance(ui_state, dict) else {}
    midi_send_page = ui_state.get("midi_send_page")
    if not isinstance(midi_send_page, dict):
        midi_send_page = metadata.get("midi_send_page")
    if not isinstance(midi_send_page, dict):
        midi_send_page = merged.get("midi_send_page")
    if isinstance(midi_send_page, dict):
        projected["metadata"] = {
            "ui_state": {"midi_send_page": deepcopy(midi_send_page)}
        }
    return projected


def _equivalence_signature(
    *,
    route: dict[str, Any],
    stacks: dict[str, list[dict[str, Any]]],
    mixer_levels: list[dict[str, Any]],
    expression_assignments: dict[str, Any],
    control_outputs: dict[int, bool],
    midi_commands: list[str],
    preset_settings: dict[str, bool] | None = None,
) -> str:
    """Hash only behavior that must agree before an activation can be skipped."""

    route_identity = {
        "virtualSplits": route.get("virtualSplits", {}),
        "routeIov": route.get("routeIov"),
        "routeSlots": route.get("routeSlots"),
        "routeMisc": route.get("routeMisc"),
        "virtualRoute": route.get("virtualRoute"),
        "physicalOrder": route.get("physicalOrder"),
        "globalMute": bool(route.get("globalMute", False)),
        "busBPhaseInvert": bool(route.get("busBPhaseInvert", False)),
        "mixerTargets": sorted(
            (
                deepcopy(entry)
                for entry in route.get("mixerTargets", [])
                if isinstance(entry, dict)
            ),
            key=lambda entry: str(entry.get("bus", "")),
        ),
    }
    identity = {
        "presetSettings": dict(preset_settings or {}),
        "route": route_identity,
        "virtualStacks": deepcopy(stacks),
        "mixerLevels": sorted(
            (deepcopy(entry) for entry in mixer_levels),
            key=lambda entry: str(entry.get("stripId", "")),
        ),
        "expressionAssignments": deepcopy(expression_assignments),
        "controlOutputs": {
            "1": bool(control_outputs.get(1, False)),
            "2": bool(control_outputs.get(2, False)),
        },
        # Parsed text commands make compact and legacy preset encodings
        # equivalent while preserving observable command order.
        "midiCommands": list(midi_commands),
    }
    encoded = json.dumps(
        identity,
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=True,
    ).encode("utf-8")
    return sha256(encoded).hexdigest()


def _watched_json_paths(value: Any, *, base_dir: Path | None = None) -> set[str]:
    """Resolve dependency references relative to their owning document.

    Merged presets retain each document's original ``data`` references as
    well as absolute ``merged_paths``. Resolving those relative references
    against Houston's working directory invents missing dependencies and
    prevents otherwise unchanged presets from entering the scene cache.
    ``relative_path`` is a library display/storage alias for ``path``, not a
    second dependency relative to the owning document.
    """
    watched: set[str] = set()
    if isinstance(value, dict):
        document_path = value.get("path")
        has_document_path = (
            isinstance(document_path, str)
            and document_path.strip().lower().endswith(".json")
        )
        if has_document_path:
            resolved = Path(document_path.strip()).expanduser()
            if not resolved.is_absolute() and base_dir is not None:
                resolved = base_dir / resolved
            watched.add(_normalise_path(resolved))
            base_dir = resolved.resolve().parent
        for key, child in value.items():
            if key == "relative_path" or (key == "path" and has_document_path):
                continue
            watched.update(_watched_json_paths(child, base_dir=base_dir))
    elif isinstance(value, list):
        for child in value:
            watched.update(_watched_json_paths(child, base_dir=base_dir))
    elif isinstance(value, str) and value.strip().lower().endswith(".json"):
        reference = Path(value.strip()).expanduser()
        if not reference.is_absolute() and base_dir is not None:
            reference = base_dir / reference
        watched.add(_normalise_path(reference))
    return watched


def _prepared_amp_stage_configs(
    scenes: dict[int, dict[str, Any]],
) -> Iterable[dict[str, Any]]:
    """Yield mutable amp-stage payloads from every compiled song scene."""

    for slot in sorted(scenes):
        stacks = scenes[slot].get("virtualStacks")
        if not isinstance(stacks, dict):
            continue
        for lane in ("primary", "secondary"):
            stack = stacks.get(lane)
            if not isinstance(stack, list):
                continue
            for pedal in stack:
                if not isinstance(pedal, dict):
                    continue
                metadata = pedal.get("metadata")
                metadata = metadata if isinstance(metadata, dict) else {}
                extra = pedal.get("extra")
                extra = extra if isinstance(extra, dict) else {}
                pedal_type = str(
                    pedal.get("type")
                    or pedal.get("effect_type")
                    or metadata.get("type")
                    or ""
                ).strip().lower()
                source_id = str(
                    metadata.get("source_id") or pedal.get("id") or ""
                ).strip().lower()
                if pedal_type != "amp" and source_id not in {
                    "amp",
                    "virtual-amp-stack",
                }:
                    continue
                stage = (
                    metadata.get("amp_stage_config")
                    or pedal.get("amp_stage_config")
                    or extra.get("amp_stage_config")
                )
                if isinstance(stage, dict):
                    yield stage


def _prepared_resource_references(
    scenes: dict[int, dict[str, Any]],
) -> Iterable[tuple[str, dict[str, Any], str]]:
    for stage in _prepared_amp_stage_configs(scenes):
        for kind, fields in _PREPARED_AMP_RESOURCE_FIELDS.items():
            config = stage.get(kind)
            if isinstance(config, dict):
                for field in fields:
                    if config.get(field):
                        yield kind, config, field
    for scene in scenes.values():
        for stack in scene.get("virtualStacks", {}).values():
            for pedal in stack:
                if not isinstance(pedal, dict):
                    continue
                # Legacy standalone pedal paths can live in any of these
                # containers. Include all references in invalidation and aliasing.
                for config in (pedal, pedal.get("metadata"), pedal.get("extra")):
                    if isinstance(config, dict) and config.get("nam_path"):
                        yield "nam", config, "nam_path"
                    if isinstance(config, dict) and config.get("ir_path"):
                        yield "ir", config, "ir_path"
                    if isinstance(config, dict):
                        for field in ("ltvir_path", "ltvir_path_a", "ltvir_path_b"):
                            if config.get(field):
                                yield "ltvir", config, field


def _file_content_identity(path: Path) -> tuple[int, str] | None:
    """Hash a prepared resource without making preparation depend on it."""

    try:
        before = path.stat()
        if path.suffix == ".vir" and path.is_dir():
            stamp = _file_stamp(path)
            if path.is_symlink() or stamp is None:
                return None
            digest = sha256()
            total = 0
            for child in sorted(path.iterdir()):
                # Offline training WAVs have no effect on scene playback.
                if refinement_folder(child):
                    continue
                if child.is_symlink() or not child.is_file():
                    return None
                identity = _file_content_identity(child)
                if identity is None:
                    return None
                total += identity[0]
                digest.update(json.dumps([child.name, identity]).encode())
            return (total, digest.hexdigest()) if _file_stamp(path) == stamp and total else None
        if not path.is_file():
            return None
        digest = sha256()
        with path.open("rb") as handle:
            while chunk := handle.read(1024 * 1024):
                digest.update(chunk)
        after = path.stat()
    except OSError:
        return None
    if (before.st_size, before.st_mtime_ns) != (
        after.st_size,
        after.st_mtime_ns,
    ):
        # An import/save raced preparation. Keep the original paths so the
        # normal song-revision invalidation can retry a stable snapshot.
        return None
    return before.st_size, digest.hexdigest()


def _file_stamp(path: str | Path) -> tuple[int, int, int, int, int] | None:
    """Detect in-place edits and atomic replacements without rereading assets."""

    try:
        info = Path(path).stat()
        if str(path).endswith(".vir") and Path(path).is_dir():
            members = tuple((f.name, st.st_ino, st.st_mtime_ns, st.st_ctime_ns, st.st_size)
                            for f in sorted(Path(path).iterdir()) for st in (f.lstat(),))
            return info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, hash(members)
    except OSError:
        return None
    return (
        info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns
    )


def _prepared_resource_paths(scene: dict[str, Any]) -> set[str]:
    return {
        _normalise_path(config[field])
        for _kind, config, field in _prepared_resource_references({1: scene})
    }


def _stack_pool_identity(
    stack_pool: dict[str, list[list[dict[str, Any]]]],
) -> tuple[tuple[str, frozenset[str]], ...]:
    """Pool membership is independent of song order and duplicate slots.

    Keep pedal order, instance IDs, parameters and lane identity exact. Only
    the outer list of candidate scenes is unordered; the confirmed resident
    template still supplies its original processing order on activation.
    """

    return tuple(
        (
            lane,
            frozenset(
                json.dumps(stack, sort_keys=True, separators=(",", ":"))
                for stack in stack_pool.get(lane, [])
            ),
        )
        for lane in ("primary", "secondary")
    )


def _canonicalise_prepared_resource_identities(
    scenes: dict[int, dict[str, Any]],
    *,
    resource_identity: Callable[[Path], tuple[int, str] | None] = _file_content_identity,
    preferred_resources: Iterable[tuple[str, str]] = (),
) -> dict[str, int]:
    """Give content-identical prepared assets one runtime identity.

    User preset files remain untouched. This operates only on the immutable
    runtime copies built at song load, where file I/O is acceptable. It avoids
    treating renamed/copy-imported NAM models or impulse responses as distinct
    resources on the latency-sensitive scene path.
    """

    references: dict[
        tuple[str, int, str],
        list[tuple[dict[str, Any], str, str]],
    ] = {}
    identity_cache: dict[Path, tuple[int, str] | None] = {}
    for resource_kind, config, field in _prepared_resource_references(scenes):
        raw_path = str(config.get(field) or "").strip()
        if not raw_path:
            continue
        try:
            resolved = Path(raw_path).expanduser().resolve()
        except (OSError, RuntimeError):
            continue
        if resolved not in identity_cache:
            identity_cache[resolved] = resource_identity(resolved)
        content_identity = identity_cache[resolved]
        if content_identity is None:
            continue
        size, digest = content_identity
        references.setdefault((resource_kind, size, digest), []).append(
            (config, field, str(resolved))
        )

    preferred: dict[tuple[str, int, str], list[str]] = {}
    for kind, raw_path in preferred_resources:
        path = Path(raw_path)
        if path not in identity_cache:
            identity_cache[path] = resource_identity(path)
        identity = identity_cache[path]
        if identity is not None:
            preferred.setdefault((kind, *identity), []).append(str(path))

    aliases = {"nam": 0, "ir": 0}
    for identity, matching in references.items():
        resource_kind = identity[0]
        # Preserve a confirmed resident representative across song promotion.
        # Choosing again from only the new song can otherwise rename a live
        # resource and trigger a disruptive reload of identical model data.
        canonical = min(
            preferred.get(identity)
            or {path for _config, _field, path in matching},
            key=lambda path: (len(path), path),
        )
        for config, field, path in matching:
            if path != canonical:
                aliases[resource_kind] = aliases.get(resource_kind, 0) + 1
            config[field] = canonical
    return aliases


def _refresh_scene_equivalence_signature(scene: dict[str, Any]) -> None:
    scene["equivalenceSignature"] = _equivalence_signature(
        route=scene["route"],
        stacks=scene["virtualStacks"],
        mixer_levels=scene["mixerLevels"],
        expression_assignments=scene["expressionAssignments"],
        control_outputs=scene["controlOutputs"],
        preset_settings=scene["presetSettings"],
        midi_commands=scene["midiCommands"],
    )


def compile_prepared_scene(
    slot: int,
    path: str,
    merged: dict[str, Any],
    canonicalise_route: Callable[[dict[str, Any]], Any],
) -> dict[str, Any]:
    """Compile one already-merged preset into the existing activation shape."""

    route_source = merged.get("route_state")
    if not isinstance(route_source, dict):
        for key in ("firmwareRoute", "firmware_route", "route"):
            candidate = merged.get(key)
            if isinstance(candidate, dict):
                route_source = candidate
                break
    if not isinstance(route_source, dict):
        raise ValueError("merged preset has no complete firmware route.")

    mixer_levels, mixer_targets, route_flags = _mixer_projection(merged)
    canonical = canonicalise_route(dict(route_source))
    as_dict = getattr(canonical, "as_dict", None)
    if callable(as_dict):
        route = dict(as_dict(camel_case=True))
    elif isinstance(canonical, dict):
        route = dict(canonical)
    else:
        raise ValueError("firmware route canonicalizer returned an invalid route.")

    # A preset can carry explicit route bytes while its Mixer remains the
    # authority for global mute and bus-B phase.  Explicit canonicalisation
    # intentionally ignores structured flags, so fold those two Mixer bits
    # into the canonical byte before handing the scene to audio_session.
    if route_flags:
        route_misc = int(route["routeMisc"]) & ~0x03
        if route_flags["globalMute"]:
            route_misc |= 0x01
        if route_flags["busBPhaseInvert"]:
            route_misc |= 0x02
        route["routeMisc"] = route_misc
    route.update(route_flags)
    if mixer_targets:
        route["mixerTargets"] = mixer_targets

    metadata = merged.get("metadata")
    inputs = split_inputs(metadata.get("virtual_splits") if isinstance(metadata, dict) else None)
    if inputs:
        route["virtualSplits"] = {str(i): {"taps": list(entry.taps), "blend": entry.blend}
                                  for i, entry in inputs.items()}

    stacks = _virtual_stacks(merged)
    control_outputs = _control_outputs(merged)
    preset_settings = preset_settings_from_payload(merged)
    midi_preset = _midi_projection(merged)
    midi_commands = midi_send_commands_from_preset(midi_preset)
    expression_assignments = _expression_assignments(merged)
    equivalence_signature = _equivalence_signature(
        route=route,
        stacks=stacks,
        mixer_levels=mixer_levels,
        expression_assignments=expression_assignments,
        control_outputs=control_outputs,
        preset_settings=preset_settings,
        midi_commands=midi_commands,
    )
    watched_paths = _watched_json_paths(merged, base_dir=Path(_normalise_path(path)).parent)
    watched_paths.add(_normalise_path(path))
    return {
        "slot": slot,
        "path": _normalise_path(path),
        "name": str(merged.get("name") or f"Preset {slot}"),
        "route": route,
        "virtualStacks": stacks,
        "mixerLevels": mixer_levels,
        "expressionAssignments": expression_assignments,
        "controlOutputs": control_outputs,
        "presetSettings": preset_settings,
        "midiPreset": midi_preset,
        "midiCommands": midi_commands,
        "equivalenceSignature": equivalence_signature,
        "preset": deepcopy(merged),
        "watchedPaths": sorted(watched_paths),
    }


@dataclass(frozen=True)
class _PreparedBank:
    song_id: str
    revision: str | int
    generation: int
    song_path: str
    preset_paths: tuple[str, ...]
    deleted_slots: frozenset[int]
    scenes: dict[int, dict[str, Any]]
    adjacent_scenes: dict[tuple[str, str | int, int], dict[str, Any]]
    adjacent_requests: tuple[_AdjacentSceneRequest, ...]
    errors: tuple[dict[str, Any], ...]
    stack_pool: dict[str, list[list[dict[str, Any]]]]
    watched_paths: frozenset[str]
    prepared_at: str
    pool_preparation: dict[str, Any]
    prepare_timings: dict[str, float]
    scene_cache: dict[str, int]


@dataclass(frozen=True)
class _CachedScene:
    scene: dict[str, Any]
    source_stamps: dict[str, tuple[int, int, int, int, int] | None]


@dataclass(frozen=True)
class _PendingPrepare:
    ticket: int
    song_id: str
    revision: str | int
    watched_paths: frozenset[str]
    song_path: str
    preset_paths: tuple[str, ...]
    deleted_slots: frozenset[int]
    adjacent_requests: tuple[_AdjacentSceneRequest, ...]


class PreparedSongSceneBank:
    """Own one atomically replaceable prepared song bank per backend context."""

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._activation_gate = threading.RLock()
        self._pool_prepare_lock = threading.Lock()
        self._bank: _PreparedBank | None = None
        self._generation = 0
        self._activation_id = 0
        self._ticket = 0
        self._pending: _PendingPrepare | None = None
        self._last_applied: tuple[int, str, int] | None = None
        self._last_control_outputs: tuple[int, bool, bool] | None = None
        # A preset save invalidates compiled scenes, but does not remove the
        # resident Guitarix plugin pool. Keep its confirmed contents separate
        # from the bank so a mixer-only edit cannot resync the live audio graph.
        self._resident_stack_pool: dict[str, list[list[dict[str, Any]]]] | None = None
        self._resident_activation_stack_pool: dict[str, list[list[dict[str, Any]]]] | None = None
        self._resident_resource_stamps: dict[str, tuple[int, int, int, int, int] | None] = {}
        self._compiled_scenes: OrderedDict[str, _CachedScene] = OrderedDict()
        self._resource_identities: OrderedDict[
            Path, tuple[tuple[int, int, int, int, int], tuple[int, str]]
        ] = OrderedDict()
        self._source_epoch = 0
        self._resident_reassert_required = False
        self._last_clear_reason = ""

    @staticmethod
    def _matches(
        bank: _PreparedBank,
        song_id: Any = None,
        revision: Any = None,
    ) -> bool:
        if song_id in (None, "") and revision is None:
            return True
        requested_song_id = (
            str(song_id).strip() if song_id not in (None, "") else None
        )
        requested_revision = (
            _normalise_revision(revision) if revision is not None else None
        )
        if (
            (requested_song_id is None or bank.song_id == requested_song_id)
            and (requested_revision is None or bank.revision == requested_revision)
        ):
            return True
        return any(
            (requested_song_id is None or target_song_id == requested_song_id)
            and (requested_revision is None or target_revision == requested_revision)
            for target_song_id, target_revision, _slot in bank.adjacent_scenes
        )

    def _summary(
        self,
        bank: _PreparedBank | None,
        *,
        song_id: Any = None,
        revision: Any = None,
        include_pool_stacks: bool = True,
    ) -> dict[str, Any]:
        if bank is None:
            return {
                "state": "empty",
                "songId": "",
                "revision": None,
                "generation": self._generation,
                "slotCount": 0,
                "readySlots": [],
                "readyAdjacentScenes": [],
                "errors": [],
                "preparedAt": "",
                "poolReady": False,
                "poolPreparation": {},
                "phaseTimingsMs": {},
                "sceneCache": {},
                "matchesRequest": song_id in (None, "") and revision is None,
                **(
                    {"clearReason": self._last_clear_reason}
                    if self._last_clear_reason
                    else {}
                ),
            }
        errors = [deepcopy(entry) for entry in bank.errors]
        return {
            "state": "degraded" if errors else "ready",
            "songId": bank.song_id,
            "revision": bank.revision,
            "generation": bank.generation,
            "slotCount": MAX_PREPARED_SCENE_SLOTS,
            "readySlots": sorted(bank.scenes),
            "readyAdjacentScenes": [
                {
                    "songId": song_id,
                    "revision": adjacent_revision,
                    "slot": slot,
                    "path": bank.adjacent_scenes[(song_id, adjacent_revision, slot)][
                        "path"
                    ],
                }
                for song_id, adjacent_revision, slot in bank.adjacent_scenes
            ],
            "errors": errors,
            "preparedAt": bank.prepared_at,
            "poolReady": True,
            "poolPreparation": deepcopy({
                key: value for key, value in bank.pool_preparation.items()
                if include_pool_stacks or key != "virtualStacks"
            }),
            "phaseTimingsMs": deepcopy(bank.prepare_timings),
            "sceneCache": dict(bank.scene_cache),
            "matchesRequest": self._matches(bank, song_id, revision),
        }

    def status(self, *, song_id: Any = None, revision: Any = None) -> dict[str, Any]:
        with self._lock:
            return self._summary(self._bank, song_id=song_id, revision=revision)

    def preset_snapshot(self, *, song_id: Any, revision: Any, generation: Any,
                        slot: Any, path: Any) -> dict[str, Any] | None:
        """Read an acknowledged scene for the editor without preparing audio.

        The activation reply stays compact. A stale handoff falls back to the
        normal object read; it must never warm or replace the resident bank.
        """
        with self._lock:
            bank = self._bank
            if (bank is None or generation != bank.generation
                    or bank.song_id != song_id or bank.revision != revision):
                return None
            scene = bank.scenes.get(slot) if isinstance(slot, int) else None
            if scene is None or str(scene["path"]) != str(path):
                return None
            return deepcopy(scene["preset"])

    def mark_runtime_dirty(self, *, resident_pool_dirty: bool = False) -> None:
        """Forget live-state equivalence after an out-of-band runtime edit.

        The prepared payload remains valid, but an editor, mixer, raw route,
        MIDI, or CTRL mutation means it no longer describes the state currently
        applied to the device.  The next prepared selection must therefore
        replay the complete scene instead of taking either cached skip path.
        A graph mutation also invalidates the separately confirmed resident
        pool; ordinary mixer controls leave its plugin inventory intact.
        """

        with self._lock:
            self._last_applied = None
            self._last_control_outputs = None
            if resident_pool_dirty:
                self._resident_stack_pool = None
                self._resident_activation_stack_pool = None
                self._resident_resource_stamps = {}
                self._resident_reassert_required = True

    def _compiled_scene(
        self,
        slot: int,
        path: str,
        load_preset: Callable[[str], dict[str, Any]],
        canonicalise_route: Callable[[dict[str, Any]], Any],
    ) -> tuple[dict[str, Any], bool]:
        with self._lock:
            cached = self._compiled_scenes.get(path)
            epoch = self._source_epoch
        if cached is not None and all(
            stamp is not None and _file_stamp(source) == stamp
            for source, stamp in cached.source_stamps.items()
        ):
            with self._lock:
                if epoch == self._source_epoch and self._compiled_scenes.get(path) is cached:
                    self._compiled_scenes.move_to_end(path)
                    scene = deepcopy(cached.scene)
                    scene["slot"] = slot
                    scene["name"] = str(scene["preset"].get("name") or f"Preset {slot}")
                    return scene, True

        before = _file_stamp(path)
        merged = load_preset(path)
        if not isinstance(merged, dict):
            raise ValueError("preset merge returned a non-object payload.")
        scene = compile_prepared_scene(slot, path, merged, canonicalise_route)
        scene["watchedPaths"] = sorted(
            set(scene["watchedPaths"]) | _prepared_resource_paths(scene)
        )
        stamps = {source: _file_stamp(source) for source in scene["watchedPaths"]}
        with self._lock:
            # Save/rename invalidation can race disk loading. Never publish
            # a cache entry built across that boundary or from missing files.
            if (
                epoch == self._source_epoch
                and before is not None
                and stamps.get(path) == before
                and all(stamp is not None for stamp in stamps.values())
            ):
                self._compiled_scenes[path] = _CachedScene(deepcopy(scene), stamps)
                self._compiled_scenes.move_to_end(path)
                while len(self._compiled_scenes) > MAX_CACHED_PREPARED_SCENES:
                    self._compiled_scenes.popitem(last=False)
        return scene, False

    def _resource_identity(self, path: Path) -> tuple[int, str] | None:
        before = _file_stamp(path)
        with self._lock:
            epoch = self._source_epoch
            cached = self._resource_identities.get(path)
            if before is not None and cached is not None and cached[0] == before:
                self._resource_identities.move_to_end(path)
                return cached[1]
        identity = _file_content_identity(path)
        if before is not None and identity is not None and _file_stamp(path) == before:
            with self._lock:
                if epoch == self._source_epoch:
                    self._resource_identities[path] = (before, identity)
                    self._resource_identities.move_to_end(path)
                    while len(self._resource_identities) > MAX_CACHED_RESOURCE_IDENTITIES:
                        self._resource_identities.popitem(last=False)
        return identity

    def _resident_resource_paths(self) -> set[tuple[str, str]]:
        """Return unchanged representatives from the confirmed resident pool."""

        with self._lock:
            # These snapshots are replaced atomically and never mutated.
            pool = self._resident_stack_pool
            stamps = self._resident_resource_stamps
        if pool is None:
            return set()
        scene = {"virtualStacks": {
            lane: [pedal for stack in candidates for pedal in stack]
            for lane, candidates in pool.items()
        }}
        references = {
            (kind, _normalise_path(config[field]))
            for kind, config, field in _prepared_resource_references({1: scene})
        }
        return {
            (kind, path) for kind, path in references
            if stamps.get(path) is not None and _file_stamp(path) == stamps[path]
        }

    def prepare(
        self,
        *,
        song_id: Any,
        revision: Any,
        preset_paths: Iterable[Any],
        deleted_slots: Iterable[Any],
        song_path: Any,
        load_preset: Callable[[str], dict[str, Any]],
        canonicalise_route: Callable[[dict[str, Any]], Any],
        adjacent_scenes: Iterable[Any] = (),
        prepare_pool: Callable[[dict[str, list[list[dict[str, Any]]]]], dict[str, Any]]
        | None = None,
        compile_scene_stacks: SceneStackCompiler | None = None,
    ) -> dict[str, Any]:
        prepare_started = perf_counter()
        resolved_song_id = _normalise_song_id(song_id)
        resolved_revision = _normalise_revision(revision)
        resolved_paths = _normalise_slots(preset_paths)
        resolved_deleted = _normalise_deleted_slots(deleted_slots)
        resolved_adjacent = _normalise_adjacent_scenes(adjacent_scenes)
        resolved_song_path = _normalise_path(song_path)
        initial_watched = frozenset(
            path
            for path in (
                *resolved_paths,
                *(
                    path
                    for request in resolved_adjacent
                    for path in request.preset_paths
                ),
                resolved_song_path,
            )
            if path
        )

        with self._lock:
            self._ticket += 1
            ticket = self._ticket
            source_epoch = self._source_epoch
            self._pending = _PendingPrepare(
                ticket=ticket,
                song_id=resolved_song_id,
                revision=resolved_revision,
                watched_paths=initial_watched,
                song_path=resolved_song_path,
                preset_paths=resolved_paths,
                deleted_slots=resolved_deleted,
                adjacent_requests=resolved_adjacent,
            )

        scenes: dict[int, dict[str, Any]] = {}
        compiled_adjacent: dict[
            tuple[str, str | int, int], dict[str, Any]
        ] = {}
        errors: list[dict[str, Any]] = []
        scene_cache = {"hits": 0, "misses": 0}
        request_scenes: dict[str, dict[str, Any]] = {}

        def compiled_scene(slot: int, path: str) -> tuple[dict[str, Any], bool]:
            # A custom loader may provide unsaved presets. Reuse those within
            # this request without admitting unversioned sources to the LRU.
            if path in request_scenes:
                scene = deepcopy(request_scenes[path])
                scene["slot"] = slot
                scene["name"] = str(scene["preset"].get("name") or f"Preset {slot}")
                return scene, True
            scene, cached = self._compiled_scene(
                slot, path, load_preset, canonicalise_route
            )
            # All slots are loaded before resource aliasing or resident scene
            # compilation can mutate these snapshots. Retain this request's
            # first scene directly; duplicate slots still copy it above, and
            # the cross-request source cache owns a separate immutable copy.
            request_scenes[path] = scene
            return scene, cached

        watched_paths = set(initial_watched)
        for slot, path in enumerate(resolved_paths, start=1):
            if not path or slot in resolved_deleted:
                continue
            try:
                scene, cached = compiled_scene(slot, path)
                scene_cache["hits" if cached else "misses"] += 1
                scenes[slot] = scene
                watched_paths.update(scene["watchedPaths"])
            except Exception as exc:
                errors.append({"slot": slot, "path": path, "error": str(exc)})

        for request in resolved_adjacent:
            # Keep the destination layout for the atomic handoff, but only
            # its default scene owns prepared DSP resources until it becomes
            # the current song. Loading its other slots here multiplies the
            # NAM/IR working set and evicts the current song's pinned models.
            key = (request.song_id, request.revision, request.slot)
            try:
                scene, cached = compiled_scene(request.slot, request.path)
                scene_cache["hits" if cached else "misses"] += 1
                compiled_adjacent[key] = scene
                watched_paths.update(scene["watchedPaths"])
            except Exception as exc:
                errors.append(
                    {
                        "phase": "adjacent",
                        "songId": request.song_id,
                        "revision": request.revision,
                        "slot": request.slot,
                        "path": request.path,
                        "error": str(exc),
                    }
                )

        all_scenes = [
            *(scenes[slot] for slot in sorted(scenes)),
            *compiled_adjacent.values(),
        ]
        resource_aliases = _canonicalise_prepared_resource_identities(
            {index: scene for index, scene in enumerate(all_scenes, start=1)},
            resource_identity=self._resource_identity,
            preferred_resources=self._resident_resource_paths(),
        )
        for scene in all_scenes:
            # A resident alias can originate in an outgoing song which is no
            # longer in this request. Keep its file edits in the watch set.
            scene["watchedPaths"] = sorted(
                set(scene["watchedPaths"]) | _prepared_resource_paths(scene)
            )
            watched_paths.update(scene["watchedPaths"])
            _refresh_scene_equivalence_signature(scene)

        stack_pool = {
            stack_id: [
                deepcopy(scene["virtualStacks"][stack_id])
                for scene in all_scenes
            ]
            for stack_id in ("primary", "secondary")
        }
        compile_ms = round((perf_counter() - prepare_started) * 1000.0, 3)
        prepared_at = _utc_now()
        with self._lock:
            if self._pending is not None and self._pending.ticket == ticket:
                if source_epoch != self._source_epoch:
                    # Dependencies become known only after merging. A save
                    # can therefore race compilation before its path is in
                    # the pending watch set; never install that mixed snapshot.
                    self._ticket += 1
                    self._pending = None
                else:
                    self._pending = replace(
                        self._pending, watched_paths=frozenset(watched_paths)
                    )
        # Block scene activation from the moment resident materialization
        # begins until the matching bank is installed.  Otherwise an old-bank
        # activation could remove freshly warmed members in the tiny interval
        # between ``prepare_song_pool`` returning and the atomic swap.
        with self._activation_gate:
            return self._materialize_and_install(
                ticket=ticket,
                song_id=resolved_song_id,
                revision=resolved_revision,
                song_path=resolved_song_path,
                preset_paths=resolved_paths,
                deleted_slots=resolved_deleted,
                scenes=scenes,
                adjacent_scenes=compiled_adjacent,
                adjacent_requests=resolved_adjacent,
                errors=errors,
                stack_pool=stack_pool,
                watched_paths=watched_paths,
                prepared_at=prepared_at,
                prepare_started=prepare_started,
                compile_ms=compile_ms,
                prepare_pool=prepare_pool,
                compile_scene_stacks=compile_scene_stacks,
                resource_aliases=resource_aliases,
                scene_cache=scene_cache,
            )

    def _materialize_and_install(
        self,
        *,
        ticket: int,
        song_id: str,
        revision: str | int,
        song_path: str,
        preset_paths: tuple[str, ...],
        deleted_slots: frozenset[int],
        scenes: dict[int, dict[str, Any]],
        adjacent_scenes: dict[tuple[str, str | int, int], dict[str, Any]],
        adjacent_requests: tuple[_AdjacentSceneRequest, ...],
        errors: list[dict[str, Any]],
        stack_pool: dict[str, list[list[dict[str, Any]]]],
        watched_paths: set[str],
        prepared_at: str,
        prepare_started: float,
        compile_ms: float,
        prepare_pool: Callable[[dict[str, list[list[dict[str, Any]]]]], dict[str, Any]]
        | None,
        compile_scene_stacks: SceneStackCompiler | None,
        resource_aliases: dict[str, int],
        scene_cache: dict[str, int],
    ) -> dict[str, Any]:
        pool_started = perf_counter()
        pool_preparation: dict[str, Any] = {"poolReady": True, "skipped": True}
        pool_error = ""
        reused_live_pool = False
        previous: _PreparedBank | None = None
        pool_identity = _stack_pool_identity(stack_pool)
        resource_stamps = {
            path: _file_stamp(path)
            for scene in (*scenes.values(), *adjacent_scenes.values())
            for path in _prepared_resource_paths(scene)
        }
        with self._pool_prepare_lock:
            with self._lock:
                if ticket != self._ticket:
                    return {
                        "state": "superseded",
                        "songId": song_id,
                        "revision": revision,
                        "generation": None,
                        "slotCount": MAX_PREPARED_SCENE_SLOTS,
                        "readySlots": [],
                        "readyAdjacentScenes": [],
                        "compiledReadySlots": sorted(scenes),
                        "errors": deepcopy(errors),
                        "preparedAt": prepared_at,
                        "poolReady": False,
                        "matchesRequest": False,
                        "superseded": True,
                    }
                # A promoted song may request only a subset of the confirmed
                # union. Retain that union: shrinking it here rewrites the live
                # Guitarix graph and primes NAM selectors after the audible
                # handoff, causing a second, unguarded mute gap.
                previous = self._bank
                reused_live_pool = bool(
                    self._resident_stack_pool is not None
                    and all(
                        requested <= resident
                        for (_lane, requested), (_resident_lane, resident) in zip(
                            pool_identity, _stack_pool_identity(self._resident_stack_pool)
                        )
                    )
                    and all(
                        path in self._resident_resource_stamps
                        and self._resident_resource_stamps[path] == stamp
                        for path, stamp in resource_stamps.items()
                    )
                )
                carry_applied_scene = bool(
                    reused_live_pool
                    and previous is not None
                    # Adjacent activation has already promoted the bank to
                    # this song. Its subsequent same-revision refresh only
                    # expands the prepared slots; it does not change audio.
                    # Keep the confirmed scene so recalling that default does
                    # not replay an unnecessary DSP/relay transition.
                    and (
                        previous.song_id != song_id
                        or previous.revision == revision
                    )
                    and self._last_applied is not None
                    and self._last_applied[0] == previous.generation
                )
            if reused_live_pool:
                pool_preparation = {
                    "poolReady": True,
                    "skipped": True,
                    "skipReason": "requested scenes are already resident",
                    "contentAliasedReferences": deepcopy(resource_aliases),
                }
            elif prepare_pool is not None:
                try:
                    candidate = prepare_pool(deepcopy(stack_pool))
                    if not isinstance(candidate, dict):
                        raise ValueError("song pool preparation returned a non-object result.")
                    pool_preparation = deepcopy(candidate)
                    pool_preparation["contentAliasedReferences"] = deepcopy(
                        resource_aliases
                    )
                    if pool_preparation.get("poolReady") is not True:
                        pool_error = str(
                            pool_preparation.get("error")
                            or "resident audio session did not confirm the song pool"
                        )
                    else:
                        with self._lock:
                            self._resident_stack_pool = deepcopy(stack_pool)
                            self._resident_resource_stamps = resource_stamps
                            activation_pool = deepcopy(stack_pool)
                            prepared_stacks = pool_preparation.get("virtualStacks")
                            if isinstance(prepared_stacks, dict):
                                for lane in ("primary", "secondary"):
                                    canonical = prepared_stacks.get(lane)
                                    if isinstance(canonical, list) and canonical:
                                        activation_pool[lane].insert(0, deepcopy(canonical))
                            self._resident_activation_stack_pool = activation_pool
                            self._resident_reassert_required = False
                except Exception as exc:
                    pool_error = str(exc)
                    pool_preparation = {
                        "poolReady": False,
                        "error": pool_error,
                        "contentAliasedReferences": deepcopy(resource_aliases),
                    }
                if pool_error:
                    # Preparation may fail after mutating part of Guitarix.
                    # Retain the old compiled bank, but do not claim its
                    # previous resident layout or audible scene is confirmed.
                    self.mark_runtime_dirty(resident_pool_dirty=True)
            else:
                pool_preparation["contentAliasedReferences"] = deepcopy(
                    resource_aliases
                )

        pool_prepare_ms = round((perf_counter() - pool_started) * 1000.0, 3)
        with self._lock:
            activation_stack_pool = deepcopy(
                self._resident_activation_stack_pool
                if (reused_live_pool or prepare_pool is not None)
                and self._resident_activation_stack_pool is not None
                else stack_pool
            )
        resident_compile_started = perf_counter()
        if not pool_error and compile_scene_stacks is not None:
            try:
                for scene in (*scenes.values(), *adjacent_scenes.values()):
                    compiled = compile_scene_stacks(
                        deepcopy(scene["virtualStacks"]),
                        deepcopy(activation_stack_pool),
                    )
                    if not isinstance(compiled, dict) or not isinstance(compiled.get("virtualStacks"), dict):
                        raise ValueError("scene stack compiler returned an invalid projection")
                    if any(not isinstance(compiled["virtualStacks"].get(lane), list)
                           for lane in ("primary", "secondary")):
                        raise ValueError("scene stack compiler must return both resident lanes")
                    scene["runtimeScene"] = deepcopy(compiled)
            except Exception as exc:
                pool_error = f"resident scene compilation failed: {exc}"
                self.mark_runtime_dirty(resident_pool_dirty=True)
        prepare_timings = {
            "compileMs": compile_ms,
            "poolPrepareMs": pool_prepare_ms,
            "residentCompileMs": round((perf_counter() - resident_compile_started) * 1000.0, 3),
            "totalMs": round((perf_counter() - prepare_started) * 1000.0, 3),
        }

        with self._lock:
            if ticket != self._ticket:
                return {
                    "state": "superseded",
                    "songId": song_id,
                    "revision": revision,
                    "generation": None,
                    "slotCount": MAX_PREPARED_SCENE_SLOTS,
                    "readySlots": [],
                    "readyAdjacentScenes": [],
                    "compiledReadySlots": sorted(scenes),
                    "errors": deepcopy(errors),
                    "preparedAt": prepared_at,
                    "poolReady": False,
                    "poolPreparation": pool_preparation,
                    "phaseTimingsMs": prepare_timings,
                    "matchesRequest": False,
                    "superseded": True,
                }
            if pool_error:
                self._pending = None
                return {
                    "state": "degraded",
                    "songId": song_id,
                    "revision": revision,
                    "generation": None,
                    "slotCount": MAX_PREPARED_SCENE_SLOTS,
                    "readySlots": [],
                    "readyAdjacentScenes": [],
                    "compiledReadySlots": sorted(scenes),
                    "errors": [
                        *deepcopy(errors),
                        {"phase": "pool", "error": pool_error},
                    ],
                    "preparedAt": prepared_at,
                    "poolReady": False,
                    "poolPreparation": pool_preparation,
                    "phaseTimingsMs": prepare_timings,
                    "matchesRequest": False,
                    "superseded": False,
                }
            self._generation += 1
            bank = _PreparedBank(
                song_id=song_id,
                revision=revision,
                generation=self._generation,
                song_path=song_path,
                preset_paths=preset_paths,
                deleted_slots=deleted_slots,
                scenes=scenes,
                adjacent_scenes=adjacent_scenes,
                adjacent_requests=adjacent_requests,
                errors=tuple(errors),
                stack_pool=activation_stack_pool,
                watched_paths=frozenset(watched_paths),
                prepared_at=prepared_at,
                pool_preparation=pool_preparation,
                prepare_timings=prepare_timings,
                scene_cache=scene_cache,
            )
            self._bank = bank
            self._pending = None
            if carry_applied_scene and self._last_applied is not None:
                _, signature, slot = self._last_applied
                self._last_applied = (bank.generation, signature, slot)
                if self._last_control_outputs is not None:
                    _, ctrl1, ctrl2 = self._last_control_outputs
                    self._last_control_outputs = (bank.generation, ctrl1, ctrl2)
            else:
                self._last_applied = None
                self._last_control_outputs = None
            self._last_clear_reason = ""
            return {**self._summary(bank), "superseded": False}

    def _promote_adjacent_bank(
        self,
        bank: _PreparedBank,
        *,
        song_id: str,
        revision: str | int,
        outgoing_slot: int,
    ) -> _PreparedBank:
        """Atomically make an activated neighbour the primary prepared bank."""

        request = next(
            (
                candidate
                for candidate in bank.adjacent_requests
                if candidate.song_id == song_id and candidate.revision == revision
            ),
            None,
        )
        scenes = {
            slot: scene
            for (target_song_id, target_revision, slot), scene in bank.adjacent_scenes.items()
            if target_song_id == song_id and target_revision == revision
        }
        if request is None or not scenes:
            return bank

        safe_outgoing_slot = (
            outgoing_slot
            if outgoing_slot in bank.scenes
            else min(bank.scenes, default=1)
        )
        outgoing_path = (
            bank.scenes[safe_outgoing_slot]["path"]
            if safe_outgoing_slot in bank.scenes
            else ""
        )
        # Retain every other song in the prepared setlist generation.  The
        # previous implementation discarded all but the outgoing song here,
        # forcing the browser to materialise another Guitarix pool immediately
        # after each audible handoff.  That background work can starve JACK and
        # produces the characteristic fast switch followed by a mute gap.
        adjacent_scenes = {
            key: scene
            for key, scene in bank.adjacent_scenes.items()
            if key[0] != song_id or key[1] != revision
        }
        adjacent_scenes.update({
            (bank.song_id, bank.revision, slot): scene
            for slot, scene in bank.scenes.items()
        })
        adjacent_requests = tuple(
            candidate
            for candidate in bank.adjacent_requests
            if candidate.song_id != song_id or candidate.revision != revision
        ) + (
            _AdjacentSceneRequest(
                song_id=bank.song_id,
                revision=bank.revision,
                slot=safe_outgoing_slot,
                path=outgoing_path,
                preset_paths=bank.preset_paths,
                deleted_slots=bank.deleted_slots,
            ),
        )
        promoted_watched_paths = {
            path
            for scene in (*scenes.values(), *adjacent_scenes.values())
            for path in scene.get("watchedPaths", [])
            if path
        }
        promoted = _PreparedBank(
            song_id=song_id,
            revision=revision,
            generation=bank.generation,
            song_path="",
            preset_paths=request.preset_paths,
            deleted_slots=request.deleted_slots,
            scenes=scenes,
            adjacent_scenes=adjacent_scenes,
            adjacent_requests=adjacent_requests,
            errors=bank.errors,
            stack_pool=bank.stack_pool,
            watched_paths=frozenset(promoted_watched_paths),
            prepared_at=bank.prepared_at,
            pool_preparation={
                # The published pool is shared by every song in this generation.
                **bank.pool_preparation,
                "atomicHandoff": True,
                "handoffFromSongId": bank.song_id,
            },
            prepare_timings=bank.prepare_timings,
            scene_cache=bank.scene_cache,
        )
        self._bank = promoted
        return promoted

    def run_activation(
        self,
        *,
        song_id: Any,
        revision: Any,
        slot: Any,
        equivalence_eligible: bool,
        allow_cached_equivalence: bool = True,
        apply_control_outputs: bool,
        action: Callable[
            [dict[str, Any], dict[str, list[list[dict[str, Any]]]], dict[str, Any]],
            Any,
        ],
    ) -> tuple[Any | None, dict[str, Any], dict[str, Any], bool]:
        resolved_song_id = _normalise_song_id(song_id)
        resolved_revision = _normalise_revision(revision)
        try:
            resolved_slot = int(slot)
        except (TypeError, ValueError) as exc:
            raise ValueError("slot must be an integer in the range 1..5.") from exc
        if resolved_slot < 1 or resolved_slot > MAX_PREPARED_SCENE_SLOTS:
            raise ValueError("slot must be an integer in the range 1..5.")

        # Keep replacement/invalidation behind the completed audio transition.
        # This makes a successful mutation RPC a hard boundary after which an
        # older prepared generation can no longer begin activation.
        with self._activation_gate, self._lock:
            bank = self._bank
            if bank is None:
                raise ValueError("no song scene bank is prepared.")
            is_primary_scene = (
                bank.song_id == resolved_song_id
                and bank.revision == resolved_revision
            )
            scene = (
                bank.scenes.get(resolved_slot)
                if is_primary_scene
                else bank.adjacent_scenes.get(
                    (resolved_song_id, resolved_revision, resolved_slot)
                )
            )
            if scene is None:
                if not self._matches(
                    bank,
                    song_id=resolved_song_id,
                    revision=resolved_revision,
                ):
                    if bank.song_id != resolved_song_id:
                        raise ValueError(
                            f"prepared song mismatch: expected {bank.song_id!r}, got {resolved_song_id!r}."
                        )
                    raise ValueError(
                        f"prepared revision mismatch: expected {bank.revision!r}, got {resolved_revision!r}."
                    )
                error = next(
                    (
                        entry["error"]
                        for entry in bank.errors
                        if entry.get("slot") == resolved_slot
                        and (
                            is_primary_scene
                            or (
                                entry.get("songId") == resolved_song_id
                                and entry.get("revision") == resolved_revision
                            )
                        )
                    ),
                    "slot is empty or deleted",
                )
                raise ValueError(f"prepared slot {resolved_slot} is unavailable: {error}.")
            summary = self._summary(
                bank, song_id=resolved_song_id, revision=resolved_revision,
                include_pool_stacks=False,
            )
            self._activation_id += 1
            activation_id = self._activation_id
            signature = str(scene["equivalenceSignature"])
            public_scene = {
                "songId": resolved_song_id,
                "revision": resolved_revision,
                "generation": bank.generation,
                "activationId": activation_id,
                "equivalenceSignature": signature,
                "slot": resolved_slot,
                "path": scene["path"],
                "name": scene["name"],
            }
            last_applied = self._last_applied
            outgoing_slot = (
                last_applied[2]
                if last_applied is not None and last_applied[0] == bank.generation
                else min(bank.scenes, default=1)
            )
            if (
                allow_cached_equivalence and last_applied is not None
                and last_applied[0] == bank.generation
                and last_applied[1] == signature
            ):
                # Track the logical slot even though the physical scene did not
                # change; a subsequent equivalent slot remains a valid no-op.
                self._last_applied = (bank.generation, signature, resolved_slot)
                control_outputs = scene["controlOutputs"]
                if not is_primary_scene:
                    bank = self._promote_adjacent_bank(
                        bank,
                        song_id=resolved_song_id,
                        revision=resolved_revision,
                        outgoing_slot=last_applied[2],
                    )
                    summary = self._summary(
                        bank,
                        song_id=resolved_song_id,
                        revision=resolved_revision,
                        include_pool_stacks=False,
                    )
                    public_scene["bankPromoted"] = True
                return {
                    "virtualStacks": deepcopy(scene["virtualStacks"]),
                    "superseded": False,
                    "ctrlOutputs": {
                        "ctrl1Closed": bool(control_outputs.get(1, False)),
                        "ctrl2Closed": bool(control_outputs.get(2, False)),
                        "skipped": True,
                        "skipReason": "exactly equivalent prepared scene",
                    },
                }, public_scene, summary, True

            # From this point the previous complete audio equivalence record is
            # no longer authoritative, even if a later phase reports an error.
            self._last_applied = None
            # Do not copy the retained full merge on every hot activation.
            # Runtime work consumes only this compact, pre-parsed projection.
            runtime_scene = scene.get("runtimeScene")
            scene_snapshot = {
                key: deepcopy(scene[key])
                for key in (
                    "slot",
                    "path",
                    "name",
                    "route",
                    "virtualStacks",
                    "mixerLevels",
                    "expressionAssignments",
                    "controlOutputs",
                    "presetSettings",
                    "midiPreset",
                    "midiCommands",
                    "equivalenceSignature",
                )
                if key != "virtualStacks" or not isinstance(runtime_scene, dict)
            }
            scene_snapshot.update(public_scene)
            if isinstance(runtime_scene, dict):
                scene_snapshot["virtualStacks"] = deepcopy(runtime_scene["virtualStacks"])
                scene_snapshot["residentPoolOrdering"] = deepcopy(runtime_scene.get("poolOrdering", {}))
                scene_snapshot["residentStacksPrepared"] = True
            control_outputs = scene_snapshot["controlOutputs"]
            control_target = (
                bank.generation,
                bool(control_outputs.get(1, False)),
                bool(control_outputs.get(2, False)),
            )
            scene_snapshot["controlOutputsUnchanged"] = bool(
                apply_control_outputs
                and self._last_control_outputs == control_target
            )
            scene_snapshot["reassertResidentState"] = self._resident_reassert_required
            # Compiled resident scenes already include the canonical topology,
            # bypass projections and amp module union. A fresh copy of every
            # preset in the song pool adds no activation information.
            pool_snapshot = {} if isinstance(runtime_scene, dict) else deepcopy(bank.stack_pool)
            result = action(scene_snapshot, pool_snapshot, summary)
            if isinstance(result, dict):
                control_confirmed = bool(
                    result.pop("_preparedControlOutputsConfirmed", False)
                )
                control_failed = bool(
                    result.pop("_preparedControlOutputsFailed", False)
                )
                if control_confirmed:
                    self._last_control_outputs = control_target
                elif control_failed:
                    self._last_control_outputs = None
            successful = not (
                isinstance(result, dict)
                and (
                    result.get("superseded") is True
                    or bool(result.get("warnings"))
                )
            )
            if equivalence_eligible and successful:
                self._last_applied = (bank.generation, signature, resolved_slot)
            if successful:
                self._resident_reassert_required = False
            if not is_primary_scene and not (
                isinstance(result, dict) and result.get("superseded") is True
            ):
                bank = self._promote_adjacent_bank(
                    bank,
                    song_id=resolved_song_id,
                    revision=resolved_revision,
                    outgoing_slot=outgoing_slot,
                )
                summary = self._summary(
                    bank,
                    song_id=resolved_song_id,
                    revision=resolved_revision,
                    include_pool_stacks=False,
                )
                public_scene["bankPromoted"] = True
            return result, public_scene, summary, False

    def clear(
        self,
        *,
        song_id: Any = None,
        revision: Any = None,
        reason: str = "explicit clear",
    ) -> tuple[bool, dict[str, Any]]:
        with self._lock:
            active_match = self._bank is not None and self._matches(
                self._bank,
                song_id,
                revision,
            )
            pending_match = False
            if self._pending is not None:
                requested_song_id = (
                    str(song_id).strip() if song_id not in (None, "") else None
                )
                requested_revision = (
                    _normalise_revision(revision) if revision is not None else None
                )
                pending_match = (
                    (
                        requested_song_id is None
                        or self._pending.song_id == requested_song_id
                    )
                    and (
                        requested_revision is None
                        or self._pending.revision == requested_revision
                    )
                ) or any(
                    (
                        requested_song_id is None
                        or request.song_id == requested_song_id
                    )
                    and (
                        requested_revision is None
                        or request.revision == requested_revision
                    )
                    for request in self._pending.adjacent_requests
                )
            if not active_match and not pending_match:
                if song_id in (None, "") and revision is None:
                    self._source_epoch += 1
                    self._compiled_scenes.clear()
                    self._resource_identities.clear()
                return False, self._summary(
                    self._bank,
                    song_id=song_id,
                    revision=revision,
                )
            self._source_epoch += 1
            self._compiled_scenes.clear()
            self._resource_identities.clear()
            if pending_match:
                self._ticket += 1
                self._pending = None
            if active_match:
                self._bank = None
                self._last_applied = None
                self._last_control_outputs = None
            self._last_clear_reason = str(reason or "explicit clear")
            return True, self._summary(self._bank)

    def invalidate_paths(self, paths: Iterable[Any], *, reason: str) -> bool:
        candidates = frozenset(
            path for path in (_normalise_path(value) for value in paths) if path
        )
        if not candidates:
            return False
        with self._lock:
            self._source_epoch += 1
            for path, cached in list(self._compiled_scenes.items()):
                if candidates.intersection(cached.source_stamps):
                    del self._compiled_scenes[path]
            for path in candidates:
                self._resource_identities.pop(Path(path), None)
            active_match = bool(
                self._bank is not None and self._bank.watched_paths.intersection(candidates)
            )
            pending_match = bool(
                self._pending is not None
                and self._pending.watched_paths.intersection(candidates)
            )
            if not active_match and not pending_match:
                return False
            if pending_match:
                self._ticket += 1
                self._pending = None
            if active_match:
                self._bank = None
                self._last_applied = None
                self._last_control_outputs = None
            self._last_clear_reason = str(reason or "prepared source changed")
            return True

    def reconcile_song_layout(
        self,
        *,
        song_id: Any,
        song_path: Any,
        preset_paths: Iterable[Any],
        deleted_slots: Iterable[Any],
        reason: str,
    ) -> bool:
        """Invalidate a matching Song only when its audio assignment changed.

        Returns true when the active bank was invalidated.  A bank prepared
        from an unsaved UI snapshot has no ``song_path``; its stable song ID is
        then the ownership key used to reconcile a subsequent Song save.
        """

        resolved_song_id = _normalise_song_id(song_id)
        resolved_song_path = _normalise_path(song_path)
        resolved_paths = _normalise_slots(preset_paths)
        resolved_deleted = _normalise_deleted_slots(deleted_slots)
        with self._lock:
            bank = self._bank
            active_relevant = bool(
                bank is not None
                and (
                    bank.song_path == resolved_song_path
                    if bank.song_path
                    else bank.song_id == resolved_song_id
                )
            )
            active_changed = bool(
                active_relevant
                and bank is not None
                and (
                    bank.preset_paths != resolved_paths
                    or bank.deleted_slots != resolved_deleted
                )
            )
            if not active_changed and bank is not None:
                active_changed = any(
                    request.song_id == resolved_song_id
                    and (
                        request.preset_paths != resolved_paths
                        or request.deleted_slots != resolved_deleted
                    )
                    for request in bank.adjacent_requests
                )
            pending = self._pending
            pending_relevant = bool(
                pending is not None
                and (
                    pending.song_path == resolved_song_path
                    if pending.song_path
                    else pending.song_id == resolved_song_id
                )
            )
            pending_changed = bool(
                pending_relevant
                and pending is not None
                and (
                    pending.preset_paths != resolved_paths
                    or pending.deleted_slots != resolved_deleted
                )
            )
            if not pending_changed and pending is not None:
                pending_changed = any(
                    request.song_id == resolved_song_id
                    and (
                        request.preset_paths != resolved_paths
                        or request.deleted_slots != resolved_deleted
                    )
                    for request in pending.adjacent_requests
                )
            if not active_changed and not pending_changed:
                return False
            if pending_changed:
                self._ticket += 1
                self._pending = None
            if active_changed:
                self._bank = None
                self._last_applied = None
                self._last_control_outputs = None
            self._last_clear_reason = str(reason or "Song assignment changed")
            return True

    def invalidate_song(
        self,
        *,
        song_id: Any,
        song_path: Any,
        reason: str,
    ) -> bool:
        """Invalidate a bank owned by the supplied Song identity or path."""

        resolved_song_id = _normalise_song_id(song_id)
        resolved_song_path = _normalise_path(song_path)
        with self._lock:
            bank = self._bank
            active_relevant = bool(
                bank is not None
                and (
                    bank.song_path == resolved_song_path
                    if bank.song_path
                    else bank.song_id == resolved_song_id
                )
            )
            if not active_relevant and bank is not None:
                active_relevant = any(
                    request.song_id == resolved_song_id
                    for request in bank.adjacent_requests
                )
            pending = self._pending
            pending_relevant = bool(
                pending is not None
                and (
                    pending.song_path == resolved_song_path
                    if pending.song_path
                    else pending.song_id == resolved_song_id
                )
            )
            if not pending_relevant and pending is not None:
                pending_relevant = any(
                    request.song_id == resolved_song_id
                    for request in pending.adjacent_requests
                )
            if not active_relevant and not pending_relevant:
                return False
            if pending_relevant:
                self._ticket += 1
                self._pending = None
            if active_relevant:
                self._bank = None
                self._last_applied = None
                self._last_control_outputs = None
            self._last_clear_reason = str(reason or "Song changed")
            return True
