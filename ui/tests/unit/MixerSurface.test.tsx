import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  MIXER_CONTEXT_TIMEOUT_MS,
  MixerPendingSurface,
  resolveMixerSurfaceState,
} from '../../src/components/views/models/MixerSurfaceGuard';

afterEach(() => {
  vi.useRealTimers();
});

describe('mixer surface', () => {
  it('reproduces the incident state when Jam mixer context has not arrived', () => {
    expect(resolveMixerSurfaceState({
      isOpen: true,
      isJamView: true,
      channels: undefined,
      contextSongId: 'previous-song',
      activeSongId: 'on-screen-song',
    })).toBe('pending');
  });

  it('does not open a stale song mixer', () => {
    expect(resolveMixerSurfaceState({
      isOpen: true,
      isJamView: true,
      channels: [],
      contextSongId: 'previous-song',
      activeSongId: 'on-screen-song',
    })).toBe('pending');

    expect(resolveMixerSurfaceState({
      isOpen: true,
      isJamView: true,
      channels: [],
      contextSongId: 'on-screen-song',
      activeSongId: 'on-screen-song',
    })).toBe('ready');
  });

  it('uses a dark, visible recovery surface with an immediate return action', () => {
    const onClose = vi.fn();
    render(<MixerPendingSurface unavailable={false} onClose={onClose} />);

    const status = screen.getByRole('status');
    expect(status.getAttribute('data-mixer-surface')).toBe('pending');
    expect(status.style.background).toBe('rgba(9, 9, 11, 0.9)');
    expect(status.textContent).toContain('Preparing Mixer');

    fireEvent.click(screen.getByRole('button', { name: 'Return to Preset' }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('returns automatically if mixer data never becomes ready', () => {
    vi.useFakeTimers();
    const onClose = vi.fn();
    render(<MixerPendingSurface unavailable={false} onClose={onClose} />);

    act(() => vi.advanceTimersByTime(MIXER_CONTEXT_TIMEOUT_MS - 1));
    expect(onClose).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('explains an unavailable saved mixer instead of showing a blank screen', () => {
    render(<MixerPendingSurface unavailable onClose={() => undefined} />);

    expect(screen.getByRole('status').textContent).toContain('Mixer Unavailable');
    expect(screen.getByRole('status').textContent).toContain('preset is still active');
  });
});
