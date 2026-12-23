import { expect, test } from '@playwright/test';

for (const viewport of [{ width: 800, height: 480 }, { width: 1920, height: 1080 }]) {
for (const light of [false, true]) {
  test(`Home fits ${viewport.width}×${viewport.height}, traps focus and stays dark over the ${light ? 'light' : 'dark'} theme`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport);
    await page.goto(`/tests/browser/home-popup.html${light ? '?light=1' : ''}`);
    await page.getByRole('button', { name: 'Physical power press' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveCSS('color-scheme', 'dark');
    await expect(dialog).toHaveCSS('color', 'rgb(236, 236, 236)');
    const box = (await dialog.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(12);
    expect(box.y + box.height).toBeLessThanOrEqual(viewport.height - 12);
    expect(await dialog.evaluate(element => element.scrollHeight <= element.clientHeight)).toBe(true);
    for (const button of await dialog.getByRole('button').all()) {
      const rect = (await button.boundingBox())!;
      expect(rect.height).toBeGreaterThanOrEqual(44);
      expect(rect.y + rect.height).toBeLessThanOrEqual(viewport.height);
    }
    for (const name of ['Return to Launchpad', 'Restart', 'Shut Down']) {
      const button = dialog.getByRole('button', { name, exact: true });
      expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(64);
    }
    const brightness = dialog.getByRole('slider', { name: 'Screen Brightness' });
    await expect(brightness).toHaveValue('65');
    expect((await brightness.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press('Tab');
      expect(await dialog.evaluate(element => element.contains(document.activeElement))).toBe(true);
    }
    await page.screenshot({ path: testInfo.outputPath(`home-${light ? 'light' : 'dark'}.png`) });
    await page.keyboard.press('Escape');
    await expect(dialog).not.toBeVisible();
    await expect(page.getByRole('button', { name: 'Physical power press' })).toBeFocused();
    await expect(page.getByRole('status')).toHaveText('Current screen');
  });
}

}

test('song navigation works and shutdown requires confirmation', async ({ page }) => {
  await page.goto('/tests/browser/home-popup.html');
  await page.getByRole('button', { name: 'Physical power press' }).click();
  await page.getByRole('button', { name: /^Open a song/ }).tap();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  await expect(page.getByRole('status')).toHaveText('song');
  await page.getByRole('button', { name: 'Physical power press' }).click();
  await page.getByRole('button', { name: 'Shut Down', exact: true }).tap();
  expect(await page.evaluate(() => (window as any).__powerActions ?? [])).toEqual([]);
  await page.getByRole('button', { name: 'Go Back' }).tap();
  await expect(page.getByRole('heading', { name: 'Home', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Shut Down', exact: true }).tap();
  await page.getByRole('button', { name: 'Shut Down', exact: true }).tap();
  await expect(page.getByText('Shutting down Artemis safely…')).toBeVisible();
  expect(await page.evaluate(() => (window as any).__powerActions)).toEqual(['shutdown']);
});

test('screen brightness can be adjusted without leaving Home', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 480 });
  await page.goto('/tests/browser/home-popup.html');
  await page.getByRole('button', { name: 'Physical power press' }).click();
  const slider = page.getByRole('slider', { name: 'Screen Brightness' });
  await expect(slider).toHaveValue('65');
  await slider.focus();
  await page.keyboard.press('ArrowRight');
  await expect(slider).toHaveValue('66');
  await expect.poll(() => page.evaluate(() => (window as any).__brightness)).toBe(66);
  const box = (await slider.boundingBox())!;
  await page.touchscreen.tap(box.x + box.width * 0.25, box.y + box.height / 2);
  await expect.poll(() => page.evaluate(() => (window as any).__brightness)).toBeLessThan(50);
  await expect(page.getByRole('dialog')).toBeVisible();
  expect(await page.evaluate(() => (window as any).__powerActions ?? [])).toEqual([]);
});


test('confirmations match their shortcut colours and retain their actions', async ({ page }) => {
  await page.setViewportSize({ width: 1560, height: 720 });
  await page.goto('/tests/browser/home-popup.html?confirm=1');
  await page.getByRole('button', { name: 'Physical power press' }).click();
  const dialog = page.getByRole('dialog');
  for (const [shortcut, title, action] of [
    ['Launchpad', 'Return to Launchpad?', 'Return to Launchpad'],
    ['Restart', 'Restart Artemis?', 'Restart'],
    ['Shut Down', 'Shut Down Artemis?', 'Shut Down'],
    ['Open a Song', 'Leave This Screen?', 'Continue Without Saving'],
  ]) {
    const tile = dialog.getByRole('button', { name: shortcut, exact: true });
    const colour = await tile.evaluate(element => getComputedStyle(element).backgroundColor);
    await tile.tap();
    await expect(dialog.getByRole('heading', { name: title, exact: true })).toBeVisible();
    const confirm = dialog.getByRole('button', { name: action, exact: true });
    await expect(confirm).toHaveCSS('background-color', colour);
    await expect(dialog.locator('.power-confirmation-heading > svg')).toHaveCSS('color', colour);
    const box = (await dialog.boundingBox())!;
    const icon = (await dialog.locator('.power-confirmation-heading > svg').boundingBox())!;
    expect(Math.abs((icon.x - box.x) - (icon.y - box.y))).toBeLessThan(1);
    expect(icon.width).toBeGreaterThan(43.2);
    const heading = (await dialog.getByRole('heading', { name: title, exact: true }).boundingBox())!;
    const buttons = (await dialog.locator('.power-confirmation-actions').boundingBox())!;
    expect(Math.abs((heading.x + heading.width / 2) - (buttons.x + buttons.width / 2))).toBeLessThan(1);
    expect(icon.x + icon.width).toBeLessThanOrEqual(heading.x);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(720);
    await dialog.getByRole('button', { name: 'Go Back' }).tap();
  }
  await dialog.getByRole('button', { name: 'Open a Song', exact: true }).tap();
  await dialog.getByRole('button', { name: 'Continue Without Saving' }).tap();
  await expect(page.getByRole('status')).toHaveText('song');
  await page.getByRole('button', { name: 'Physical power press' }).click();
  await dialog.getByRole('button', { name: 'Launchpad', exact: true }).tap();
  await dialog.getByRole('button', { name: 'Return to Launchpad', exact: true }).tap();
  await expect(dialog.getByRole('status')).toHaveText('Returning to Launchpad…');
  expect(await page.evaluate(() => (window as any).__powerActions)).toEqual(['close']);
});
