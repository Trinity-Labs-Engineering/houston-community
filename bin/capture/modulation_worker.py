# SPDX-License-Identifier: GPL-2.0-or-later
"""Run the existing mono LTVIR fitter with Artemis phase counts."""
from pathlib import Path
import sys

from vir import studio, studio_worker


def main():
    action, directory, guitar, renderer = sys.argv[1:]
    folder = Path(directory)
    # Each action runs in its own process. Keep the upstream Long impulse
    # window for every grid, including the intermediate 2K phase count.
    studio.PROFILES = ((1024, 4096), (2048, 4096), (4096, 4096))
    try:
        studio_worker.run(action, folder, Path(guitar), Path(renderer))
    except Exception as exc:
        (folder / "error.txt").write_text(str(exc))
        raise


if __name__ == "__main__":
    main()
