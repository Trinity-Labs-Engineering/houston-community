"""Detect Chromium profile owners, including rewritten Linux process titles."""
import re
import sys
from pathlib import Path

CHROMIUM_CANDIDATES = ("chromium", "chromium-browser", "google-chrome", "google-chrome-stable")

def _chromium_process_matches(raw: bytes, profile_dir: Path, *, browser_only: bool = False) -> bool:
    # Chromium can rewrite argv as a single process-title string on Linux.
    args = raw.decode("utf-8", errors="replace").rstrip("\0").split("\0")
    if not args or not args[0]:
        return False
    flattened = len(args) == 1
    executable = args[0].split(" ", 1)[0] if flattened else args[0]
    if Path(executable).name not in {*CHROMIUM_CANDIDATES, "chrome"}:
        return False
    profile_arg = f"--user-data-dir={profile_dir}"
    if flattened:
        matches = re.search(r"(?:^|\s)" + re.escape(profile_arg) + r"(?=\s|$)", args[0]) is not None
        child = re.search(r"(?:^|\s)--type=", args[0]) is not None
    else:
        matches = profile_arg in args
        child = any(arg.startswith("--type=") for arg in args)
    return matches and not (browser_only and child)


def profile_in_use(profile: Path) -> bool:
    for cmdline in Path("/proc").glob("[0-9]*/cmdline"):
        try:
            raw = cmdline.read_bytes()
        except OSError:
            continue
        if _chromium_process_matches(raw, profile):
            return True
    return False


if __name__ == "__main__":
    raise SystemExit(0 if profile_in_use(Path(sys.argv[1])) else 1)
