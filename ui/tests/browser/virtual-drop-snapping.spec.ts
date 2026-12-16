import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 1560, height: 720 } });

test.setTimeout(90_000);

for (const kind of ['pedal', 'amp', 'nam', 'cab'] as const) {
  test(`snaps ${kind} artwork to a nearby compatible virtual slot`, async ({ page }, testInfo) => {
    await page.route('http://127.0.0.1:8765/**', (route) => route.abort());
    await page.routeWebSocket(/:8766/, (socket) => socket.close());
    await page.goto(`/tests/browser/harness.html?virtual-loop-drawer=1${kind === 'pedal' ? '' : '&amp-stack=1'}`, { waitUntil: 'domcontentloaded' });
    const target = kind === 'pedal'
      ? page.locator('[data-footswitch-nav-id="vl-slot-loop1-3"]')
      : page.locator(`[data-virtual-amp-stage-slot="${kind === 'cab' ? 'ir' : 'head'}"]`);
    await expect(target).toBeVisible({ timeout: 30000 });
    await page.getByRole('button', { name: kind === 'pedal' ? 'Open pedal drawer'
      : `Open ${kind === 'cab' ? 'IR' : 'Amp'} drawer for Virtual Loop 1`, exact: true }).tap();
    if (kind === 'nam') await page.getByRole('button', { name: 'NAM', exact: true }).tap();
    const source = page.getByRole('button', { name: kind === 'pedal' ? 'Add or drag Browser Drawer Delay'
      : kind === 'amp' ? 'Choose Vintage Lead' : kind === 'nam' ? 'Choose Preview NAM amp' : 'Choose 4x12', exact: true });
    await expect(source).toBeVisible();
    // Read touch coordinates once the drawer's opening animation has settled.
    const drawer = page.locator('[data-virtual-loop-library-drawer]');
    await expect.poll(async () => {
      const bounds = (await drawer.boundingBox())!;
      return Math.abs(bounds.y + bounds.height - 720);
    }).toBeLessThan(1);
    const rect = (await target.boundingBox())!;
    const box = (await source.boundingBox())!;
    const touch = await page.context().newCDPSession(page);
    const start = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [start] });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: start.x, y: start.y - 40 }] });
    // Release outside the slot. The ghost should already be aligned to it.
    const destination = { x: rect.x + rect.width + 25, y: rect.y + rect.height / 2 };
    await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [destination] });
    const ghost = page.locator('[data-virtual-drag-ghost]');
    await expect(ghost).toBeVisible();
    if (kind !== 'pedal') {
      await expect(ghost.locator('[data-amp-library-title]')).toHaveCount(0);
      await expect(ghost.getByRole('img', {
        name: kind === 'amp' ? 'Vintage Lead' : kind === 'nam' ? 'Preview NAM amp' : '4x12',
        exact: true,
      })).toBeVisible();
      expect(await ghost.evaluate(node => {
        const style = getComputedStyle(node);
        return [style.borderWidth, style.backgroundColor, style.boxShadow];
      })).toEqual(['0px', 'rgba(0, 0, 0, 0)', 'none']);
    }
    await expect.poll(async () => {
      const bounds = (await ghost.boundingBox())!;
      return Math.abs(bounds.x - rect.x) + Math.abs(bounds.y - rect.y);
    }).toBeLessThan(2);
    const bounds = (await ghost.boundingBox())!;
    expect(bounds.width).toBeCloseTo(rect.width, 0);
    expect(bounds.height).toBeCloseTo(rect.height, 0);
    await expect(page.getByTestId('virtual-loop-drawer-stack-count')).toHaveText('0');
    await page.screenshot({ path: testInfo.outputPath(`${kind}-snapped.png`) });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect(ghost).toHaveCount(0);
    await expect(page.getByTestId('virtual-loop-drawer-stack-count')).toHaveText('1');
    if (kind === 'pedal') {
      await page.getByRole('button', { name: 'Back', exact: true }).tap();
      await expect(target.getByRole('button', { name: /^Expand Browser Drawer Delay;/ })).toBeVisible();
      await expect(page.getByRole('button', { name: 'V1-1', exact: true })).toBeEnabled();
    }
  });
}
