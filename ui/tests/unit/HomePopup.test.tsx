import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { HomePopup, HOME_POPUP_DISMISS_EVENT } from '../../src/components/views/models/HomePopup';

const { runSystemAction, getBrightness, setBrightness } = vi.hoisted(() => ({ runSystemAction: vi.fn(), getBrightness: vi.fn(), setBrightness: vi.fn() }));
vi.mock('../../src/lib/houstonApi', () => ({ connectHoustonApi: async () => ({ runSystemAction, getBrightness, setBrightness, loadSetlistLibrary: async () => ({ ok: true, setlists: [] }) }) }));
const pressPower = () => act(() => { window.dispatchEvent(new Event('houston:home-button')); });
beforeEach(() => {
  runSystemAction.mockReset();
  getBrightness.mockReset().mockResolvedValue({ ok: true, brightness: 65 });
  setBrightness.mockReset().mockImplementation(async (brightness: number) => ({ ok: true, brightness }));
});

describe('physical power button Home popup', () => {
  it('loads screen brightness without writing it and reads it again when reopened', async () => {
    render(<HomePopup onNavigate={vi.fn()} />);
    pressPower();
    await waitFor(() => expect((screen.getByRole('slider', { name: 'Screen Brightness' }) as HTMLInputElement).value).toBe('65'));
    expect(setBrightness).not.toHaveBeenCalled();
    pressPower();
    getBrightness.mockResolvedValueOnce({ ok: true, brightness: 40 });
    pressPower();
    await waitFor(() => expect((screen.getByRole('slider') as HTMLInputElement).value).toBe('40'));
    expect(setBrightness).not.toHaveBeenCalled();
  });

  it('serializes drag updates and applies the final value even when Home is dismissed', async () => {
    let finishWrite!: (result: { ok: boolean; brightness: number }) => void;
    setBrightness.mockImplementationOnce(() => new Promise(resolve => { finishWrite = resolve; }));
    render(<HomePopup onNavigate={vi.fn()} />);
    pressPower();
    const slider = screen.getByRole('slider') as HTMLInputElement;
    await waitFor(() => expect(slider.disabled).toBe(false));
    fireEvent.change(slider, { target: { value: '30' } });
    await waitFor(() => expect(finishWrite).toBeTypeOf('function'));
    fireEvent.change(slider, { target: { value: '45' } });
    fireEvent.change(slider, { target: { value: '80' } });
    expect(setBrightness).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(window, { key: '1' });
    expect(screen.queryByRole('dialog')).toBeNull();
    await act(async () => finishWrite({ ok: true, brightness: 30 }));
    await waitFor(() => expect(setBrightness.mock.calls).toEqual([[30], [80]]));
    expect(runSystemAction).not.toHaveBeenCalled();
  });

  it('offers a retry when brightness cannot be read or changed', async () => {
    getBrightness.mockRejectedValueOnce(new Error('Offline'));
    render(<HomePopup onNavigate={vi.fn()} />);
    pressPower();
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('unavailable'));
    fireEvent.click(screen.getByRole('button', { name: /Retry Brightness/ }));
    await waitFor(() => expect((screen.getByRole('slider') as HTMLInputElement).disabled).toBe(false));
    setBrightness.mockResolvedValueOnce({ ok: false });
    fireEvent.change(screen.getByRole('slider'), { target: { value: '10' } });
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Unable to change'));
    expect(setBrightness).toHaveBeenCalledWith(10);
    fireEvent.click(screen.getByRole('button', { name: /Retry Brightness/ }));
    await waitFor(() => expect((screen.getByRole('slider') as HTMLInputElement).value).toBe('65'));
  });

  it('opens and dismisses without navigating or issuing power actions', () => {
    const navigate = vi.fn();
    render(<HomePopup onNavigate={navigate} />);
    expect(screen.queryByRole('dialog')).toBeNull();
    pressPower();
    expect(screen.getByRole('dialog')).toBeTruthy();
    pressPower();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(navigate).not.toHaveBeenCalled();
    expect(runSystemAction).not.toHaveBeenCalled();
  });

  it.each([
    ['My Pedalboard', 'pedalboard'], ['Open a Song', 'song'], ['Open a Setlist', 'setlist'],
    ['Capture', 'capture'], ['Presets', 'preset'], ['Tuner', 'tuner'], ['Settings', 'settings'],
  ])('opens %s and dismisses Home', (label, destination) => {
    const navigate = vi.fn();
    render(<HomePopup onNavigate={navigate} />);
    pressPower();
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${label}`) }));
    expect(navigate).toHaveBeenCalledWith(destination);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('shows completed captures on the Capture shortcut', () => {
    render(<HomePopup onNavigate={vi.fn()} unreadCaptures={2} />);
    pressPower();
    expect(screen.getByRole('button', { name: 'Capture, 2 ready' }).textContent).toContain('2 new captures ready');
  });

  it('allows returning to editing before leaving with unsaved changes', () => {
    const navigate = vi.fn();
    render(<HomePopup onNavigate={navigate} confirmNavigation />);
    pressPower();
    fireEvent.click(screen.getByRole('button', { name: /^Open a Song/ }));
    expect(navigate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Go Back' }));
    expect(navigate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /^Open a Song/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue Without Saving' }));
    expect(navigate).toHaveBeenCalledWith('song');
  });

  it.each([['Shut Down', 'shutdown'], ['Restart', 'restart'], ['Return to Launchpad', 'close']])('confirms %s once and blocks duplicate presses while running', async (label, action) => {
    runSystemAction.mockResolvedValue({ ok: true, isRunning: true });
    render(<HomePopup onNavigate={vi.fn()} />);
    pressPower();
    fireEvent.click(screen.getByRole('button', { name: action === 'close' ? 'Launchpad' : action === 'shutdown' ? 'Shut Down' : label }));
    expect(runSystemAction).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Go Back' }));
    expect(runSystemAction).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: action === 'close' ? 'Launchpad' : action === 'shutdown' ? 'Shut Down' : label }));
    fireEvent.click(screen.getByRole('button', { name: label }));
    await waitFor(() => expect(runSystemAction).toHaveBeenCalledExactlyOnceWith(action));
    pressPower();
    act(() => { window.dispatchEvent(new Event(HOME_POPUP_DISMISS_EVENT)); });
    fireEvent.keyDown(window, { key: '1' });
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.getByRole('status')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Close Home' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('a footswitch cancels a pending shutdown instead of confirming it', () => {
    render(<HomePopup onNavigate={vi.fn()} />);
    pressPower();
    fireEvent.click(screen.getByRole('button', { name: 'Shut Down' }));
    act(() => { window.dispatchEvent(new Event(HOME_POPUP_DISMISS_EVENT)); });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(runSystemAction).not.toHaveBeenCalled();
  });

  it('ignores a hold key or repeated keydown until a fresh tap', () => {
    render(<HomePopup onNavigate={vi.fn()} />);
    pressPower();
    fireEvent.keyDown(window, { key: 'q' });
    fireEvent.keyDown(window, { key: '1', repeat: true });
    expect(screen.getByRole('dialog')).toBeTruthy();
    fireEvent.keyDown(window, { key: '1' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('shows power failures and allows retrying', async () => {
    runSystemAction.mockRejectedValueOnce(new Error('Device disconnected'));
    render(<HomePopup onNavigate={vi.fn()} />);
    pressPower();
    fireEvent.click(screen.getByRole('button', { name: 'Restart' }));
    fireEvent.click(screen.getByRole('button', { name: 'Restart' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Device disconnected'));
    runSystemAction.mockResolvedValue({ ok: true, isRunning: true });
    fireEvent.click(screen.getByRole('button', { name: 'Restart' }));
    await waitFor(() => expect(runSystemAction).toHaveBeenCalledTimes(2));
  });

  it.each(['1', '2', '3', '4', '5'])('dismisses on footswitch key %s without passing the tap to the background', (key) => {
    const shortcut = vi.fn();
    window.addEventListener('keydown', shortcut);
    try {
      render(<HomePopup onNavigate={vi.fn()} />);
      pressPower();
      fireEvent.keyDown(window, { key });
      expect(shortcut).not.toHaveBeenCalled();
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(runSystemAction).not.toHaveBeenCalled();
      fireEvent.keyDown(window, { key });
      expect(shortcut).toHaveBeenCalledOnce();
    } finally { window.removeEventListener('keydown', shortcut); }
  });
});
