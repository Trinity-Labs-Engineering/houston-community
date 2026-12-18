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
