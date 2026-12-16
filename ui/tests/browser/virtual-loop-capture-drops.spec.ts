import { expect, test, type Locator, type Page } from '@playwright/test';

test.use({ viewport: { width: 1560, height: 720 } });

async function dragFromDrawer(page: Page, card: Locator, target: Locator, expectedBinLabel?: string) {
  await card.tap({ trial: true });
  const source = (await card.boundingBox())!;
  const x = source.x + source.width / 2;
  const y = source.y + source.height / 2;
  const touch = await page.context().newCDPSession(page);
  try {
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y - 35 }] });
    await expect(page.locator('[data-virtual-drag-ghost]')).toBeVisible();
    if (expectedBinLabel) {
      await expect(target).toHaveAttribute('aria-hidden', 'false');
      const label = target.locator('span');
      expect(await label.innerText()).toBe(expectedBinLabel);
      const lineCount = await label.evaluate(el => {
        const style = getComputedStyle(el);
        return parseFloat(style.height) / parseFloat(style.lineHeight);
      });
      expect(lineCount).toBeCloseTo(1);
    }
    const box = (await target.boundingBox())!;
    const targetX = expectedBinLabel ? box.x + box.width - 12 : box.x + box.width / 2;
    await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: targetX, y: box.y + box.height / 2 }] });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } finally { await touch.detach(); }
}

test('a drawer drop reviews the exact file and protects captures used by presets', async ({ page }) => {
  const deletes: unknown[] = [];
  await page.route('**/api/tone-library/nam/list', route => route.fulfill({ json: {
    ok: true, usb: { mode: 'local', localMounted: true }, entries: [1, 2].map(index => ({
      category: 'data', kind: 'file', name: `drive${index}.nam`, path: `NAM/pedals/drive${index}.nam`,
      presetUsages: index === 1 ? [{ name: 'Stage Clean' }] : [],
    })),
  } }));
  await page.route('**/api/tone-library/nam/delete', route => {
    deletes.push(route.request().postDataJSON());
    return route.fulfill({ json: { ok: true } });
  });
  await page.goto('/tests/browser/harness.html?virtual-loop-drawer=1&nam-pedal=1');
  const bin = page.locator('[data-virtual-removal-bin]');
  expect(await bin.boundingBox()).toEqual({ x: 0, y: 624, width: 1560, height: 96 });
  await page.getByRole('button', { name: 'Open pedal drawer' }).tap();
  const folder = page.getByRole('button', { name: 'Add or drag Preview drive pack' });
  const dialog = page.getByRole('alertdialog', { name: 'Delete NAM File?' });
  await dragFromDrawer(page, folder, bin);
  await expect(dialog.getByText('Stage Clean')).toBeVisible();
  const remove = dialog.getByRole('button', { name: 'Delete File' });
  await expect(remove).toBeDisabled();
  await dialog.getByRole('button', { name: 'Next: Capture File' }).tap();
  await expect(dialog.getByText('pedals/drive2.nam', { exact: true })).toBeVisible();
  await expect(remove).toBeEnabled();
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toHaveCSS('color', 'rgb(18, 18, 18)');
  await dialog.getByRole('button', { name: 'Cancel' }).tap();
  expect(deletes).toEqual([]);
  await dragFromDrawer(page, folder, bin);
  await dialog.getByRole('button', { name: 'Next: Capture File' }).tap();
  await remove.tap();
  await expect(dialog).toHaveCount(0);
  expect(deletes).toEqual([{ category: 'data', paths: ['NAM/pedals/drive2.nam'], confirmReferenced: false }]);
});

test('dropping a NAM amp below the loaded amp activates dual mode', async ({ page }) => {
  await page.goto('/tests/browser/harness.html?virtual-loop-drawer=1&focus-chain=1');
  const lower = page.getByRole('button', { name: 'Add Second NAM Amp' });
  await lower.tap();
  await dragFromDrawer(page, page.getByRole('button', { name: 'Choose Preview NAM amp' }), lower);
  await expect(page.locator('[data-nam-amp-panel]')).toHaveCount(2);
  await page.getByRole('button', { name: 'Back', exact: true }).tap();
  await expect(page.locator('[data-nam-preview-slot]')).toHaveCount(2);
});

test('an IR drawer drop checks preset usage while a board drop only removes the cab stage', async ({ page }) => {
  let checks = 0;
  await page.route('**/api/tone-library/ir/list', route => {
    checks++;
    return route.fulfill({ json: { ok: true, usb: { mode: 'local', localMounted: true },
      entries: [{ category: 'data', path: 'IR/cab.wav', presetUsages: [{ name: 'Room Sound' }] }] } });
  });
  await page.goto('/tests/browser/harness.html?virtual-loop-drawer=1&focus-chain=1');
  const bin = page.locator('[data-virtual-removal-bin]');
  await dragFromDrawer(page, page.getByRole('button', { name: 'Edit Cab for Virtual Loop 1' }), bin, 'Remove Cab');
  const open = page.getByRole('button', { name: 'Open IR drawer for Virtual Loop 1' });
  await expect(open).toBeVisible();
  expect(checks).toBe(0);
  await open.tap();
  await page.getByRole('button', { name: 'IR', exact: true }).tap();
  await dragFromDrawer(page, page.getByRole('button', { name: 'Choose Preview cabinets' }), bin);
  const guard = page.getByRole('alertdialog', { name: 'Delete IR File?' });
  await expect(guard.getByText('Room Sound')).toBeVisible();
  await expect(guard.getByRole('button', { name: 'Delete File' })).toBeDisabled();
  await expect(guard.getByRole('button', { name: 'Cancel' })).toHaveCSS('color', 'rgb(18, 18, 18)');
  await guard.getByRole('button', { name: 'Cancel' }).tap();
  expect(checks).toBe(1);
});
