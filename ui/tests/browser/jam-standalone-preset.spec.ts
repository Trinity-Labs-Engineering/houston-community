import { expect, test } from '@playwright/test';

test('MIDI preset stays visible and offers a touch-sized switch or copy dialog', async ({ page }, testInfo) => {
  test.setTimeout(60_000);
  await page.addInitScript(() => {
    const midiListeners = new Set<(event: unknown) => void>();
    const footswitchListeners = new Set<(event: unknown) => void>();
    (window as any).__standaloneTestMidi = () => midiListeners.forEach((listener) => listener({
      kind: 'CC', channel: 1, status: 0xb0, bytes: [0xb0, 20, 1], fields: { controller: 20, value: 1 },
    }));
    (window as any).__standaloneTestFootswitch = (switchId: number, pressed: boolean) =>
      footswitchListeners.forEach((listener) => listener({ switchId, pressed }));
    const api = new Proxy({
      subscribeMidiEvents: (listener: (event: unknown) => void) => {
        midiListeners.add(listener);
        return () => midiListeners.delete(listener);
      },
      subscribeFootswitchEvents: (listener: (event: unknown) => void) => {
        footswitchListeners.add(listener);
        return () => footswitchListeners.delete(listener);
      },
      loadJamState: async () => ({ ok: true, jam: {
        selectedPreset: 1, deletedSlots: [3, 4, 5],
        slots: [
          { name: 'Clean', color: '#826AED', path: '/clean/preset.json' },
          { name: 'Lead', color: '#FF6B6B', path: '/lead/preset.json' },
        ],
      } }),
      loadMidiMap: async () => ({ ok: true, midiMap: { entries: [{
        messageType: 'cc', controller: 20, value: 1, action: 'load_preset',
        targetName: 'Ambient Swell', targetPath: '/ambient/preset.json',
      }] } }),
      listPresets: async () => ({ ok: true, presets: [] }),
      loadSongLibrary: async () => ({ ok: true, songs: [] }),
      loadPreset: async () => ({ ok: true, preset: {
        name: 'Ambient Swell',
        mixer: { schema_version: '2.0', data: [[100, 100, 100, 100, 100, 100], 0] },
        virtual_stacks: { primary: [], secondary: [] },
      } }),
      prepareSongScenes: async (songId: string, revision: string) => ({ ok: true,
        preparedSongScenes: { songId, revision, state: 'ready', readySlots: [1, 2] },
      }),
    } as Record<string, unknown>, {
      get(target, key: string) {
        if (key === 'then') return undefined;
        if (key in target) return target[key];
        if (key.startsWith('subscribe')) return () => () => {};
        return async () => ({ ok: true });
      },
    });
    (window as any).__houstonApiState = { apiPromise: Promise.resolve(api) };
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Jam Page', exact: true }).click();
  await expect(page.locator('[data-preset-slot-id="2"]')).toBeVisible();
  await page.evaluate(() => (window as any).__standaloneTestMidi());
  await expect(page.getByText('Preset: Ambient Swell', { exact: true })).toBeVisible();
  await expect(page.getByRole('main').getByText('Ambient Swell', { exact: true })).toBeVisible();

  await page.locator('[data-preset-slot-id="2"] [data-preset-slot-name]').click();
  const dialog = page.getByRole('dialog', { name: 'Switch Preset or Copy?' });
  await expect(dialog).toBeVisible();
  const bounds = await dialog.boundingBox();
  expect(bounds!.width).toBeCloseTo(640, 0);
  expect(bounds!.height).toBeCloseTo(384, 0);
  for (const name of ['Switch Preset', 'Copy to Slot 2']) {
    const button = dialog.getByRole('button', { name, exact: true });
    await expect(button).toBeVisible();
    const buttonBounds = await button.boundingBox();
    expect(buttonBounds!.y + buttonBounds!.height).toBeLessThanOrEqual(bounds!.y + bounds!.height);
  }
  await page.screenshot({ path: testInfo.outputPath('standalone-preset-dialog.png') });
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  // A physical press opens the same choice; releasing that press cannot choose it.
  await page.evaluate(() => (window as any).__standaloneTestFootswitch(2, true));
  await expect(dialog).toBeVisible();
  await page.evaluate(() => (window as any).__standaloneTestFootswitch(2, false));
  await expect(dialog).toBeVisible();
  await page.evaluate(() => (window as any).__standaloneTestFootswitch(4, true));
  await expect(dialog).toHaveCount(0);
  await page.evaluate(() => (window as any).__standaloneTestFootswitch(4, false));
  await expect(page.locator('[data-preset-slot-id="2"]')).toContainText('Ambient Swell');
  await expect(page.getByText('Preset: Ambient Swell', { exact: true })).toHaveCount(0);
});
