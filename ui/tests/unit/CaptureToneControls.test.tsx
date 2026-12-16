import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { NamFocusControls } from '../../src/components/views/models/virtual-stack/NamFocusControls';
import type { Pedal } from '../../src/components/views/models/virtual-stack/types';

describe('NAM tone controls', () => {
  it.each([false, true])('edits the B tone stack directly on its face in single mode %s', singleNam => {
    const pedal: Pedal = { id: 'amp', type: 'amp', name: 'Amp', shape: 'rounded', color: '#fff',
      metadata: { amp_stage_config: { nam: { enabled: true, dualMode: true, fileA: singleNam ? '' : '/a.nam', fileB: '/b.nam' } } },
      parameters: { mnam_tone_a_middle: 3 },
    };
    const commit = vi.fn();
    render(<NamFocusControls amp={pedal} singleNam={singleNam} namFiles={[]} busy={false} runtimeEnabled={false}
      onParameterChange={commit} onBack={vi.fn()} onChoose={vi.fn()} onStageChange={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Tone Stack' })).toBeNull();
    const middle = screen.getByRole('slider', { name: singleNam ? 'Middle' : 'NAM B Middle' });
    expect(middle.getAttribute('aria-valuetext')).toBe('0.0 dB');
    fireEvent.keyDown(middle, { key: 'ArrowDown' });
    expect(commit).toHaveBeenCalledWith('mnam_tone_b_middle', expect.closeTo(-0.1));
    fireEvent.doubleClick(middle);
    expect(commit).toHaveBeenLastCalledWith('mnam_tone_b_middle', 0);
    if (!singleNam) expect(screen.getByRole('slider', { name: 'NAM A Middle' }).getAttribute('aria-valuenow')).toBe('3');
  });
});
