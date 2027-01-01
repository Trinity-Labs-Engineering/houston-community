"""CS4282P output attenuation around the firmware relay envelope."""
from contextlib import ExitStack, contextmanager
import ctypes as C
from functools import lru_cache
import os
from time import monotonic, sleep

from bin.launch.audio_stack import artemis_audio_codec, cs4282p_card_index


@lru_cache(maxsize=1)
def _alsa():
    # Use the ALSA control interface outside the JACK callback. Starting four
    # amixer processes on each switch adds jitter at a 32-frame period.
    lib = C.CDLL("libasound.so.2")
    ptr = C.c_void_p
    for name, result, args in (
        ("snd_ctl_open", C.c_int, (C.POINTER(ptr), C.c_char_p, C.c_int)),
        ("snd_ctl_close", C.c_int, (ptr,)),
        ("snd_ctl_elem_value_sizeof", C.c_size_t, ()),
        ("snd_ctl_elem_value_set_interface", None, (ptr, C.c_int)),
        ("snd_ctl_elem_value_set_name", None, (ptr, C.c_char_p)),
        ("snd_ctl_elem_read", C.c_int, (ptr, ptr)),
        ("snd_ctl_elem_write", C.c_int, (ptr, ptr)),
        ("snd_ctl_elem_value_get_integer", C.c_long, (ptr, C.c_uint)),
        ("snd_ctl_elem_value_set_integer", None, (ptr, C.c_uint, C.c_long)),
    ):
        fn = getattr(lib, name)
        fn.restype = result
        fn.argtypes = args
    return lib


def output_card():
    if artemis_audio_codec() == "cs4282p":
        return (cs4282p_card_index() or os.getenv("ARTEMIS_CS4282P_CARD")
                or os.getenv("HOUSTON_CS4282P_CARD") or "CS4282P")
    return None


def _check(code, operation):
    if code < 0:
        raise OSError(-code, f"CS4282P {operation}: {os.strerror(-code)}")


@contextmanager
def attenuate_outputs(card, pending=None):
    # The resident session owns this map under its transition lock. Never
    # adopt a failed temporary attenuation as the next switch's baseline.
    if pending is None:
        pending = {}
    lib = _alsa()
    handle = C.c_void_p()
    _check(lib.snd_ctl_open(C.byref(handle), f"hw:{card}".encode(), 0), "control open")
    with ExitStack() as cleanup:
        cleanup.callback(lib.snd_ctl_close, handle)

        def write(control, value):
            lib.snd_ctl_elem_value_set_integer(control, 0, value)
            _check(lib.snd_ctl_elem_write(handle, control), "output volume write")

        def read(control):
            _check(lib.snd_ctl_elem_read(handle, control), "output volume read")
            return lib.snd_ctl_elem_value_get_integer(control, 0)

        def restore(name, control, original):
            for attempt in range(3):
                try:
                    write(control, original)
                    if read(control) != original:
                        raise OSError("CS4282P output volume readback mismatch")
                except OSError:
                    if attempt == 2:
                        pending[name] = original
                        raise
                    sleep(.002)
                else:
                    pending.pop(name, None)
                    return

        for name in (b"OUT1 Volume", b"OUT2 Volume"):
            control = C.create_string_buffer(lib.snd_ctl_elem_value_sizeof())
            lib.snd_ctl_elem_value_set_interface(control, 2)  # SND_CTL_ELEM_IFACE_MIXER
            lib.snd_ctl_elem_value_set_name(control, name)
            original = read(control)
            if name in pending and original == max(0, pending[name] - 84):
                original = pending[name]
            cleanup.callback(restore, name, control, original)
            # A raw step is 0.5 dB. Leave the converters and DSP running.
            write(control, max(0, original - 84))
        # At 4 ms per 6 dB this gives the converter an 18 ms head start.
        # Scene planning can proceed while the outputs fade.
        deadline = monotonic() + 0.018

        def wait_for_attenuation():
            remaining = deadline - monotonic()
            if remaining > 0:
                sleep(remaining)

        yield wait_for_attenuation
