import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 1560, height: 720 } });

test('enters tempo with the touchscreen numpad and compact subdivision picker', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('/tests/browser/harness.html?virtual-loop-drawer=1&tempo=1');
  await page.getByRole('button', { name: /Expand Digital Delay; drag to reorder or remove/ }).click();
  await page.getByRole('button', { name: 'Toggle expression assignment' }).tap();
  const input = page.getByRole('textbox', { name: 'Manual tempo BPM' });
  await input.fill('');
  await input.tap();
  await expect(page.getByRole('button', { name: '9', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '9', exact: true }).tap();
  await page.getByRole('button', { name: '0', exact: true }).tap();
  await expect(input).toHaveValue('90');
  const keyboardTop = await page.locator('.osk-root').evaluate((node) => node.getBoundingClientRect().top);
  const inputBottom = await input.evaluate((node) => node.getBoundingClientRect().bottom);
  expect(inputBottom).toBeLessThanOrEqual(keyboardTop);
  await page.getByRole('button', { name: 'HIDE', exact: true }).tap();
  await page.getByRole('button', { name: 'Next subdivision' }).tap();
  await page.getByRole('button', { name: 'Apply', exact: true }).tap();
  await expect.poll(async () => Number(await page.getByRole('slider', { name: 'Tempo', exact: true }).getAttribute('aria-valuenow'))).toBeCloseTo(60000 / 180);
  await expect(page.getByRole('slider', { name: 'Tempo', exact: true })).toHaveAttribute('aria-valuetext', '333 ms');
  await page.getByRole('button', { name: 'Clock', exact: true }).tap();
  await page.getByRole('button', { name: 'Next subdivision' }).tap();
  await expect(page.getByText('8th note', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Previous subdivision' }).tap();
  await expect(page.getByText('Quarter note', { exact: true })).toBeVisible();
});

test('Snapshot arrows keep their destination labels and position with the keyboard open', async ({ page }) => {
  await page.goto('/tests/browser/harness.html?virtual-loop-drawer=1&focus-keyboard=1&snapshot-nav=1');
  const previous = page.getByRole('button', { name: 'Previous Snapshot, Clean' });
  const next = page.getByRole('button', { name: 'Next Snapshot, Snapshot 2' });
  await expect(previous).toHaveText('Clean');
  await expect(next).toHaveText('Snapshot 2');
  const before = await Promise.all([previous.boundingBox(), next.boundingBox()]);
  await page.getByRole('textbox', { name: 'Snapshot name' }).focus();
  await expect.poll(() => page.evaluate(() => parseFloat(document.documentElement.style.getPropertyValue('--osk-safe-area')))).toBeGreaterThan(0);
  expect(await Promise.all([previous.boundingBox(), next.boundingBox()])).toEqual(before);
});
