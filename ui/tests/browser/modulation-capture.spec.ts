import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 1560, height: 720 } });

test.beforeEach(async ({ page }) => {
  await page.routeWebSocket('**/*', () => {});
  await page.addInitScript(() => {
    const pedal = { id: 'trem', loopId: 'L1', name: 'Blue Tremolo', type: 'tremolo', color: '#ac4522', active: true };
    localStorage.setItem('figma-to-qml.pedalboard-storage-version', '2026-08-04-shared-real-pedal-library-v3');
    localStorage.setItem('figma-to-qml.my-pedalboard-state', JSON.stringify({ library: [pedal], slots: [pedal, null, null, null, null], fixedSlots: [] }));
    const saved = { kind: 'ltvir', name: 'Optical Pulse', id: 'bank', status: 'ready', downloaded: true,
      bankPath: '/data/LTVIR/bank.vir', hz: 1.7, unread: false, loops: [1], createdAt: 1 };
    const status = () => ({ jobs: [saved], unread: 0, locked: false });
    const sessions: unknown[][] = [];
    Object.assign(window, { sessions });
    const services = { capture: { status, compare: async (...args: unknown[]) => {
      sessions.push(args);
      return { id: String(sessions.length) };
    }, previewTick: async (_id: string, params: { compare: string }) => ({ source: params.compare, peakDb: -12 }),
    endPreview: async (id: string) => { sessions.push(['stop', id]); }, start: async (...args: unknown[]) => {
      Object.assign(window, { captureRequest: args });
      return status();
    } } };
    const api = new Proxy(services, { get(target, key: string) {
      if (key === 'then') return undefined;
      if (key === 'capture') return target.capture;
      if (key.startsWith('subscribe')) return () => () => {};
      return async () => ({ ok: false });
    } });
    Object.assign(window, { __houstonApiState: { apiPromise: Promise.resolve(api) } });
  });
});

test('recommends offline modulation, preserves spelling and selects each measurement profile', async ({ page }, info) => {
  await page.goto('/');
  await page.getByRole('region', { name: 'Home', exact: true }).getByRole('button', { name: 'Capture', exact: true }).tap();
  await page.getByRole('button', { name: 'Add pedal to slot 1' }).tap();
  await page.getByRole('button', { name: /Blue Tremolo/ }).tap();
  await page.getByRole('button', { name: 'Capture…' }).tap();
  await page.getByRole('button', { name: /Modulation Capture.*Recommended/ }).tap();
  const dialog = page.getByRole('dialog', { name: 'Modulation Capture' });
  await expect(dialog.getByRole('button', { name: /Detail/ })).toHaveAttribute('aria-pressed', 'true');
  for (const label of [/Quick/, /Dense /, /Long/, /Denser/]) {
    const choice = dialog.getByRole('button', { name: label });
    await choice.tap();
    await expect(choice).toHaveAttribute('aria-pressed', 'true');
  }
  await page.screenshot({ path: info.outputPath('setup.png') });
  await dialog.getByLabel('Capture Name').tap();
  const keyboard = page.locator('.osk-root--visible');
  await expect(keyboard).toBeVisible();
  await keyboard.getByText('HIDE', { exact: true }).tap();
  await dialog.getByRole('button', { name: 'Calibrate & Record' }).tap();
  await expect.poll(() => page.evaluate(() => (window as any).captureRequest)).toEqual([
    'Blue Tremolo', [1], { kind: 'ltvir', profile: 'denser', sendDb: 0, returnDb: 0 },
  ]);
});

test('a local capture can be placed, frozen and tapped in the modulation drawer', async ({ page }, info) => {
  await page.goto('/tests/browser/harness.html?virtual-loop-drawer&my-captures&empty-loop&artwork-pedal=mod-ltvir');
  await page.getByRole('button', { name: 'Open pedal drawer' }).tap();
  await page.getByRole('button', { name: 'Modulation', exact: true }).tap();
  await page.getByRole('button', { name: 'Add or drag Optical Pulse' }).tap();
  const freeze = page.getByRole('switch', { name: 'Freeze' });
  await freeze.tap();
  await expect(freeze).toHaveAttribute('aria-checked', 'true');
  await freeze.tap();
  const tempo = page.getByRole('button', { name: /Tap Tempo/ });
  await tempo.tap();
  await page.waitForTimeout(400);
  await tempo.tap();
  await expect(tempo).not.toHaveText(/1.70 Hz/);
  await expect(page.getByRole('slider', { name: 'Mix', exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath('placed.png') });
});

test('My Captures switches between recorded and live comparison without overlapping sessions', async ({ page }, info) => {
  await page.goto('/');
  await page.getByRole('region', { name: 'Home', exact: true }).getByRole('button', { name: 'Capture', exact: true }).tap();
  await page.getByRole('button', { name: 'My Captures' }).tap();
  await page.getByRole('button', { name: 'Compare A/B' }).tap();
  const model = page.getByRole('button', { name: /Modulation Model/ });
  await model.tap();
  await expect(model).toHaveAttribute('aria-pressed', 'true');
  await page.screenshot({ path: info.outputPath('compare.png') });
  await page.getByRole('button', { name: 'Input 2' }).tap();
  await expect(page.getByRole('button', { name: /Real Gear/ })).toBeEnabled();
  await page.getByRole('button', { name: 'Keep Model' }).tap();
  await expect.poll(() => page.evaluate(() => (window as any).sessions)).toEqual([
    ['bank', 'gear', 1, { sendDb: 0, returnDb: 0, clips: true }], ['stop', '1'],
    ['bank', 'model', 2, { sendDb: 0, returnDb: 0 }], ['stop', '3'],
  ]);
});
