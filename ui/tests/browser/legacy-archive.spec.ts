import { expect, test } from '@playwright/test';

test('archived DIWK keeps NAM visible and legacy amp artwork and controls usable', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/tests/browser/harness.html?virtual-loop-drawer=1&amp-stack=1&legacy-diwk=1');
  await expect(page.getByRole('button', { name: 'Edit Amp for Virtual Loop 1', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Edit NAM for Virtual Loop 1', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Edit Amp for Virtual Loop 1', exact: true }).tap();
  const artwork = page.locator('[data-legacy-head-focus] svg[data-virtual-amp-family]');
  await expect(artwork).toBeVisible();
  const url = await artwork.locator('image[data-virtual-amp-artwork]').getAttribute('href');
  expect((await page.request.get(url!)).ok()).toBe(true);
  const box = (await artwork.boundingBox())!;
  expect(box.width).toBeGreaterThan(100);
  expect(box.height).toBeGreaterThan(60);
  const gain = page.getByRole('slider', { name: 'Gain', exact: true });
  await expect(gain).toBeVisible();
  const control = (await gain.boundingBox())!;
  expect(control.y + control.height).toBeLessThanOrEqual(480);
  await page.screenshot({ path: '/tmp/legacy-diwk-head.png' });
  await page.getByRole('button', { name: 'Back', exact: true }).tap();
  await page.getByRole('button', { name: 'Edit NAM for Virtual Loop 1', exact: true }).tap();
  await expect(page.locator('[data-focus-mode-page]')).toBeVisible();
  await expect(page.getByText(/Ampeg B15/).first()).toBeVisible();
  await page.screenshot({ path: '/tmp/legacy-diwk-nam.png' });
});
