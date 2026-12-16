import { expect, test, type Locator, type Page } from '@playwright/test';

test.use({ viewport: { width: 1560, height: 720 } });

const storageKey = 'houston.expression.control.config.v1';

async function readConfig(page: Page) {
  return page.evaluate(key => JSON.parse(localStorage.getItem(key)!), storageKey);
}

async function dragHandle(page: Page, handle: Locator, horizontalDelta: number) {
  const bounds = (await handle.boundingBox())!;
  const start = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
  const endX = Math.max(2, Math.min(1558, start.x + horizontalDelta));
  const touch = await page.context().newCDPSession(page);
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [start] });
  for (let step = 1; step <= 6; step++) {
    await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: start.x + (endX - start.x) * step / 6, y: start.y }] });
  }
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await touch.detach();
}

test('Expression handles move independently, clamp at the range, and retain each port without moving Settings', async ({ page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(key => {
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ pedals: [
      { enabled: true, min: 20, max: 100, smoothingWindowMs: 5, curve: 'linear' },
      { enabled: true, min: 0, max: 127, smoothingWindowMs: 5, curve: 'linear' },
    ] }));
  }, storageKey);
  await page.goto('/tests/browser/settings.html?slide=expression');
  const active = page.locator('[data-settings-panel="expression"]');
  const min = active.getByRole('slider', { name: 'Expression minimum', exact: true });
  const max = active.getByRole('slider', { name: 'Expression maximum', exact: true });
  const reporter = active.getByRole('meter', { name: 'Expression output' });
  const axis = (await active.locator('[data-expression-range-axis]').boundingBox())!;
  for (const handle of [min, max]) {
    const bounds = (await handle.boundingBox())!;
    expect(bounds.width).toBeGreaterThanOrEqual(79.5);
    expect(bounds.height).toBeGreaterThanOrEqual(79.5);
  }
  await expect(active.getByRole('button', { name: 'Signal diagnostics' })).toHaveCount(0);
  const reportBounds = (await reporter.boundingBox())!;
  expect(reportBounds.width).toBeGreaterThan(reportBounds.height * 3);

  await dragHandle(page, min, axis.width * .2);
  await expect.poll(async () => (await readConfig(page)).pedals[0].min).toBeGreaterThan(20);
  const movedMin = (await readConfig(page)).pedals[0].min;
  expect((await readConfig(page)).pedals[0].max).toBe(100);
  await dragHandle(page, max, -axis.width * .1);
  await expect.poll(async () => (await readConfig(page)).pedals[0].max).toBeLessThan(100);
  expect((await readConfig(page)).pedals[0].min).toBe(movedMin);
  const movedMax = (await readConfig(page)).pedals[0].max;
  await dragHandle(page, min, axis.width);
  await expect(min).toHaveAttribute('aria-valuenow', String(movedMax));
  await expect(max).toHaveAttribute('aria-valuenow', String(movedMax));
  const minAtMax = (await min.boundingBox())!;
  const maxAtMin = (await max.boundingBox())!;
  expect(minAtMax.x + minAtMax.width).toBeLessThanOrEqual(maxAtMin.x + 1);
  await dragHandle(page, max, axis.width);
  await expect(max).toHaveAttribute('aria-valuenow', '127');
  await expect(min).toHaveAttribute('aria-valuenow', String(movedMax));
  await dragHandle(page, min, -axis.width);
  await expect(min).toHaveAttribute('aria-valuenow', '0');
  await expect(max).toHaveAttribute('aria-valuenow', '127');
  await min.press('ArrowRight');
  await max.press('ArrowLeft');
  await active.getByRole('button', { name: 'Next curve' }).tap();
  const smoothing = active.getByRole('slider', { name: 'Expression smoothing' });
  await smoothing.focus();
  await page.keyboard.press('ArrowRight');
  const firstPort = (await readConfig(page)).pedals[0];
  expect(firstPort).toMatchObject({ min: 1, max: 126, curve: 'slow-start', smoothingWindowMs: 6 });
  await active.getByRole('button', { name: 'Edit expression source 2' }).tap();
  await expect(min).toHaveAttribute('aria-valuenow', '0');
  await expect(max).toHaveAttribute('aria-valuenow', '127');
  await page.evaluate(() => (window as any).__settingsHarness.emitExpression(2, 80));
  await expect(reporter).toHaveAttribute('aria-valuenow', '80');
  expect((await readConfig(page)).pedals[0]).toEqual(firstPort);
  await expect.poll(() => page.evaluate(() => (window as any).__settingsHarness.active)).toBe('expression');
  await active.getByRole('button', { name: 'Edit expression source 1' }).tap();
  await page.evaluate(() => (window as any).__settingsHarness.emitExpression(1, 64));
  await expect(reporter).toHaveAttribute('aria-valuenow', '33');
  await expect(active.getByLabel('Expression input value')).toHaveText('64');
  await expect(active.getByLabel('Expression output value')).toHaveText('33');
  const ports = (await active.getByRole('group', { name: 'Expression source' }).boundingBox())!;
  const values = (await active.locator('.expression-settings-live-values').boundingBox())!;
  const bypass = (await active.getByRole('button', { name: 'Enable EXP 1' }).boundingBox())!;
  expect(values.x).toBeGreaterThanOrEqual(ports.x + ports.width);
  expect(values.x + values.width).toBeLessThanOrEqual(bypass.x);
  await page.screenshot({ path: '/tmp/houston-expression-horizontal.png' });
  await page.reload();
  await expect(min).toHaveAttribute('aria-valuenow', '1');
  await expect(max).toHaveAttribute('aria-valuenow', '126');
  expect((await readConfig(page)).pedals[0]).toEqual(firstPort);
});

test('calibration reviews a short-range pedal, retries, saves and confirms a reset', async ({page}) => {
  await page.goto('/tests/browser/settings.html?slide=expression');
  const tap = (name: string) => page.getByRole('button', {name, exact:true}).tap();
  await tap('Edit expression source 2');
  await tap('Calibrate Expression');
  const modal = page.getByRole('dialog', { name: 'Calibrate EXP 2' });
  await tap('Learn Heel');
  await expect(modal.getByText('116', {exact:true})).toHaveCount(2);
  await expect(modal.getByText('127', {exact:true})).toBeVisible();
  await tap('Retry');
  await tap('Learn Heel');
  await tap('Save');
  await expect(modal).toHaveCount(0);
  await tap('Calibrate Expression');
  await tap('Reset Calibration');
  await tap('Cancel');
  await tap('Calibrate Expression');
  await tap('Reset Calibration');
  await tap('Confirm Reset');
  await expect(modal).toHaveCount(0);
});
