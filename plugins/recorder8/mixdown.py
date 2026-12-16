"""Mix recorder8's trimmed 24-bit stereo stems without loading a whole tape into RAM."""

from array import array
from contextlib import ExitStack
from itertools import zip_longest
from pathlib import Path
import sys
import wave


SIGN_EXTENSION = bytes(128) + bytes([255]) * 128


def _samples(data: bytes) -> array:
    # Expand packed little-endian PCM24 into signed native integers.
    padded = bytearray(len(data) // 3 * 4)
    padded[0::4], padded[1::4], padded[2::4] = data[0::3], data[1::3], data[2::3]
    padded[3::4] = data[2::3].translate(SIGN_EXTENSION)
    samples = array("i")
    samples.frombytes(padded)
    if sys.byteorder != "little":
        samples.byteswap()
    return samples


def _read_frames(reader: wave.Wave_read, frames: int, loop: bool) -> bytes:
    data = reader.readframes(frames)
    missing = frames - len(data) // 6
    if not loop or not missing:
        return data
    # A short loop can repeat many times within one block.
    cycles, tail = divmod(missing, reader.getnframes())
    reader.rewind()
    if cycles:
        data += reader.readframes(reader.getnframes()) * cycles
        reader.rewind()
    return data + reader.readframes(tail)


def _mixed_blocks(readers: list[wave.Wave_read], looped: list[bool]):
    length = max(reader.getnframes() for reader in readers)
    for start in range(0, length, 8192):
        frames = min(8192, length - start)
        samples = [_samples(_read_frames(reader, frames, loop)) for reader, loop in zip(readers, looped)]
        yield array("i", map(sum, zip_longest(*samples, fillvalue=0)))


def bounce(stems: list[Path], looped: list[bool], destination: Path) -> None:
    # Use one gain for the entire stereo programme, preserving dynamics.
    with ExitStack() as stack:
        readers = [stack.enter_context(wave.open(str(stem), "rb")) for stem in stems]
        if not readers or any((r.getnchannels(), r.getsampwidth(), r.getframerate()) != (2, 3, 48000)
                              or not r.getnframes() for r in readers):
            raise ValueError("Expected nonempty 48 kHz stereo recorder stems.")
        high, low = 8388607, -8388608
        for block in _mixed_blocks(readers, looped):
            high = max(high, max(block))
            low = min(low, min(block))
        gain = min(8388607 / high, -8388608 / low)
        for reader in readers:
            reader.rewind()
        with wave.open(str(destination), "wb") as writer:
            writer.setparams((2, 3, 48000, 0, "NONE", "not compressed"))
            for block in _mixed_blocks(readers, looped):
                if gain < 1:
                    block = array("i", (round(value * gain) for value in block))
                if sys.byteorder != "little":
                    block.byteswap()
                raw = block.tobytes()
                pcm = bytearray(len(block) * 3)
                pcm[0::3], pcm[1::3], pcm[2::3] = raw[0::4], raw[1::4], raw[2::4]
                writer.writeframesraw(pcm)
