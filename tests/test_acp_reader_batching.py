from __future__ import annotations

import threading
import unittest

from backend.artemis_acp_runtime import artemis_acp


class AcpReaderBatchingTests(unittest.TestCase):
    def read_stream(self, stream: bytes, *, fragment_size: int = 10000, initially_idle: bool = False):
        acp = artemis_acp()
        client = acp.AcpClient.__new__(acp.AcpClient)
        client._reader_stop = threading.Event()
        client._reader_error = None
        packets = []
        lines = []
        client._put_packet = packets.append
        client._handle_serial_line = lines.append

        class BufferedSerial:
            def __init__(self):
                self.pending = bytearray(stream)
                self.requests = []

            @property
            def in_waiting(self):
                return 0 if initially_idle and not self.requests else len(self.pending)

            def read(self, size):
                self.requests.append(size)
                count = min(size, fragment_size, len(self.pending))
                result = bytes(self.pending[:count])
                del self.pending[:count]
                if not self.pending:
                    client._reader_stop.set()
                return result

        client.ser = BufferedSerial()
        client._reader_loop()
        self.assertIsNone(client._reader_error)
        return packets, lines, client.ser.requests

    def test_interleaved_frames_and_text_survive_batch_and_fragment_boundaries(self):
        acp = artemis_acp()
        first = acp.Packet(0x81, b"\x00\x13\xff")
        second = acp.Packet(0x82, b"guard\x00")
        stream = (
            b"FSW1 PRESS\r\n" + acp.encode_frame(first.cmd, first.payload)
            + b"EXP1 64\n" + acp.encode_frame(second.cmd, second.payload)
            + b"FSW1 RELEASE\n"
        )
        for fragment_size in (1, 2, 7, 10000):
            with self.subTest(fragment_size=fragment_size):
                packets, lines, requests = self.read_stream(stream, fragment_size=fragment_size)
                self.assertEqual(packets, [first, second])
                self.assertEqual(lines, [b"FSW1 PRESS", b"EXP1 64", b"FSW1 RELEASE"])
                self.assertTrue(all(1 <= size <= 256 for size in requests))
                if fragment_size == 10000:
                    self.assertEqual(requests, [len(stream)])

    def test_idle_reader_blocks_for_one_byte_then_drains_bounded_batches(self):
        acp = artemis_acp()
        packet = acp.Packet(0x81, bytes(range(64)))
        stream = acp.encode_frame(packet.cmd, packet.payload) * 12
        packets, lines, requests = self.read_stream(stream, initially_idle=True)
        self.assertEqual(packets, [packet] * 12)
        self.assertEqual(lines, [])
        self.assertEqual(requests[0], 1)
        self.assertEqual(requests[1], 256)
        self.assertLess(len(requests), 6)
        self.assertTrue(all(1 <= size <= 256 for size in requests))

    def test_malformed_frame_does_not_drop_following_acknowledgement(self):
        acp = artemis_acp()
        valid = acp.Packet(0x81, b"\x2a")
        stream = b"\x00\x01\x00" + acp.encode_frame(valid.cmd, valid.payload) + b"READY\n"
        packets, lines, _ = self.read_stream(stream)
        self.assertEqual(packets, [valid])
        self.assertEqual(lines, [b"READY"])


if __name__ == "__main__":
    unittest.main()
