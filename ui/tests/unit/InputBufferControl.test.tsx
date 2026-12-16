import { fireEvent, render, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { InputBufferControl } from '../../src/components/views/models/navigation/InputBufferControl';

const api = vi.hoisted(() => ({ getInputBuffers: vi.fn(), setInputBuffers: vi.fn() }));
vi.mock('../../src/lib/houstonApi', () => ({ connectHoustonApi: async () => api }));

beforeEach(() => {
  api.getInputBuffers.mockResolvedValue({ ok: true, inputBuffers: { disabled: false } });
  api.setInputBuffers.mockImplementation(async (disabled) => ({ ok: true, inputBuffers: { disabled } }));
});

describe('InputBufferControl', () => {
  it('keeps the preview inert on mount, focus and click', () => {
    const onDisabledChange = vi.fn();
    const view = render(<InputBufferControl disabled={false} previewOnly onDisabledChange={onDisabledChange} />);
    fireEvent.focus(window);
    fireEvent.click(view.getByRole('button', { name: 'Disable Input Buffers' }));
    expect(view.queryByRole('alertdialog')).toBeNull();
    expect(api.getInputBuffers).not.toHaveBeenCalled();
    expect(api.setInputBuffers).not.toHaveBeenCalled();
    expect(onDisabledChange).not.toHaveBeenCalled();
  });

  it('reports a confirmed disable as a user-applied change', async () => {
    const onDisabledChange = vi.fn();
    const view = render(<InputBufferControl disabled={false} onDisabledChange={onDisabledChange} />);
    fireEvent.click(await view.findByRole('button', { name: 'Disable Input Buffers' }));
    fireEvent.click(await view.findByRole('button', { name: 'Disable Buffers' }));
    await waitFor(() => expect(onDisabledChange).toHaveBeenCalledWith(true, 'apply'));
  });

  it('requires confirmation, highlights bypass, and enables on the next press', async () => {
    const view = render(<InputBufferControl />);
    const toggle = await view.findByRole('button', { name: 'Disable Input Buffers' });
    fireEvent.click(toggle);
    await view.findByRole('alertdialog');
    expect(api.setInputBuffers).not.toHaveBeenCalled();
    fireEvent.click(view.getByRole('button', { name: 'Cancel' }));
    expect(api.setInputBuffers).not.toHaveBeenCalled();
    fireEvent.click(toggle);
    fireEvent.click(await view.findByRole('button', { name: 'Disable Buffers' }));
    const enabled = await view.findByRole('button', { name: 'Input Buffers Disabled — Enable Input Buffers' });
    expect(enabled.getAttribute('aria-pressed')).toBe('true');
    expect(api.setInputBuffers).toHaveBeenCalledWith(true);
    fireEvent.click(enabled);
    await view.findByRole('button', { name: 'Disable Input Buffers' });
    expect(api.setInputBuffers).toHaveBeenLastCalledWith(false);
  });

  it('reads disabled state when the editor remounts', async () => {
    api.getInputBuffers.mockResolvedValue({ ok: true, inputBuffers: { disabled: true } });
    const view = render(<InputBufferControl />);
    await view.findByRole('button', { name: 'Input Buffers Disabled — Enable Input Buffers' });
    expect(api.setInputBuffers).not.toHaveBeenCalled();
  });

  it('does not overwrite a saved preset setting with the previous runtime state', async () => {
    const onDisabledChange = vi.fn();
    const view = render(<InputBufferControl disabled={true} onDisabledChange={onDisabledChange} />);
    await waitFor(() => expect(api.getInputBuffers).toHaveBeenCalledTimes(1));
    fireEvent.focus(window);
    await waitFor(() => expect(api.getInputBuffers).toHaveBeenCalledTimes(2));
    expect(onDisabledChange).not.toHaveBeenCalled();
    expect(view.getByRole('button', { name: 'Input Buffers Disabled — Enable Input Buffers' })).toBeTruthy();
  });

  it('ignores a stale runtime read after a preset setting loads', async () => {
    let resolveRead!: (value: unknown) => void;
    api.getInputBuffers.mockReturnValue(new Promise((resolve) => { resolveRead = resolve; }));
    const onDisabledChange = vi.fn();
    const view = render(<InputBufferControl disabled={null} onDisabledChange={onDisabledChange} />);
    await waitFor(() => expect(api.getInputBuffers).toHaveBeenCalledTimes(1));
    view.rerender(<InputBufferControl disabled={true} onDisabledChange={onDisabledChange} />);
    resolveRead({ ok: true, inputBuffers: { disabled: false } });
    await waitFor(() => expect(view.getByRole('button', { name: 'Input Buffers Disabled — Enable Input Buffers' })).toBeTruthy());
    expect(onDisabledChange).not.toHaveBeenCalled();
  });

  it('shows failures and offers explicit recovery without claiming success', async () => {
    api.setInputBuffers.mockResolvedValue({ ok: false, error: 'Serial disconnected' });
    const view = render(<InputBufferControl />);
    fireEvent.click(await view.findByRole('button', { name: 'Disable Input Buffers' }));
    fireEvent.click(await view.findByRole('button', { name: 'Disable Buffers' }));
    await waitFor(() => expect(view.getByRole('alert').textContent).toBe('Serial disconnected'));
    expect(view.getByRole('button', { name: 'Enable Buffers' })).toBeTruthy();
    fireEvent.click(view.getByRole('button', { name: 'Cancel' }));
    expect(view.getByRole('button', { name: 'Input Buffer State Unknown' }).getAttribute('aria-pressed')).toBe('false');
  });

  it('prevents duplicate commands while firmware is responding', async () => {
    api.setInputBuffers.mockReturnValue(new Promise(() => {}));
    const view = render(<InputBufferControl />);
    fireEvent.click(await view.findByRole('button', { name: 'Disable Input Buffers' }));
    const confirm = await view.findByRole('button', { name: 'Disable Buffers' });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    await waitFor(() => expect(api.setInputBuffers).toHaveBeenCalledTimes(1));
  });
});
