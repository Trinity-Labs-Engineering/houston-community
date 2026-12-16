import { expect, test } from '@playwright/test';
import type { CaptureJob } from '../../src/lib/capture';

test.use({ viewport: { width: 1560, height: 720 } });

test('a reloaded sweep owns Houston until training, then Home announces its model', async ({ page, baseURL }) => {
  test.setTimeout(90_000);
  const origin = new URL(baseURL!).origin;
  await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  await page.routeWebSocket('**/*', () => {});
  await page.addInitScript(() => {
    const job: CaptureJob = { id: 'take', name: 'Drive into fuzz', loops: [5, 2], status: 'recording', elapsed: 32, peakDb: -8, createdAt: 1, unread: false };
    Object.assign(window, { testJob: job });
    const status = () => ({ jobs: [{ ...job }], locked: job.status === 'recording', unread: Number(job.unread) });
    const api = new Proxy({ capture: {
      status,
      seen: () => { job.unread = false; return status(); },
      download: async () => {
        job.downloaded = true;
        return { asset: { kind: 'nam', path: '/library/take.nam' }, newlyInstalled: true };
      },
    } }, { get(target, key: string) {
      if (key === 'then') return undefined;
      if (key === 'capture') return target.capture;
      if (key.startsWith('subscribe')) return () => () => {};
      return async () => ({ ok: false });
    } });
    Object.assign(window, { __houstonApiState: { apiPromise: Promise.resolve(api) } });
  });
  await page.goto('/');
  const back = page.getByRole('button', { name: 'Back to Home' });
  await expect(page.getByRole('dialog', { name: 'Recording Sweep' })).toBeVisible({ timeout: 20_000 });
  await page.evaluate(() => window.dispatchEvent(new Event('houston:home-button')));
  await page.keyboard.press('1');
  await expect(page.locator('[data-home-popup]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Cancel Sweep' })).toBeVisible();
  await page.evaluate(() => { (window as any).testJob.status = 'training'; });
  await expect(back).toBeEnabled();
  await back.tap();
  const home = page.getByRole('region', { name: 'Home', exact: true });
  await expect(home.getByRole('button', { name: 'Capture', exact: true })).toBeVisible();
  await page.evaluate(() => Object.assign((window as any).testJob, { status: 'ready', unread: true }));
  const ready = home.getByRole('button', { name: /1 new capture ready/ });
  await expect(ready).toBeVisible({ timeout: 15_000 });
  await ready.tap();
  await expect(page.getByRole('heading', { name: 'Drive into fuzz' })).toBeVisible();
  await page.getByRole('button', { name: 'Download NAM' }).tap();
  await expect(page.getByRole('button', { name: 'Compare A/B' })).toBeEnabled();
  await back.tap();
  await expect(home.getByRole('button', { name: 'Capture', exact: true })).toBeVisible();
});

test('cancel restores the chain and releases Home after audio cleanup', async ({ page }) => {
  await page.routeWebSocket('**/*', () => {});
  await page.addInitScript(() => {
    const job: CaptureJob = { id: 'stop', name: 'Drive', loops: [2], createdAt: 1,
      status: 'recording', elapsed: 58, peakDb: -7, unread: false };
    const status = () => ({ jobs: [job], unread: 0, locked: job.status === 'recording' });
    const api = new Proxy({ capture: {
      status,
      cancel: (id: string) => {
        if (id !== job.id) throw new Error('Unexpected capture');
        job.cancelling = true;
        window.setTimeout(() => { job.status = 'cancelled'; }, 1600);
        return status();
      },
    } }, { get(target, key: string) {
      if (key === 'then') return undefined;
      if (key === 'capture') return target.capture;
      if (key.startsWith('subscribe')) return () => () => {};
      return async () => ({ ok: false });
    } });
    Object.assign(window, { __houstonApiState: { apiPromise: Promise.resolve(api) } });
  });
  await page.goto('/');
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('0:58')).toBeVisible({ timeout: 20000 });
  await dialog.getByRole('button', { name: 'Cancel Sweep' }).tap();
  await expect(dialog.getByRole('heading', { name: 'Stopping Sweep' })).toBeVisible();
  await expect(page.getByText('Sweep cancelled. Your chain is ready to try again.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Back to Home' })).toBeEnabled();
});

test('the full-size touch keyboard edits both capture names without leaving setup', async ({ page }) => {
  await page.routeWebSocket('**/*', () => {});
  await page.addInitScript(() => {
    const drive = { id: 'drive', loopId: 'L1', name: 'Drive', type: 'drive', color: '#f15025', active: true };
    const board = { library: [drive], slots: [drive, null, null, null, null], fixedSlots: [] };
    localStorage.setItem('figma-to-qml.pedalboard-storage-version', '2026-08-04-shared-real-pedal-library-v3');
    localStorage.setItem('figma-to-qml.my-pedalboard-state', JSON.stringify(board));
    const services = {
      tone3000: { auth: async () => ({ connected: true, configured: true }) },
      capture: { status: async () => ({ jobs: [{ id: 'draft', name: 'Drive', status: 'recorded', needsDetails: true, loops: [1], createdAt: 1, unread: false }], unread: 0, locked: false }) },
    };
    const api = new Proxy(services, { get(target, key: string) {
      if (key === 'then') return undefined;
      if (key === 'tone3000' || key === 'capture') return target[key];
      if (key.startsWith('subscribe')) return () => () => {};
      return async () => ({ ok: false });
    } });
    Object.assign(window, { __houstonApiState: { apiPromise: Promise.resolve(api) } });
  });
  await page.goto('/');
  await page.getByRole('region', { name: 'Home', exact: true }).getByRole('button', { name: 'Capture', exact: true }).tap();
  await page.getByRole('button', { name: 'My Captures' }).tap();
  await page.getByRole('button', { name: 'Name Model' }).tap();
  const dialog = page.getByRole('dialog', { name: 'Capture on TONE3000' });
  const keyboard = page.locator('.osk-root--visible');
  for (const [label, close] of [['Model Name', 'HIDE'], ['New Pack Name', 'ENTER']]) {
    if (label === 'New Pack Name') await dialog.getByRole('button', { name: 'Next', exact: true }).tap();
    const field = dialog.getByLabel(label);
    await field.tap();
    await field.evaluate((input: HTMLInputElement) => input.select());
    const letter = keyboard.locator('button').filter({ hasText: /^q$/i });
    await expect(letter).toBeVisible();
    expect((await letter.boundingBox())!.height).toBeGreaterThanOrEqual(48);
    await expect.poll(async () => {
      const input = await field.boundingBox();
      const keys = await keyboard.boundingBox();
      return !!(input && keys && input.y >= 0 && input.y + input.height <= keys.y);
    }).toBe(true);
    await letter.tap();
    await keyboard.locator('button').filter({ hasText: /^w$/i }).tap();
    await expect(field).toHaveValue(/^qw$/i);
    await keyboard.getByText(close, { exact: true }).tap();
    await expect(keyboard).toHaveCount(0);
    await expect(dialog).toBeVisible();
  }
  await expect(dialog.getByRole('button', { name: 'Start Training' })).toBeEnabled();
});
