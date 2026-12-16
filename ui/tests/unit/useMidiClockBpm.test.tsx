import { act, render, waitFor } from '@testing-library/react';
import { vi, describe, expect, it } from 'vitest';

const midiSubscription = vi.fn();
let midiHandler: ((event: any) => void) | null = null;

vi.mock('../../src/lib/houstonApi', () => ({
  connectHoustonApi: async () => ({
    subscribeMidiEvents: midiSubscription.mockImplementation((handler: (event: any) => void) => {
      midiHandler = handler;
      return () => { midiHandler = null; };
    }),
  }),
}));

import { useMidiClock } from '../../src/lib/useMidiClockBpm';

function Consumer({ name }: { name: string }) {
  const clock = useMidiClock();
  return <div data-testid={name}>{clock.bpm === null ? '--' : Math.round(clock.bpm)}</div>;
}

describe('shared MIDI clock subscription', () => {
  it('fans one subscription out to multiple consumers', async () => {
    const view = render(<><Consumer name="navbar" /><Consumer name="virtual-loop" /></>);
    await waitFor(() => expect(midiSubscription).toHaveBeenCalledTimes(1));

    const interval = 60 / (120 * 24);
    act(() => {
      for (let index = 0; index < 7; index += 1) {
        midiHandler?.({ kind: 'Clock', status: 0xF8, bytes: [0xF8], timestamp: 10 + index * interval });
      }
    });

    expect(view.getByTestId('navbar').textContent).toBe('120');
    expect(view.getByTestId('virtual-loop').textContent).toBe('120');
    view.unmount();
  });
  it('uses exact system tempo, updates it, and returns to external clock after stop', async () => {
    const view = render(<Consumer name="clock" />);
    await waitFor(() => expect(midiHandler).toBeTypeOf('function'));
    act(() => {
      midiHandler?.({ kind: 'start', status: 0xFA, bytes: [0xFA], source: 'system-clock' });
      midiHandler?.({ kind: 'clock', status: 0xF8, bytes: [0xF8], source: 'system-clock', fields: { bpm: 128 } });
    });
    expect(view.getByTestId('clock').textContent).toBe('128');
    act(() => {
      midiHandler?.({ kind: 'clock', status: 0xF8, bytes: [0xF8], source: 'system-clock', fields: { bpm: 95 } });
    });
    expect(view.getByTestId('clock').textContent).toBe('95');
    act(() => {
      midiHandler?.({ kind: 'stop', status: 0xFC, bytes: [0xFC], source: 'system-clock' });
    });
    expect(view.getByTestId('clock').textContent).toBe('--');
    act(() => {
      for (let index = 0; index < 7; index += 1) {
        midiHandler?.({ kind: 'clock', status: 0xF8, bytes: [0xF8], timestamp: 20 + index / 48 });
      }
    });
    expect(view.getByTestId('clock').textContent).toBe('120');
    view.unmount();
  });

});
