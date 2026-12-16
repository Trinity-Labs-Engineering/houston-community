import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 1560, height: 720 } });

test('boots Home with the setlist scene live and resumes the same occurrence after reload', async ({ page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => {
    const songs = ['opening', 'encore'].map(id => ({
      id, name: id, presets: ['Clean', 'Lead'].map((name, index) => ({
        id: index + 1, name, path: '/' + name + '/preset.json', color: '#826AED',
      })), deletedSlots: [3, 4, 5], defaultPresetSlot: 1,
    }));
    const initial = {
      songId: 'opening', selectedPreset: 2,
      songChain: { source: 'setlist', setlistId: 'live', setlistName: 'Live Set', activeIndex: 2,
        songs: [...songs, songs[0]] },
    };
    const activations: number[] = [];
    (window as any).__sceneSlots = activations;
    const api = new Proxy({
      loadSongLibrary: async () => ({ ok: true, songs }),
      loadJamState: async () => ({ ok: true, jam: JSON.parse(localStorage.getItem('test-jam') ?? 'null') ?? initial }),
      saveJamState: async (snapshot: unknown) => {
        localStorage.setItem('test-jam', JSON.stringify(snapshot));
        return { ok: true };
      },
      loadPreset: async () => ({ ok: true, preset: { mixer: { schema_version: '2.0', data: [[100, 100, 100, 100, 100, 100], 0] } } }),
      prepareSongScenes: async (songId: string, revision: string) => ({
        ok: true, preparedSongScenes: { state: 'ready', songId, revision, generation: 1, readySlots: [1, 2] },
      }),
      activatePreparedSongScene: async (_song: string, _revision: string, slot: number) => {
        activations.push(slot);
        return { ok: true };
      },
    } as Record<string, unknown>, {
      get(target, key: string) {
        if (key === 'then') return undefined;
        if (key.startsWith('subscribe')) return () => () => {};
        return target[key] ?? (async () => ({ ok: true }));
      },
    });
    (window as any).__houstonApiState = { apiPromise: Promise.resolve(api) };
  });
  await page.goto('/');
  for (const slot of [2, 1]) {
    await page.getByRole('region', { name: 'Home', exact: true }).waitFor();
    await expect.poll(() => page.evaluate(() => (window as any).__sceneSlots)).toEqual([slot]);
    await page.getByRole('button', { name: 'Jam Page', exact: true }).click();
    await expect(page.getByText('Setlist: Live Set', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Previous song: encore' })).toBeVisible();
    if (slot === 2) {
      await page.locator('[data-preset-slot-id="1"] [data-preset-slot-name]').click();
      await expect.poll(() => page.evaluate(() => {
        const snapshot = JSON.parse(localStorage.getItem('test-jam') ?? '{}');
        return [snapshot.songChain?.activeIndex, snapshot.selectedPreset];
      })).toEqual([2, 1]);
      await page.reload();
    }
  }
});
