import { describe, expect, it } from 'vitest';
import { loadPresetVirtualPositions } from '../../src/lib/presetVirtualLayout';

describe('saved virtual folder layout', () => {
  it('leaves empty presets without virtual-loop insertions', () => {
    expect(loadPresetVirtualPositions()).toEqual({ 1: null, 2: null });
  });

  it('preserves folders explicitly returned to the drawer', () => {
    expect(loadPresetVirtualPositions({ 1: null, 2: 'B-mid' })).toEqual({ 1: null, 2: 'B-mid' });
  });

  it('rejects stale positions and resolves duplicate folders without mutating the saved value', () => {
    expect(loadPresetVirtualPositions({ 1: 'L1', 2: 'C-pre' })).toEqual({ 1: null, 2: null });
    const saved = { 1: 'B-post', 2: 'B-post' };
    expect(loadPresetVirtualPositions(saved)).toEqual({ 1: 'B-post', 2: null });
    expect(saved).toEqual({ 1: 'B-post', 2: 'B-post' });
  });
});
