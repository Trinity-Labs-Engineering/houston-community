"""Independent checks of the dual-clock detector, probe and output-time model."""

import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

try:
    import numpy as np
    from vir import studio

    from bin.capture import modulation_rotary as rotary
except ModuleNotFoundError as exc:
    if exc.name not in {"vir", "numpy", "soundfile", "scipy"}:
        raise
    raise unittest.SkipTest("Requires the LTVIR worker environment") from exc


class RotaryTests(unittest.TestCase):
    def pilot(self, treble_order):
        t = np.arange(studio.REPEATS) * studio.SHORT / studio.FS
        wave = np.zeros((len(t), studio.SHORT // 2 + 1), complex)
        wave[:, 2] = np.cos(2 * np.pi * 3.7 * t)
        wave[:, 10] = np.sin(2 * np.pi * 5.3 * treble_order * t)
        return np.pad(np.fft.irfft(wave, n=studio.SHORT).ravel(), studio.LEAD)

    def test_detect_separates_spectral_bands_and_rejects_two_plain_tones(self):
        def clocks(data, *, evidence):
            evidence.update(primary_fraction=0.56, secondary_improvement=0.42)
            return [5.3, 3.7]

        with patch.object(rotary, "clocks", clocks):
            self.assertEqual(rotary.detect(self.pilot(3), 0)["detected"], [3.7, 5.3])
            self.assertIsNone(rotary.detect(self.pilot(1), 0))
            with self.assertRaisesRegex(ValueError, "clipped"):
                rotary.detect(self.pilot(3) * 1000, 0)

    def test_probe_is_limited_to_external_mono_detail(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)
            for grid, external, channels in [
                ("long", True, 1),
                ("detail", False, 1),
                ("detail", True, 2),
            ]:
                cfg = {"grid": grid, "external": external, "channels": channels}
                (path / "session.json").write_text(json.dumps(cfg))
                self.assertFalse(rotary.schedule(path, None))

    def test_click_solver_accounts_for_lag_at_each_clock(self):
        rng = np.random.default_rng(91)
        t = rng.uniform(-43, 0, 512)
        amp = np.repeat([0.125, 0.25], 256)
        rates = [2.7, 6.4]
        raw = np.zeros((len(t), 1024))
        raw[:, 101] = amp * (
            0.3 + 0.24 * np.sin(2 * np.pi * rates[0] * (t + 101 / studio.FS))
        )
        raw[:, 370] = amp * 0.42 * np.cos(4 * np.pi * rates[1] * (t + 370 / studio.FS))
        coef = rotary.solve(t, raw, amp, rates, [1, 2])
        self.assertAlmostEqual(coef[0, 101], 0.3)
        self.assertAlmostEqual(coef[2, 101], 0.24)
        self.assertAlmostEqual(coef[5, 370], 0.42)
        bank = rotary.compress(coef, rates, [1, 2], K=2, L=1024, N=512)
        phase = bank.mixing.tables[0]
        expected = (phase[0, 128] + phase[1, 0]) @ bank.ir[:, 0]
        self.assertLess(rotary.localize(bank), 1024)
        actual = (phase[0, 128] + phase[1, 0]) @ bank.ir[:, 0]
        np.testing.assert_allclose(expected, actual, atol=1e-6)
        self.assertAlmostEqual(actual[101], 0.54, places=4)
        self.assertAlmostEqual(actual[370], 0.42, places=4)

    def test_nearly_identical_columns_are_rejected(self):
        t = np.arange(1024) / 100
        with self.assertRaisesRegex(ValueError, "cannot be separated"):
            rotary.solve(t, np.ones((len(t), 2)), np.ones(len(t)), [1.0, 2.0], [2, 2])

    def test_worse_independent_audio_cannot_publish_a_bank(self):
        cfg = {
            "clock": {"detected": [1.0, 2.1]},
            "sections": {
                "Select N and L": 0,
                "Test on new noise": 96000,
                "Record guitar for A/B": 192000,
            },
        }
        signal = np.full(480000, 0.1)
        from vir.bank import Bank

        bank = Bank(np.ones((2, 1, 10)), 48000, 48000.0)
        row = {"validation_db": -40.0, "second_db": -40.0}
        with (
            tempfile.TemporaryDirectory() as tmp,
            patch.object(
                rotary,
                "extract",
                return_value=(
                    dict(cfg, frames=len(signal)),
                    signal,
                    signal,
                    0,
                    None,
                    None,
                    None,
                ),
            ),
            patch.object(rotary, "tune", return_value=[1.0, 2.1]),
            patch.object(rotary, "select", return_value=(bank, row, [])) as select,
            patch.object(rotary, "localize", return_value=20),
            patch.object(rotary, "calibration", return_value=1),
            patch.object(
                rotary, "predict", side_effect=[signal[:96000], np.zeros(96000)]
            ) as render,
        ):
            work = Path(tmp)
            with self.assertRaisesRegex(ValueError, "independent recording"):
                rotary.fit(work, None)
            self.assertFalse((work / "candidate.vir").exists())
            select.assert_called_once()
            self.assertEqual(render.call_args.args[-1], 2.0)

    def test_compact_retry_applies_only_before_the_independent_tests(self):
        from vir.bank import Bank
        cfg = dict(clock={"detected": [1.0, 2.1]}, frames=480000,
                   sections={"Select N and L": 0, "Test on new noise": 96000,
                             "Record guitar for A/B": 192000})
        signal = np.full(cfg["frames"], 0.1)
        bank = Bank(np.ones((2, 1, 10)), 48000, 48000.0)
        row = {"validation_db": -40., "second_db": -40., "active_taps": 20}
        with (
            tempfile.TemporaryDirectory() as tmp,
            patch.object(rotary, "extract", return_value=(cfg, signal, signal, 0, None, None, None)),
            patch.object(rotary, "tune", return_value=[1., 2.1]),
            patch.object(rotary, "select", return_value=(bank, row, [])) as select,
            patch.object(rotary, "localize", side_effect=rotary.PlaybackLimit("over budget")),
            patch.object(rotary, "calibration", return_value=1),
            patch.object(rotary, "predict", side_effect=[signal[:96000], np.zeros(96000)]),
        ):
            with self.assertRaisesRegex(ValueError, "over budget"):
                rotary.fit(Path(tmp), None)
            select.assert_called_once()
            select.reset_mock()
            cfg["fitMode"] = "enhanced"
            with self.assertRaisesRegex(ValueError, "independent recording"):
                rotary.fit(Path(tmp), None)
            self.assertEqual(select.call_count, 2)
            self.assertEqual(select.call_args.kwargs, {"compact": True})
            self.assertFalse((Path(tmp) / "candidate.vir").exists())
