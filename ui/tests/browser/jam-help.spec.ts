import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 1560, height: 720 } });

test('Jam help teaches invert without activating live actions', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => {
    const calls: string[] = [];
    (window as any).__utilityTestCalls = calls;
    const api = new Proxy({
      getAudioHealth: async () => ({ ok: true, uploadAvailable: (window as any).__uploads, audioNotice: (window as any).__audioNotice }),
      retryAudio: async () => {
        calls.push('retryAudio');
        (window as any).__audioNotice = { id: 2, lane: 'primary', kind: 'recovered', retry: false };
        return { ok: true };
      },
      saveSupportFile: async (library: boolean, send: boolean, copyId?: string) => {
        if (copyId) {
          calls.push(`copy-${library}-${send}-${copyId}`);
          return { ok: true, supportExport: { state: 'saved', name: 'copied.zip' } };
        }
        if (send) {
          calls.push(library ? 'sendLibrary' : 'sendDiagnostics');
          if (library && calls.filter(call => call === 'sendLibrary').length === 1) {
            return { ok: true, supportExport: { state: 'oversized', retainedLibrary: true, retainedId: 'fixture' } };
          }
          return { ok: true, supportExport: { state: 'sent', name: '12345678123456781234567812345678' } };
        }
        calls.push(library ? 'library' : 'diagnostics');
        return { ok: true, supportExport: { state: 'saved', name: 'Artemis-Support-20270101-123456-1234abcd.zip' } };
      },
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

  await expect(page.getByRole('button', { name: 'Jam Help', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Jam Help', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Jam Help' })).toBeVisible();
  await page.evaluate(() => {
    (window as any).__audioNotice = { id: 1, lane: 'primary', kind: 'limited', retry: true };
  });
  await page.getByRole('button', { name: 'Retry Audio' }).tap();
  await page.getByRole('button', { name: /Effects restored.*Dismiss/ }).tap();
  await expect(page.locator('.audio-notice')).toHaveCount(0);
  const selectHelp = page.getByRole('button', { name: 'Help', exact: true });
  const back = page.getByRole('button', { name: 'Back to Help and Feedback' });
  const selectorBounds = await page.locator('.jam-help-card').boundingBox();
  for (const label of ['Submit Bug Report', 'Submit Feature Request']) {
    await page.getByRole('button', { name: label }).tap();
    await expect(page.locator('.jam-issue-page svg title')).toHaveText(label);
    expect(await page.locator('.jam-help-card').boundingBox()).toEqual(selectorBounds);
    if (label === 'Submit Bug Report') {
      await page.getByRole('button', { name: 'Save Support File' }).tap();
      const dialog = page.getByRole('dialog', { name: 'Save Support File' });
      await dialog.getByRole('button', { name: 'Save Diagnostics Only' }).tap();
      await expect(dialog.getByText(/Saved to Support/)).toBeVisible();
      await dialog.getByRole('button', { name: /Include Houston Library/ }).tap();
      await expect.poll(() => dialog.evaluate(node => node.scrollHeight <= node.clientHeight)).toBe(true);
      await page.screenshot({ path: testInfo.outputPath('support.png') });
      await dialog.getByRole('button', { name: 'Save With Library' }).tap();
      await expect(dialog.getByRole('button', { name: 'Save Diagnostics Only' })).toBeVisible();
      expect(await page.evaluate(() => (window as any).__utilityTestCalls.filter(
        (call: string) => ['library', 'diagnostics'].includes(call)))).toEqual(['diagnostics', 'library']);
      await expect(dialog.getByRole('button', { name: 'Send to Support' })).toHaveCount(0);
      await page.evaluate(() => { (window as any).__uploads = true; });
      await dialog.getByRole('button', { name: 'Send to Support' }).tap();
      await dialog.getByRole('button', { name: /Include Houston Library/ }).tap();
      await expect.poll(() => dialog.evaluate(node => node.scrollHeight <= node.clientHeight)).toBe(true);
      await dialog.getByRole('button', { name: 'Send With Library' }).tap();
      await expect(dialog.getByText(/ZIP too large/)).toBeVisible();
      await dialog.getByRole('button', { name: 'Send to Support' }).tap();
      await expect.poll(() => dialog.evaluate(node => node.scrollHeight <= node.clientHeight)).toBe(true);
      await expect(dialog.getByRole('button', { name: 'Send Diagnostics Only' })).toBeVisible();
      await page.screenshot({ path: testInfo.outputPath('support-recovery.png') });
      await dialog.getByRole('button', { name: 'Copy ZIP to Transfer Drive' }).tap();
      await expect(dialog.getByText(/copied.zip/)).toBeVisible();
      expect(await page.evaluate(() => (window as any).__utilityTestCalls.includes('copy-true-false-fixture'))).toBe(true);
      await dialog.getByRole('button', { name: 'Send to Support' }).tap();
      await dialog.getByRole('button', { name: 'Send Diagnostics Only' }).tap();
      await expect(dialog.getByText(/Sent · Report ID/)).toBeVisible();
      await dialog.getByRole('button', { name: 'Close' }).tap();
    }
    await back.tap();
  }
  await selectHelp.tap();
  await back.tap();
  await selectHelp.tap();
  await page.screenshot({ path: testInfo.outputPath('jam-help-concepts.png') });
  await expect(page.locator('.jam-help-card p')).toHaveCSS('font-size', '34px');
  await page.getByRole('button', { name: 'Next concept' }).click();
  await expect(page.getByText('Discover Invert')).toBeVisible();
  await expect(page.locator('.jam-invert-slot')).toHaveCount(5);
  await page.getByRole('button', { name: 'Next concept' }).tap();
  await expect(page.locator('.jam-tools-preview > div')).toHaveText(['?Help', 'Looper', 'Tuner', 'Mixer']);
  await page.getByRole('button', { name: 'Previous concept' }).tap();
  await page.getByRole('button', { name: 'Previous concept' }).click();
  await page.getByRole('button', { name: 'Example Setup' }).click();
  const demo = page.locator('[data-help-example="true"]');
  await expect(demo.getByText('Clean', { exact: true })).toBeVisible();
  await expect(demo.getByText('Crunch', { exact: true })).toBeVisible();
  await demo.getByRole('button', { name: 'Add Preset button for slot 3' }).click();
  await expect(demo.getByText('Lead', { exact: true })).toBeVisible();
  await demo.locator('[data-preset-slot-id="1"] > button').click();
  await page.screenshot({ path: testInfo.outputPath('jam-help-example-setup.png') });
  await page.getByRole('button', { name: 'Try Invert', exact: true }).click();
  const helpPanel = page.locator('.jam-help-card');
  await expect.poll(() => helpPanel.evaluate(node => node.scrollHeight <= node.clientHeight)).toBe(true);
  const activeSwitch = demo.locator('[data-preset-slot-id="1"] > button');
  await expect(activeSwitch).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('jam-help-practice.png') });
  const before = await page.evaluate(() => (window as any).__utilityTestCalls.filter((key: string) => key === 'activatePreparedSongScene' || key === 'runRecorder8Action').length);
  await activeSwitch.click();
  await expect(page.getByText('Same Switches. More Options.')).toBeVisible();
  await expect(demo.locator('[data-preset-function-slot="true"]')).toHaveCount(5);
  await expect(demo.locator('.jam-help-hotspot')).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath('jam-help-invert-menu.png') });
  await demo.locator('[data-preset-slot-id="4"] > button').click();
  await expect(page.getByText(/Toggle Recorder — preview only/)).toBeVisible();
  await page.keyboard.press('5');
  await expect(page.getByText('Tap Active Switch 1 Again')).toBeVisible();
  expect(await page.evaluate(() => (window as any).__utilityTestCalls.filter((key: string) => key === 'activatePreparedSongScene' || key === 'runRecorder8Action').length)).toBe(before);
  await page.getByRole('button', { name: 'Explore', exact: true }).click();
  await page.getByRole('button', { name: 'Learn about tuner' }).click();
  await expect(page.getByText('Tune from Jam')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Learn about tuner' })).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await page.screenshot({ path: testInfo.outputPath('jam-help-explore.png') });
  await page.getByRole('button', { name: 'Jam Help', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Jam Help' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Jam Help', exact: true })).toBeFocused();
  await expect(page.getByRole('button', { name: 'Add Preset to Slot 3' })).toBeVisible();
});
