import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 1560, height: 720 }, hasTouch: true });

for (const [id, name, sweep, panelControls] of [
  ['wah1', 'GCB 95', 'Hotpotz', ['Volume']],
  ['wah2', 'Tear Child', 'Wah', ['Level', 'Mix']],
  ['wah3', 'Wau', 'Wah', ['Fuzz', 'BPM', 'Mix']],
  ['wah4', 'Wah', 'Wah', ['Freq', 'Mix']],
] as const) {
  test(`${name} rocks continuously with touch beside its independent controls`, async ({ page }) => {
    test.slow();
    await page.goto(`/tests/browser/harness.html?virtual-loop-drawer&empty-loop&artwork-pedal=${id}`, { waitUntil: 'commit' });
    await page.getByRole('button', { name: 'V1-1', exact: true }).tap();
    const drawer = page.locator('[data-virtual-loop-library-drawer]');
    const cardImage = drawer.locator('[data-virtual-pedal-artwork] img').first();
    await expect(cardImage).toHaveAttribute('src', /-168\.png/);
    await expect(drawer.locator('[data-wah-surface="controls"]')).toHaveCount(0);
    await drawer.getByRole('button', { name: `Add or drag ${name}`, exact: true }).tap();
    // Placing a pedal opens Focus immediately. Return once to inspect its signal-chain tile.
    await page.getByRole('button', { name: 'Back', exact: true }).tap();
    const tile = page.getByRole('region', { name: 'Effects Loop' }).locator('[data-virtual-pedal-artwork]');
    await expect(tile.locator('[data-wah-tread]')).toBeVisible();
    await page.getByRole('button', { name: `Expand ${name}; drag to reorder or remove` }).tap();
    const rocker = page.locator('[data-wah-surface="rocker"]');
    const panel = page.locator('[data-wah-surface="controls"]');
    const slider = rocker.getByRole('slider', { name: sweep, exact: true });
    await expect(slider).toBeVisible();
    await expect(panel.getByRole('slider')).toHaveCount(panelControls.length);
    const left = (await rocker.boundingBox())!;
    const right = (await panel.boundingBox())!;
    expect(left.x + left.width).toBeLessThanOrEqual(right.x + 1);
    expect(right.x + right.width).toBeLessThanOrEqual(1560);
    expect(Math.max(left.y + left.height, right.y + right.height)).toBeLessThanOrEqual(720);

    const tread = rocker.locator('[data-wah-tread]');
    const base = rocker.locator('[data-wah-base]');
    const pose = () => tread.evaluate(el => getComputedStyle(el).transform);
    const baseBox = await base.boundingBox();
    const parameter = await slider.evaluate(el => el.closest('[data-parameter-control]')!.getAttribute('data-parameter-control')!);
    const min = Number(await slider.getAttribute('aria-valuemin'));
    const max = Number(await slider.getAttribute('aria-valuemax'));
    await slider.press('Home');
    await expect(slider).toHaveAttribute('aria-valuenow', String(min));
    const heelDown = await pose();
    const cdp = await page.context().newCDPSession(page);
    const x = left.x + left.width / 2;
    const y = left.y + left.height * 0.72;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y - 104 }] });
    await expect.poll(async () => Number(await slider.getAttribute('aria-valuenow'))).toBeGreaterThan(min);
    expect(Number(await slider.getAttribute('aria-valuenow'))).toBeLessThan(max);
    const middle = await pose();
    expect(middle).not.toBe(heelDown);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y - 215 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect(slider).toHaveAttribute('aria-valuenow', String(max));
    await expect.poll(pose).not.toBe(middle);
    await expect.poll(() => page.evaluate(key => (window as any).__focusHarness.stack[0].parameters[key], parameter)).toBe(max);
    expect(await base.boundingBox()).toEqual(baseBox);

    for (const label of panelControls) {
      const knob = panel.getByRole('slider', { name: label, exact: true });
      const box = (await knob.boundingBox())!;
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(48);
      await knob.tap();
      await knob.press('End');
      await expect(knob).toHaveAttribute('aria-valuenow', (await knob.getAttribute('aria-valuemax'))!);
      await expect(slider).toHaveAttribute('aria-valuenow', String(max));
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: y - 215 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect(slider).toHaveAttribute('aria-valuenow', String(min));
    await cdp.detach();
  });
}

test('GCB 95 keeps its traced selection, zoom, bypass, footswitch and expression controls in sync', async ({ page }) => {
  test.slow();
  await page.goto('/tests/browser/harness.html?virtual-loop-drawer&artwork-pedal=wah1&focus-meters=1', { waitUntil: 'commit' });
  await page.getByRole('button', { name: /Expand GCB 95;/ }).tap();
  const rocker = page.locator('[data-wah-surface="rocker"]');
  const slider = rocker.getByRole('slider', { name: 'Hotpotz' });
  const right = page.locator('[data-wah-surface="controls"]');
  const volume = right.getByRole('slider', { name: 'Volume' });
  const defaultSweep = await slider.getAttribute('aria-valuenow');
  const tilt = () => rocker.locator('[data-wah-tread]').evaluate(image => {
    const matrix = new DOMMatrixReadOnly(getComputedStyle(image).transform);
    return Math.asin(matrix.m23) * 180 / Math.PI;
  });
  await slider.press('End');
  await expect.poll(tilt).toBeCloseTo(18, 2);
  await slider.press('Home');
  await expect.poll(tilt).toBeCloseTo(-30, 2);
  const outline = rocker.locator('path[data-wah-outline]');
  await expect(outline).toHaveAttribute('d', /[CQ]/);
  await expect(outline).toHaveAttribute('vector-effect', 'non-scaling-stroke');
  await expect(outline).toHaveCSS('stroke-width', '3px');
  await expect(slider).toHaveCSS('outline-style', 'none');
  await expect(rocker.locator('[data-footswitch-selection-overlay="selected"]')).toHaveCount(0);
  await slider.press('1'); // Houston's FS1 key increments the selected parameter in fine mode.
  await expect.poll(async () => Number(await slider.getAttribute('aria-valuenow'))).toBeGreaterThan(0);
  await slider.dblclick();
  await expect(slider).toHaveAttribute('aria-valuenow', defaultSweep!);

  const zoom = page.getByRole('button', { name: 'Zoom controls' });
  await expect(zoom).toHaveAttribute('aria-pressed', 'true');
  const zoomedHeight = (await volume.boundingBox())!.height;
  await expect(slider).toBeInViewport({ ratio: 1 });
  await zoom.tap();
  expect((await volume.boundingBox())!.height).toBeLessThan(zoomedHeight);
  await right.getByRole('button', { name: 'Bypass GCB 95' }).tap();
  await expect(right.getByRole('button', { name: 'Enable GCB 95' })).toHaveAttribute('aria-pressed', 'false');
  await right.getByRole('button', { name: 'Enable GCB 95' }).tap();

  await slider.tap();
  const toggle = page.getByRole('button', { name: 'Toggle expression assignment' });
  await toggle.tap();
  await page.getByRole('region', { name: 'Expression Assignment' }).getByRole('button', { name: 'EXP1', exact: true }).tap();
  await toggle.tap();
  const expressionBadge = rocker.locator('[data-expression-pedal="1"]');
  await expect(expressionBadge).toBeVisible();
  await expect(rocker.locator('.wah-focus-outline')).toHaveAttribute('data-assigned', 'true');
  const currentVolume = await volume.getAttribute('aria-valuenow');
  for (const expression of [20, 90, 127]) {
    await page.evaluate(value => (window as any).__focusHarness.sendExpression(1, value), expression);
    const position = Number((expression / 127).toFixed(2));
    await expect.poll(async () => Number(await rocker.locator('[data-wah-position]').getAttribute('data-wah-position')))
      .toBeCloseTo(position, 1);
    await expect.poll(() => page.evaluate(() => (window as any).__focusHarness.stack[0].parameters.hotpotz)).toBeCloseTo(position, 1);
  }
  await expect(volume).toHaveAttribute('aria-valuenow', currentVolume!);
});
