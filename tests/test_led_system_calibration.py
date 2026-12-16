import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock
from backend import runtime_controls


class SystemCalibrationTests(unittest.TestCase):
    def test_system_default_overrides_browser_balance(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'led-calibration.json'
            path.write_text(json.dumps({'whiteBalance': {'red': 17, 'green': 28, 'blue': 35}}))
            with mock.patch.dict('os.environ', {'HOUSTON_LED_CALIBRATION_STATE_FILE': str(path)}), mock.patch.object(runtime_controls, 'set_native_led_white_balance', return_value={}) as hardware:
                runtime_controls.set_led_white_balance(32, 32, 32)
                self.assertEqual(hardware.call_args.args, (17, 28, 35))
                path.write_text('{')
                runtime_controls.set_led_white_balance(32, 32, 32)
                self.assertEqual(hardware.call_args.args, (46, 32, 32))

    def test_color_corrections_follow_color_not_slot_and_leave_white_unchanged(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'led-calibration.json'
            path.write_text(json.dumps({'colors': {'#E63946': {'red': 210, 'green': 10, 'blue': 15}}}))
            leds = [{'led': 4, 'rgb': [230, 57, 70]}, {'led': 1, 'rgb': [255, 255, 255]}, {'led': 2, 'rgb': [0, 0, 0]}, {'led': 3, 'rgb': [1, 2, 3]}]
            with mock.patch.dict('os.environ', {'HOUSTON_LED_CALIBRATION_STATE_FILE': str(path)}), mock.patch.object(runtime_controls, 'set_native_led_colors', return_value={}) as hardware:
                runtime_controls.set_led_colors(leds)
                sent = hardware.call_args.args[0]
                self.assertEqual(sent[0], {'led': 4, 'rgb': [210, 10, 15]})
                self.assertEqual(sent[1:], leds[1:])
                self.assertEqual(leds[0]['rgb'], [230, 57, 70])
                path.write_text(json.dumps({'colors': {'#E63946': {'red': -1, 'green': 0, 'blue': 0}}}))
                runtime_controls.set_led_colors(leds)
                self.assertEqual(hardware.call_args.args[0][0]["rgb"], [255, 0, 0])
                self.assertEqual(hardware.call_args.args[0][1:], leds[1:])

    def test_greyscale_preserves_blackout_and_pulse_intensity(self):
        from backend.led_calibration import correct_colors
        leds = [{"led": 1, "rgb": [0, 0, 0]}, {"led": 2, "rgb": [240, 80, 20], "intensity": 73}]
        self.assertEqual(correct_colors(leds, {"paletteMode": "greyscale"}), [
            {"led": 1, "rgb": [0, 0, 0]}, {"led": 2, "rgb": [73, 73, 73]}])

    def test_magenta_and_legacy_purple_share_saved_calibration(self):
        from backend.led_calibration import correct_colors
        leds = [{'led': 4, 'rgb': [255, 0, 255]}, {'led': 5, 'rgb': [130, 106, 237]}]
        mix = {'red': 95, 'green': 0, 'blue': 84}
        for stored in ('#826AED', '#FF00FF'):
            corrected = correct_colors(leds, {'colors': {stored: mix}})
            self.assertEqual([item['rgb'] for item in corrected], [[95, 0, 84], [95, 0, 84]])

    def test_missing_state_uses_calibrated_factory_defaults(self):
        from backend.led_calibration import read_calibration
        with tempfile.TemporaryDirectory() as directory, mock.patch.dict('os.environ', {'HOUSTON_LED_CALIBRATION_STATE_FILE': str(Path(directory) / 'missing.json')}):
            defaults = read_calibration()
            self.assertEqual(defaults['whiteBalance'], {'red': 46, 'green': 32, 'blue': 32})
            self.assertEqual(defaults['colors']['#FF00FF'], {'red': 95, 'green': 0, 'blue': 84})

    def test_pulse_dims_calibrated_mix_and_preserves_unmapped_yellow(self):
        from backend.led_calibration import correct_colors
        calibration = {'colors': {'#FF00FF': {'red': 95, 'green': 0, 'blue': 84}}}
        for level in (8, 128, 255):
            source = [{'led': 5, 'rgb': [255, 0, 255], 'intensity': level},
                      {'led': 3, 'rgb': [234, 179, 8], 'intensity': level}]
            result = correct_colors(source, calibration)
            for entry, mix in zip(result, ([95, 0, 84], [234, 179, 8])):
                self.assertEqual(entry['rgb'], [(channel * level + 127) // 255 for channel in mix])
                self.assertNotIn('intensity', entry)
            self.assertEqual(source[0]['rgb'], [255, 0, 255])
        self.assertEqual(correct_colors([{'led': 1, 'rgb': [255, 0, 0], 'intensity': 128}], {})[0]['rgb'], [128, 0, 0])
        for invalid in (-1, 256, 1.5, True, '128'):
            with self.assertRaises(ValueError):
                correct_colors([{'led': 1, 'rgb': [255, 0, 0], 'intensity': invalid}], {})
