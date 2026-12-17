"""Run in the LTVIR environment. The normal Houston backend has no SciPy dependency."""

import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

try:
    import numpy as np
    from bin.capture import modulation_quality as quality
    from vir.bank import Bank
    from vir.studio import loopback
except ModuleNotFoundError as exc:
    if exc.name not in {"vir", "numpy", "soundfile", "scipy"}:
        raise
    raise unittest.SkipTest("Requires the LTVIR worker environment") from exc


class QualityTests(unittest.TestCase):
    def test_signed_loopback_and_inconsistent_bursts(self):
        x = loopback(1)
        y = np.roll(x, 106) * -0.45
        self.assertAlmostEqual(quality.loop_gain(x, y, 106), -0.45)
        y[24000:] *= -1
        self.assertIsNone(quality.loop_gain(x, y, 106))
        self.assertIsNone(quality.loop_gain(x, np.zeros_like(y), 0))

    def test_quiet_send_preserves_signed_calibration_with_low_return_trim(self):
        x = loopback(1)
        gain = -0.46 * 10 ** (-6 / 20)
        y = np.roll(x, 106) * gain
        cfg = dict(delay=106, send_db=-6, return_db=6.4)
        with patch.object(quality.sf, "read", side_effect=[(x, 48000), (y, 48000)] * 3):
            self.assertAlmostEqual(quality.calibration(Path(), cfg), 1 / (gain * 10 ** 0.32))
            # Same ratio with an unusually weak reference, or excessive boost.
            self.assertEqual(quality.calibration(Path(), dict(cfg, send_db=0)), 1.0)
            self.assertEqual(quality.calibration(Path(), dict(cfg, return_db=0)), 1.0)

    def test_filter_has_no_access_to_second_validation_half(self):
        rng = np.random.default_rng(2401)
        model = rng.normal(size=96000)
        reference = model + 0.2 * np.roll(model, 5)
        kernel, offset = quality.colour_filter(reference, model)
        reference[48000:] *= -5
        other, _ = quality.colour_filter(reference, model)
        np.testing.assert_array_equal(kernel, other)
        ir = np.zeros((66, 1, 80))
        ir[:, 0, 11] = 1
        result = quality.filter_rows(ir, kernel, offset)
        self.assertEqual(result.shape, ir.shape)
        np.testing.assert_allclose(result[:, 0, 11], 1, atol=0.001)
        np.testing.assert_allclose(result[:, 0, 16], 0.2, atol=0.001)
        self.assertIsNone(quality.colour_filter(reference, np.zeros_like(model)))

    def test_specialised_bank_is_not_smoothed(self):
        b = Bank(np.ones((8, 1, 1)), 48000, 24000, rates=[1, 2])
        self.assertEqual(list(quality.alternatives(b, None, None)), [])

    def test_failed_holdout_cannot_replace_the_original_or_select_another_filter(self):
        bank = Bank(np.ones((64, 1, 1)), 48000, 24000)
        signal = np.ones(96000)
        with (
            tempfile.TemporaryDirectory() as tmp,
            patch.object(quality, "calibration", return_value=-0.5),
            patch.object(quality, "passage", return_value=(signal, signal, 0)),
            patch.object(
                quality,
                "validate_candidate",
                return_value=(bank, "response", {"response": [-20, -20, -20]}),
            ) as choose,
            patch.object(quality, "predict", return_value=signal),
        ):
            work = Path(tmp)
            quality.store(work / "scores.json", {"session": {"external": True}})
            path = work / "candidate.vir"
            quality.write_vir(path, bank)
            with self.assertRaisesRegex(ValueError, "no better than silence"):
                quality.refine(work, None)
            choose.assert_called_once()
            np.testing.assert_array_equal(quality.read_vir(path).ir, 1)
            self.assertFalse((work / "model.wav").exists())

    def test_selection_rejects_ties_and_overfit(self):
        b = Bank(np.ones((64, 1, 1)), 48000, 24000)
        y = np.ones(96000)
        stock = y * 0.9
        overfit = np.concatenate((y[:48000], y[48000:] * 0.85))
        with (
            tempfile.TemporaryDirectory() as tmp,
            patch.object(quality, "passage", return_value=(y, y, 0)) as passage,
            patch.object(
                quality, "predict", side_effect=[stock, stock, stock, overfit]
            ),
        ):
            result, method, _ = quality.validate_candidate(Path(tmp), None, b, {})
            passage.assert_called_once_with(Path(tmp), {}, "Select N and L", 2)
            self.assertIs(result, b)
            self.assertEqual(method, "stock")

    def test_clear_validation_improvement_is_selected(self):
        b = Bank(np.ones((64, 1, 1)), 48000, 24000)
        y = np.ones(96000)
        with (
            tempfile.TemporaryDirectory() as tmp,
            patch.object(quality, "passage", return_value=(y, y, 0)),
            patch.object(
                quality, "predict", side_effect=[y * 0.9, y * 0.99, y * 0.9, y * 0.92]
            ),
        ):
            _, method, _ = quality.validate_candidate(Path(tmp), None, b, {})
            self.assertEqual(method, "circular")
