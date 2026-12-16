import { expect, test } from '@playwright/test';
import path from 'node:path';

// Use the production Launchpad UI with isolated device responses.
const launchpadDist = process.env.LAUNCHPAD_SETUP_DIST || path.resolve('../..', 'launchpad/ui/dist');

test('factory-fresh setup saves the device choices and opens My Pedalboard', async ({ page }) => {
  test.setTimeout(90000);
  await page.setViewportSize({ width: 1560, height: 720 });
  const writes: Record<string, unknown>[] = [];
  let connected = false;
  let language = 'en';
  const ssid = 'Venue Guest';
  const palette = ['#E63946', '#F15025', '#00C46E', '#0EA5E9', '#FF00FF'];
  await page.route('http://127.0.0.1:8764/**', async route => {
    const { pathname } = new URL(route.request().url());
    if (!pathname.startsWith('/api/')) {
      return route.fulfill({ path: path.join(launchpadDist, pathname === '/' ? 'index.html' : pathname) });
    }
    if (route.request().method() === 'POST') {
      const payload = route.request().postDataJSON();
      writes.push({ pathname, ...payload });
      if (pathname === '/api/system/language') language = payload.language;
      if (pathname === '/api/wifi/connect') connected = true;
    }
    const responses: Record<string, unknown> = {
      '/api/system/language': { language },
      '/api/system/led-calibration': { palette, paletteMode: 'direct', defaults: { palette } },
      '/api/system/nam-mode': { mode: 'legacy' },
      '/api/wifi': { status: { connected }, networks: [{ ssid, signal: 90, security: 'Open', connected }] },
    };
    await route.fulfill({ json: responses[pathname] ?? { ok: true } });
  });
  await page.goto('/tests/browser/harness.html?pedalboard-first-run=1');
  const landing = page.locator('[data-pedalboard-first-run="true"]');
  await expect(landing.getByRole('heading', { name: 'Make Artemis Yours' })).toBeVisible();
  await expect.poll(() => landing.boundingBox()).toMatchObject({ x: 0, y: 0, width: 1560, height: 720 });
  await landing.getByRole('button', { name: 'Start Setup' }).tap();
  const setup = page.frameLocator('iframe[title="Device Setup"]');
  await setup.getByRole('button', { name: 'Next: Device Language' }).tap();
  await setup.getByRole('button', { name: 'Next: LED Colour Template' }).tap();
  await setup.getByRole('button', { name: 'Continue', exact: true }).tap();
  await expect(setup.getByRole('heading', { name: 'Conexión Wi-Fi' })).toBeVisible();
  await setup.locator('.setup-wifi-header button').first().tap();
  await setup.getByRole('group', { name: 'Idioma del dispositivo' }).getByRole('button').first().tap();
  await setup.locator('footer button').last().tap();
  await setup.getByRole('button', { name: 'Continue Offline' }).tap();
  await setup.getByRole('button', { name: 'Back' }).tap();
  await setup.getByLabel('Password', { exact: true }).tap();
  const keyboard = setup.locator('.osk-root--visible');
  await expect(keyboard).toBeVisible();
  const bounds = await keyboard.locator('.osk-panel').boundingBox();
  expect(bounds!.y + bounds!.height).toBeCloseTo(720, 0);
  await keyboard.getByRole('button', { name: /^hide$/i }).tap();
  await setup.getByRole('button', { name: /Venue Guest/ }).tap();
  await setup.getByRole('button', { name: 'Connect', exact: true }).tap();
  await setup.getByRole('button', { name: 'Web Sign-In' }).tap();
  await setup.getByRole('button', { name: 'Continue', exact: true }).tap();
  await setup.getByRole('button', { name: /^Lite/ }).tap();
  await setup.getByRole('button', { name: 'Continue', exact: true }).tap();
  await setup.getByRole('button', { name: 'Advanced Options' }).tap();
  await expect(setup.getByRole('alert')).toContainText('Simulated handoff failure');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('harness-system-action')!))).toEqual({ action: 'close', page: 'system' });
  await setup.getByRole('button', { name: 'Open My Pedalboard' }).tap();
  await expect(landing).toHaveCount(0);
  expect(writes).toContainEqual(expect.objectContaining({ action: 'save-palette', palette: Array(5).fill('#FFFFFF') }));
  expect(writes).toContainEqual(expect.objectContaining({ pathname: '/api/wifi/connect', ssid }));
  expect(writes).toContainEqual(expect.objectContaining({ pathname: '/api/wifi/portal' }));
  expect(writes).toContainEqual(expect.objectContaining({ pathname: '/api/system/nam-mode', mode: 'lite' }));

  await page.reload();
  await expect(landing).toHaveCount(0);
  await page.getByRole('button', { name: 'Open pedalboard library drawer' }).tap();
  await expect(page.getByRole('button', { name: 'Close pedalboard library drawer' })).toBeVisible();
});
