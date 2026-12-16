import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { CaptureProvider } from '../../src/lib/useCaptureController';
import { Tone3000Account } from '../../src/components/views/models/tone3000/Tone3000Account';
import { Tone3000Browser } from '../../src/components/views/models/tone3000/Tone3000Browser';
import type { Tone } from '../../src/lib/tone3000';

const client = vi.hoisted(() => ({ auth: vi.fn(), search: vi.fn(), models: vi.fn(), download: vi.fn() }));
const captureClient = vi.hoisted(() => ({ status: vi.fn(), download: vi.fn() }));
vi.mock('../../src/lib/houstonApi', () => ({ connectHoustonApi: async () => ({ tone3000: client, capture: captureClient }) }));
const tone: Tone = { id: 7, title: 'AC30', gear: 'amp', kind: 'nam', image: '', creator: 'player', creatorAvatar: '',
  description: '', url: '', license: 'CC BY', downloads: 12, modelCount: 2 };
const file = { path: '/data/NAM/Amps/AC30.nam', kind: 'nam', loadable: true };

function browser(downloadOnly = false, withCapture = false) {
  const props = { kind: 'nam' as const, destination: 'amp' as const, downloadOnly,
    onAudition: vi.fn().mockResolvedValue(undefined), onStopAudition: vi.fn().mockResolvedValue(undefined),
    onApply: vi.fn().mockResolvedValue(undefined), onClose: vi.fn() };
  client.auth.mockResolvedValue({ connected: true, configured: true });
  client.search.mockResolvedValue({ tones: [tone], totalPages: 2 });
  client.models.mockResolvedValue({ models: [{ id: 11, name: 'Bright' }, { id: 12, name: 'Normal' }], totalPages: 1 });
  client.download.mockResolvedValue({ asset: file });
  const element = <Tone3000Browser {...props} />;
  const ui = render(withCapture ? <CaptureProvider>{element}</CaptureProvider> : element);
  return { ...ui, ...props };
}

describe('TONE3000', () => {
  it('reconnects a migrated account without asking for an application key', async () => {
    client.auth.mockResolvedValueOnce({ configured: true, connected: false, reconnectRequired: true })
      .mockResolvedValueOnce({ configured: true, connected: true });
    render(<Tone3000Account />);
    await screen.findByText('Reconnect Your Account');
    expect(screen.queryByLabelText(/application publishable key/i)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Connect to TONE3000' }));
    await screen.findByRole('button', { name: 'Sign Out' });
    expect(client.auth).toHaveBeenCalledWith('start', undefined);
  });

  it('pairs in Houston, resumes a pending challenge, then signs out', async () => {
    const disconnected = { connected: false, configured: false };
    const pending = { connected: false, configured: true, pending: { userCode: 'KJTH-WYXZ',
      verificationUri: 'https://www.tone3000.com/activate', verificationUriComplete: 'https://www.tone3000.com/activate?code=KJTH-WYXZ',
      interval: 1, expiresAt: Date.now() / 1000 + 600 } };
    client.auth.mockResolvedValueOnce(disconnected).mockResolvedValueOnce(pending).mockResolvedValueOnce(pending)
      .mockResolvedValueOnce({ configured: true, connected: true }).mockResolvedValueOnce({ configured: true, connected: false });
    const first = render(<Tone3000Account />);
    fireEvent.change(await screen.findByLabelText(/application publishable key/i), { target: { value: 't3k_pub_houston' } });
    fireEvent.click(screen.getByRole('button', { name: 'Connect to TONE3000' }));
    await screen.findByText('KJTH-WYXZ');
    expect(client.auth).toHaveBeenCalledWith('start', 't3k_pub_houston');
    first.unmount();
    render(<Tone3000Account />);
    expect(await screen.findByRole('img', { name: 'Scan to authorize Houston' })).toBeTruthy();
    const logout = await screen.findByRole('button', { name: 'Sign Out' }, { timeout: 3000 });
    expect(client.auth).toHaveBeenCalledWith('poll', undefined);
    fireEvent.click(logout);
    await screen.findByRole('button', { name: 'Connect to TONE3000' });
    expect(screen.queryByText('KJTH-WYXZ')).toBeNull();
  });

  it('resolves the selected variant for audition and its current local path before placement', async () => {
    const { onAudition, onStopAudition, onApply } = browser();
    fireEvent.click(await screen.findByRole('button', { name: /AC30/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Normal' }));
    expect(client.models).toHaveBeenCalledWith({ toneId: 7, page: 1, architecture: '2' });
    fireEvent.click(screen.getByRole('button', { name: 'Audition' }));
    await screen.findByText('Auditioning · Normal');
    expect(client.download).toHaveBeenCalledWith(7, 12);
    expect(onAudition).toHaveBeenCalledWith(file);
    expect(onApply).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull());
    expect(onStopAudition).toHaveBeenCalledOnce();
    const renamed = { ...file, path: '/data/NAM/Amps/Renamed.nam' };
    client.download.mockResolvedValueOnce({ asset: renamed });
    fireEvent.click(screen.getByRole('button', { name: 'Add to Chain' }));
    await waitFor(() => expect(onApply).toHaveBeenCalledWith(renamed));
    expect(client.download).toHaveBeenCalledTimes(2);
  });

  it('opens My captures from a NAM slot and applies the gallery download to that slot', async () => {
    captureClient.status.mockResolvedValue({ jobs: [{ id: 'take-1', name: 'Drive stack', loops: [3, 1],
      status: 'ready', createdAt: 1, unread: false },
      ...['preparing', 'recording', 'uploading', 'training', 'failed', 'cancelled'].map(status =>
        ({ id: status, name: status, status, loops: [1], createdAt: 1, unread: false }))], unread: 0, locked: false });
    captureClient.download.mockResolvedValue({ asset: file, newlyInstalled: true });
    const { onApply } = browser(false, true);
    fireEvent.click(await screen.findByRole('button', { name: 'My Captures' }));
    await screen.findByRole('heading', { name: 'Drive stack' });
    expect(screen.getAllByRole('article')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Add to Chain' }));
    await waitFor(() => expect(onApply).toHaveBeenCalledWith(file));
    expect(captureClient.download).toHaveBeenCalledWith('take-1');
  });

  it('shows an empty picker when the history only contains cancelled takes', async () => {
    captureClient.status.mockResolvedValue({ locked: false, unread: 0, jobs: [
      { id: 'cancelled', loops: [1], createdAt: 1, unread: false, name: 'Abandoned', status: 'cancelled' },
    ] });
    browser(false, true);
    fireEvent.click(await screen.findByRole('button', { name: 'My Captures' }));
    await screen.findByRole('heading', { name: 'No Completed Captures Yet' });
    expect(screen.queryByRole('article')).toBeNull();
  });

  it('downloads captures to the library without showing chain controls', async () => {
    const { onApply, onAudition } = browser(true);
    fireEvent.click(await screen.findByRole('button', { name: /AC30/ }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.queryByRole('button', { name: 'Audition' })).toBeNull();
    expect(dialog.queryByRole('button', { name: 'Add to Chain' })).toBeNull();
    fireEvent.click(await dialog.findByRole('button', { name: 'Download', exact: true }));
    await dialog.findByRole('button', { name: 'Downloaded', exact: true });
    expect(onApply).toHaveBeenCalledWith(file);
    expect(onAudition).not.toHaveBeenCalled();
  });

  it('discards a model that finishes downloading after the player closes the browser', async () => {
    const { onClose, onAudition, onApply } = browser();
    let finish!: (value: unknown) => void;
    client.download.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    fireEvent.click(await screen.findByRole('button', { name: /AC30/ }));
    await screen.findByRole('button', { name: 'Bright' });
    fireEvent.click(screen.getByRole('button', { name: 'Audition' }));
    fireEvent.click(screen.getByRole('button', { name: 'Close tone browser' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    await act(async () => finish({ asset: file }));
    expect(onAudition).not.toHaveBeenCalled();
    expect(onApply).not.toHaveBeenCalled();
  });

  it('keeps searches on NAM A2 and ignores a late page from an earlier query', async () => {
    browser();
    await screen.findByRole('button', { name: /AC30/ });
    const library = screen.getByRole('region', { name: 'Library' });
    const gear = screen.getByRole('region', { name: 'Gear' });
    expect(within(library).getByRole('heading', { name: 'All Tones' })).toBeTruthy();
    expect(within(gear).getByRole('heading', { name: 'All Gear' })).toBeTruthy();
    let finish!: (value: unknown) => void;
    client.search.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Twin' } });
    client.search.mockResolvedValueOnce({ tones: [{ ...tone, title: 'Twin Reverb' }], totalPages: 1 });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    await screen.findByRole('button', { name: /Twin Reverb/ });
    expect(client.search).toHaveBeenLastCalledWith({ query: 'Twin', page: 1, kind: 'nam', architecture: '2', scope: 'search' });
    await act(async () => finish({ tones: [tone], totalPages: 2 }));
    expect(screen.queryByRole('button', { name: /AC30/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Favorites' }));
    expect(within(library).getByRole('heading', { name: 'Favorites' })).toBeTruthy();
    await waitFor(() => expect(client.search).toHaveBeenLastCalledWith({
      query: 'Twin', page: 1, kind: 'nam', architecture: '2', scope: 'favorited',
    }));
    fireEvent.click(screen.getByRole('button', { name: 'Amp Heads' }));
    expect(within(gear).getByRole('heading', { name: 'Amp Heads' })).toBeTruthy();
    await waitFor(() => expect(client.search).toHaveBeenLastCalledWith({
      query: 'Twin', page: 1, kind: 'nam', architecture: '2', scope: 'favorited', gear: 'amp',
    }));
  });
});
