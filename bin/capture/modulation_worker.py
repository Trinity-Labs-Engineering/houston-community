# SPDX-License-Identifier: GPL-2.0-or-later
"""Run the existing mono LTVIR fitter with Artemis phase counts."""
from dataclasses import replace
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
        cfg = json.loads((folder / "session.json").read_text())
        mode = cfg.get("fitMode", "standard")
        paired = mode in ("enhanced", "refined")
        if paired:
            from modulation_music import enhance, extend, programme
            if action == "setup":
                programme(Path(guitar))  # Fail before acquiring the physical route.
        if action == "fit" and not stock:
            from modulation_rotary import PROBE, fit
            if cfg.get("probe") == PROBE:
                fit(folder, Path(renderer))
            else:
                from modulation_quality import refine
                if paired:
                    if mode == "enhanced" and cfg["clock"].get("slow"):
                        from modulation_slow import plan as slow_plan
                        plan = slow_plan(cfg)
                    else:
                        plan = studio.plan(cfg["profile"], cfg["clock"]["hz"], 10 ** (cfg["trim_db"] / 20))
                    if plan.frames != cfg["extra"]["train"][0] or plan.starts.tolist() != cfg["onsets"]:
                        raise ValueError("Modulation schedule mismatch")
                    studio_worker.fit(folder, replace(plan, frames=cfg["frames"]), cfg["delay"], Path(renderer), cfg)
                else:
                    studio_worker.run(action, folder, Path(guitar), Path(renderer))
                refine(folder, Path(renderer))
            if mode == "enhanced":
                enhance(folder, Path(renderer), Path(guitar))
            return
        try:
            studio_worker.run(action, folder, Path(guitar), Path(renderer))
        except ValueError:
            if stock or action != "schedule":
                raise
            from modulation_rotary import schedule
            if not schedule(folder, Path(guitar)):
                from modulation_slow import schedule as slow_schedule
                if mode != "enhanced" or not slow_schedule(folder, Path(guitar), cfg):
                    raise
        if paired and action == "schedule":
            extend(folder, Path(guitar))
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
