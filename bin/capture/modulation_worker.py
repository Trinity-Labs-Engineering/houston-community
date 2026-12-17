# SPDX-License-Identifier: GPL-2.0-or-later
"""Run the existing mono LTVIR fitter with Artemis phase counts."""
import json
import os
import resource
import sys
from pathlib import Path
from time import time

from vir import studio, studio_worker


def main():
    action, directory, guitar, renderer = sys.argv[1:]
    folder = Path(directory)
    started = time()
    try:
        if studio.PROFILES != ((256, 512), (1024, 1536), (4096, 1024), (4096, 4096)):
            raise RuntimeError("Unexpected capture profiles. Check the installed LTVIR version.")
        # Keep the original Denser index, then append Fast and Extended.
        # Both schedule and fit must reconstruct the same click spacing.
        studio.PROFILES += ((4096, 2048), (256, 1536), (1024, 4096))
        stock = os.environ.get("HOUSTON_LTVIR_STOCK") == "1"
        if action == "fit" and not stock:
            from modulation_rotary import PROBE, fit
            if json.loads((folder / "session.json").read_text()).get("probe") == PROBE:
                fit(folder, Path(renderer))
                return
        try:
            studio_worker.run(action, folder, Path(guitar), Path(renderer))
        except ValueError:
            # Preserve successful single-clock captures and other profiles.
            if stock or action != "schedule":
                raise
            from modulation_rotary import schedule
            if not schedule(folder, Path(guitar)):
                raise
        if action == "fit" and not stock:
            from modulation_quality import refine
            refine(folder, Path(renderer))
    except Exception as exc:
        (folder / "error.txt").write_text(str(exc))
        raise
    finally:
        if (folder / "gains.jsonl").exists():
            usage = [action, started, time(), resource.getrusage(resource.RUSAGE_SELF).ru_maxrss,
                     resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss]
            with (folder / "worker.jsonl").open("a") as log:
                print(json.dumps(usage), file=log)


if __name__ == "__main__":
    main()
