import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { UpdateStatusProvider, useSceneReadyForUpdates, useUpdateIndicator } from '../../src/lib/deviceUpdates';

function Scene({ ready }: { ready: boolean }) {
  useSceneReadyForUpdates(ready);
  return <output>{useUpdateIndicator()}</output>;
}

afterEach(() => vi.unstubAllGlobals());

it('starts the manifest check when the scene becomes ready and polls its result', async () => {
  let checked = false;
  const fetchStatus = vi.fn(async (_url: string, options: RequestInit) => {
    const starting = options.method === 'POST';
    if (starting) checked = true;
    const indicator = starting ? 'checking' : checked ? 'current' : 'unknown';
    return { ok: true, json: async () => ({ online: { state: starting ? 'checking' : checked ? 'up_to_date' : 'idle', indicator } }) };
  });
  vi.stubGlobal('fetch', fetchStatus);
  const tree = (ready: boolean) => <UpdateStatusProvider><Scene ready={ready} /></UpdateStatusProvider>;
  const { rerender } = render(tree(false));
  await waitFor(() => expect(fetchStatus).toHaveBeenCalled());
  expect(checked).toBe(false);
  rerender(tree(true));
  await screen.findByText('checking');
  await screen.findByText('current', {}, { timeout: 3000 });
  const posts = fetchStatus.mock.calls.filter(([, options]) => options.method === 'POST');
  expect(posts.map(([url]) => new URL(url).pathname)).toEqual(['/api/updates/online/boot-check']);
});
