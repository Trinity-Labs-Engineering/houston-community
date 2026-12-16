import { expect, test, type CDPSession, type Locator } from '@playwright/test';

test.setTimeout(90000);
const centre = async (locator: Locator) => {
  const box = await locator.boundingBox();
  if (!box) throw new Error('Missing control');
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};
const touch = (session: CDPSession, type: 'touchStart' | 'touchMove' | 'touchEnd', point?: { x: number; y: number }) => (
  session.send('Input.dispatchTouchEvent', { type, touchPoints: point ? [{ ...point, id: 1, radiusX: 1, radiusY: 1, force: 1 }] : [] })
);

for (const editor of ['preset', 'virtual'] as const) {
  test(`${editor} library scrolls natively with bounded cards and retains upward drag`, async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto(`/tests/browser/harness.html?${editor === 'preset' ? 'preset-drawer' : 'virtual-loop-drawer&large-library'}=1`);
    if (editor === 'virtual') await page.getByRole('button', { name: 'Open pedal drawer', exact: true }).click();
    const window = page.locator('[data-windowed-pedal-library]');
    await expect(window).toBeVisible();
    const viewport = window.locator('..');
    await expect(viewport).toHaveAttribute('data-native-touch-scroll', 'true');
    await expect.poll(() => window.locator('button').count()).toBeLessThan(20);
    const session = await page.context().newCDPSession(page);
    const scrollSource = await centre(window.locator('button').nth(5));
    await touch(session, 'touchStart', scrollSource);
    for (let step = 1; step <= 10; step += 1) {
      await touch(session, 'touchMove', { x: scrollSource.x - step * 40, y: scrollSource.y });
      await page.waitForTimeout(20);
    }
    await touch(session, 'touchEnd');
    await expect.poll(() => viewport.evaluate((element) => element.scrollLeft)).toBeGreaterThan(100);
    await expect.poll(() => window.locator('button').count()).toBeLessThan(20);
    // End momentum before resetting for the upward drag.
    await page.waitForTimeout(1000);
    await viewport.evaluate((element) => { element.scrollLeft = 0; });
    const source = await centre(window.locator('button').first());
    await touch(session, 'touchStart', source);
    await touch(session, 'touchMove', { x: source.x + 2, y: source.y - 90 });
    const target = await centre(editor === 'preset' ? page.getByTestId('preset-target') : page.locator('[data-footswitch-nav-id="vl-slot-loop1-0"]'));
    // A pedal should snap while the pointer is still outside the small folder.
    if (editor === 'preset') target.x -= 90;
    await touch(session, 'touchMove', target);
    await page.waitForTimeout(100);
    await touch(session, 'touchEnd');
    await expect(page.getByTestId(editor === 'preset' ? 'preset-drawer-drops' : 'virtual-loop-drawer-stack-count')).toHaveText('1');
    if (editor === 'virtual') {
      // Placement opens controls automatically; return to the chain before testing a tap.
      await expect(page.locator('[data-expanded-virtual-pedal]')).toBeVisible();
      await page.mouse.click(10, 200);
      await expect(page.locator('[data-expanded-virtual-pedal]')).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Dismiss virtual loop drawer' })).toHaveCount(0);
      const placed = page.getByRole('button', { name: /^Expand Effect/ }).first();
      await placed.click({ trial: true });
      const point = await centre(placed);
      await touch(session, 'touchStart', point);
      await touch(session, 'touchEnd');
      await expect(page.locator('[data-expanded-virtual-pedal]')).toBeVisible();
      await expect(page.getByRole('button', { name: /from expanded controls|from virtual loop/ })).toHaveCount(0);
      await page.mouse.click(10, 200);
      await expect(page.locator('[data-expanded-virtual-pedal]')).toHaveCount(0);
      const bin = page.locator('[data-virtual-removal-bin]');
      const binPoint = await centre(bin);
      await touch(session, 'touchStart', await centre(placed));
      await touch(session, 'touchMove', binPoint);
      await expect(bin).toHaveCSS('opacity', '1');
      await expect(page.getByTestId('virtual-loop-drawer-stack-count')).toHaveText('1');
      await touch(session, 'touchEnd');
      await expect(page.getByTestId('virtual-loop-drawer-stack-count')).toHaveText('0');
    }

  });
}

for (const loop of [1, 2]) {
  test(`virtual loop ${loop} survives a shallow diagonal touch out of the drawer`, async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto('/tests/browser/harness.html?preset-drawer=1');
    await page.getByRole('button', { name: 'physical', exact: true }).click();
    const source = await centre(page.getByRole('button', { name: `Move Virtual Loop ${loop}`, exact: true }));
    const session = await page.context().newCDPSession(page);
    await touch(session, 'touchStart', source);
    for (let step = 1; step <= 8; step += 1) {
      await touch(session, 'touchMove', { x: source.x + step * 12, y: source.y - step * 4 });
      await page.waitForTimeout(20);
    }
    await expect(page.locator('[data-preset-drag-ghost="true"]')).toBeVisible();
    const target = await centre(page.getByTestId('preset-hardware-target'));
    await touch(session, 'touchMove', target);
    await touch(session, 'touchEnd');
    await expect(page.getByTestId('preset-drawer-drops')).toHaveText('1');
    await expect(page.locator('[data-preset-drag-ghost="true"]')).toHaveCount(0);
  });
}
