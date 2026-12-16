import { expect, test, type Page } from '@playwright/test';

test.use({ viewport: { width: 1560, height: 720 } });

async function moveMenu(page: Page, left: number, top: number) {
  const menu = page.locator('[data-focus-expression-menu]');
  const box = (await menu.boundingBox())!;
  const handle = page.getByRole('button', { name: 'Move expression menu', exact: true });
  const grip = (await handle.boundingBox())!;
  const touch = await page.context().newCDPSession(page);
  const start = { x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 };
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [start] });
  for (let step = 1; step <= 8; step++) await touch.send('Input.dispatchTouchEvent', {
    type: 'touchMove', touchPoints: [{ x: start.x + (left - box.x) * step / 8, y: start.y + (top - box.y) * step / 8 }],
  });
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await touch.detach();
  return menu;
}

async function checkPosition(page: Page, x: number, y: number) {
  const menu = page.locator('[data-focus-expression-menu]');
  await expect(menu).toBeVisible();
  await expect.poll(async () => Math.round((await menu.boundingBox())!.x)).toBe(x);
  await expect.poll(async () => Math.round((await menu.boundingBox())!.y)).toBe(y);
  expect(await menu.evaluate(node => node.parentElement === document.body)).toBe(true);
  const handle = (await page.getByRole('button', { name: 'Move expression menu', exact: true }).boundingBox())!;
  const topElementInside = await page.evaluate(({ x, y }) => Boolean(document.elementFromPoint(x, y)?.closest('[data-focus-expression-menu]')),
    { x: handle.x + handle.width / 2, y: handle.y + handle.height / 2 });
  expect(topElementInside).toBe(true);
}

test('the expression menu floats over navbars and remembers its location across every focus page and reload', async ({ page }) => {
  test.setTimeout(120_000);
  const url = '/tests/browser/harness.html?virtual-loop-drawer=1&focus-chain=1&mixer-nav=1';
  await page.goto(url);
  await page.getByRole('button', { name: /Expand Klon Centaur;/ }).tap();
  const toggle = page.getByRole('button', { name: 'Toggle expression assignment', exact: true });
  await toggle.tap();
  await moveMenu(page, 20, 0);
  await checkPosition(page, 20, 0);
  await page.getByRole('button', { name: 'EXP1', exact: true }).tap();
  await checkPosition(page, 20, 0);
  await expect(page.locator('[data-expanded-virtual-pedal="focus-klon"]')).toBeVisible();
  await toggle.tap();
  await toggle.tap();
  await checkPosition(page, 20, 0);
  const pages = [
    '[data-compressor-focus]', '[data-expanded-virtual-pedal="focus-delay"]',
    '[data-eq-spectrum-loop]', '[data-amp-focus]', '[data-nam-artwork]', '[data-cab-focus]',
  ];
  for (const selector of pages) {
    await page.getByRole('button', { name: 'Next effect', exact: true }).tap();
    await expect(page.locator(selector).first()).toBeVisible();
    await expect(page.locator('[data-focus-expression-menu]')).toHaveCount(0);
    if (selector === '[data-eq-spectrum-loop]') await page.getByRole('button', { name: 'Add Band', exact: true }).tap();
    await toggle.tap();
    await checkPosition(page, 20, 0);
  }
  await page.reload();
  await page.getByRole('button', { name: /Expand Klon Centaur;/ }).tap();
  await toggle.tap();
  await checkPosition(page, 20, 0);
  await moveMenu(page, 700, 100);
  await checkPosition(page, 700, 100);
  await page.screenshot({ path: '/tmp/houston-floating-expression.png' });
});

test('expression dragging stays recoverable at screen edges and range gestures leave its position unchanged', async ({ page }) => {
  await page.goto('/tests/browser/gtx-amp-harness.html?model=marshall-jcm800&meters=1');
  await page.getByRole('button', { name: 'Toggle expression assignment' }).tap();
  await page.getByRole('button', { name: 'EXP1', exact: true }).tap();
  const menu = await moveMenu(page, 1170, 600);
  const box = (await menu.boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(1560);
  expect(box.y + box.height).toBeLessThanOrEqual(720);
  expect(box.y + box.height).toBeGreaterThan(624);
  await checkPosition(page, Math.round(box.x), Math.round(box.y));
  await moveMenu(page, 10, 0);
  await checkPosition(page, 10, 0);
  const minimum = menu.getByRole('slider', { name: 'Minimum expression value' });
  const handleBox = (await minimum.boundingBox())!;
  await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(handleBox.x + handleBox.width / 2 + 35, handleBox.y + handleBox.height / 2, { steps: 6 });
  await page.mouse.up();
  expect(Number(await minimum.getAttribute('aria-valuenow'))).toBeGreaterThan(0);
  await checkPosition(page, 10, 0);
  await page.setViewportSize({ width: 800, height: 480 });
  const resized = (await menu.boundingBox())!;
  expect(resized.x).toBeGreaterThanOrEqual(0);
  expect(resized.y).toBeGreaterThanOrEqual(0);
  const handle = page.getByRole('button', { name: 'Move expression menu', exact: true });
  expect((await handle.boundingBox())!.y + (await handle.boundingBox())!.height).toBeLessThanOrEqual(480);
  await handle.press('ArrowRight');
  await expect.poll(async () => (await menu.boundingBox())!.x).toBeGreaterThan(10);
});
