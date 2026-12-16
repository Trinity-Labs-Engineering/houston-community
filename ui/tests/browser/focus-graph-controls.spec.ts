import { expect, test, type Locator, type Page } from '@playwright/test';

test.use({ viewport: { width: 1560, height: 720 } });

async function openGraph(page: Page, effect: 'Compressor' | 'EQ') {
  if (effect === 'EQ') await page.addInitScript(() => localStorage.setItem('houston.focus-expression-menu.position.v1', JSON.stringify({ x: 1050, y: 0 })));
  await page.goto('/tests/browser/harness.html?virtual-loop-drawer=1&focus-chain=1&mixer-nav=1');
  await page.getByRole('button', { name: effect === 'Compressor' ? /Expand Compressor;/ : /Expand .*EQ;/ }).tap();
}

async function checkNavigation(page: Page, footer: Locator) {
  const header = page.locator('[data-focus-navigation-bar]');
  await expect(header).toHaveCount(1);
  await expect(header.locator('p')).toHaveCount(0);
  const top = (await header.boundingBox())!;
  const bottom = (await footer.boundingBox())!;
  expect(top).toEqual({ x: 0, y: 0, width: 1560, height: 96 });
  expect(bottom).toEqual({ x: 0, y: 624, width: 1560, height: 96 });
  await expect(header.getByRole('button', { name: 'Mixer', exact: true })).toBeVisible();
  await expect(header.getByRole('button', { name: 'Solo VL-1', exact: true })).toBeVisible();
  await expect(header.getByRole('button', { name: /^Bypass / })).toBeVisible();
  const toggle = footer.getByRole('button', { name: 'Toggle expression assignment' });
  const box = (await toggle.boundingBox())!;
  expect(box.x).toBe(0);
  expect(box.y + box.height).toBe(720);
  await expect(page.getByRole('meter', { name: /^Pre / })).toHaveCount(0);
  return toggle;
}

async function assignment(page: Page, instanceId: string, parameter: string) {
  return page.evaluate(({ instanceId, parameter }) => (window as any).__focusHarness.stack
    .find((pedal: any) => pedal.instanceId === instanceId)?.metadata?.expression_assignments?.[parameter], { instanceId, parameter });
}

async function drag(page: Page, control: Locator, dx: number, dy: number, during?: () => Promise<void>) {
  const box = (await control.boundingBox())!;
  const start = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const touch = await page.context().newCDPSession(page);
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [start] });
  for (let step = 1; step <= 8; step++) await touch.send('Input.dispatchTouchEvent', {
    type: 'touchMove', touchPoints: [{ x: start.x + dx * step / 8, y: start.y + dy * step / 8 }],
  });
  await during?.();
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await touch.detach();
}

test('Compressor shares the focus navbars and retains independently assigned native controls', async ({ page }) => {
  await openGraph(page, 'Compressor');
  const footer = page.locator('[data-compressor-footer]');
  const toggle = await checkNavigation(page, footer);
  const panel = page.getByRole('region', { name: 'Expression Assignment' });
  await expect(panel).toHaveCount(0);
  await expect(page.locator('[data-focus-navigation-bar]')).not.toContainText('Meter');
  await expect(footer).toContainText('Meter');
  const threshold = page.getByRole('slider', { name: 'Threshold', exact: true });
  const art = page.locator('[data-compressor-control-surface]');
  const closedArt = await art.boundingBox();
  await threshold.tap();
  await expect(panel).toHaveCount(0);
  await toggle.tap();
  await expect(panel).toBeVisible();
  expect(await art.boundingBox()).toEqual(closedArt);
  const menu = (await panel.boundingBox())!;
  expect(menu.x).toBeGreaterThan(closedArt!.x + closedArt!.width);
  await panel.getByRole('button', { name: 'EXP1', exact: true }).tap();
  expect((await panel.boundingBox())!.height).toBeGreaterThan(350);
  for (const button of await panel.getByRole('button').all()) expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(80);
  await expect.poll(() => assignment(page, 'focus-compressor', 'threshold')).toMatchObject({ pedal: 1 });
  const minimum = panel.getByRole('slider', { name: 'Minimum expression value' });
  const beforeRange = Number(await minimum.getAttribute('aria-valuenow'));
  await drag(page, minimum, 30, 0);
  expect(Number(await minimum.getAttribute('aria-valuenow'))).toBeGreaterThan(beforeRange);
  await panel.getByRole('button', { name: 'Inverted', exact: true }).tap();
  await expect.poll(() => assignment(page, 'focus-compressor', 'threshold')).toMatchObject({ pedal: 1, inverted: true });
  await page.getByRole('slider', { name: 'Ratio', exact: true }).tap();
  await panel.getByRole('button', { name: 'EXP2', exact: true }).tap();
  await page.getByRole('slider', { name: 'Knee', exact: true }).tap();
  await expect(page.locator('[data-compressor-control="threshold"] [data-expression-pedal="1"]')).toBeVisible();
  await expect(page.locator('[data-compressor-control="ratio"] [data-expression-pedal="2"]')).toBeVisible();
  await checkNavigation(page, footer);
  for (const slider of await page.locator('[data-compressor-control] [role="slider"]').all()) {
    const box = (await slider.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(80);
    expect(box.y).toBeGreaterThanOrEqual(96);
    expect(box.y + box.height).toBeLessThanOrEqual(624);
  }
  await threshold.tap();
  await page.screenshot({ path: '/tmp/houston-compressor-expression.png' });
  await toggle.tap();
  await expect(panel).toHaveCount(0);
  await page.evaluate(() => { (window as any).__focusHarness.commits.length = 0; (window as any).__focusHarness.previews.length = 0; });
  const ratio = page.getByRole('slider', { name: 'Ratio', exact: true });
  const original = Number(await ratio.getAttribute('aria-valuenow'));
  await drag(page, ratio, 0, -60, async () => {
    await expect.poll(() => page.evaluate(() => (window as any).__focusHarness.previews.length)).toBeGreaterThan(0);
    expect(await page.evaluate(() => (window as any).__focusHarness.commits.length)).toBe(0);
  });
  expect(Number(await ratio.getAttribute('aria-valuenow'))).toBeGreaterThan(original);
  await expect.poll(() => page.evaluate(() => (window as any).__focusHarness.commits.length)).toBe(1);
  await page.screenshot({ path: '/tmp/houston-compressor-focus.png' });
  await page.getByRole('button', { name: 'Back to Virtual Loop Editor', exact: true }).tap();
  await page.getByRole('button', { name: /Expand Compressor;/ }).tap();
  await expect(panel).toHaveCount(0);
  await expect(page.locator('[data-compressor-control="threshold"] [data-expression-pedal="1"]')).toBeVisible();
});

test('EQ keeps graph gestures and saved expression mappings below the shared focus header', async ({ page }) => {
  await openGraph(page, 'EQ');
  const footer = page.locator('[data-eq-footer]');
  const toggle = await checkNavigation(page, footer);
  const header = page.locator('[data-focus-navigation-bar]');
  for (const name of ['Save EQ Configuration', 'Load EQ Configuration', 'Hide EQ Controls']) {
    await expect(header.getByRole('button', { name })).toHaveCount(0);
    await expect(footer.getByRole('button', { name })).toBeVisible();
  }
  const panel = page.getByRole('region', { name: 'Expression Assignment' });
  await expect(panel).toHaveCount(0);
  await page.getByRole('button', { name: 'Add Band', exact: true }).tap();
  await page.getByRole('textbox', { name: 'Band Frequency', exact: true }).focus();
  await page.getByRole('textbox', { name: 'Band Frequency', exact: true }).press('Enter');
  await expect(panel).toHaveCount(0);
  await toggle.tap();
  await panel.getByRole('button', { name: 'EXP1', exact: true }).tap();
  await expect.poll(() => assignment(page, 'focus-eq', 'b1_frequency')).toMatchObject({ pedal: 1 });
  await page.getByRole('slider', { name: 'Band 1 Q', exact: true }).focus();
  await panel.getByRole('button', { name: 'EXP2', exact: true }).tap();
  await expect.poll(() => assignment(page, 'focus-eq', 'b1_q')).toMatchObject({ pedal: 2 });
  await page.getByRole('textbox', { name: 'Band Gain', exact: true }).focus();
  await expect(page.locator('[data-eq-parameter="b1_frequency"] [data-expression-pedal="1"]')).toBeVisible();
  await expect(page.locator('[data-eq-parameter="b1_q"] [data-expression-pedal="2"]')).toBeVisible();
  await page.getByRole('button', { name: 'Add Band', exact: true }).tap();
  await expect(page.locator('[data-eq-band-assignment="1"] [data-expression-pedal="1"]')).toBeVisible();
  await expect(page.locator('[data-eq-band-assignment="1"] [data-expression-pedal="2"]')).toBeVisible();
  await page.getByRole('textbox', { name: 'Band Gain', exact: true }).focus();
  await panel.getByRole('button', { name: 'EXP1', exact: true }).tap();
  await expect.poll(() => assignment(page, 'focus-eq', 'b2_gain')).toMatchObject({ pedal: 1 });
  await page.getByRole('textbox', { name: 'Band Frequency', exact: true }).fill('4000');
  await page.getByRole('textbox', { name: 'Band Frequency', exact: true }).press('Tab');
  await page.getByRole('button', { name: /^Band 1: / }).focus();
  await checkNavigation(page, footer);
  const range = panel.locator('[data-assignment-range-readout]');
  await expect(range).toHaveCount(1);
  const menuBox = (await panel.boundingBox())!;
  expect(menuBox.y).toBeGreaterThanOrEqual(0);
  expect(menuBox.y + menuBox.height).toBeLessThanOrEqual(720);
  expect(await panel.evaluate(el => el.scrollHeight <= el.clientHeight)).toBe(true);
  await page.screenshot({ path: '/tmp/houston-eq-expression.png' });
  await toggle.tap();
  await expect(panel).toHaveCount(0);
  await page.evaluate(() => { (window as any).__focusHarness.commits.length = 0; (window as any).__focusHarness.previews.length = 0; });
  const band = page.getByRole('button', { name: /^Band 1: / });
  await drag(page, band, 80, -20, async () => {
    await expect.poll(() => page.evaluate(() => (window as any).__focusHarness.previews.length)).toBeGreaterThan(0);
    expect(await page.evaluate(() => (window as any).__focusHarness.commits.length)).toBe(0);
  });
  await expect(page.locator('[data-eq-spectrum-loop]')).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as any).__focusHarness.commits.length)).toBeGreaterThan(0);
  await expect(page.locator('[data-eq-parameter="b1_frequency"] [data-expression-pedal="1"]')).toBeVisible();
  await page.screenshot({ path: '/tmp/houston-eq-focus.png' });
  await page.getByRole('button', { name: 'Back to Virtual Loop Editor', exact: true }).tap();
  await page.getByRole('button', { name: /Expand .*EQ;/ }).tap();
  await expect(panel).toHaveCount(0);
  await expect(page.locator('[data-eq-band-assignment="1"] [data-expression-pedal="2"]')).toBeVisible();
});

test('EQ uses the touch numpad for bounded frequency and signed decimal gain', async ({ page }) => {
  await page.goto('/tests/browser/harness.html?virtual-loop-drawer=1&focus-chain=1&mixer-nav=1&focus-keyboard=1');
  await page.getByRole('button', { name: /Expand .*EQ;/ }).tap();
  await page.getByRole('button', { name: 'Add Band', exact: true }).tap();
  const frequency = page.getByRole('textbox', { name: 'Band Frequency' });
  const gain = page.getByRole('textbox', { name: 'Band Gain' });
  await frequency.tap();
  await expect(frequency).toHaveAttribute('data-osk-mode', 'numpad');
  await expect(page.getByRole('spinbutton')).toHaveCount(0);
  const keyboard = page.locator('.osk-root');
  await expect(keyboard).toHaveAttribute('aria-hidden', 'false');
  await expect(keyboard.locator('.osk-row')).toHaveCount(1);
  for (const digit of ['2', '5', '0', '0', '0']) await keyboard.getByRole('button', { name: digit, exact: true }).tap();
  await page.getByRole('button', { name: 'Done', exact: true }).tap();
  await expect(frequency).toHaveValue('20000');
  await expect(keyboard).toHaveAttribute('aria-hidden', 'true');
  await gain.tap();
  await keyboard.getByRole('button', { name: '2', exact: true }).tap();
  await page.getByRole('button', { name: 'Change band gain sign' }).tap();
  await keyboard.getByRole('button', { name: '.', exact: true }).tap();
  await keyboard.getByRole('button', { name: '5', exact: true }).tap();
  await expect(gain).toHaveValue('-2.5');
  const keyboardBox = (await keyboard.boundingBox())!;
  const gainBox = (await gain.boundingBox())!;
  const accessories = (await page.getByRole('group', { name: 'Band gain keypad controls' }).boundingBox())!;
  expect(gainBox.y + gainBox.height).toBeLessThanOrEqual(keyboardBox.y);
  expect(accessories.y + accessories.height).toBeLessThanOrEqual(keyboardBox.y);
  await page.screenshot({ path: '/tmp/houston-eq-numpad.png' });
  await page.getByRole('button', { name: 'Done', exact: true }).tap();
  await expect.poll(() => page.evaluate(() => (window as any).__focusHarness.stack.find((p: any) => p.instanceId === 'focus-eq').parameters.b1_gain)).toBe(-2.5);
  await gain.tap();
  await keyboard.getByRole('button', { name: '9', exact: true }).tap();
  await page.getByRole('button', { name: 'Cancel', exact: true }).tap();
  await expect(gain).toHaveValue('-2.5');
});
