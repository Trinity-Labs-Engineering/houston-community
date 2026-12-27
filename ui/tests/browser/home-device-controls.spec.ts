import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 1560, height: 720 } });

test('Home and Settings toggle the Wi-Fi dropdown from the navbar', async ({ page, context, baseURL }) => {
  test.setTimeout(60_000);
  await page.addInitScript(() => {
    window.__houstonApiState = { apiPromise: Promise.resolve(null) };
  });
  await context.routeWebSocket('**/*', () => {});
  let signal: number | undefined;
  let pendingWifi: Promise<void> | undefined;
  let resumeWifi: () => void;
  let indicator = 'checking';
  let usbActive = false;
  const usbWrites: string[] = [];
  const deviceOrigin = 'http://127.0.0.1:8764';
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin === deviceOrigin) {
      if (url.pathname === '/api/wifi/status') await pendingWifi;
      if (url.pathname === '/') {
        return route.fulfill({ contentType: 'text/html', body: '<main>Device settings</main>' });
      }
      const json = url.pathname === '/api/wifi/status' ? { ok: true, connected: signal !== undefined, signal }
        : url.pathname === '/api/updates/online' ? { online: { indicator } }
        : url.pathname === '/api/usb-transfer' ? { usb: { installed: true, available: true, mode: usbActive ? 'usb' : 'local', localMounted: !usbActive } }
        : { ok: true };
      return route.fulfill({ headers: { 'Access-Control-Allow-Origin': '*' }, json });
    }
    if (url.origin === new URL(baseURL!).origin && url.pathname.startsWith('/api/tone-library/usb/')) {
      expect(route.request().headers()['x-houston-tone-library']).toBe('1');
      usbWrites.push(url.pathname);
      usbActive = url.pathname.endsWith('/enable');
      return route.fulfill({ json: { usb: { installed: true, available: true, mode: usbActive ? 'usb' : 'local', localMounted: !usbActive } } });
    }
    if (url.origin === new URL(baseURL!).origin) return route.continue();
    return route.abort();
  });
  await page.goto('/');
  const navbar = page.locator('header[data-houston-navbar]');
  await navbar.waitFor();

  const tiles = page.locator('[data-home-option-grid]');
  for (const name of ['Presets', 'Songs', 'Setlists']) {
    await expect(tiles.getByRole('group', { name, exact: true })).toBeVisible();
  }
  for (const name of ['My Pedalboard', 'Tone Library']) {
    await expect(tiles.getByRole('button', { name, exact: true })).toBeVisible();
  }
  for (const [role, name, baseColor] of [
    ['group', 'Songs', '#00C46E'],
    ['button', 'My Pedalboard', '#EAB308'],
  ] as const) {
    const mutedColor = await page.evaluate((base) => {
      const sample = document.createElement('div');
      sample.style.backgroundColor = `color-mix(in srgb, ${base} 65%, #b5aba5)`;
      document.body.append(sample);
      const color = getComputedStyle(sample).backgroundColor;
      sample.remove();
      return color;
    }, baseColor);
    await expect(tiles.getByRole(role, { name, exact: true })).toHaveCSS('background-color', mutedColor);
  }
  await expect(tiles.getByRole('button', { name: 'Open Song Library' })).toHaveCSS('background-color', 'rgb(8, 8, 8)');
  const power = navbar.getByRole('group', { name: 'Power' });
  await expect(power.getByRole('button')).toHaveCount(1);
  const wifi = navbar.getByRole('button', { name: /Open Wi-Fi settings/ });
  await expect(wifi).toHaveAccessibleName(/Wi-Fi disconnected/);
  signal = 35;
  await expect(wifi).toHaveAccessibleName(/signal 35%/);
  await expect(wifi.locator('svg')).toHaveClass(/lucide-wifi-low/);
  signal = 85;
  await expect(wifi).toHaveAccessibleName(/signal 85%/);
  await expect(wifi.locator('svg')).toHaveClass(/lucide-wifi(?: |$)/);
  await wifi.tap();
  const wifiDialog = page.getByRole('dialog', { name: 'Wi-Fi' });
  const wifiFrame = wifiDialog.locator('iframe');
  await expect(wifiFrame).toHaveAttribute('src', deviceOrigin + '/?device=wifi&layout=dropdown');
  await expect(tiles).toBeVisible();
  const wifiToggle = navbar.getByRole('button', { name: /Wi-Fi settings/i });
  await expect(wifiToggle).toHaveAttribute('aria-expanded', 'true');
  const dialogRect = await wifiDialog.boundingBox();
  expect(dialogRect?.width).toBeCloseTo(page.viewportSize()!.width * 0.8, 0);
  await wifiToggle.tap();
  await expect(wifiDialog).toHaveCount(0);
  await wifiToggle.tap();
  await expect(wifiDialog).toBeVisible();
  await page.touchscreen.tap(20, dialogRect!.y + 20);
  await expect(wifiDialog).toHaveCount(0);
  const powerToggle = power.getByRole('button', { name: /power options/i });
  const powerDropdown = page.getByRole('dialog', { name: 'Power Options' });
  await powerToggle.tap();
  await expect(powerDropdown).toBeVisible();
  await expect(powerDropdown.getByRole('button', { name: 'Close', exact: true })).toBeDisabled();
  const homeUpdates = navbar.getByRole('button', { name: 'Updates', exact: true });
  for (const state of ['checking', 'ahead', 'available', 'current']) {
    indicator = state;
    await expect(homeUpdates).toHaveAttribute('data-update', state);
    await expect(homeUpdates.locator('.update-badge')).toHaveCount(state === 'current' ? 0 : 1);
  }
  await expect(powerDropdown.getByRole('button', { name: 'Close', exact: true })).toBeEnabled();
  await expect(powerToggle).toHaveCSS('background-color', 'rgb(230, 57, 70)');
  for (const [name, color] of [
    ['Shut Down', 'rgb(230, 57, 70)'], ['Restart', 'rgb(0, 196, 110)'], ['Close', 'rgb(59, 130, 246)'],
  ]) {
    const tile = powerDropdown.getByRole('button', { name, exact: true });
    await expect(tile).toHaveCSS('background-color', color);
    const rect = await tile.boundingBox();
    expect(rect!.height).toBeCloseTo(rect!.width);
  }
  await wifiToggle.tap();
  await expect(powerDropdown).toHaveCount(0);
  await expect(wifiDialog).toBeVisible();
  await powerToggle.tap();
  await expect(wifiDialog).toHaveCount(0);
  await expect(powerDropdown).toBeVisible();
  await powerToggle.tap();
  pendingWifi = new Promise(resolve => { resumeWifi = resolve; });
  await homeUpdates.tap();
  await expect(page.getByRole('main').locator('iframe')).toHaveAttribute('src', deviceOrigin + '/?device=updates');
  const methods = navbar.getByRole('group', { name: 'Update Methods' });
  for (const label of ['Wi-Fi Updates', 'USB Updates', 'Recovery']) {
    await expect(methods.getByRole('button', { name: label })).toBeVisible();
  }
  await page.getByRole('button', { name: 'Back to Settings' }).tap();
  await expect(methods).toHaveCount(0);
  await expect(navbar.getByRole('button', { name: /signal 85%/ })).toBeVisible();
  resumeWifi!();
  await expect(power).toHaveCount(0);

  const settings = page.getByRole('region', { name: 'Settings', exact: true });
  const updates = settings.getByRole('button', { name: 'Updates' });
  await expect(updates).toHaveCSS('background-color', 'rgb(201, 175, 117)');
  const controls = navbar.getByRole('group', { name: 'Device controls' });
  await expect(controls.getByRole('button')).toHaveCount(3);
  const settingsUpdates = controls.getByRole('button', { name: 'Updates' });
  await expect(settingsUpdates).toHaveAttribute('data-update', 'current');
  await settingsUpdates.tap();
  await expect(page.getByRole('main').locator('iframe')).toHaveAttribute('src', deviceOrigin + '/?device=updates');
  await page.getByRole('button', { name: 'Back to Settings' }).tap();
  await controls.getByRole('button', { name: /Open Wi-Fi settings/ }).tap();
  await expect(wifiFrame).toBeVisible();
  await expect(settings).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(wifiDialog).toHaveCount(0);
  await controls.getByRole('button', { name: 'Enable USB Transfer' }).tap();
  const enable = page.getByRole('alertdialog', { name: 'Enable USB Data Transfer?' });
  await enable.getByRole('button', { name: 'Cancel' }).tap();
  expect(usbWrites).toEqual([]);
  await controls.getByRole('button', { name: 'Enable USB Transfer' }).tap();
  await enable.getByRole('button', { name: 'Enable Transfer' }).tap();
  await expect(controls.getByRole('button', { name: 'Finish USB Transfer' })).toBeVisible();
  await controls.getByRole('button', { name: 'Finish USB Transfer' }).tap();
  const confirm = page.getByRole('alertdialog', { name: 'Finish USB Data Transfer?' });
  await confirm.getByRole('button', { name: 'Cancel' }).tap();
  expect(usbWrites).toEqual(['/api/tone-library/usb/enable']);
  await controls.getByRole('button', { name: 'Finish USB Transfer' }).tap();
  await confirm.getByRole('button', { name: 'Drive Ejected' }).tap();
  await expect(controls.getByRole('button', { name: 'Enable USB Transfer' })).toBeVisible();
  expect(usbWrites).toEqual(['/api/tone-library/usb/enable', '/api/tone-library/usb/disable']);
});
