import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 1560, height: 720 } });

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const calls: string[] = [];
    (window as any).__utilityTestCalls = calls;
    const api = new Proxy({
      loadMyPedalboardState: async () => ({ ok: true, exists: true, pedalboardState: {
        setupComplete: true, library: [], slots: [null, null, null, null, null],
      } }),
      loadJamState: async () => ({ ok: true, jam: {
        selectedPreset: 1, deletedSlots: [3, 4, 5],
        slots: [
          { name: 'Clean', description: 'Sound', color: '#826AED', path: '/clean/preset.json' },
          { name: 'Lead', description: 'Sound', color: '#FF6B6B', path: '/lead/preset.json' },
        ],
      } }),
      samplePads: async (action: string, params: { volume?: number; sample?: string }) => {
        const fixture = (window as any).__emptyPads;
        if (fixture) {
          if (action === 'assign') {
            if (fixture.fail) { fixture.fail = false; return { ok: false, error: 'Storage full' }; }
            fixture.assigned = params.sample;
          }
          return { ok: true, samplePads: {
            kit: fixture.assigned ? 'my-kit.json' : '',
            kits: fixture.assigned ? [{ value: 'my-kit.json', label: 'My Kit' }] : [],
            samples: fixture.samples,
            pads: Array.from({ length: 8 }, (_, i) => ({ sample: i === 0 && fixture.assigned || '', label: 'Empty' })),
          } };
        }
        if (action === 'hit') calls.push('volume:' + params.volume);
        return { ok: true, samplePads: { kit: 'kit.json', kits: [{ value: 'kit.json', label: 'Kit' }],
          samples: ['Kick.wav'], pads: Array.from({ length: 8 }, () => ({ sample: 'Kick.wav', label: 'Kick' })) } };
      },
      listPresets: async () => ({ ok: true, presets: [] }),
      loadSongLibrary: async () => ({ ok: true, songs: [] }),
      loadPreset: async () => ({ ok: true, preset: {
        name: 'Clean',
        mixer: { schema_version: '2.0', data: [[100, 100, 100, 100, 100, 100], 0] },
        virtual_stacks: { primary: [], secondary: [] },
      } }),
      prepareSongScenes: async (songId: string, revision: string) => ({ ok: true,
        preparedSongScenes: { songId, revision, state: 'ready', readySlots: [1, 2] },
      }),
    } as Record<string, unknown>, {
      get(target, key: string) {
        if (key === 'then') return undefined;
        if (key.startsWith('subscribe')) return () => () => {};
        return target[key] ?? (async () => { calls.push(key); return { ok: true }; });
      },
    });
    (window as any).__houstonApiState = { apiPromise: Promise.resolve(api) };
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Jam Page', exact: true }).click();
});

test('Jam utilities can be added and toggled independently of sound presets', async ({ page }, testInfo) => {
  await page.getByRole('button', { name: 'Add Preset to Slot 3' }).click({ position: { x: 20, y: 20 } });
  const picker = page.locator('[data-library-selection-theme="jam"]');
  const presets = picker.getByRole('button', { name: 'Presets', exact: true });
  const utilities = picker.getByRole('button', { name: 'Utilities', exact: true });
  await expect(presets).toBeInViewport({ ratio: 1 });
  await expect(utilities).toBeInViewport({ ratio: 1 });
  expect((await utilities.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await expect(presets).toHaveAttribute('aria-pressed', 'true');
  await utilities.tap();
  await expect(utilities).toHaveAttribute('aria-pressed', 'true');
  const tunerCard = picker.getByRole('button', { name: 'Tuner Open or close the tuner' });
  await expect(tunerCard).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('utilities-picker.png') });
  const pickerBounds = await picker.boundingBox();
  const cardBounds = await tunerCard.boundingBox();
  expect(cardBounds!.y + cardBounds!.height).toBeLessThanOrEqual(pickerBounds!.y + pickerBounds!.height);
  await tunerCard.click();
  const tuner = page.getByRole('main').getByRole('button', { name: 'Tuner', exact: true });
  await expect(tuner).toHaveAttribute('aria-pressed', 'false');
  const activations = await page.evaluate(() => (window as any).__utilityTestCalls.filter((call: string) => call === 'activatePreparedSongScene').length);
  await tuner.click();
  await expect(tuner).toHaveAttribute('aria-pressed', 'true');
  await tuner.click();
  await expect(tuner).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByRole('button', { name: 'Add Preset to Slot 4' })).toBeVisible();
  expect(await page.evaluate(() => (window as any).__utilityTestCalls.filter((call: string) => call === 'activatePreparedSongScene').length)).toBe(activations);
});

test('Sample Pads uses the volume pot for hits and fits both banks and kit editing', async ({ page }) => {
  await page.getByRole('button', { name: 'Add Preset to Slot 3' }).tap({ position: { x: 20, y: 20 } });
  const picker = page.locator('[data-library-selection-theme="jam"]');
  await picker.getByRole('button', { name: 'Utilities', exact: true }).tap();
  await picker.getByRole('button', { name: /Sample Pads/ }).tap();
  await page.locator('[data-preset-slot-id="3"] > button').tap();
  const pane = page.locator('[data-sample-pads]');
  const pot = pane.getByRole('slider', { name: 'Sample Pads Volume' });
  await expect(pot).toHaveAttribute('aria-valuenow', '25');
  const box = (await pot.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 - 35, { steps: 5 });
  await page.mouse.up();
  const volume = Number(await pot.getAttribute('aria-valuenow'));
  expect(volume).toBeGreaterThan(25);
  await pane.getByRole('button', { name: 'Pads 5–8' }).tap();
  await page.locator('[data-preset-slot-id="2"] > button').tap();
  await expect.poll(() => page.evaluate(() => (window as any).__utilityTestCalls)).toContain('volume:' + volume);
  await pane.getByRole('button', { name: 'Edit Kit' }).tap();
  await pane.getByRole('button', { name: 'Next: Pad' }).tap();
  await expect(pane.getByRole('group', { name: 'Pad', exact: true })).toContainText('2 · Kick');
  expect(await pane.evaluate(el => el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth)).toBe(true);
  await pane.getByRole('button', { name: 'Done' }).tap();
});

for (const count of [0, 1, 2]) {
  test('First kit with ' + count + ' available samples', async ({ page }) => {
    await page.evaluate(count => {
      const prefix = 'My Very Long Recording '.repeat(3);
      (window as any).__emptyPads = { fail: count === 2, samples: ['First.wav', 'Second.wav'].slice(0, count).map(name => prefix + name) };
    }, count);
    await page.getByRole('button', { name: 'Add Preset to Slot 3' }).tap({ position: { x: 20, y: 20 } });
    const picker = page.locator('[data-library-selection-theme="jam"]');
    await picker.getByRole('button', { name: 'Utilities', exact: true }).tap();
    await picker.getByRole('button', { name: /Sample Pads/ }).tap();
    await page.locator('[data-preset-slot-id="3"] > button').tap();
    const pane = page.locator('[data-sample-pads]');
    await expect(pane).toContainText('New Kit');
    await pane.getByRole('button', { name: 'Edit Kit' }).tap();
    if (!count) await expect(pane).toContainText('Tracks → Library → Samples → Import Samples');
    else {
      const next = pane.getByRole('button', { name: 'Next: Sample' });
      await next.tap();
      if (count === 2) {
        await expect(pane.getByRole('alert')).toContainText('Storage full');
        await pane.getByRole('button', { name: 'Retry' }).tap();
        await next.tap();
      }
      await expect(pane).toContainText('My Kit');
      await expect(pane).toContainText('First.wav');
      if (count === 2) { await next.tap(); await expect(pane).toContainText('Second.wav'); }
    }
    expect(await pane.evaluate(el => el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth)).toBe(true);
    await pane.getByRole('button', { name: 'Done' }).tap();
  });
}
