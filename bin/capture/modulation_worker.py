# SPDX-License-Identifier: GPL-2.0-or-later
"""Run the existing mono LTVIR fitter with Artemis phase counts."""
from pathlib import Path
import sys

from vir import studio, studio_worker


def main():
    action, directory, guitar, renderer = sys.argv[1:]
    folder = Path(directory)
    try:
        if studio.PROFILES != ((256, 512), (1024, 1536), (4096, 1024), (4096, 4096)):
            raise RuntimeError("Unexpected capture profiles. Check the installed LTVIR version.")
        # Denser doubles Dense's impulse window with the same phase grid.
        studio.PROFILES += ((4096, 2048),)
        studio_worker.run(action, folder, Path(guitar), Path(renderer))
    except Exception as exc:
        (folder / "error.txt").write_text(str(exc))
        raise


if __name__ == "__main__":
    main()
