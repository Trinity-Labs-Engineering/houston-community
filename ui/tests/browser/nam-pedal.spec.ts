import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 1560, height: 720 } });

test('hides the NAM category when the Legacy pedal slot is used', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/tests/browser/harness.html?virtual-loop-drawer=1&nam-pedal=1', { waitUntil: 'domcontentloaded' });
  const openDrawer = page.getByRole('button', { name: 'Open pedal drawer', exact: true });
  const categories = page.locator('[data-virtual-loop-category-selector]');
  await openDrawer.tap();
  await categories.getByRole('button', { name: 'NAM', exact: true }).tap();
  await page.getByRole('button', { name: 'Add or drag Preview drive pack', exact: true }).tap();
  await expect(page.getByTestId('virtual-loop-drawer-stack-count')).toHaveText('1');
  await page.getByRole('button', { name: 'Back', exact: true }).tap();
  await openDrawer.tap();
  await expect(categories).toBeVisible();
  await expect(categories.getByRole('button', { name: 'NAM', exact: true })).toHaveCount(0);
  await expect(page.getByText(/NAM pedal limit reached/)).toHaveCount(0);
});

test('selects a NAM pedal folder and switches variants in the bottom bar', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/tests/browser/harness.html?virtual-loop-drawer=1&nam-pedal=1', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Open pedal drawer', exact: true }).tap();
  const folder = page.getByRole('button', { name: 'Add or drag Preview drive pack', exact: true });
  await expect(folder.getByAltText('TONE3000')).toBeVisible();
  await folder.tap();
  await expect(page.getByLabel('Loaded NAM file: Drive variant 1', { exact: true })).toBeVisible();
  const pedal = page.locator('[data-expanded-virtual-pedal]');
  const companion = pedal.getByRole('region', { name: 'Tone Stack' });
  const middle = companion.getByRole('slider', { name: 'Middle' });
  await middle.press('ArrowUp');
  await expect(middle).toHaveAttribute('aria-valuetext', '0.1 dB');
  for (const size of [{ width: 800, height: 480 }, { width: 1560, height: 720 }]) {
    await page.setViewportSize(size);
    const stage = (await pedal.locator('.pedal-focus-viewport').boundingBox())!;
    const main = (await pedal.locator('[data-pedal-focus-artwork]').boundingBox())!;
    const tone = (await companion.boundingBox())!;
    const photo = (await companion.locator('.capture-tone-photo').boundingBox())!;
    expect(main.x + main.width).toBeLessThan(tone.x);
    expect(main.y).toBeCloseTo(tone.y, 0);
    expect(tone.x + tone.width - (stage.x + stage.width / 2)).toBeCloseTo(stage.x + stage.width / 2 - main.x, 0);
    expect(photo.height).toBeCloseTo(photo.width, 0);
    expect(photo.y + photo.height).toBeLessThan((await middle.boundingBox())!.y);
    expect(tone.y + tone.height).toBeLessThanOrEqual(stage.y + stage.height);
  }
  const instance = await pedal.getAttribute('data-expanded-virtual-pedal');
  const input = page.getByRole('slider', { name: 'Input', exact: true });
  await input.press('ArrowUp');
  const value = await input.getAttribute('aria-valuenow');
  const next = page.getByRole('button', { name: 'Next NAM Pedal Variant' });
  const previous = page.getByRole('button', { name: 'Previous NAM Pedal Variant' });
  await expect(previous).toBeDisabled();
  await next.tap();
  await expect(page.locator('[data-pedal-focus-variants]')).toContainText('Variant 2 / 2');
  await expect(page.getByLabel('Loaded NAM file: Drive variant 2', { exact: true })).toBeVisible();
  await expect(next).toBeDisabled();
  await expect(input).toHaveAttribute('aria-valuenow', value!);
  await expect(pedal).toHaveAttribute('data-expanded-virtual-pedal', instance!);
  await expect(page.getByRole('region', { name: 'Expression Assignment' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Toggle expression assignment' }).tap();
  await expect(page.getByRole('region', { name: 'Expression Assignment' })).toBeVisible();
  expect((await page.locator('[data-pedal-focus-variants]').boundingBox())!.height).toBe(96);
  for (const button of [next, previous]) {
    const box = (await button.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(1560);
    expect(box.y + box.height).toBeLessThanOrEqual(720);
  }
  const hint = (await page.getByText(/Double-tap a knob to reset it/).boundingBox())!;
  expect(hint.y + hint.height).toBeLessThanOrEqual(720);
  await page.screenshot({ path: '/tmp/nam-pedal-focus.png' });
  await previous.tap();
  await expect(page.locator('[data-pedal-focus-variants]')).toContainText('Variant 1 / 2');
  await page.getByRole('button', { name: 'Choose NAM file' }).tap();
  const picker = page.getByRole('dialog', { name: 'Choose NAM file' });
  await expect(picker.getByRole('button', { name: 'TONE3000' })).toBeVisible();
  await picker.getByRole('button', { name: 'Drive variant 2', exact: true }).tap();
  await expect(picker).toHaveCount(0);
  await expect(page.getByLabel('Loaded NAM file: Drive variant 2', { exact: true })).toBeVisible();
  await expect(page.getByTestId('virtual-loop-drawer-stack-count')).toHaveText('1');
});
