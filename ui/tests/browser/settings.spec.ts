import { expect, test, type Locator } from '@playwright/test';

const slides = [
  ['preferences', 'Preferences'],
  ['footswitch', 'Footswitches and LEDs'],
  ['expression', 'Expression'],
  ['tone3000', 'TONE3000'],
] as const;

test.use({ viewport: { width: 1560, height: 720 } });

async function expectTouchTarget(control: Locator, minimum = 80) {
  await expect(control).toBeVisible();
  const box = (await control.boundingBox())!;
  const name = await control.getAttribute('aria-label') ?? await control.textContent();
  expect(box.width, `${name}: width`).toBeGreaterThanOrEqual(minimum - 0.5);
  expect(box.height, `${name}: height`).toBeGreaterThanOrEqual(minimum - 0.5);
  expect(box.x, `${name}: left`).toBeGreaterThanOrEqual(0);
  expect(box.y, `${name}: top`).toBeGreaterThanOrEqual(96);
  expect(box.x + box.width, `${name}: right`).toBeLessThanOrEqual(1560);
  expect(box.y + box.height, `${name}: bottom`).toBeLessThanOrEqual(720);
}

for (const [slide, title] of slides) {
  test(`${title} uses the screen for large controls without repeating the navigation title`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`/tests/browser/settings.html?slide=${slide}`);
    const active = page.locator('[data-settings-panel]');
    await expect(page.getByRole('heading', { name: title, exact: true })).toHaveCount(1);
    await expect(active.getByRole('heading', { name: title, exact: true })).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => (window as any).__settingsHarness.active)).toBe(slide);
    const surface = active.locator('.settings-surface');
    expect(await active.boundingBox()).toEqual({ x: 0, y: 96, width: 1560, height: 624 });
    expect(await surface.boundingBox()).toEqual({ x: 16, y: 112, width: 1528, height: 592 });
    await expect(surface).toHaveCSS('border-width', '0px');
    await expect(surface).toHaveCSS('background-image', 'none');
    await expect(surface).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: `/tmp/houston-settings-${slide}.png` });
    const controls = active.locator('button:visible');
    for (const control of await controls.all()) {
      // A colour marker belongs to its slider; it is not a standalone primary action.
      if ((await control.getAttribute('aria-label'))?.startsWith('Quick colour')) continue;
      await expectTouchTarget(control);
      await expect(control).toHaveCSS('font-family', /Creato Display/);
    }
    for (const input of await active.locator('input:not([type="hidden"]):visible').all()) {
      await expectTouchTarget(input);
      await expect(input).toHaveCSS('font-family', /Creato Display/);
    }
    for (const slider of await active.getByRole('slider').all()) await expectTouchTarget(slider, 64);
    for (const surface of await active.locator('.global-settings-surface').all()) {
      await expect(surface).toHaveCSS('background-color', 'rgb(18, 18, 18)');
      await expect(surface).toHaveCSS('border-color', 'rgb(241, 80, 37)');
    }
    const nonPlatinumGlobalText = await active.locator('.global-settings-surface').evaluateAll(surfaces => surfaces.flatMap(surface =>
      [surface, ...surface.querySelectorAll('*')]
        .filter(node => [...node.childNodes].some(child => child.nodeType === Node.TEXT_NODE && child.textContent?.trim()))
        .filter(node => getComputedStyle(node).color !== 'rgb(236, 236, 236)')
        .map(node => ({ text: node.textContent?.trim(), color: getComputedStyle(node).color })),
    ));
    expect(nonPlatinumGlobalText).toEqual([]);
    expect(errors).toEqual([]);
  });
}

test('Home power controls keep their confirmation flow', async ({ page }) => {
  await page.goto('/tests/browser/settings.html');
  const power = page.getByRole('banner').getByRole('group', { name: 'Power', exact: true });
  await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
  await expect(power.getByRole('button')).toHaveCount(1);
  const toggle = power.getByRole('button', { name: /power options/i });
  const dropdown = page.getByRole('dialog', { name: 'Power Options' });
  await expect(toggle).toHaveText('');
  await toggle.tap();
  await expect(dropdown.getByRole('button')).toHaveCount(3);
  await toggle.tap();
  await expect(dropdown).toHaveCount(0);
  await toggle.tap();
  const bounds = await dropdown.boundingBox();
  await page.touchscreen.tap(20, bounds!.y + 20);
  await expect(dropdown).toHaveCount(0);
  const systemCalls = () => page.evaluate(() => (window as any).__settingsHarness.calls);
  await toggle.tap();
  await dropdown.getByRole('button', { name: 'Shut Down', exact: true }).tap();
  await expect(dropdown).toHaveCount(0);
  const shutdown = page.getByRole('alertdialog', { name: 'Shut Down Artemis?' });
  await expect(shutdown).toBeVisible();
  await expect(shutdown.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await shutdown.getByRole('button', { name: 'Cancel' }).tap();
  await expect(shutdown).toHaveCount(0);
  expect(await systemCalls()).toEqual([]);

  await toggle.tap();
  await dropdown.getByRole('button', { name: 'Restart', exact: true }).tap();
  const restart = page.getByRole('alertdialog', { name: 'Restart Artemis?' });
  await expect(restart).toBeVisible();
  expect(await systemCalls()).toEqual([]);
  await restart.getByRole('button', { name: 'Restart', exact: true }).tap();
  await expect.poll(systemCalls).toEqual([{ method: 'runSystemAction', args: ['restart'] }]);
  await toggle.tap();
  await dropdown.getByRole('button', { name: 'Close', exact: true }).tap();
  await expect.poll(systemCalls).toEqual([
    { method: 'runSystemAction', args: ['restart'] },
    { method: 'shutdownApplication', args: [] },
  ]);
});

test('Keyboard Layout saves the selected device preference', async ({ page }) => {
  let layout = 'automatic';
  await page.route('**/api/system/keyboard-layout', async route => {
    if (route.request().method() === 'POST') layout = route.request().postDataJSON().layout;
    await route.fulfill({ json: { layout }, headers: { 'Access-Control-Allow-Origin': '*' } });
  });
  await page.goto('/tests/browser/settings.html?slide=preferences');
  const selector = page.getByRole('group', { name: 'Keyboard Layout' });
  await expect(selector).toContainText('Automatic');
  await selector.getByRole('button', { name: 'Next: Keyboard Layout' }).click();
  await expect(selector).toContainText('QWERTY');
  await selector.getByRole('button', { name: 'Next: Keyboard Layout' }).click();
  await expect(selector).toContainText('AZERTY');
  expect(layout).toBe('azerty');
  await page.reload();
  await expect(selector).toContainText('AZERTY');
});

test('Preferences preserves display, tuner and MIDI callbacks', async ({ page }) => {
  await page.goto('/tests/browser/settings.html?slide=preferences');
  const active = page.locator('[data-settings-panel]');
  await expect(active.getByRole('group', { name: 'Indicators' })).toHaveCount(0);
  await expect(active.getByText('MIDI In Mode')).toHaveCount(0);
  const tuner = active.getByRole('switch', { name: 'Full screen tuner' });
  await tuner.click();
  await expect.poll(() => page.evaluate(() => (window as any).__settingsHarness.tuner.mode)).toBe('fullscreen');
  await active.getByRole('button', { name: 'Next Tuner Model' }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__settingsHarness.calls.filter((call: any) => call.method === 'tuner').length)).toBe(2);
  await active.getByRole('button', { name: 'Open MIDI map and help' }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__settingsHarness.calls.some((call: any) => call.method === 'openMidiSettings'))).toBe(true);
  const slider = active.getByRole('slider', { name: 'Screen Brightness' });
  await expect(slider).toHaveAttribute('aria-valuenow', '65');
  await slider.focus();
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => page.evaluate(() => (window as any).__settingsHarness.calls.filter((call: any) => call.method === 'setBrightness').at(-1)?.args)).toEqual([66]);
});

test('editing a footswitch changes only its selected assignment', async ({ page }) => {
  await page.goto('/tests/browser/settings.html?slide=footswitch');
  const active = page.locator('[data-settings-panel]');
  await active.getByRole('button', { name: 'Edit Footswitch 3', exact: true }).click();
  await active.getByRole('button', { name: 'Next press function' }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__settingsHarness.footswitch.switches.map((entry: any) => entry.assignment)))
    .toEqual(['Select Preset 1', 'Select Preset 2', 'Select Preset 4', 'Select Preset 4', 'Select Preset 5']);
  await active.getByRole('button', { name: 'Edit Footswitch 5', exact: true }).click();
  await expect(active.getByRole('button', { name: 'Next invert function' })).toBeDisabled();
  await expect(active.getByRole('button', { name: 'Previous invert function' })).toBeDisabled();
});

test('merged footswitch settings preserve global LED controls and remove retired controls', async ({ page }) => {
  await page.goto('/tests/browser/settings.html?slide=footswitch');
  const active = page.locator('[data-settings-panel]');
  await expect(active.getByRole('switch', { name: 'Invert', exact: true })).toHaveCount(0);
  await expect(active.getByRole('group', { name: 'Hold time' })).toHaveCount(0);
  await expect(active.getByRole('button', { name: 'Next hold function' })).toHaveCount(0);
  await active.getByRole('switch', { name: 'LED Behavior' }).tap();
  await expect.poll(() => page.evaluate(() => (window as any).__settingsHarness.led.behaviorMode)).toBe('active');
  await active.getByRole('switch', { name: 'LED Animations' }).tap();
  await expect.poll(() => page.evaluate(() => (window as any).__settingsHarness.led.animationsEnabled)).toBe(false);
  await expect(active.getByText('70%', { exact: true })).toBeVisible();
  await active.getByRole('slider', { name: 'LED brightness' }).focus();
  await page.keyboard.press('ArrowLeft');
  await expect.poll(() => page.evaluate(() => (window as any).__settingsHarness.led.brightness)).toBe(178);
});

test('function dropdowns select press and invert assignments with large touch targets', async ({ page }) => {
  await page.goto('/tests/browser/settings.html?slide=footswitch');
  const active = page.locator('[data-settings-panel]');
  await active.getByRole('button', { name: 'Edit Footswitch 3', exact: true }).tap();
  for (const [field, value] of [['press', 'Select Preset 5'], ['invert', 'Next Song']]) {
    await active.getByRole('combobox', { name: `Choose ${field} function` }).tap();
    const option = page.getByRole('option', { name: value, exact: true });
    await option.scrollIntoViewIfNeeded();
    expect((await option.boundingBox())!.height).toBeGreaterThanOrEqual(80);
    await option.tap();
    await expect(active.getByRole('combobox', { name: `Choose ${field} function` })).toContainText(value);
  }
  await expect.poll(() => page.evaluate(() => (window as any).__settingsHarness.footswitch.switches[2]))
    .toMatchObject({ assignment: 'Select Preset 5', invertAssignment: 'Next Song', holdAssignment: 'Next Song' });
  await active.getByRole('button', { name: 'Edit Footswitch 5', exact: true }).tap();
  await expect(active.getByRole('combobox', { name: 'Choose invert function' })).toBeDisabled();
});

test('Smooth keeps the brightness slider treatment without diagnostics', async ({ page }) => {
  await page.goto('/tests/browser/settings.html?slide=preferences');
  const brightness = page.getByRole('slider', { name: 'Screen Brightness' });
  const brightnessSize = (await brightness.boundingBox())!;
  await page.goto('/tests/browser/settings.html?slide=expression');
  const active = page.locator('[data-settings-panel]');
  const controls = await active.locator('.expression-settings-controls').boundingBox();
  const smoothingPanel = await active.locator('.expression-settings-smoothing').boundingBox();
  expect(controls!.y + controls!.height).toBe(704);
  expect(smoothingPanel!.y + smoothingPanel!.height).toBe(704);
  const smoothing = active.getByRole('slider', { name: 'Expression smoothing' });
  await expectTouchTarget(smoothing, 64);
  const smoothingSize = (await smoothing.boundingBox())!;
  expect(smoothingSize.width).toBe(brightnessSize.width);
  expect(smoothingSize.height).toBe(brightnessSize.height);
  await expect(active.getByRole('button', { name: 'Signal diagnostics' })).toHaveCount(0);
  await expect(active.locator('#expression-diagnostics')).toHaveCount(0);
  await smoothing.focus();
  const value = Number(await smoothing.getAttribute('aria-valuenow'));
  await page.keyboard.press('ArrowRight');
  await expect(smoothing).toHaveAttribute('aria-valuenow', String(value + 1));
});

test('Settings keeps the selected panel aligned after resizing', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 720 });
  await page.goto('/tests/browser/settings.html?slide=preferences');
  const active = page.locator('[data-settings-panel]');
  await expect(active.getByRole('button', { name: 'Open MIDI map and help' })).toBeVisible();
  const box = (await active.boundingBox())!;
  expect(box.x).toBe(0);
  expect(box.width).toBe(1000);
  await page.setViewportSize({ width: 1560, height: 720 });
  await expect.poll(async () => (await active.locator('.settings-surface').boundingBox())?.width).toBe(1528);
  await expect(active.getByRole('button', { name: 'Open MIDI map and help' })).toBeVisible();
});


test('merged controls keep solid switch colors and bordered global settings', async ({ page }) => {
  await page.goto('/tests/browser/settings.html?slide=footswitch');
  const active = page.locator('[data-settings-panel]');
  const switches = await active.locator('.settings-switch-bank').boundingBox();
  const assignments = await active.locator('.settings-assignment-list').boundingBox();
  expect(switches!.x + switches!.width).toBeLessThanOrEqual(assignments!.x);
  const colors = await active.locator('.settings-switch-choices button').evaluateAll(nodes => nodes.map(node => ({ background: getComputedStyle(node).backgroundColor, image: getComputedStyle(node).backgroundImage })));
  expect(colors.every(color => color.image === 'none' && color.background !== 'rgba(0, 0, 0, 0)')).toBe(true);
  const global = active.locator('.settings-led-global.global-settings-surface');
  await expect(global).toHaveCSS('background-color', 'rgb(18, 18, 18)');
  await expect(global).toHaveCSS('border-color', 'rgb(241, 80, 37)');
  await expect(global).toHaveCSS('color', 'rgb(236, 236, 236)');
});

async function expectNavbarTitleCentered(navbar: Locator, title: string) {
  const text = navbar.getByText(title, { exact: true });
  await expect(text).toBeVisible();
  await expect.poll(async () => {
    const [navBox, textBox] = await Promise.all([navbar.boundingBox(), text.boundingBox()]);
    if (!navBox || !textBox) return Infinity;
    return Math.abs(navBox.x + navBox.width / 2 - textBox.x - textBox.width / 2);
  }).toBeLessThan(1);
}

test('Home and Settings cards open their destinations with centered navbar titles', async ({ page }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 800, height: 480 });
  await page.route('**/api/recovery/heartbeat', route => route.fulfill({ json: { ok: true } }));
  await page.addInitScript(() => {
    const responses: Record<string, object> = {
      loadMyPedalboardState: {
        ok: true, exists: true,
        pedalboardState: { setupComplete: true, library: [], slots: [null, null, null, null, null] },
      },
      loadSongLibrary: { ok: true, songs: [] },
      loadSetlistLibrary: { ok: true, setlists: [] },
      listPresets: { ok: true, presets: [] },
      getAmpAssetCatalog: { ok: true, namFiles: [
        { id: 'nam:Clean', name: 'Clean', kind: 'nam', path: '/NAM/Clean.nam', relativePath: 'Clean.nam',
          collectionName: 'Studio', collectionId: 'studio', assetSource: 't3k' },
      ], irFiles: [] },
      getBrightness: { ok: true, brightness: 65 },
      getFirmwareRouteCapabilities: { ok: true, firmwareRouteCapabilities: { independentVirtualRouting: true } },
    };
    const api = new Proxy({}, {
      get(_target, key) {
        if (typeof key !== 'string' || key === 'then') return undefined;
        if (key.startsWith('subscribe')) return () => () => {};
        if (key === 'tone3000') return { auth: async () => ({ connected: false, configured: true }) };
        return async () => responses[key] ?? { ok: true };
      },
    });
    (window as any).__houstonApiState = { apiPromise: Promise.resolve(api) };
  });
  await page.goto('/');

  const navbar = page.locator('[data-houston-navbar]');
  await navbar.getByRole('button', { name: 'Settings', exact: true }).tap();
  const settingsGrid = page.getByRole('region', { name: 'Settings', exact: true });
  const tiles = settingsGrid.getByRole('button');
  await expect(tiles).toHaveCount(6);
  for (const viewport of [{ width: 800, height: 480 }, { width: 1560, height: 720 }]) {
    await page.setViewportSize(viewport);
    await expect(tiles.last()).toBeInViewport({ ratio: 1 });
    const [prefs, switches, tone, expression, updates, system] = await Promise.all(
      ['Preferences', 'Footswitches and LEDs', 'TONE3000', 'Expression', 'Updates', 'System']
        .map(name => settingsGrid.getByRole('button', { name, exact: true }).boundingBox()),
    );
    expect(prefs!.x).toBe(expression!.x);
    expect(prefs!.width).toBe(expression!.width);
    expect(prefs!.width).toBeGreaterThan(switches!.width * 1.9);
    expect(prefs!.y).toBe(switches!.y);
    expect(switches!.x).toBe(updates!.x);
    expect(tone!.x).toBe(system!.x);
    expect(tone!.y).toBe(switches!.y);
    expect(expression!.y).toBe(updates!.y);
    expect(updates!.y).toBe(system!.y);
    expect(switches!.x).toBeGreaterThan(prefs!.x + prefs!.width);
    await expect(tiles.first()).toHaveCSS('background-color', 'rgb(134, 170, 197)');
  }
  await page.setViewportSize({ width: 800, height: 480 });
  await expectNavbarTitleCentered(navbar, 'Settings');
  const power = navbar.getByRole('group', { name: 'Power', exact: true });
  await expect(power).toHaveCount(0);
  for (const [panel, title] of [...slides, ['system', 'System'] as const]) {
    await settingsGrid.getByRole('button', { name: title, exact: true }).tap();
    await expect(page.locator(`[data-settings-panel="${panel}"]`)).toBeVisible();
    await expectNavbarTitleCentered(navbar, title);
    await expect(settingsGrid).toHaveCount(0);
    await expect(power).toHaveCount(0);
    await expect(navbar.getByRole('button', { name: title, exact: true })).toHaveCount(0);
    if (panel === 'preferences') {
      await page.getByRole('button', { name: 'Open MIDI map and help' }).tap();
      await expect(page.locator('[data-houston-screen]')).toHaveAttribute('data-houston-screen', /"view":"midi"/);
      await navbar.getByRole('button', { name: 'Back', exact: true }).tap();
      await expect(page.locator('[data-settings-panel="preferences"]')).toBeVisible();
    }
    await navbar.getByRole('button', { name: 'Back to Settings' }).tap();
    await expect(tiles).toHaveCount(6);
  }

  await navbar.getByRole('button', { name: 'Home', exact: true }).tap();
  const homeGrid = page.getByRole('region', { name: 'Home', exact: true });
  for (const viewport of [{ width: 1560, height: 720 }, { width: 780, height: 360 }]) {
    await page.setViewportSize(viewport);
    await expectNavbarTitleCentered(navbar, 'Home');
    const [grid, first, last] = await Promise.all([
      homeGrid.boundingBox(), homeGrid.getByRole('group', { name: 'Presets', exact: true }).boundingBox(),
      homeGrid.getByRole('button', { name: 'Tone Library', exact: true }).boundingBox(),
    ]);
    expect(grid!.width).toBe(viewport.width);
    const inset = first!.y - grid!.y;
    expect(inset).toBeGreaterThan(0);
    expect(first!.x - grid!.x).toBeCloseTo(inset, 1);
    expect(grid!.x + grid!.width - last!.x - last!.width).toBeCloseTo(inset, 1);
    expect(grid!.y + grid!.height - last!.y - last!.height).toBeCloseTo(inset, 1);
  }
  await expect(homeGrid.getByRole('button')).toHaveCount(8);
  for (const [kind, title] of [['preset', 'Presets'], ['song', 'Songs'], ['setlist', 'Setlists']]) {
    const card = homeGrid.getByRole('group', { name: title, exact: true });
    await expect(card.getByRole('button', { name: `Create ${kind}` })).toBeInViewport({ ratio: 1 });
    const library = card.getByRole('button', { name: `Open ${kind} library` });
    await expect(library).toBeInViewport({ ratio: 1 });
    await library.tap();
    await expect(navbar.getByRole('searchbox', { name: `Search ${kind}s by name or tag...` })).toBeVisible();
    await navbar.getByRole('button', { name: 'Back to Home' }).tap();
    await expect(homeGrid).toBeVisible();
  }
  await homeGrid.getByRole('button', { name: 'My Pedalboard', exact: true }).tap();
  await expect(page.locator('[data-houston-screen]')).toHaveAttribute('data-houston-screen', /"view":"pedalboard"/);
  await navbar.getByRole('button', { name: 'Back', exact: true }).tap();
  await expect(homeGrid).toBeVisible();
  const openNamLibrary = homeGrid.getByRole('button', { name: 'Tone Library' });
  await expect(openNamLibrary).toBeInViewport({ ratio: 1 });
  await openNamLibrary.tap();
  await expectNavbarTitleCentered(navbar, 'Tone Library');
  const audioShortcuts = navbar.getByRole('button', { name: /^(Looper|Mixer|Tuner)$/ });
  await expect(audioShortcuts).toHaveCount(0);
  const categories = page.getByRole('region', { name: 'Tone Library Categories' });
  await expect(categories.getByRole('button')).toHaveCount(3);
  for (const card of await categories.getByRole('button').all()) {
    expect(parseFloat(await card.evaluate(button => getComputedStyle(button).fontSize))).toBeGreaterThanOrEqual(32);
    expect((await card.locator('svg').boundingBox())!.width).toBeGreaterThanOrEqual(40);
  }
  await page.route('**/api/tone-library/*/list', route => route.fulfill({
    json: {
      usb: { mode: 'local', localMounted: true, available: true },
      entries: route.request().url().endsWith('/nam/list') ? [{
        name: 'Clean.nam', path: 'NAM/Clean.nam', kind: 'file', category: 'data', modifiedAt: '2026-01-01T00:00:00Z',
      }] : [],
    },
  }));
  await categories.getByRole('button', { name: 'NAM', exact: true }).tap();
  const namLibrary = page.getByRole('region', { name: 'NAM Library' });
  await expect(audioShortcuts).toHaveCount(0);
  const capture = namLibrary.getByRole('button', { name: /^Clean/ });
  await capture.tap();
  for (const control of await namLibrary.locator('button:visible, select:visible, input:visible').all()) {
    const bounds = (await control.boundingBox())!;
    expect(bounds.height).toBeGreaterThanOrEqual(56);
    expect(bounds.width).toBeGreaterThanOrEqual(56);
  }
  expect((await capture.boundingBox())!.height).toBeGreaterThanOrEqual(72);
  await namLibrary.getByRole('button', { name: 'Rename' }).tap();
  const rename = page.getByRole('dialog', { name: 'Rename File' });
  await rename.getByRole('textbox', { name: 'File name' }).fill('Clean Tour');
  await expect(rename.getByRole('button', { name: 'Save' })).toBeInViewport({ ratio: 1 });
  await rename.getByRole('button', { name: 'Cancel' }).tap();
  await namLibrary.getByRole('button', { name: 'Back to Tone Library' }).tap();
  await categories.getByRole('button', { name: 'IR', exact: true }).tap();
  await expect(page.getByText('No IR Files Yet')).toBeVisible();
  await page.getByRole('button', { name: 'Back to Tone Library' }).tap();
  await categories.getByRole('button', { name: 'Recordings', exact: true }).tap();
  await expect(page.getByText('No Recordings or Samples Yet')).toBeVisible();
  await navbar.getByRole('button', { name: 'Back to Home' }).tap();
  await expect(homeGrid).toBeVisible();
  const touch = await page.context().newCDPSession(page);
  const start = { x: 615, y: 170 };
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [start] });
  for (const x of [540, 465, 390, 315, 240, 165]) {
    await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: start.y }] });
  }
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await touch.detach();
  await expect(homeGrid.getByRole('button')).toHaveCount(8);
  await expect(page.locator('[data-carousel-pagination]')).toHaveCount(0);
});

test('System reads capacity and versions and sends only confirmed storage operations', async ({ page }) => {
  const actions: unknown[] = [];
  await page.route('http://127.0.0.1:8764/api/system/houston-settings', async route => {
    if (route.request().method() === 'POST') {
      actions.push(route.request().postDataJSON());
      await route.fulfill({ json: { ok: true, message: 'Complete.' } });
      return;
    }
    await route.fulfill({ json: {
      ok: true, artemisVersion: '2.1.0', launchpadVersion: '1.0', archives: [{ name: 'Tour.zip' }, { name: 'Studio.zip' }],
      storage: { userVolume: { used: 1024, total: 4096 }, dataPartition: { used: 2048, total: 8192 } },
    } });
  });
  await page.goto('/tests/browser/settings.html');
  await page.getByRole('button', { name: 'System', exact: true }).tap();
  await expect(page.getByText('2.1.0')).toBeVisible();
  await expect(page.getByRole('progressbar', { name: 'User files used' })).toBeVisible();
  const archives = page.getByRole('group', { name: 'Saved Archive' });
  await archives.getByRole('button', { name: 'Next: Saved Archive' }).tap();
  await expect(archives).toContainText('Studio.zip');
  expect(actions).toHaveLength(0);
  for (const [title, action] of [['Create Archive', 'archive'], ['Restore Archive', 'restore'],
    ['Reset Houston Data', 'houston-reset'], ['Full Factory Reset', 'factory-reset']]) {
    const button = page.getByRole('button', { name: title, exact: true });
    await button.tap();
    const dialog = page.getByRole('alertdialog');
    await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
    await dialog.getByRole('button', { name: 'Cancel' }).tap();
    const count = actions.length;
    await button.tap();
    if (action === 'restore') {
      await dialog.getByRole('button', { name: /Flatten Incompatible Routing/, pressed: false }).tap();
    }
    await dialog.getByRole('button', { name: title, exact: true }).tap();
    await expect(dialog).toHaveCount(0);
    expect(actions).toHaveLength(count + 1);
    expect(actions.at(-1)).toEqual({ action, confirmed: true,
      ...(action === 'restore' && { archive: 'Studio.zip', flatten: true }) });
  }
});
