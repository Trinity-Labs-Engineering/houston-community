# SPDX-License-Identifier: GPL-2.0-or-later
"""Keep Houston's capture requests and isolated LTVIR worker in sync."""
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

from backend.capture import MODULATION_PROFILES

try:
    from bin.capture import modulation_music as music, modulation_worker as worker
    from bin.capture import modulation_motion as motion
    import numpy as np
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
            (Path(folder) / "session.json").write_text('{"profile": 1}')
            worker.main()
            run.assert_called_once()

    def test_paired_audio_is_required_before_setup(self):
        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaisesRegex(ValueError, "Standard"):
                music.programme(Path(tmp) / "dry-guitar.wav")

    def test_common_response_recovery_and_music_veto(self):
        signal = np.random.default_rng(22).normal(size=music.FS)
        h, pre = music.correction([(signal * 1.04, signal)] * 3)
        self.assertAlmostEqual(h[pre], 1.04, places=3)
        self.assertIsNone(music.correction([(signal, signal * 0)]))
        baseline = dict(bass=-40, guitar=-42, noise=-35)
        good = dict(bass=-41, guitar=-42.2, noise=-35.5)
        self.assertTrue(music.improves(baseline, good))
        for key in good:
            self.assertFalse(music.improves(baseline, dict(good, **{key: baseline[key] + 0.2})))
        self.assertFalse(music.improves(baseline, baseline))

    def test_fractional_paths_match_output_phase_convolution(self):
        rng = np.random.default_rng(923)
        x = rng.standard_normal(1024)
        offsets = np.arange(-2, 4)
        lag = motion.feedback(np.array([25.7, 4.5, -1.]), 64, 4, 8, 3.7)
        coeff = rng.normal(size=(4, len(offsets)))
        ir = motion.bake(lag, offsets, coeff, 128)
        frames = np.arange(128, 1024)
        estimated = motion.basis(x, frames, 479, 3.7, lag, offsets) @ coeff.ravel()
        phase = ((frames - 479) * 3.7 / 48000 % 1) * len(ir)
        idx = phase.astype(int)
        w = (phase - idx)[:, None]
        taps = ir[idx, 0] * (1 - w) + ir[(idx + 1) % len(ir), 0] * w
        actual = np.sum(taps * x[frames[:, None] - np.arange(128)], axis=1)
        np.testing.assert_allclose(estimated, actual, atol=1e-12)

    def test_reflection_discovery_needs_repeating_motion(self):
        starts = np.arange(512) * 545
        hz, dry, origin = 1.7, 43, 128
        phase = np.arange(512) / 512
        delay = 156 + 26 * np.sin(2 * np.pi * phase)
        peaks = np.full(len(starts), 200.)
        for _ in range(6):
            peaks = dry + 156 + 26 * np.sin(2 * np.pi * (starts + peaks - origin) * hz / 48000)
        rows = np.zeros((len(starts), 384))
        rows[:, dry] = 1
        with self.assertRaises(ValueError):
            motion.reflections(rows, starts, origin, hz, 512, 1536)
        rows[np.arange(len(starts)), np.rint(peaks).astype(int)] = 0.5
        lag, kept = motion.reflections(rows, starts, origin, hz, 512, 1536)
        self.assertGreaterEqual(kept, 460)
        np.testing.assert_allclose(lag[:, 1] - dry, delay, atol=0.25)
        self.assertLess(lag.max() + 36, 1536)
        with self.assertRaises(ValueError):
            motion.reflections(rows, starts, origin, 2.43, 512, 1536)

    def test_slow_harmonics_need_independent_period_confirmation(self):
        from bin.capture import modulation_slow as slow
        s = slow.studio
        t = np.arange(s.REPEATS) * s.SHORT / s.FS
        tiles = np.zeros((s.REPEATS, s.SHORT // 2 + 1), complex)
        for j, order in enumerate((5, 7, 11, 19, 25)):
            tiles[:, 1 + j] = np.cos(2 * np.pi * 0.125 * order * t)
        signal = np.fft.irfft(tiles, n=s.SHORT).ravel()
        clock = slow.detect(np.pad(signal, s.LEAD), 0)
        self.assertAlmostEqual(clock["hz"], 0.125, places=5)
        plan = slow.plan(dict(profile=1, trim_db=0, clock=clock))
        self.assertGreaterEqual(np.diff(plan.starts).min(), plan.length + 64)
        self.assertLess(abs(np.exp(2j * np.pi * (plan.starts[plan.n] - plan.starts[0])
                                          / plan.period) - 1), 1e-5)
        signal[len(signal) // 2:] *= -1
        self.assertIsNone(slow.detect(np.pad(signal, s.LEAD), 0))

    def test_missing_fundamental_within_normal_range_uses_standard_spacing(self):
        from bin.capture import modulation_slow as slow
        s = slow.studio
        t = np.arange(s.REPEATS) * s.SHORT / s.FS
        tiles = np.zeros((s.REPEATS, s.SHORT // 2 + 1), complex)
        # No fundamental in the spectrum. Two adjacent high harmonics
        # disambiguate the repeating pattern from the faster pulses.
        for j, order in enumerate((6, 12, 17, 18, 24)):
            tiles[:, j + 2] = np.sin(2 * np.pi * 0.3125 * order * t)
        signal = np.fft.irfft(tiles, n=s.SHORT).ravel()
        clock = slow.detect(np.pad(signal, s.LEAD), 0)
        self.assertIsNotNone(clock)
        self.assertFalse(clock["slow"])
        self.assertAlmostEqual(clock["hz"], 0.3125, places=5)
        cfg = dict(profile=1, trim_db=-6, clock=clock)
        recovered = slow.plan(cfg)
        standard = s.plan(1, clock["hz"], 10 ** (-6 / 20))
        np.testing.assert_array_equal(recovered.starts, standard.starts)
        self.assertEqual(recovered.frames, standard.frames)
        tiles[:, 4] = np.cos(2 * np.pi * 5.16 * t)
        unrelated = np.fft.irfft(tiles, n=s.SHORT).ravel()
        self.assertIsNone(slow.detect(np.pad(unrelated, s.LEAD), 0))

    def test_low_band_clock_alone_cannot_qualify_a_wandering_high_band(self):
        from bin.capture import modulation_slow as slow
        s = slow.studio
        t = np.arange(s.REPEATS) * s.SHORT / s.FS
        data = np.zeros((s.REPEATS, s.SHORT // 2 + 1), complex)
        for j, order in enumerate((1, 3, 4, 6, 11)):
            data[:, j + 1] = np.sin(2 * np.pi * 0.5 * order * t)
        # One hundred Hz of envelope motion aliases on 251-frame tiles.
        data[:, 90] = 2 * np.sin(2 * np.pi * 100 * t)
        tiles = np.fft.irfft(data, n=s.SHORT)
        fits, repeat = slow.confirmed_period(tiles, (0.49965, 0.50035))
        self.assertEqual(len(repeat), 3)
        self.assertGreater(min(repeat), 0.9)
        self.assertAlmostEqual(fits[0][0], 0.5, places=5)
        data[:, 90] = 2 * np.random.default_rng(211).normal(size=len(t))
        tiles = np.fft.irfft(data, n=s.SHORT)
        fits, repeat = slow.confirmed_period(tiles, (0.49965, 0.50035))
        self.assertFalse(repeat)
        self.assertLess(min(c for _, c in fits), 0.9)
