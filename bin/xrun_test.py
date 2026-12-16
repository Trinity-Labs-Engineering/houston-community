#!/usr/bin/env python3
"""Watch the two running production Guitarix instances until interrupted."""
from __future__ import annotations

import argparse
from datetime import datetime, timezone
import json
import math
import os
from pathlib import Path
import signal
import sys
import threading
import time

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from backend.guitarix_performance import GuitarixPerformanceSampler, production_instances


class XrunCounter:
    """Count observed increments, excluding XRUNs before the first sample."""

    def __init__(self):
        self.previous = None
        self.callbacks = None
        self.total = 0
        self.resets = 0
        self.samples = 0
        self.unavailable = 0

    def update(self, sample):
        if not sample.get('available'):
            self.unavailable += 1
            return None
        current = int(sample['xrunCount'])
        callbacks = int(sample['callbackCount'])
        delta = 0
        if self.previous is not None:
            if current < self.previous or callbacks < self.callbacks:
                self.resets += 1
                delta = current
            else:
                delta = current - self.previous
        self.previous, self.callbacks = current, callbacks
        self.total += delta
        self.samples += 1
        return delta

    def summary(self):
        return dict(observedXruns=self.total, successfulSamples=self.samples,
                    unavailableSamples=self.unavailable, counterResets=self.resets)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--interval', type=float, default=1.0, help='Polling seconds (minimum 1)')
    parser.add_argument('--output', type=Path, help='JSONL log path (created exclusively)')
    args = parser.parse_args(argv)
    if not math.isfinite(args.interval) or args.interval < 1:
        parser.error('--interval must be a finite number of at least 1 second')
    output = args.output or (Path(__file__).resolve().parents[1] / 'data' / 'logs' /
                            f'xrun-test-{datetime.now(timezone.utc):%Y%m%dT%H%M%S.%fZ}.jsonl')
    output.parent.mkdir(parents=True, exist_ok=True)
    instances = production_instances()
    counters = {item.name: XrunCounter() for item in instances}
    sampler = GuitarixPerformanceSampler(instances=instances)
    stop = threading.Event()
    reason = 'stopped'

    def interrupt(signum, frame):
        nonlocal reason
        reason = signal.Signals(signum).name
        stop.set()

    started = time.monotonic()
    handlers = {}
    with output.open('x', encoding='utf-8', buffering=1) as log:
        def record(kind, **fields):
            log.write(json.dumps(dict(type=kind, timestamp=datetime.now(timezone.utc).isoformat(),
                                      elapsedSeconds=time.monotonic() - started, **fields)) + '\n')
            log.flush()
            os.fsync(log.fileno())

        for sig in (signal.SIGINT, signal.SIGTERM):
            handlers[sig] = signal.signal(sig, interrupt)
        try:
            record('start', instances=[dict(name=i.name, host='localhost', port=i.port) for i in instances],
                   intervalSeconds=args.interval)
            print(f'Watching VL1:{instances[0].port} and VL2:{instances[1].port}. Log: {output}', flush=True)
            while not stop.is_set():
                cycle = time.monotonic()
                for instance in instances:
                    sample = sampler.sample_once(instance)
                    counter = counters[instance.name]
                    delta = counter.update(sample)
                    record('sample', instance=instance.name, deltaXruns=delta,
                           observedXruns=counter.total, diagnostics=sample)
                    elapsed = time.monotonic() - started
                    status = (f'+{delta} XRUNs; run total={counter.total}; device counter={counter.previous}'
                              if delta is not None else f'UNAVAILABLE ({sample.get("reason")})')
                    print(f'[{elapsed:8.1f}s] {instance.name}:{instance.port} {status}', flush=True)
                stop.wait(max(0, args.interval - (time.monotonic() - cycle)))
        except BaseException:
            reason = 'error'
            raise
        finally:
            sampler.shutdown_service()
            duration = time.monotonic() - started
            summary = {name: counter.summary() for name, counter in counters.items()}
            record('summary', reason=reason, durationSeconds=duration, instances=summary)
            print(f'Run ended ({reason}) after {duration:.2f}s: ' +
                  ', '.join(f'{name}={counter.total} observed XRUNs' for name, counter in counters.items()) +
                  f'. Summary saved to {output}', flush=True)
            for sig, handler in handlers.items():
                signal.signal(sig, handler)
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
