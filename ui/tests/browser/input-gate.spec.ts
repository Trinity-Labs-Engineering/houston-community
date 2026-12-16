import { test, expect } from '@playwright/test';

test.use({ viewport: {width: 1560, height: 720} });

for (const dual of [false, true]) {
  test(`input gate controls are hidden in ${dual ? 'Virtual Load' : 'the pedal row'}, with five movable slots`, async ({ page }) => {
    await page.goto('/tests/browser/harness.html?virtual-loop-drawer=1&focus-chain=1' + (dual ? '&snapshot-nav=1' : ''));
    if (dual) {
      await expect(page.getByRole('slider', {name: 'VL-1 Input Gate Threshold'})).toHaveCount(0);
      await page.getByRole('button', {name: 'Show VL-1 virtual load'}).tap();
    }
    const surface = dual ? page.getByRole('dialog') : page.locator('[data-virtual-effects-loop]');
    await expect(surface).toBeVisible();
    await expect(surface.getByRole('button', {name: /Input Gate/})).toHaveCount(0);
    await expect(surface.getByRole('slider', {name: /Input Gate/})).toHaveCount(0);
    await expect(page.locator('[data-footswitch-nav-id^="vl-slot-loop1-"]')).toHaveCount(5);
  });
}
