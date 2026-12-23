import { expect, test } from '@playwright/test';

for (const viewport of [{ width: 1920, height: 1080 }, { width: 1280, height: 600 }, { width: 800, height: 480 }]) {
  test(`parallel bus controls at ${viewport.width}x${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto('/tests/browser/preset-bus-harness.html');
    const board = page.locator('[data-preset-physical-signal-board]');
    const pathA = page.locator('[data-preset-drop-bus="A"][data-preset-drop-index="0"]');
    const add = page.getByRole('button', { name: 'Add Parallel Bus B' });
    await expect(add).toBeVisible({ timeout: 20000 });
    const boardBox = (await board.boundingBox())!;
    const pathBox = (await pathA.boundingBox())!;
    expect(Math.abs(pathBox.y + pathBox.height / 2 - boardBox.y - boardBox.height / 2)).toBeLessThan(1);
    const addBox = (await add.boundingBox())!;
    expect(addBox.y).toBeGreaterThan(pathBox.y + pathBox.height);
    await expect(page.locator('[data-footswitch-nav-id="preset-fixed-l6"]')).toBeVisible();
    await expect(page.locator('[data-footswitch-nav-id="preset-fixed-l7"]')).toBeVisible();
    await expect(page.locator('[data-footswitch-nav-id="preset-output-swap"]')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Left Output Source MIX. Select Next Source' })).toBeAttached();
    await expect(page.getByRole('button', { name: 'Right Output Source MIX. Select Next Source' })).toBeAttached();
    await add.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `/tmp/preset-single-${viewport.width}.png` });
    await page.getByRole('button', { name: 'Left Output Source MIX. Select Next Source' }).click();
    await expect(page.getByRole('alertdialog')).toBeVisible();
    await page.screenshot({ path: `/tmp/preset-explanation-${viewport.width}.png` });
    await page.getByRole('button', { name: 'Got It' }).click();
    await add.click();
    await expect(page.getByRole('button', { name: 'Add Pedal to B1' })).toBeVisible();
    await expect(add).toHaveCount(0);
    const remove = page.getByRole('button', { name: 'Remove Parallel Bus B' });
    await page.getByRole('button', { name: 'Dry', exact: true }).click();
    await expect(page.locator('[data-preset-drop-bus="B"]')).toHaveCount(0);
    const selectorBox = (await page.getByRole('group', { name: 'Bus B mode' }).boundingBox())!;
    const dryRail = page.locator('[data-signal-wire-bus="B"][data-signal-wire-kind="rail"]').last();
    const railBox = (await dryRail.boundingBox())!;
    expect(selectorBox.y + selectorBox.height).toBeLessThan(railBox.y);
    await page.screenshot({ path: `/tmp/preset-dry-${viewport.width}.png` });
    await page.getByRole('button', { name: 'Effects', exact: true }).click();
    await expect(page.locator('[data-preset-drop-bus="B"]')).toHaveCount(3);
    await remove.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `/tmp/preset-parallel-${viewport.width}.png` });
    await remove.click();
    await expect(page.getByRole('button', { name: 'Add Pedal to B1' })).toHaveCount(0);
    await expect(add).toBeVisible();
  });
}
