import { act, fireEvent, render, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { JamHelp } from '../../src/components/views/models/help/JamHelp';
import { defaultFootswitchConfig } from '../../src/lib/footswitchConfig';
import { useJamHelpLeds } from '../../src/lib/jamHelpLeds';

vi.mock('qrcode.react', () => ({
  QRCodeSVG: ({ value }: { value: string }) => <output aria-label="QR code">{value}</output>,
}));

function setup(destination = 'Help') {
  const onClose = vi.fn();
  const onLedSlotsChange = vi.fn();
  const config = defaultFootswitchConfig();
  config.switches[0].invertAssignment = 'Toggle Global Mute';
  config.switches[1].invertAssignment = 'No Action';
  const view = render(<JamHelp config={config} activeSlotId={3} onClose={onClose} onLedSlotsChange={onLedSlotsChange} />);
  fireEvent.click(view.getByRole('button', { name: destination, exact: true }));
  return { ...view, onClose, onLedSlotsChange };
}

describe('Jam feedback', () => {
  it.each([
    ['Submit Bug Report', 'bug_report.yml'],
    ['Submit Feature Request', 'feature_request.yml'],
  ])('opens the community issue template for %s', (label, template) => {
    const view = setup(label);
    expect(view.getByLabelText('QR code').textContent).toBe(
      `https://github.com/Trinity-Labs-Engineering/artemis-os-community/issues/new?template=${template}`,
    );
  });
});

describe('Jam help rehearsal', () => {
  it('builds an example song with the real preset tiles and restores the actual menu presentation', () => {
    const view = setup();
    fireEvent.click(view.getByText('Example Setup'));
    expect(view.getByText('Clean')).toBeTruthy();
    expect(view.getByText('Crunch')).toBeTruthy();
    fireEvent.click(view.getByRole('button', { name: 'Add Preset to Slot 3' }));
    expect(view.getByText('Lead')).toBeTruthy();
    expect(view.getByText(/Lead added/)).toBeTruthy();
    fireEvent.click(view.getByText('Try Invert'));
    fireEvent.keyDown(window, { key: '3' });
    expect(view.container.querySelectorAll('[data-preset-function-slot="true"]')).toHaveLength(5);
    expect(view.getByText('Global Mute')).toBeTruthy();
    expect(view.getByText('Recorder')).toBeTruthy();
    expect(view.container.querySelectorAll('.jam-help-hotspot')).toHaveLength(0);
    fireEvent.keyDown(window, { key: '5' });
    expect(view.getByText('Lead')).toBeTruthy();
    expect(view.container.querySelectorAll('[data-preset-function-slot="true"]')).toHaveLength(0);
  });

  it('teaches the active-preset gesture with current assignments and clears cues on exit', () => {
    const view = setup();
    const liveKey = vi.fn();
    window.addEventListener('keydown', liveKey);
    fireEvent.click(view.getByRole('button', { name: 'Next concept' }));
    fireEvent.click(view.getByText('Try the Invert Menu'));
    expect(view.onLedSlotsChange).toHaveBeenLastCalledWith([3]);
    fireEvent.keyDown(window, { key: '2' });
    expect(view.getByText(/Crunch selected/)).toBeTruthy();
    expect(view.onLedSlotsChange).toHaveBeenLastCalledWith([2]);
    fireEvent.keyDown(window, { key: '2' });
    expect(view.getByText('Same Switches. More Options.')).toBeTruthy();
    expect(view.onLedSlotsChange).toHaveBeenLastCalledWith([1, 3, 4, 5]);
    fireEvent.keyDown(window, { key: '1' });
    expect(view.getByText(/Toggle Global Mute — preview only/)).toBeTruthy();
    fireEvent.keyDown(window, { key: '5' });
    expect(view.getByText('Tap Active Switch 2 Again')).toBeTruthy();
    expect(liveKey).not.toHaveBeenCalled();
    window.removeEventListener('keydown', liveKey);
    view.unmount();
    expect(view.onLedSlotsChange).toHaveBeenLastCalledWith([]);
  });

  it('keeps repeated keys and hold shortcuts from running the rehearsal twice', () => {
    const view = setup();
    fireEvent.click(view.getByRole('button', { name: 'Next concept' }));
    fireEvent.click(view.getByText('Try the Invert Menu'));
    fireEvent.keyDown(window, { key: '3', repeat: true });
    fireEvent.keyDown(window, { key: 'e' });
    expect(view.getByText('Tap Active Switch 3 Again')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(view.onClose).toHaveBeenCalledOnce();
  });

  it('clears hardware cues when switching from rehearsal to concepts', () => {
    const view = setup();
    fireEvent.click(view.getByRole('button', { name: 'Next concept' }));
    fireEvent.click(view.getByText('Try the Invert Menu'));
    fireEvent.click(view.getByText('Concepts'));
    expect(view.onLedSlotsChange).toHaveBeenLastCalledWith([]);
    expect(view.getByText('Discover Invert')).toBeTruthy();
  });
});

describe('temporary help LEDs', () => {
  it('flashes only relevant switches white, then releases the override', () => {
    vi.useFakeTimers();
    const { result, rerender, unmount } = renderHook(({ active }) => useJamHelpLeds(active, [3], true), { initialProps: { active: true } });
    expect(result.current?.map(led => led.rgb)).toEqual([[0,0,0], [0,0,0], [255,255,255], [0,0,0], [0,0,0]]);
    act(() => { vi.advanceTimersByTime(650); });
    expect(result.current?.[2].rgb).toEqual([0,0,0]);
    act(() => { vi.advanceTimersByTime(650); });
    expect(result.current?.[2].rgb).toEqual([255,255,255]);
    rerender({ active: false });
    expect(result.current).toBeNull();
    unmount();
    expect(vi.getTimerCount()).toBe(0);
    vi.useRealTimers();
  });

  it('uses steady white when animations are disabled', () => {
    vi.useFakeTimers();
    const { result, unmount } = renderHook(() => useJamHelpLeds(true, [1, 5], false));
    act(() => { vi.advanceTimersByTime(2000); });
    expect(result.current?.[0].rgb).toEqual([255,255,255]);
    expect(result.current?.[4].rgb).toEqual([255,255,255]);
    expect(vi.getTimerCount()).toBe(0);
    unmount();
    vi.useRealTimers();
  });
});
