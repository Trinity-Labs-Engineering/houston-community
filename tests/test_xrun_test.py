import json
import os
from pathlib import Path
import signal
import subprocess
import sys
import tempfile
import unittest

from bin.xrun_test import XrunCounter


class XrunTests(unittest.TestCase):
    def test_baseline_outage_reset(self):
        counter = XrunCounter()
        def sample(count, callbacks):
            return counter.update(dict(available=True, xrunCount=count, callbackCount=callbacks))
        self.assertEqual(sample(10, 100), 0)
        self.assertEqual(sample(12, 200), 2)
        self.assertIsNone(counter.update(dict(available=False)))
        self.assertEqual(sample(15, 300), 3)
        self.assertEqual(sample(2, 10), 2)
        self.assertEqual(sample(4, 5), 4)
        self.assertEqual(counter.total, 11)
        self.assertEqual(counter.resets, 2)
        self.assertEqual(counter.unavailable, 1)

    def test_signal_summary(self):
        script = Path(__file__).resolve().parents[1] / 'bin/xrun_test.py'
        for sig in (signal.SIGINT, signal.SIGTERM):
            with self.subTest(signal=sig), tempfile.TemporaryDirectory() as directory:
                output = Path(directory) / 'run.jsonl'
                env = dict(os.environ, HOUSTON_GUITARIX_PORT_A='1', HOUSTON_GUITARIX_PORT_B='1')
                process = subprocess.Popen([sys.executable, str(script), '--output', str(output)],
                                           env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
                try:
                    for _ in range(3):
                        self.assertTrue(process.stdout.readline())
                    process.send_signal(sig)
                    stdout, stderr = process.communicate(timeout=5)
                    self.assertEqual(process.returncode, 0, stderr)
                    records = [json.loads(line) for line in output.read_text().splitlines()]
                    summary = records[-1]
                    self.assertEqual(summary['type'], 'summary')
                    self.assertEqual(summary['reason'], sig.name)
                    self.assertGreater(summary['durationSeconds'], 0)
                    self.assertEqual(set(summary['instances']), {'VL1', 'VL2'})
                    self.assertIn('Summary saved', stdout)
                    self.assertTrue(all(item['unavailableSamples'] >= 1 for item in summary['instances'].values()))
                finally:
                    if process.poll() is None:
                        process.kill()
                        process.communicate()
