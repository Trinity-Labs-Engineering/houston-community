"""Shared real-pedal and pedalboard library persistence.

The UI continues to exchange its expanded pedal/board payloads.  On disk we
store each physical pedal definition once in ``data/real-pedals`` and keep
pedalboard/state documents as lightweight references to those definitions.
"""

from __future__ import annotations

from copy import deepcopy
import json
import os
from pathlib import Path
from re import sub
import tempfile
from typing import Any

from ..color import normalise_hex_color
from ..midi import MidiMessages


PEDAL_LIBRARY_SCHEMA_VERSION = "2.0"
PEDALBOARD_SCHEMA_VERSION = "3.0"
DEFAULT_PEDAL_COLOR = "#2563EB"
DEFAULT_PEDAL_SHAPE = "rounded"
LEGACY_PEDAL_COLOR_MAP = {
    "from-slate-600 to-slate-700": "from-blue-600 to-blue-700",
    "from-slate-500 to-slate-600": "from-sky-600 to-sky-700",
    "from-zinc-600 to-zinc-700": "from-violet-600 to-violet-700",
    "from-zinc-700 to-zinc-800": "from-indigo-600 to-indigo-700",
    "from-zinc-950 to-zinc-900": "from-fuchsia-600 to-fuchsia-700",
    "from-gray-600 to-gray-700": "from-teal-600 to-teal-700",
    "from-gray-500 to-zinc-600": "from-cyan-600 to-cyan-700",
}


def _clean_text(value: Any) -> str:
    return str(value or "").strip()


def _slug(value: Any, fallback: str) -> str:
    text = sub(r"[^a-zA-Z0-9]+", "-", _clean_text(value).lower())
    text = sub(r"-{2,}", "-", text).strip("-")
    return text or fallback


def _is_mapping(value: Any) -> bool:
    return isinstance(value, dict)


def _normalise_knobs(source: Any) -> list[dict[str, Any]]:
    if not isinstance(source, list):
        return []
    knobs: list[dict[str, Any]] = []
    for entry in source:
        if not isinstance(entry, dict):
            continue
        label = _clean_text(entry.get("label"))
        try:
            value = float(entry.get("value"))
        except (TypeError, ValueError):
            continue
        if value.is_integer():
            value = int(value)
        if label:
            knobs.append({"label": label, "value": value})
    return knobs


def _source_metadata(source: dict[str, Any]) -> dict[str, Any]:
    return source.get("metadata", {}) if isinstance(source.get("metadata"), dict) else {}


def canonical_pedal_id(source: dict[str, Any]) -> str:
    """Resolve a stable library id, removing old per-loop instance suffixes."""
    metadata = _source_metadata(source)
    candidate = _clean_text(
        metadata.get("library_id")
        or metadata.get("source_id")
        or source.get("pedal_id")
        or source.get("id")
    )
    candidate = sub(r"-(?:[lL][1-7]|[aAbB][1-5])$", "", candidate)
    return candidate or _slug(source.get("name"), "real-pedal")


def pedal_definition(source: dict[str, Any]) -> dict[str, Any]:
    """Build one compact, assignment-free real-pedal library document."""
    metadata = _source_metadata(source)
    extra = source.get("extra", {}) if isinstance(source.get("extra"), dict) else {}
    category = _clean_text(source.get("category"))
    raw_type = _clean_text(source.get("type"))
    if not category and raw_type.lower() != "realpedal":
        category = raw_type
    category = category or _clean_text(metadata.get("category")) or "effect"
    name = _clean_text(source.get("name")) or canonical_pedal_id(source)
    shape = _clean_text(source.get("shape") or metadata.get("shape")) or DEFAULT_PEDAL_SHAPE
    knobs = _normalise_knobs(source.get("knobs"))
    if not knobs:
        knobs = _normalise_knobs(extra.get("knobs"))
    if not knobs:
        knobs = _normalise_knobs(metadata.get("knobs"))
    return {
        "schema_version": PEDAL_LIBRARY_SCHEMA_VERSION,
        "type": "RealPedal",
        "id": canonical_pedal_id(source),
        "name": name,
        "category": category,
        "color": normalise_hex_color(
            LEGACY_PEDAL_COLOR_MAP.get(
                _clean_text(source.get("color") or metadata.get("color")),
                source.get("color") or metadata.get("color"),
            ),
            DEFAULT_PEDAL_COLOR,
        ),
        "shape": shape,
        "knobs": knobs,
        "midiCapable": source.get("midiCapable", metadata.get("midiCapable", False)) is True,
        "midiLibraryId": _clean_text(source.get("midiLibraryId") or metadata.get("midiLibraryId")),
    }


def pedal_for_ui(source: dict[str, Any], *, active: bool = False) -> dict[str, Any]:
    """Hydrate a library document into the existing PedalboardEditor shape."""
    definition = pedal_definition(source)
    return {
        "id": definition["id"],
        "name": definition["name"],
        "type": definition["category"],
        "color": definition["color"],
        "active": bool(active),
        "shape": definition["shape"],
        "knobs": deepcopy(definition["knobs"]),
        "midiCapable": definition["midiCapable"],
        "midiLibraryId": definition["midiLibraryId"],
    }


def find_data_root(source: str | Path) -> Path:
    """Find the enclosing Houston data directory for a persisted object."""
    path = Path(source).expanduser().resolve()
    for candidate in (path, *path.parents):
        if candidate.name.lower() == "data":
            return candidate
    return path.parent if path.suffix else path


def _read_json(path: Path) -> dict[str, Any] | None:
    try:
        with open(path, "r", encoding="utf-8") as stream:
            payload = json.load(stream)
    except (OSError, json.JSONDecodeError):
        return None
    return payload if isinstance(payload, dict) else None


def _write_json(path: Path, payload: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temp_path: Path | None = None
    try:
        with tempfile.NamedTemporaryFile(
            "w",
            encoding="utf-8",
            dir=path.parent,
            prefix=f".{path.name}.",
            suffix=".tmp",
            delete=False,
        ) as stream:
            temp_path = Path(stream.name)
            json.dump(payload, stream, indent=4)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temp_path, path)
    finally:
        if temp_path is not None and temp_path.exists():
            temp_path.unlink(missing_ok=True)


def _pedal_files(data_root: Path) -> list[tuple[Path, dict[str, Any]]]:
    library_dir = data_root / "real-pedals"
    if not library_dir.exists():
        return []
    files: list[tuple[Path, dict[str, Any]]] = []
    for path in sorted(library_dir.glob("*.json")):
        payload = _read_json(path)
        if payload is not None:
            files.append((path.resolve(), payload))
    return files


def find_shared_pedal(data_root: str | Path, source: dict[str, Any]) -> Path | None:
    """Find an existing shared definition by id first and then by name."""
    root = Path(data_root).expanduser().resolve()
    wanted_id = canonical_pedal_id(source).lower()
    wanted_name = _clean_text(source.get("name")).lower()
    name_match: Path | None = None
    for path, payload in _pedal_files(root):
        stored_id = canonical_pedal_id(payload).lower()
        if stored_id == wanted_id or wanted_id.startswith(f"{stored_id}-"):
            return path
        if wanted_name and _clean_text(payload.get("name")).lower() == wanted_name:
            name_match = path
    return name_match


def save_shared_pedal(
    data_root: str | Path,
    source: dict[str, Any],
    *,
    overwrite: bool = True,
) -> Path:
    """Create or update one canonical top-level real-pedal definition."""
    root = Path(data_root).expanduser().resolve()
    definition = pedal_definition(source)
    existing = find_shared_pedal(root, definition)
    if existing is not None:
        if overwrite:
            previous = _read_json(existing) or {}
            if not definition["knobs"] and isinstance(previous.get("knobs"), list):
                definition["knobs"] = deepcopy(previous["knobs"])
            _write_json(existing, definition)
        return existing

    library_dir = root / "real-pedals"
    base = _slug(definition["name"], _slug(definition["id"], "real-pedal"))
    target = library_dir / f"{base}.json"
    if target.exists():
        target = library_dir / f"{base}-{_slug(definition['id'], 'pedal')}.json"
    _write_json(target, definition)
    return target.resolve()


def relative_reference(owner_path: str | Path, target_path: str | Path) -> str:
    owner = Path(owner_path).expanduser().resolve()
    target = Path(target_path).expanduser().resolve()
    return Path(os.path.relpath(target, start=owner.parent)).as_posix()


def resolve_reference(owner_path: str | Path, reference: Any) -> Path | None:
    text = _clean_text(reference)
    if not text:
        return None
    candidate = Path(text).expanduser()
    if not candidate.is_absolute():
        candidate = Path(owner_path).expanduser().resolve().parent / candidate
    return candidate.resolve()


def _compact_slot(
    data_root: Path,
    owner_path: Path,
    source: Any,
) -> str | dict[str, Any] | None:
    if not isinstance(source, dict):
        return None
    # Library entries are canonical. Slot instances carry placement/active
    # state and must not overwrite a freshly edited shared definition.
    pedal_path = save_shared_pedal(data_root, source, overwrite=False)
    reference = relative_reference(owner_path, pedal_path)
    active = source.get("active") is True
    return {"ref": reference, "active": True} if active else reference


def compact_pedalboard_state(
    data_root: str | Path,
    owner_path: str | Path,
    source: Any,
    *,
    overwrite_library: bool = True,
) -> dict[str, Any]:
    """Replace expanded pedal objects in one UI board state with references."""
    root = Path(data_root).expanduser().resolve()
    owner = Path(owner_path).expanduser().resolve()
    state = source if isinstance(source, dict) else {}
    library: list[str] = []
    seen: set[str] = set()
    for entry in state.get("library", []) if isinstance(state.get("library"), list) else []:
        if not isinstance(entry, dict):
            continue
        pedal_path = save_shared_pedal(root, entry, overwrite=overwrite_library)
        reference = relative_reference(owner, pedal_path)
        if reference not in seen:
            seen.add(reference)
            library.append(reference)

    def compact_slots(key: str, count: int) -> list[Any]:
        raw = state.get(key, []) if isinstance(state.get(key), list) else []
        return [_compact_slot(root, owner, raw[index] if index < len(raw) else None) for index in range(count)]

    compact: dict[str, Any] = {
        "library": library,
        "slots": compact_slots("slots", 5),
        "fixedSlots": compact_slots("fixedSlots", 2),
        "midi": MidiMessages(
            name="Board MIDI",
            devices=state.get("midiDevices", []),
            messages=state.get("midiMessages", []),
        ).to_dict(),
    }
    if isinstance(state.get("setupComplete"), bool):
        compact["setupComplete"] = state["setupComplete"]
    for key in ("activeBoardId", "activeBoardName", "activeBoardRelativePath"):
        value = _clean_text(state.get(key))
        if value:
            compact[key] = value
    return compact


def _hydrate_pedal_reference(owner_path: Path, source: Any) -> dict[str, Any] | None:
    if isinstance(source, str):
        reference = source
        active = False
    elif isinstance(source, dict) and _clean_text(source.get("ref")):
        reference = source["ref"]
        active = source.get("active") is True
    elif isinstance(source, dict):
        return pedal_for_ui(source, active=source.get("active") is True)
    else:
        return None
    path = resolve_reference(owner_path, reference)
    payload = _read_json(path) if path is not None else None
    return pedal_for_ui(payload, active=active) if payload is not None else None


def hydrate_pedalboard_state(owner_path: str | Path, source: Any) -> dict[str, Any]:
    """Resolve compact pedal references into the existing UI state shape."""
    owner = Path(owner_path).expanduser().resolve()
    state = source if isinstance(source, dict) else {}
    library: list[dict[str, Any]] = []
    for entry in state.get("library", []) if isinstance(state.get("library"), list) else []:
        pedal = _hydrate_pedal_reference(owner, entry)
        if pedal is not None:
            pedal["active"] = False
            library.append(pedal)

    def hydrate_slots(key: str, count: int) -> list[dict[str, Any] | None]:
        raw = state.get(key, []) if isinstance(state.get(key), list) else []
        return [
            _hydrate_pedal_reference(owner, raw[index] if index < len(raw) else None)
            for index in range(count)
        ]

    hydrated: dict[str, Any] = {
        "library": library,
        "slots": hydrate_slots("slots", 5),
        "fixedSlots": hydrate_slots("fixedSlots", 2),
    }
    midi = MidiMessages.from_dict(state.get("midi") if isinstance(state.get("midi"), dict) else {
        "devices": state.get("midiDevices", []), "messages": state.get("midiMessages", []),
    })
    hydrated["midiDevices"] = midi.devices
    if midi.messages:
        hydrated["midiMessages"] = midi.messages
    if isinstance(state.get("setupComplete"), bool):
        hydrated["setupComplete"] = state["setupComplete"]
    for key in ("activeBoardId", "activeBoardName", "activeBoardRelativePath"):
        value = _clean_text(state.get(key))
        if value:
            hydrated[key] = value
    return hydrated


def save_pedalboard_library(data_root: str | Path, source: Any) -> list[dict[str, Any]]:
    """Persist expanded UI boards as standalone, reference-based files."""
    root = Path(data_root).expanduser().resolve()
    boards = source if isinstance(source, list) else []
    board_dir = root / "pedalboards"
    board_dir.mkdir(parents=True, exist_ok=True)
    # Board snapshots historically duplicated the complete library. Use the
    # most recently edited board as the migration winner for each pedal, then
    # make every board reference that one canonical definition.
    for board in sorted(
        (entry for entry in boards if isinstance(entry, dict)),
        key=lambda entry: _clean_text(entry.get("updatedAt")),
    ):
        state = board.get("state") if isinstance(board.get("state"), dict) else {}
        for pedal in state.get("library", []) if isinstance(state.get("library"), list) else []:
            if isinstance(pedal, dict):
                save_shared_pedal(root, pedal)
    retained: set[Path] = set()
    for index, board in enumerate(boards):
        if not isinstance(board, dict):
            continue
        name = _clean_text(board.get("name")) or f"Board {index + 1}"
        filename = Path(_clean_text(board.get("relativePath"))).name
        if not filename.lower().endswith(".json"):
            filename = f"{_slug(filename or name, f'board-{index + 1}')}.json"
        target = (board_dir / filename).resolve()
        retained.add(target)
        payload: dict[str, Any] = {
            "schema_version": PEDALBOARD_SCHEMA_VERSION,
            "type": "Pedalboard",
            "id": _clean_text(board.get("id")) or target.stem,
            "name": name,
            "color": normalise_hex_color(board.get("color"), DEFAULT_PEDAL_COLOR),
            "createdAt": _clean_text(board.get("createdAt")),
            "updatedAt": _clean_text(board.get("updatedAt")),
            "index": index,
            "state": compact_pedalboard_state(
                root,
                target,
                board.get("state"),
                overwrite_library=False,
            ),
        }
        tag = _clean_text(board.get("tag"))
        if tag:
            payload["tag"] = tag
        _write_json(target, payload)

    for path in board_dir.glob("*.json"):
        if path.resolve() not in retained:
            path.unlink()
    return load_pedalboard_library(root)


def load_pedalboard_library(data_root: str | Path) -> list[dict[str, Any]]:
    """Load standalone boards and hydrate their shared pedal references."""
    root = Path(data_root).expanduser().resolve()
    records: list[tuple[int, str, dict[str, Any]]] = []
    for path in (root / "pedalboards").glob("*.json") if (root / "pedalboards").exists() else []:
        payload = _read_json(path)
        if payload is None:
            continue
        try:
            index = int(payload.get("index", 0))
        except (TypeError, ValueError):
            index = 0
        board: dict[str, Any] = {
            "id": _clean_text(payload.get("id")) or path.stem,
            "name": _clean_text(payload.get("name")) or path.stem,
            "color": normalise_hex_color(payload.get("color"), DEFAULT_PEDAL_COLOR),
            "createdAt": _clean_text(payload.get("createdAt")),
            "updatedAt": _clean_text(payload.get("updatedAt")),
            "path": str(path.resolve()),
            "relativePath": path.name,
            "state": hydrate_pedalboard_state(path, payload.get("state")),
        }
        tag = _clean_text(payload.get("tag"))
        if tag:
            board["tag"] = tag
        records.append((index, path.name, board))
    records.sort(key=lambda item: (item[0], item[1]))
    return [board for _, _, board in records]
