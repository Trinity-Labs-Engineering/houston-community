import ctypes
from unittest import TestCase, mock

from backend.codec_output import attenuate_outputs


class CodecOutputTests(TestCase):
    def test_both_gains_restore_when_the_second_attenuation_or_scene_fails(self):
        for failed_write in (True, False):
            with self.subTest(failed_write=failed_write):
                alsa = mock.Mock()
                alsa.snd_ctl_open.return_value = 0
                alsa.snd_ctl_elem_value_sizeof.return_value = 64
                alsa.snd_ctl_elem_read.return_value = 0
                alsa.snd_ctl_elem_value_get_integer.side_effect = (243, 198)
                alsa.snd_ctl_elem_write.side_effect = (1, -5 if failed_write else 1, 1, 1)
                with mock.patch("backend.codec_output._alsa", return_value=alsa):
                    with self.assertRaises(OSError):
                        with attenuate_outputs("4") as wait_for_attenuation:
                            self.assertFalse(failed_write)
                            with mock.patch("backend.codec_output.sleep") as sleep:
                                wait_for_attenuation()
                                sleep.assert_called_once()
                            raise OSError("scene failed")
                writes = alsa.snd_ctl_elem_value_set_integer.call_args_list
                self.assertEqual([call.args[2] for call in writes], [159, 114, 198, 243])
                self.assertEqual(ctypes.addressof(writes[0].args[0]), ctypes.addressof(writes[3].args[0]))
                self.assertEqual(ctypes.addressof(writes[1].args[0]), ctypes.addressof(writes[2].args[0]))
                alsa.snd_ctl_close.assert_called_once()
