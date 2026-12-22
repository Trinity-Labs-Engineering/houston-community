import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 1560, height: 720 } });

for (const setlist of [false, true]) {
  test(`song BPM uses the numpad and follows recorder tempo (setlist=${setlist})`, async ({ page }, testInfo) => {
    test.setTimeout(60_000);
    await page.addInitScript(() => {
      const state = window as any;
      state.__songTempo = { songId: null, bpm: null, effectiveBpm: 120, source: 'unset', clickEnabled: false };
      state.__tempoWrites = 0;
      const api = new Proxy({
        getRuntimeTempo: async () => ({ ok: true, tempo: { ...state.__songTempo } }),
        setRuntimeTempo: async (bpm: number, source: string, songId: string) => {
          state.__tempoWrites += 1;
          state.__songTempo = { ...state.__songTempo, bpm, effectiveBpm: bpm ?? 120, source, songId };
          return { ok: true, tempo: { ...state.__songTempo } };
        },
        runRecorder8Action: async (action: string, params: { enabled: boolean }) => {
          if (action === 'click.set') state.__songTempo.clickEnabled = params.enabled;
          return { ok: true };
        },
        loadJamState: async () => ({ ok: true, jam: { slots: [], deletedSlots: [1, 2, 3, 4, 5] } }),
        listPresets: async () => ({ ok: true, presets: [] }),
        loadPreset: async () => ({ ok: true, preset: { name: 'Clean',
          mixer: { schema_version: '2.0', data: [[100, 100, 100, 100, 100, 100], 0] },
          virtual_stacks: { primary: [], secondary: [] },
        } }),
        prepareSongScenes: async (songId: string, revision: string) => ({ ok: true,
          preparedSongScenes: { songId, revision, state: 'ready', readySlots: [1] },
        }),
      } as Record<string, unknown>, {
        get(target, key: string) {
          if (key === 'then') return undefined;
          if (key in target) return target[key];
          if (key.startsWith('subscribe')) return () => () => {};
          return async () => ({ ok: true });
        },
      });
      state.__houstonApiState = { apiPromise: Promise.resolve(api) };
    });
    await page.goto(`/tests/browser/harness.html?jam-tempo=1${setlist ? '&setlist=1' : ''}`);
    const bpm = page.getByRole('button', { name: 'Song BPM: 95', exact: true });
    await expect(bpm).toBeVisible();
    const jamBounds = await page.getByRole('button', { name: 'Jam Page', exact: true }).boundingBox();
    const bpmBounds = await bpm.boundingBox();
    expect(bpmBounds!.x).toBeGreaterThanOrEqual(jamBounds!.x + jamBounds!.width - 1);
    await expect.poll(() => page.evaluate(() => (window as any).__tempoWrites)).toBe(1);
    await bpm.tap();
    const dialog = page.getByRole('dialog', { name: 'Song Tempo' });
    await expect(dialog.getByRole('heading', { name: 'Global Controls' })).toBeVisible();
    await dialog.getByRole('switch', { name: 'Practice Click' }).tap();
    await dialog.getByRole('switch', { name: 'Global Master Routing' }).tap();
    await dialog.getByRole('button', { name: 'Input B: 2' }).tap();
    await dialog.getByRole('switch', { name: 'Bypass Amp' }).tap();
    await dialog.getByRole('switch', { name: 'Bypass Cab' }).tap();
    await dialog.getByRole('button', { name: 'Apply', exact: true }).tap();
    await expect(dialog).toBeHidden();
    expect(await page.evaluate(() => (window as any).__tempoWrites)).toBe(1);
    await bpm.tap();
    for (const name of ['Practice Click', 'Global Master Routing', 'Bypass Amp', 'Bypass Cab']) {
      await expect(dialog.getByRole('switch', { name })).toHaveAttribute('aria-checked', 'true');
    }
    await expect(dialog.getByRole('button', { name: 'Input B: 1' })).toBeVisible();
    const input = page.getByRole('textbox', { name: 'Song BPM', exact: true });
    await input.tap();
    await expect(page.locator('.osk-root').getByRole('button', { name: '1', exact: true })).toBeVisible();
    await input.fill('');
    for (const digit of ['1', '4', '0']) await page.locator('.osk-root').getByRole('button', { name: digit, exact: true }).tap();
    await expect(input).toHaveValue('140');
    await expect.poll(() => page.evaluate(() => {
      const rootStyle = getComputedStyle(document.documentElement);
      return Number.parseFloat(rootStyle.getPropertyValue('--osk-visible-height')) > 0
        && Number.parseFloat(rootStyle.getPropertyValue('--osk-safe-area')) === 0;
    })).toBe(true);
    await expect.poll(async () => {
      const apply = await page.getByRole('dialog', { name: 'Song Tempo' }).getByRole('button', { name: 'Apply', exact: true }).boundingBox();
      const keyboard = await page.locator('.osk-root').boundingBox();
      return apply!.y + apply!.height <= keyboard!.y;
    }).toBe(true);
    await page.screenshot({ path: testInfo.outputPath('song-tempo-numpad.png') });
    await page.getByRole('dialog', { name: 'Song Tempo' }).getByRole('button', { name: 'Apply', exact: true }).tap();
    await expect(page.getByRole('button', { name: 'Song BPM: 140', exact: true })).toBeVisible();
    await expect(page.getByTestId('song-tempo-update')).toContainText('"tempo":140');
    await page.evaluate(() => { (window as any).__songTempo = { songId: 'song-one', bpm: 127.4, effectiveBpm: 127.4, source: 'auto' }; });
    await expect(page.getByRole('button', { name: 'Song BPM: 127.4', exact: true })).toBeVisible();
  });
}
