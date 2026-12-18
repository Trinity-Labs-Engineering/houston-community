"""Checks shared by the local capture gallery and virtual loops."""
import json
import struct
from pathlib import Path


def refinement_folder(path: Path) -> bool:
    """Allow only the offline recording set, with no links or nested directories."""
    if path.name != "refinement" or path.is_symlink() or not path.is_dir():
        return False
    expected = {"session.json", "SHA256SUMS"}
    expected.update(f"{stage}-{side}.wav" for stage in ("loop", "pilot", "take")
                    for side in ("send", "return"))
    files = list(path.iterdir())
    return ({f.name for f in files} == expected
            and all(not f.is_symlink() and f.is_file() for f in files))


def valid_modulation_bank(path: Path) -> bool:
    """Check the mono container. Guitarix validates the actual DSP data."""
    try:
        if (path.suffix != ".vir" or path.is_symlink() or not path.is_dir()
                or any(child.is_symlink() or not (child.is_file() or refinement_folder(child))
                       for child in path.iterdir())):
            return False
        metadata = path / "metadata.json"
        if metadata.stat().st_size > 4 * 1024**2:
            return False
        info = json.loads(metadata.read_bytes())
        if not isinstance(info, dict) or info.get("layout") != "mono" or info.get("fs") != 48000:
            return False
        version = info.get("version")
        if type(version) is not int or version not in range(6):
            return False
        if version == 5:
            marker = path / "nm2.live"
            if info.get("codec") != "nm2-live-1" or marker.stat().st_size != 24:
                return False
            magic, mode, phases, taps, hz = struct.unpack("<IIIId", marker.read_bytes())
            if (magic != 0x314C4D4E or not 0 < hz <= 48000 or not 0 < phases <= 262144
                    or not 0 < taps <= 192000 or phases != info.get("N") or taps != info.get("L")):
                return False
            payloads = (("bank.cmp",), ("packed.grid",), ("packed.grid", "envelope.f64"),
                        ("packed.grid", "reverse.f64"), ("packed.grid", "swell.f64"), ("bank.rows",))
            return mode < len(payloads) and all(
                0 < (path / name).stat().st_size <= 80 * 1024**2 for name in payloads[mode])
        files = {0: ("snapshots.wav",), 1: ("basis.wav", "mix.f32")}.get(version, ("packed.wav",))
        return all((path / name).stat().st_size > 0 for name in files)
    except (OSError, ValueError, RecursionError, struct.error):
        return False


def phase_restriction(path: Path) -> str:
    """Return the player-facing reason a mono capture cannot phase link."""
    info = json.loads((path / "metadata.json").read_bytes())
    version = info.get("version")
    if version == 5:
        mode = struct.unpack("<IIIId", (path / "nm2.live").read_bytes())[1]
        return "Reconstructed Cycle" if mode in (0, 5) else "Echo Spacing"
    if version == 4:
        return "Nonlinear Speed Dial"
    if version == 1 and len(info.get("clocks_hz", [])) > 1:
        return "Independent Rotor Clocks"
    return "" if info.get("N", 0) > 1 else "No Periodic Motion"


def resolve_dual_banks(root: Path, metadata: dict, controls: dict) -> dict:
    """Validate both ordered IDs and the saved link before queuing a scene."""
    import uuid

    if metadata.get("ltvir_version") != 1:
        raise ValueError("Unsupported dual capture version.")
    paths = {}
    stamps = []
    linked = bool(controls.get("link") or controls.get("manual"))
    for slot in ("a", "b"):
        key = metadata.get("ltvir_id_" + slot)
        supplied = metadata.get("ltvir_path_" + slot)
        if not key and not supplied and not linked:
            paths[slot] = ""
            stamps.append(None)
            continue
        try:
            if not isinstance(key, str) or uuid.UUID(hex=key).hex != key:
                raise ValueError("Missing capture ID")
            path = root / (key + ".vir")
            if root.is_symlink() or (supplied and Path(supplied) != path) or not valid_modulation_bank(path):
                raise ValueError("Missing or incomplete capture")
            label = path / "capture.json"
            if label.stat().st_size > 16384:
                raise ValueError("Invalid label")
            data = json.loads(label.read_bytes())
            if data["id"] != key or data["kind"] != "ltvir" or data["status"] != "ready":
                raise ValueError("Capture identity mismatch")
            if linked and (reason := phase_restriction(path)):
                raise ValueError(reason)
            paths[slot] = str(path)
            stamps.append([(f.name, stat.st_ino, stat.st_size, stat.st_mtime_ns, stat.st_ctime_ns)
                           for f in sorted(path.iterdir()) if f.is_file() for stat in (f.stat(),)])
        except (OSError, ValueError, KeyError, TypeError, struct.error) as exc:
            raise ValueError(f"Capture {slot.upper()}: {exc}") from exc
    from hashlib import sha256
    return dict(paths, identity=sha256(json.dumps(stamps).encode()).hexdigest())
