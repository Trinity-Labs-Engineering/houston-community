"""Checks shared by the local capture gallery and virtual loops."""
import json
from pathlib import Path


def valid_modulation_bank(path: Path) -> bool:
    """Check the mono container. Guitarix validates the actual DSP data."""
    try:
        if (path.suffix != ".vir" or path.is_symlink() or not path.is_dir()
                or any(child.is_symlink() or not child.is_file() for child in path.iterdir())):
            return False
        metadata = path / "metadata.json"
        if metadata.stat().st_size > 4 * 1024**2:
            return False
        info = json.loads(metadata.read_bytes())
        if not isinstance(info, dict) or info.get("layout") != "mono" or info.get("fs") != 48000:
            return False
        version = info.get("version")
        if type(version) is not int or version not in range(5):
            return False
        files = {0: ("snapshots.wav",), 1: ("basis.wav", "mix.f32")}.get(version, ("packed.wav",))
        return all((path / name).stat().st_size > 0 for name in files)
    except (OSError, ValueError, RecursionError):
        return False
