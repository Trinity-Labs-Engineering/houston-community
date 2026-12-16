import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ToneLibrary } from '../../src/components/views/models/library/ToneLibrary';

const api = vi.hoisted(() => ({
  getAmpAssetCatalog: vi.fn(), setToneCollection: vi.fn(),
  read: vi.fn(), change: vi.fn(), transfer: vi.fn(),
}));
vi.mock('../../src/lib/houstonApi', () => ({ connectHoustonApi: async () => api }));
vi.mock('../../src/lib/toneLibraryApi', () => ({
  readToneLibrary: api.read, changeToneLibrary: api.change, transferToneLibrary: api.transfer,
}));
vi.mock('../../src/components/views/models/tone3000/Tone3000Browser', () => ({ Tone3000Browser: () => null }));

const local = { mode: 'local', localMounted: true, available: true };
const usb = { mode: 'usb', localMounted: false, available: true };
const clean = { name: 'Clean.nam', path: 'NAM/Clean.nam', kind: 'file', category: 'data', modifiedAt: '2026-01-01' };
const unused = { ...clean, name: 'Fuzz.nam', path: 'NAM/Fuzz.nam' };

beforeEach(() => {
  vi.resetAllMocks();
  api.getAmpAssetCatalog.mockResolvedValue({ ok: true });
  api.read.mockResolvedValue({ entries: [], usb: local });
});

describe('Tone Library', () => {
  it('retains download collection editing alongside USB captures', async () => {
    const asset = { name: 'Clean', kind: 'nam', relativePath: 'Clean.nam', assetSource: 't3k', collectionName: 'Studio' };
    api.getAmpAssetCatalog.mockResolvedValue({ ok: true, namFiles: [asset] });
    api.read.mockResolvedValue({ entries: [clean, unused], usb: local });
    api.setToneCollection.mockResolvedValueOnce({ ok: false, error: 'Drive unavailable' }).mockImplementationOnce(async () => {
      api.getAmpAssetCatalog.mockResolvedValue({ ok: true, namFiles: [{ ...asset, collectionName: 'Stage', sourceCollectionName: 'Studio' }] });
      return { ok: true };
    });
    render(<ToneLibrary />);
    fireEvent.click(screen.getByRole('button', { name: 'NAM', exact: true }));
    await screen.findByRole('button', { name: /^Fuzz/ });
    fireEvent.click(screen.getByRole('button', { name: 'Next: Filter Collection' }));
    fireEvent.click(screen.getByRole('button', { name: 'Select All' }));
    fireEvent.click(screen.getByRole('button', { name: 'Set Collection' }));
    const dialog = within(screen.getByRole('dialog'));
    fireEvent.change(dialog.getByRole('textbox', { name: 'Collection name' }), { target: { value: 'Stage' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    expect((await dialog.findByRole('alert')).textContent).toBe('Drive unavailable');
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    await screen.findByRole('button', { name: /^Clean Stage/ });
    expect(api.setToneCollection).toHaveBeenLastCalledWith('nam', ['Clean.nam'], 'Stage');
  });

  it('deletes unused files without granting permission to delete preset references', async () => {
    api.read.mockResolvedValue({ entries: [{ ...clean, presetUsages: [{ name: 'Studio preset' }] }, unused], usb: local });
    api.change.mockResolvedValue({ ok: true });
    render(<ToneLibrary />);
    fireEvent.click(screen.getByRole('button', { name: 'NAM', exact: true }));
    await screen.findByRole('button', { name: /^Clean/ });
    fireEvent.click(screen.getByRole('button', { name: 'Select All' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete', exact: true }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText(/Studio preset/)).toBeTruthy();
    const remove = dialog.getByRole('button', { name: 'Delete', exact: true }) as HTMLButtonElement;
    const acknowledge = dialog.getByRole('button', { name: /I understand/, pressed: false });
    expect(remove.disabled).toBe(true);
    fireEvent.click(acknowledge);
    expect(remove.disabled).toBe(false);
    fireEvent.click(acknowledge);
    expect(remove.disabled).toBe(true);
    fireEvent.click(dialog.getByRole('button', { name: 'Delete Unused' }));
    await waitFor(() => expect(api.change).toHaveBeenCalledWith('nam', 'delete', {
      category: 'data', paths: [unused.path], confirmReferenced: false,
    }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('keeps loop names whole and requires eject confirmation before finishing USB transfer', async () => {
    const loop = { ...clean, category: 'recordings', kind: 'recording', path: 'session-1', name: 'Loop v1.2' };
    api.read.mockResolvedValue({ entries: [loop], usb: local });
    api.change.mockResolvedValue({ ok: true });
    api.transfer.mockImplementation(async enabled => {
      api.read.mockResolvedValue({ entries: enabled ? [] : [loop], usb: enabled ? usb : local });
      return { usb: enabled ? usb : local };
    });
    render(<ToneLibrary />);
    fireEvent.click(screen.getByRole('button', { name: 'Recordings', exact: true }));
    fireEvent.click(await screen.findByRole('button', { name: /^Loop v1.2/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    const rename = within(screen.getByRole('dialog'));
    const name = rename.getByRole('textbox', { name: 'Sound name' }) as HTMLInputElement;
    expect(name.value).toBe('Loop v1.2');
    fireEvent.change(name, { target: { value: 'Loop v2.0' } });
    fireEvent.click(rename.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.change).toHaveBeenCalledWith('recordings', 'rename', {
      category: 'recordings', path: loop.path, name: 'Loop v2.0', confirmReferenced: false,
    }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'USB Transfer' }));
    const enable = within(screen.getByRole('alertdialog', { name: 'Enable USB Data Transfer?' }));
    fireEvent.click(enable.getByRole('button', { name: 'Enable Transfer' }));
    const transfer = within(await screen.findByRole('dialog'));
    const finish = await transfer.findByRole('button', { name: 'Finish USB Transfer' }) as HTMLButtonElement;
    expect(finish.disabled).toBe(true);
    fireEvent.click(transfer.getByRole('button', { name: /I ejected/ }));
    fireEvent.click(finish);
    await waitFor(() => expect(api.transfer.mock.calls).toEqual([[true], [false]]));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});
