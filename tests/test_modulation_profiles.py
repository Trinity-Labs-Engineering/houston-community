# SPDX-License-Identifier: GPL-2.0-or-later
"""Keep Houston's capture requests and isolated LTVIR worker in sync."""
import sys
import tempfile
import unittest
from unittest.mock import patch

from backend.capture import MODULATION_PROFILES

try:
    from bin.capture import modulation_worker as worker
except ModuleNotFoundError as exc:
    if exc.name not in {"vir", "numpy", "soundfile", "scipy"}:
        raise
    raise unittest.SkipTest("Requires the LTVIR worker environment") from exc


class ProfileTests(unittest.TestCase):
    def test_new_and_legacy_schedules(self):
        expected = {
            "fast": (256, 1536), "detail": (1024, 1536), "extended": (1024, 4096),
            "quick": (256, 512), "dense": (4096, 1024), "denser": (4096, 2048),
            "long": (4096, 4096),
        }

        def check_profiles(*args):
            durations = {}
            for name, dimensions in expected.items():
                with self.subTest(name=name):
                    index, _ = MODULATION_PROFILES[name]
                    plan = worker.studio.plan(index, 2.0, 1.0)
                    self.assertEqual((plan.n, plan.length), dimensions)
                    self.assertEqual(len(plan.starts), 2 * plan.n + 1)
                    self.assertGreaterEqual(min(plan.starts[1:] - plan.starts[:-1]), plan.length + 64)
                    durations[name] = plan.frames
            self.assertLess(durations["fast"], durations["detail"])
            self.assertLess(durations["detail"], durations["extended"])
            self.assertLess(durations["extended"], durations["dense"])

        with (
            tempfile.TemporaryDirectory() as folder,
            patch.object(sys, "argv", ["worker", "schedule", folder, "di", "render"]),
            patch.object(worker.studio, "PROFILES", worker.studio.PROFILES),
            patch.object(worker.studio_worker, "run", side_effect=check_profiles) as run,
        ):
            worker.main()
            run.assert_called_once()
