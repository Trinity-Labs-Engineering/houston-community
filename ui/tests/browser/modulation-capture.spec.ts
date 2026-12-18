import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 1560, height: 720 } });

test.beforeEach(async ({ page }) => {
  await page.routeWebSocket('**/*', () => {});
  await page.addInitScript(() => {
    const pedal = { id: 'trem', loopId: 'L1', name: 'Blue Tremolo', type: 'tremolo', color: '#ac4522', active: true };
    localStorage.setItem('figma-to-qml.pedalboard-storage-version', '2026-08-04-shared-real-pedal-library-v3');
    localStorage.setItem('figma-to-qml.my-pedalboard-state', JSON.stringify({ library: [pedal], slots: [pedal, null, null, null, null], fixedSlots: [] }));
    const saved = { kind: 'ltvir', name: 'Optical Pulse', id: 'bank', status: 'ready', downloaded: true,
      bankPath: '/data/LTVIR/bank.vir', hz: 1.7, profile: 'detail', guitarDb: -26.65, noiseDb: -30.35, unread: false, loops: [1], createdAt: 1 };
    const jobs: unknown[] = [saved];
    if (location.search.includes('capture-library')) {
      jobs.push({ id: 'drive', name: 'Valve Drive', kind: 'nam', status: 'ready', downloaded: true, loops: [2], createdAt: 2 });
    }
    const status = () => ({ jobs: structuredClone(jobs), unread: 0, locked: saved.status === 'preparing' });
    const sessions: unknown[][] = [];
    Object.assign(window, { sessions });
    const services = { capture: { status, download: async () => ({
      asset: { kind: 'nam', path: '/data/NAM/Valve Drive.nam', name: 'Valve Drive' },
    }), compare: async (...args: unknown[]) => {
      sessions.push(args);
      return { id: String(sessions.length) };
    }, previewTick: async (_id: string, params: { compare: string }) => ({ source: params.compare, peakDb: -12 }),
    endPreview: async (id: string) => { sessions.push(['stop', id]); }, start: async (...args: unknown[]) => {
      Object.assign(saved, { name: args[0], status: 'preparing', stage: 'levels', ...(args[2] as { profile: string, fitMode: string }), sendDb: 0, returnDb: 11.7 });
      Object.assign(window, { captureRequest: args, saved });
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
  const profiles = dialog.getByRole('group', { name: 'Capture Profile' });
  await expect(profiles.getByRole('button')).toHaveCount(3);
  for (const label of [/Fast.*256 phases × 1536 taps/, /Detail.*1024 phases × 1536 taps/, /Extended.*1024 phases × 4096 taps/]) {
    const choice = dialog.getByRole('button', { name: label });
    await choice.tap();
    await expect(choice).toHaveAttribute('aria-pressed', 'true');
  }
  const modes = dialog.getByRole('group', { name: 'Fitting Mode' });
  await expect(modes.getByRole('button')).toHaveCount(3);
  await expect(modes.getByRole('button', { name: /Standard/ })).toHaveAttribute('aria-pressed', 'true');
  for (const label of [/Refined/, /Standard/, /Enhanced/]) {
    const button = modes.getByRole('button', { name: label });
    await button.tap();
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    await expect(profiles.getByRole('button', { name: /Extended/ })).toHaveAttribute('aria-pressed', 'true');
    await expect(dialog.getByRole('button', { name: 'Calibrate & Record' })).toBeInViewport({ ratio: 1 });
    if (label.source === 'Refined') {
      await expect(dialog.getByText(/Desktop time is extra/)).toBeVisible();
      await page.screenshot({ path: info.outputPath('desktop.png') });
    }
  }
  await expect(profiles.getByRole('button', { name: /Fast · 6 min/ })).toBeVisible();
  await expect(profiles.getByRole('button', { name: /Detail · 7 min.*Rotary 10 min/ })).toBeVisible();
  await expect(profiles.getByRole('button', { name: /Extended · 10 min/ })).toBeVisible();
  await page.screenshot({ path: info.outputPath('setup.png') });
  await dialog.getByLabel('Capture Name').tap();
  const keyboard = page.locator('.osk-root--visible');
  await expect(keyboard).toBeVisible();
  await keyboard.getByText('HIDE', { exact: true }).tap();
  await dialog.getByRole('button', { name: 'Calibrate & Record' }).tap();
  await expect.poll(() => page.evaluate(() => (window as any).captureRequest)).toEqual([
    'Blue Tremolo', [1], { kind: 'ltvir', profile: 'extended', fitMode: 'enhanced', sendDb: 0, returnDb: 0 },
  ]);
  await expect(page.getByRole('dialog', { name: 'Calibrating Volume' })).toBeVisible();
  await page.evaluate(() => Object.assign((window as any).saved, { stage: 'fitting' }));
  await expect(page.getByRole('dialog', { name: 'Building Capture' })).toBeVisible();
  await page.evaluate(() => Object.assign((window as any).saved, { status: 'ready', stage: undefined }));
  const result = page.getByRole('dialog', { name: 'Capture Details' });
  await expect(result.getByText(/Extended/)).toBeVisible();
  await expect(result.getByText('0.00216')).toBeVisible();
  await expect(result.getByText('0.00092')).toBeVisible();
  await page.screenshot({ path: info.outputPath('complete.png') });
  await result.getByRole('button', { name: 'Close' }).tap();
  await page.getByRole('button', { name: 'Details' }).tap();
  await expect(result.getByText('0.00216')).toBeVisible();
});

for (const bankMode of [false, true]) test(`place a local model via My Captures in ${bankMode ? 'Bank mode' : 'VLE'}`, async ({ page }, info) => {
  await page.goto('/tests/browser/harness.html?virtual-loop-drawer&my-captures&empty-loop&artwork-pedal=mod-ltvir' + (bankMode ? '&snapshot-nav&capture-library' : ''));
  await page.getByRole('button', { name: 'Open pedal drawer' }).tap();
  await expect(page.getByRole('button', { name: 'Add or drag Optical Pulse' })).toHaveCount(0);
  await page.getByRole('button', { name: 'My Captures' }).tap();
  const picker = page.getByRole('dialog', { name: 'My Captures' });
  await expect(picker.getByText('Optical Pulse')).toBeVisible();
  await picker.getByRole('article').filter({ hasText: 'Optical Pulse' }).getByRole('button', { name: 'Details' }).tap();
  const details = page.getByRole('dialog', { name: 'Capture Details' });
  await expect(details.getByText('0.00216')).toBeVisible();
  await page.screenshot({ path: info.outputPath('details.png') });
  await details.getByRole('button', { name: 'Add to Chain' }).tap();
  const freeze = page.getByRole('switch', { name: 'Manual' });
  const rate = page.getByRole('slider', { name: /Rate/ });
  const position = page.getByRole('slider', { name: 'Position' });
  await expect(rate).toBeVisible();
  await expect(position).toHaveCount(0);
  await freeze.tap();
  await expect(rate).toHaveCount(0);
  await expect(position).toBeVisible();
  const box = (await position.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  const touch = await page.context().newCDPSession(page);
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y - 90 }] });
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await touch.detach();
  await page.waitForTimeout(450);
  await expect.poll(() => page.evaluate(() => (window as any).__focusHarness.stack[0].parameters.phase_position)).toBeGreaterThan(0);
  const held = await position.getAttribute('aria-valuenow');
  await expect(page.getByRole('button', { name: /Tap Tempo/ })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('frozen.png') });
  await expect(freeze).toHaveAttribute('aria-checked', 'true');
  await freeze.tap();
  await expect(rate).toBeVisible();
  await expect(position).toHaveCount(0);
  const tempo = page.getByRole('button', { name: /Tap Tempo/ });
  await tempo.tap();
  await page.waitForTimeout(400);
  await tempo.tap();
  await expect(tempo).not.toHaveText(/1.70 Hz/);
  const speed = await rate.getAttribute('aria-valuenow');
  await freeze.tap();
  await expect(position).toHaveAttribute('aria-valuenow', held!);
  await freeze.tap();
  await expect(rate).toHaveAttribute('aria-valuenow', speed!);
  await expect(page.getByRole('slider', { name: 'Mix', exact: true })).toBeVisible();
  const art = page.locator('[data-pedal-focus-artwork] [data-virtual-pedal-artwork="ltvir"]');
  await expect(art.locator('[data-pedal-control-layer]')).toHaveCount(3);
  await expect.poll(() => art.locator('img').evaluateAll(imgs => imgs.every(img => (img as HTMLImageElement).naturalWidth > 0))).toBe(true);
  await page.getByRole('button', { name: 'Zoom controls' }).tap();
  await expect(art.getByText('Optical Pulse')).toBeVisible();
  await page.waitForTimeout(450);
  await page.screenshot({ path: info.outputPath('placed.png') });
  await page.getByRole('button', { name: /Back to|Close pedal|Back$/i }).first().tap();
  await expect(page.locator('[data-virtual-pedal-artwork="ltvir"]').first()).toBeVisible();
  await expect(page.locator('[data-pedal-focus-artwork]')).toHaveCount(0);
  await page.waitForTimeout(450);
  await page.screenshot({ path: info.outputPath('loop.png') });
});

test('My Captures still places a NAM when both processors are available', async ({ page }) => {
  await page.goto('/tests/browser/harness.html?virtual-loop-drawer&my-captures&empty-loop&capture-library&artwork-pedal=mod-ltvir');
  await page.getByRole('button', { name: 'Open pedal drawer' }).tap();
  await page.getByRole('button', { name: 'My Captures' }).tap();
  const picker = page.getByRole('dialog', { name: 'My Captures' });
  await expect(picker.getByText('Optical Pulse')).toBeVisible();
  await picker.getByRole('article').filter({ hasText: 'Valve Drive' }).getByRole('button', { name: 'Add to Chain' }).tap();
  await expect.poll(() => page.evaluate(() => (window as any).__focusHarness.stack[0]?.metadata?.nam_path)).toBe('/data/NAM/Valve Drive.nam');
  await expect(picker).toHaveCount(0);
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
