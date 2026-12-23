import { expect, test, type Page, type Locator } from '@playwright/test';

test.use({ viewport: { width: 1560, height: 720 } });

async function touchDrag(page: Page, control: Locator, dx: number, dy: number, during?: () => Promise<void>) {
  const box = (await control.boundingBox())!;
  const start = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const touch = await page.context().newCDPSession(page);
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [start] });
  for (let step = 1; step <= 6; step++) {
    await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: start.x + dx * step / 6, y: start.y + dy * step / 6 }] });
  }
  await during?.();
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await touch.detach();
}

function withinBox(inner: { x: number; y: number; width: number; height: number }, outer: typeof inner) {
  expect(inner.x).toBeGreaterThanOrEqual(outer.x - 1);
  expect(inner.y).toBeGreaterThanOrEqual(outer.y - 1);
  expect(inner.x + inner.width).toBeLessThanOrEqual(outer.x + outer.width + 1);
  expect(inner.y + inner.height).toBeLessThanOrEqual(outer.y + outer.height + 1);
}

async function checkFloatingExpression(page: Page) {
  const menu = page.locator('[data-amp-expression]');
  await expect(menu).toHaveAttribute('data-expression-layout', 'vertical');
  const box = (await menu.boundingBox())!;
  withinBox(box, { x: 0, y: 0, width: 1560, height: 720 });
  expect(box.width).toBeCloseTo(390, 0);
  expect(box.height).toBeGreaterThan(140);
  const heading = (await menu.locator('.expression-assignment-control').boundingBox())!;
  const sources = (await menu.locator('.expression-assignment-sources').boundingBox())!;
  expect(sources.y).toBeGreaterThanOrEqual(heading.y + heading.height);
  expect(await menu.evaluate(node => node.parentElement === document.body)).toBe(true);
  expect((await menu.getByRole('button', { name: 'Move expression menu' }).boundingBox())!.height).toBeGreaterThanOrEqual(80);
}

async function checkCompleteNamArtwork(panel: Locator) {
  const viewport = (await panel.boundingBox())!;
  const art = (await panel.locator('.nam-native-frame').boundingBox())!;
  await expect(panel.locator('.nam-native-frame')).toHaveAttribute('data-amp-artwork-fit', 'contain');
  withinBox(art, viewport);
  expect(art.x + art.width / 2).toBeCloseTo(viewport.x + viewport.width / 2, 0);
  expect(art.y + art.height / 2).toBeCloseTo(viewport.y + viewport.height / 2, 0);
  expect(Math.max(art.width / viewport.width, art.height / viewport.height)).toBeCloseTo(1, 2);
  const gains = panel.getByRole('group', { name: /Gain$/ }).getByRole('slider');
  const bands = panel.getByRole('group', { name: /Tone Stack$/ }).getByRole('slider');
  await expect(gains).toHaveCount(2);
  await expect(bands).toHaveCount(3);
  const input = (await gains.first().boundingBox())!;
  const bass = (await bands.first().boundingBox())!;
  expect(input.y).toBeCloseTo(bass.y, 0);
  expect((await gains.last().boundingBox())!.y).toBeCloseTo(input.y, 0);
  for (const band of await bands.all()) expect((await band.boundingBox())!.y).toBeCloseTo(bass.y, 0);
  expect(await gains.first().evaluate(node => getComputedStyle(node, '::before').filter)).toBe('none');
  expect(await bands.first().evaluate(node => getComputedStyle(node, '::before').filter)).toBe('invert(1)');
  await expect(bands.first().locator('.capture-pot-pointer')).toHaveCSS('filter', 'invert(1)');
  for (const control of await panel.getByRole('slider').all()) withinBox((await control.boundingBox())!, art);
  for (const rotor of await panel.locator('[data-nam-knob-indicator]').all()) withinBox((await rotor.boundingBox())!, art);
}

async function checkOutputRail(page: Page, footer: Locator) {
  const out = page.getByRole('meter', { name: /^Out / });
  await expect(out).toHaveCount(1);
  await expect(out).not.toHaveAttribute('aria-valuetext', 'Unavailable');
  await expect(page.getByRole('meter', { name: /^(Pre|Post) / })).toHaveCount(0);
  const rail = (await page.locator('[data-focus-mode-meters]').boundingBox())!;
  const bar = (await footer.boundingBox())!;
  expect(rail.width).toBe(56);
  expect(rail.x).toBe(1504);
  expect(rail.y).toBe(96);
  expect(rail.y + rail.height).toBe(bar.y);
  expect(bar.height).toBe(96);
  expect(bar.y + bar.height).toBe(720);
  for (const control of await page.getByRole('slider').all()) {
    const box = (await control.boundingBox())!;
    if (!await control.evaluate(node => Boolean(node.closest('[data-focus-expression-menu]'))) && box.y < bar.y) expect(box.x + box.width).toBeLessThanOrEqual(rail.x + 1);
  }
  const toggle = page.getByRole('button', { name: 'Toggle expression assignment' });
  await expect(toggle).toHaveCount(1);
  const button = (await toggle.boundingBox())!;
  withinBox(button, bar);
  expect(button.x).toBe(0);
  const mod = (await footer.getByRole('button', { name: 'Toggle modifiers assignment' }).boundingBox())!;
  expect(mod.x + mod.width).toBe(1560);
  await page.evaluate(() => { (window as any).__focusMeterRequests.length = 0; });
  await expect.poll(() => page.evaluate(() => (window as any).__focusMeterRequests.length)).toBeGreaterThan(0);
  expect(await page.evaluate(() => (window as any).__focusMeterRequests.some((url: string) => url.includes(':7712/')))).toBe(false);
}

for (const [mode, source] of [['expression', 'EXP2'], ['modifiers', 'LFO']] as const) {
  test(`${mode} focus button distinguishes empty, active and double-tap bypassed assignments`, async ({ page }) => {
    await page.goto('/tests/browser/harness.html?virtual-loop-drawer&artwork-pedal=klon_centaur&mixer-nav=1');
    const pedal = page.getByRole('button', { name: /Expand Klon Centaur;/ });
    await pedal.tap();
    const toggle = page.getByRole('button', { name: `Toggle ${mode} assignment` });
    await expect(toggle).toHaveCSS('background-color', 'rgb(18, 18, 18)');
    await expect(toggle).toHaveCSS('color', 'rgb(255, 255, 255)');
    await toggle.tap();
    await page.getByRole('button', { name: source, exact: true }).tap();
    await toggle.tap();
    await expect(toggle).toHaveCSS('background-color', 'rgb(0, 196, 110)');
    await page.getByRole('button', { name: 'Back', exact: true }).tap();
    await pedal.tap();
    await toggle.dblclick();
    await expect(toggle).toHaveCSS('background-color', 'rgb(230, 57, 70)');
    await page.getByRole('button', { name: 'Back', exact: true }).tap();
    await pedal.tap();
    await expect(toggle).toHaveCSS('background-color', 'rgb(230, 57, 70)');
    await toggle.dblclick();
    await expect(toggle).toHaveCSS('background-color', 'rgb(0, 196, 110)');
    await toggle.tap();
    await expect(page.getByRole('button', { name: source, exact: true })).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: mode === 'expression' ? 'None' : 'Remove', exact: true }).tap();
    await toggle.tap();
    await expect(toggle).toHaveCSS('background-color', 'rgb(18, 18, 18)');
  });
}

test('pedal focus opens zoomed with a matching control below Back', async ({ page }) => {
  await page.goto('/tests/browser/harness.html?virtual-loop-drawer&artwork-pedal=klon_centaur&mixer-nav=1', { waitUntil: 'domcontentloaded' });
  const pedal = page.getByRole('button', { name: /^Expand Klon Centaur;/ });
  await pedal.tap();
  const zoom = page.getByRole('button', { name: 'Zoom controls' });
  const back = page.getByRole('button', { name: 'Back', exact: true });
  const artwork = page.locator('[data-pedal-focus-artwork]');
  await expect(zoom).toHaveAttribute('aria-pressed', 'true');
  const backBox = (await back.boundingBox())!;
  expect(await zoom.boundingBox()).toEqual({ ...backBox, y: backBox.y + backBox.height });
  const zoomedWidth = (await artwork.boundingBox())!.width;
  await zoom.tap();
  await expect(zoom).toHaveAttribute('aria-pressed', 'false');
  expect((await artwork.boundingBox())!.width).toBeLessThan(zoomedWidth);
  await back.tap();
  await pedal.tap();
  await expect(zoom).toHaveAttribute('aria-pressed', 'true');
});

test('embedded pedal controls retain touch preview and assignments behind the sole footer toggle', async ({ page }) => {
  await page.goto('/tests/browser/harness.html?virtual-loop-drawer&artwork-pedal=klon_centaur&mixer-nav=1&focus-meters=1');
  await page.getByRole('button', { name: 'Expand Klon Centaur; drag to reorder or remove' }).tap();
  const artwork = page.locator('[data-pedal-focus-artwork]');
  const footer = page.locator('[data-pedal-focus-footer]');
  await checkOutputRail(page, footer);
  await expect(page.getByRole('region', { name: 'Expression Assignment' })).toHaveCount(0);
  const zoom = page.getByRole('button', { name: 'Zoom controls' });
  await zoom.tap();
  const artBox = (await artwork.boundingBox())!;
  expect(artBox.height).toBeCloseTo(616, 0);
  expect(artBox.x + artBox.width / 2).toBeCloseTo(752, 0);
  expect(artBox.height).toBeGreaterThan(500);
  withinBox(artBox, { x: 0, y: 96, width: 1560, height: 624 });
  await expect(artwork.locator('[data-virtual-pedal-renderer="layers"]')).toBeVisible();
  const controls = artwork.getByRole('slider');
  await expect(controls).toHaveCount(3);
  for (const control of await controls.all()) {
    const box = (await control.boundingBox())!;
    withinBox(box, artBox);
    expect(box.width).toBeGreaterThanOrEqual(70);
    expect(box.height).toBeGreaterThanOrEqual(70);
  }
  const gain = controls.first();
  const readout = page.locator('[data-focus-navigation-bar] [data-focus-value-readout]');
  await expect(readout).toHaveCount(0);
  const initialReadout = await gain.getAttribute('aria-valuetext');
  const key = await gain.evaluate(node => node.closest('[data-parameter-control]')!.getAttribute('data-parameter-control'));
  const original = Number(await gain.getAttribute('aria-valuenow'));
  const layer = artwork.locator(`[data-pedal-control-layer="${key}"]`);
  const originalRotation = await layer.getAttribute('style');
  await touchDrag(page, gain, 0, -48, async () => {
    await expect.poll(() => page.evaluate(() => (window as any).__focusHarness.previews.length)).toBeGreaterThan(0);
    expect(await page.evaluate(() => (window as any).__focusHarness.commits.length)).toBe(0);
    expect(Number(await gain.getAttribute('aria-valuenow'))).toBeGreaterThan(original);
    expect(await layer.getAttribute('style')).not.toBe(originalRotation);
    const previewReadout = (await gain.getAttribute('aria-valuetext'))!;
    expect(previewReadout).not.toBe(initialReadout);
    await expect(readout).toHaveText(`Gain · ${previewReadout}`);
  });
  await expect.poll(() => page.evaluate(() => (window as any).__focusHarness.commits.length)).toBe(1);
  await expect(readout).toHaveCount(0);
  await zoom.tap();
  expect((await artwork.boundingBox())!.width).toBeGreaterThan(artBox.width);
  await zoom.tap();
  await gain.tap();
  await gain.tap();
  await expect(gain).toHaveAttribute('aria-valuenow', String(original));
  const expression = page.getByRole('region', { name: 'Expression Assignment' });
  await expect(expression).toHaveCount(0);
  const toggle = page.getByRole('button', { name: 'Toggle expression assignment' });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.tap();
  await expect(expression).toBeVisible();
  await expect(page.getByRole('button', { name: 'Close expression assignment' })).toHaveCount(0);
  expect((await artwork.boundingBox())!.height).toBeCloseTo(artBox.height, 0);
  expect((await artwork.boundingBox())!.x).toBeCloseTo(artBox.x, 0);
  expect((await expression.boundingBox())!.x + (await expression.boundingBox())!.width).toBeLessThan(artBox.x);
  await expression.getByRole('button', { name: 'EXP2', exact: true }).tap();
  await expect.poll(() => page.evaluate(parameter => (window as any).__focusHarness.stack[0].metadata.expression_assignments[parameter!]?.pedal, key)).toBe(2);
  await controls.last().tap();
  await expression.getByRole('button', { name: 'EXP1', exact: true }).tap();
  const otherKey = await controls.last().evaluate(node => node.closest('[data-parameter-control]')!.getAttribute('data-parameter-control'));
  await gain.tap();
  await expect(artwork.locator(`[data-parameter-control="${otherKey}"] [data-expression-pedal="1"]`)).toBeVisible();
  await expect(artwork.locator(`[data-parameter-control="${key}"] [data-expression-pedal="2"]`)).toBeVisible();
  await expect(expression.getByRole('button', { name: 'EXP2', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expression.getByRole('button', { name: 'None', exact: true }).tap();
  await expect(artwork.locator(`[data-parameter-control="${key}"] [data-expression-pedal]`)).toHaveCount(0);
  await expect(artwork.locator(`[data-parameter-control="${otherKey}"] [data-expression-pedal="1"]`)).toBeVisible();
  await expression.getByRole('button', { name: 'EXP2', exact: true }).tap();
  await checkOutputRail(page, footer);
  await page.screenshot({ path: '/tmp/houston-focus-pedal-expression.png' });
  await toggle.tap();
  await expect(expression).toHaveCount(0);
  await expect(artwork.locator(`[data-parameter-control="${otherKey}"] [data-expression-pedal="1"]`)).toBeVisible();
  await page.screenshot({ path: '/tmp/houston-focus-pedal.png' });
  await page.getByRole('button', { name: 'Back', exact: true }).tap();
  await page.getByRole('button', { name: 'Expand Klon Centaur; drag to reorder or remove' }).tap();
  await expect(expression).toHaveCount(0);
  await toggle.tap();
  await expect(expression.getByRole('button', { name: 'EXP2', exact: true })).toHaveAttribute('aria-pressed', 'true');
  // The panel is already open. Start a fresh double-tap after the opening gesture.
  await page.waitForTimeout(400);
  await toggle.tap();
  await toggle.tap();
  await expect(toggle).toHaveAttribute('data-active', 'false');
  await expect(expression).toHaveCount(0);
  await expect(artwork.locator('[data-expression-pedal]')).toHaveCount(0);
});

test('modelled amp zoom retains native rotor overlays, scoped previews and bottom navigation', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('houston.focus-expression-menu.position.v1', JSON.stringify({ x: 1100, y: 0 })));
  await page.goto('/tests/browser/gtx-amp-harness.html?model=marshall-jcm800&meters=1');
  const footerLocator = page.locator('[data-amp-secondary-navigation]');
  await checkOutputRail(page, footerLocator);
  await expect(page.getByRole('region', { name: 'Expression Assignment' })).toHaveCount(0);
  const crop = (await page.locator('[data-amp-control-crop]').boundingBox())!;
  expect(crop.x).toBe(0);
  expect(crop.y).toBe(96);
  const gain = page.getByRole('slider', { name: 'Gain', exact: true });
  const rotor = page.locator('[data-amp-rotor="gain"]');
  const original = Number(await gain.getAttribute('aria-valuenow'));
  const originalRotation = await rotor.getAttribute('style');
  for (const control of await page.locator('[data-amp-control] [role="slider"]').all()) {
    const box = (await control.boundingBox())!;
    withinBox(box, crop);
    expect(box.width).toBeGreaterThanOrEqual(70);
    expect(box.height).toBeGreaterThanOrEqual(70);
  }
  const canvasScale = await page.locator('.amp-artwork-canvas').evaluate(node => Number(node.getAttribute('data-amp-artwork-scale')));
  expect(canvasScale).toBeGreaterThan(1);
  await expect(page.locator('.amp-artwork-crop')).toHaveCount(0);
  const nativeArt = (await page.locator('[data-amp-background-url]').boundingBox())!;
  expect(nativeArt.x).toBeLessThanOrEqual(crop.x);
  expect(nativeArt.y).toBeLessThanOrEqual(crop.y);
  expect(nativeArt.x + nativeArt.width).toBeGreaterThanOrEqual(crop.x + crop.width);
  await touchDrag(page, gain, 0, -48, async () => {
    await expect.poll(() => page.evaluate(() => (window as any).__ampHarness.previews.length)).toBeGreaterThan(0);
    expect(await page.evaluate(() => (window as any).__ampHarness.commits.length)).toBe(0);
    expect(await rotor.getAttribute('style')).not.toBe(originalRotation);
  });
  await expect.poll(() => page.evaluate(() => (window as any).__ampHarness.commits[0]?.key)).toBe('amp_model.marshall-jcm800.gain');
  await gain.tap();
  await gain.tap();
  await expect(gain).toHaveAttribute('aria-valuenow', String(original));
  await gain.press('End');
  await expect(rotor).toHaveAttribute('style', /rotate\(135deg\)/);
  const footer = (await page.locator('[data-amp-secondary-navigation]').boundingBox())!;
  expect(footer.height).toBe(96);
  expect(footer.y + footer.height).toBe(720);
  const level = (await page.getByRole('slider', { name: 'Level', exact: true }).boundingBox())!;
  withinBox(level, footer);
  await page.screenshot({ path: '/tmp/houston-focus-amp.png' });
  const toggle = page.getByRole('button', { name: 'Toggle expression assignment' });
  await toggle.tap();
  await expect(page.getByRole('button', { name: 'Close expression assignment' })).toHaveCount(0);
  await checkFloatingExpression(page);
  await page.getByRole('button', { name: 'EXP2', exact: true }).tap();
  await expect.poll(() => page.evaluate(() => (window as any).__ampHarness.metadata.expression_assignments['amp_model.marshall-jcm800.gain']?.pedal)).toBe(2);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('slider', { name: 'Bass', exact: true }).tap();
  await page.getByRole('button', { name: 'EXP1', exact: true }).tap();
  await gain.tap();
  await expect(page.locator('[data-amp-control="gain"] [data-expression-pedal="2"]')).toBeVisible();
  await expect(page.locator('[data-amp-control="bass"] [data-expression-pedal="1"]')).toBeVisible();
  await page.getByRole('region', { name: 'Expression Assignment' }).getByRole('button', { name: 'None', exact: true }).tap();
  await expect(page.locator('[data-amp-control="gain"] [data-expression-pedal]')).toHaveCount(0);
  await expect(page.locator('[data-amp-control="bass"] [data-expression-pedal="1"]')).toBeVisible();
  await page.getByRole('button', { name: 'EXP2', exact: true }).tap();
  const refittedPane = (await page.locator('[data-amp-control-crop]').boundingBox())!;
  expect(refittedPane).toEqual(crop);
  await checkOutputRail(page, footerLocator);
  await checkFloatingExpression(page);
  for (const control of await page.locator('[data-amp-control] [role="slider"]').all()) withinBox((await control.boundingBox())!, (await page.locator('[data-amp-control-crop]').boundingBox())!);
  await page.screenshot({ path: '/tmp/houston-focus-amp-expression.png' });
  await toggle.tap();
  await expect(page.getByRole('region', { name: 'Expression Assignment' })).toHaveCount(0);
  await expect.poll(() => page.locator('.amp-artwork-canvas').getAttribute('data-amp-artwork-scale')).toBe(String(canvasScale));
  await expect(page.locator('[data-amp-control="bass"] [data-expression-pedal="1"]')).toBeVisible();
});

test('cab floating assignment menu preserves the full control plate beside one Out rail', async ({ page }) => {
  await page.goto('/tests/browser/gtx-amp-harness.html?stage=cab&meters=1');
  const footer = page.locator('[data-focus-variant-bar]');
  await checkOutputRail(page, footer);
  const panel = page.getByRole('region', { name: 'Expression Assignment' });
  const toggle = page.getByRole('button', { name: 'Toggle expression assignment' });
  const bass = page.getByRole('slider', { name: 'Bass', exact: true });
  const treble = page.getByRole('slider', { name: 'Treble', exact: true });
  await bass.tap();
  await expect(panel).toHaveCount(0);
  const imageBefore = (await page.getByRole('img', { name: '4x12', exact: true }).boundingBox())!;
  const surfaceBefore = (await page.locator('[data-cab-control-surface]').boundingBox())!;
  await toggle.tap();
  await expect(panel).toBeVisible();
  await checkFloatingExpression(page);
  await panel.getByRole('button', { name: 'EXP1', exact: true }).tap();
  await treble.tap();
  await panel.getByRole('button', { name: 'EXP2', exact: true }).tap();
  await bass.tap();
  await expect(page.locator('[data-cab-control="cab_bass"] [data-expression-pedal="1"]')).toBeVisible();
  await expect(page.locator('[data-cab-control="cab_treble"] [data-expression-pedal="2"]')).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as any).__ampHarness.metadata.expression_assignments.cab_treble?.pedal)).toBe(2);
  await panel.getByRole('button', { name: 'None', exact: true }).tap();
  await expect(page.locator('[data-cab-control="cab_bass"] [data-expression-pedal]')).toHaveCount(0);
  await expect(page.locator('[data-cab-control="cab_treble"] [data-expression-pedal="2"]')).toBeVisible();
  await panel.getByRole('button', { name: 'EXP1', exact: true }).tap();
  const menu = (await page.locator('[data-amp-expression]').boundingBox())!;
  const surface = (await page.locator('[data-cab-control-surface]').boundingBox())!;
  const imageAfter = (await page.getByRole('img', { name: '4x12', exact: true }).boundingBox())!;
  expect(imageAfter).toEqual(imageBefore);
  expect(surface).toEqual(surfaceBefore);
  expect(surface.width / surface.height).toBeCloseTo(1200 / 520, 2);
  withinBox(menu, { x: 0, y: 0, width: 1560, height: 720 });
  await checkOutputRail(page, footer);
  await checkFloatingExpression(page);
  await expect(page.getByRole('button', { name: 'Close expression assignment' })).toHaveCount(0);
  await page.screenshot({ path: '/tmp/houston-focus-cab-expression.png' });
  await toggle.tap();
  await expect(panel).toHaveCount(0);
  await expect(page.locator('[data-cab-control="cab_treble"] [data-expression-pedal="2"]')).toBeVisible();
  await page.screenshot({ path: '/tmp/houston-focus-cab.png' });
});

test('NAM fits its complete artwork beside the vertical assignment menu and leaves its Out rail clear', async ({ page }) => {
  await page.goto('/tests/browser/gtx-amp-harness.html?stage=cab&meters=1');
  const cabBounds = (await page.locator('[data-cab-control-surface]').boundingBox())!;
  await page.goto('/tests/browser/gtx-amp-harness.html?stage=nam&meters=1');
  const namBounds = (await page.locator('.nam-native-frame').boundingBox())!;
  expect(namBounds.width).toBeCloseTo(cabBounds.width, 0);
  expect(namBounds.height).toBeCloseTo(cabBounds.height / 2, 0);
  expect(namBounds.y + namBounds.height / 2).toBeCloseTo(cabBounds.y + cabBounds.height / 2, 0);
  const footer = page.locator('[data-focus-variant-bar]');
  await checkOutputRail(page, footer);
  const panel = page.getByRole('region', { name: 'Expression Assignment' });
  const toggle = page.getByRole('button', { name: 'Toggle expression assignment' });
  await expect(panel).toHaveCount(0);
  const viewport = (await page.locator('[data-nam-amp-panel]').boundingBox())!;
  expect(viewport.x + viewport.width / 2).toBeCloseTo(1504 / 2, 0);
  expect(viewport.y + viewport.height / 2).toBeCloseTo(360, 0);
  await checkCompleteNamArtwork(page.locator('[data-nam-amp-panel]'));
  const input = page.getByRole('slider', { name: 'Input knob', exact: true });
  expect((await input.boundingBox())!.width).toBeGreaterThan(100);
  expect(await page.locator('.nam-native-frame').evaluate(node => getComputedStyle(node).transform)).toBe('none');
  await expect(page.locator('[data-nam-amp-panel]').getByRole('slider')).toHaveCount(5);
  await page.screenshot({ path: '/tmp/houston-focus-nam.png' });
  await toggle.tap();
  await checkFloatingExpression(page);
  await panel.getByRole('button', { name: 'EXP1', exact: true }).tap();
  await page.getByRole('slider', { name: 'Output knob', exact: true }).tap();
  await panel.getByRole('button', { name: 'EXP2', exact: true }).tap();
  await page.getByRole('slider', { name: 'Input knob', exact: true }).tap();
  await expect(page.getByRole('slider', { name: 'Output knob', exact: true }).locator('[data-expression-pedal="2"]')).toBeVisible();
  await checkOutputRail(page, footer);
  await checkFloatingExpression(page);
  await checkCompleteNamArtwork(page.locator('[data-nam-amp-panel]'));
  expect((await input.boundingBox())!.width).toBeGreaterThan(100);
  await page.screenshot({ path: '/tmp/houston-focus-nam-expression.png' });
  await toggle.tap();
  await expect(panel).toHaveCount(0);
});

for (const artwork of ['nam', 'tone3000']) test(`dual ${artwork} amps retain their complete sharp artwork and native controls inside their own viewports`, async ({ page }) => {
  await page.goto(`/tests/browser/gtx-amp-harness.html?stage=nam&dual=1&artwork=${artwork}&meters=1`);
  const footer = page.locator('[data-focus-variant-bar]');
  await checkOutputRail(page, footer);
  const panels = page.locator('[data-nam-amp-panel]');
  await expect(panels).toHaveCount(2);
  await expect(page.locator(`[data-nam-artwork="${artwork}"]`)).toHaveCount(2);
  await expect.poll(() => page.locator('[data-nam-artwork] img').evaluateAll(images => images.every(image =>
    (image as HTMLImageElement).complete && (image as HTMLImageElement).naturalWidth > 0 && (image as HTMLImageElement).src.endsWith('.svg')))).toBe(true);
  const first = (await panels.first().boundingBox())!;
  const second = (await panels.last().boundingBox())!;
  expect(first.x + first.width / 2).toBeCloseTo(1504 / 2, 0);
  expect(first.y).toBe(96);
  expect(second.x).toBeCloseTo(first.x, 0);
  expect(second.width).toBeCloseTo(first.width, 0);
  expect(second.y).toBeGreaterThanOrEqual(first.y + first.height);
  const outputA = page.getByRole('slider', { name: 'NAM A Output knob', exact: true });
  const outputB = page.getByRole('slider', { name: 'NAM B Output knob', exact: true });
  await outputA.press('End');
  await expect(outputB).toHaveAttribute('aria-valuenow', (await outputA.getAttribute('aria-valuemax'))!);
  for (const open of [false, true]) {
    if (open) await page.getByRole('button', { name: 'Toggle expression assignment' }).tap();
    for (const panel of await panels.all()) {
      await checkCompleteNamArtwork(panel);
      for (const control of await panel.getByRole('slider').all()) {
        const box = (await control.boundingBox())!;
        expect(box.width).toBeGreaterThanOrEqual(open ? 64 : 80);
      }
    }
    await checkOutputRail(page, footer);
    if (open) await checkFloatingExpression(page);
    await page.screenshot({ path: `/tmp/houston-${artwork}-dual${open ? '-expression' : ''}.png` });
  }
});

test('tapping blank space closes pedal focus while artwork, graphs and drags stay interactive', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/tests/browser/harness.html?virtual-loop-drawer=1&focus-chain=1');
  const loopEditor = page.locator('[data-virtual-loop-editor-page]');
  const focus = page.locator('[data-focus-mode-page]');
  await page.getByRole('button', { name: /^Expand Klon Centaur;/ }).tap();
  await expect(focus).toBeVisible();
  await page.getByRole('slider', { name: 'Gain', exact: true }).tap();
  await expect(focus).toBeVisible();
  const stage = page.locator('.pedal-art-focus-stage');
  const box = (await stage.boundingBox())!;
  await page.mouse.move(box.x + 170, box.y + 80);
  await page.mouse.down();
  await page.mouse.move(box.x + 170, box.y + 160, { steps: 4 });
  await page.mouse.up();
  await expect(focus).toBeVisible();
  await stage.tap({ position: { x: 170, y: 80 } });
  await expect(loopEditor).toBeVisible();

  await page.getByRole('button', { name: /^Expand Compressor;/ }).tap();
  await expect(focus).toBeVisible();
  await page.getByRole('region', { name: 'Compressor transfer curve' }).tap();
  await expect(focus).toBeVisible();
  await page.locator('.compressor-focus-main').tap({ position: { x: 50, y: 8 } });
  await expect(loopEditor).toBeVisible();

  await page.getByRole('button', { name: /^Expand .*EQ;/ }).tap();
  await page.getByRole('application', { name: 'EQ graph: double click to add a band' }).tap();
  await expect(focus).toBeVisible();
  await focus.locator('[data-focus-dismiss-area]').tap({ position: { x: 50, y: 20 } });
  await expect(loopEditor).toBeVisible();
});

test('touch swipes traverse the actual signal chain and protect parameter editors', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/tests/browser/harness.html?virtual-loop-drawer=1&focus-chain=1&mixer-nav=1');
  await page.getByRole('button', { name: 'Expand Klon Centaur; drag to reorder or remove' }).tap();
  const title = page.locator('[data-focus-chain-nav]');
  await expect(page.getByRole('button', { name: 'Previous effect', exact: true })).toBeDisabled();
  const artwork = page.locator('[data-pedal-focus-artwork]');
  // Native touch on a parameter must stay on the same effect, including a sideways gesture.
  await touchDrag(page, artwork.getByRole('slider').first(), -130, -15);
  await expect(page.locator('[data-expanded-virtual-pedal="focus-klon"]')).toBeVisible();
  // The blank lower artwork is intentionally outside the stomp switch/control hit areas.
  const clearArt = artwork.locator('[data-virtual-pedal-artwork]');
  const art = (await clearArt.boundingBox())!;
  const touch = await page.context().newCDPSession(page);
  async function swipeAt(x: number, y: number, dx = -180) {
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    for (let i = 1; i <= 8; i++) await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + dx * i / 8, y }] });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  }
  await swipeAt(art.x + art.width * .8, art.y + art.height * .82);
  await expect(title).toContainText('Compressor');
  await swipeAt(1400, 400);
  await expect(title).toContainText('Compressor');
  await touchDrag(page, title.locator(':scope > div'), -180, 0);
  await expect(page.locator('[data-expanded-virtual-pedal="focus-delay"]')).toBeVisible();
  await swipeAt(1400, 400);
  await expect(title).toContainText('EQ');
  await swipeAt(1400, 400);
  await expect(title).toContainText('EQ');
  await touchDrag(page, title.locator(':scope > div'), -180, 0);
  await expect(page.locator('[data-amp-focus]')).toBeVisible();
  await swipeAt(1100, 590);
  await expect(page.locator('[data-nam-artwork]')).toBeVisible();
  await swipeAt(1100, 590);
  await expect(page.locator('[data-cab-focus]')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Next effect', exact: true })).toBeDisabled();
  await swipeAt(1400, 400);
  await expect(page.locator('[data-cab-focus]')).toBeVisible();
  await swipeAt(1000, 590, 180);
  await expect(page.locator('[data-nam-artwork]')).toBeVisible();
  await touchDrag(page, title.locator(':scope > div'), 180, 0);
  await expect(page.locator('[data-amp-focus]')).toBeVisible();
  await touch.detach();
});

test('Rotary has five working controls and independent drum and horn speeds', async ({ page }) => {
  await page.goto('/tests/browser/harness.html?virtual-loop-drawer&empty-loop&artwork-pedal=mod-rotary');
  await page.getByRole('button', { name: 'V1-1', exact: true }).tap();
  const drawer = page.locator('[data-virtual-loop-library-drawer]');
  await drawer.getByRole('button', { name: 'Modulation', exact: true }).tap();
  await drawer.getByRole('button', { name: 'Add or drag Rotary', exact: true }).tap();
  await page.getByRole('button', { name: 'Zoom controls' }).tap();
  const artwork = page.locator('[data-pedal-focus-artwork]');
  await expect(artwork.getByRole('slider')).toHaveCount(5);
  await expect(artwork.getByRole('slider', { name: 'Drum (RPM)' })).toHaveAttribute('aria-valuetext', '30 RPM');
  await expect(artwork.getByRole('slider', { name: 'Horn (RPM)' })).toHaveAttribute('aria-valuetext', '35 RPM');
  for (const [key, label] of Object.entries({
    drum: 'Drum (RPM)', horn: 'Horn (RPM)', drive: 'Drive', crossover: 'Crossover (Hz)', wet_dry: 'Mix',
  })) {
    const slider = artwork.getByRole('slider', { name: label, exact: true });
    const original = await slider.getAttribute('aria-valuenow');
    await touchDrag(page, slider, 0, key === 'wet_dry' ? 40 : -40);
    await expect(slider).not.toHaveAttribute('aria-valuenow', original!);
    await expect.poll(() => page.evaluate(() => (window as any).__focusHarness.commits.at(-1)?.parameter)).toBe(key);
  }
});
