import { expect, test } from '@playwright/test';

test('keyboard touch feedback remains visible in Houston touch-optimised mode', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/tests/browser/harness.html?pedal-dialog=1');
  await page.evaluate(() => document.documentElement.classList.add('touch-optimised'));
  const input = page.getByLabel('Pedal Name');
  await input.click();
  const key = page.locator('.osk-key').filter({ hasText: /^q$/i });

  // Freeze the real CSS animation at its first frame, so colour assertions
  // don't depend on the speed of the test machine.
  await key.evaluate((element) => {
    element.addEventListener('animationstart', () => {
      for (const animation of element.getAnimations()) {
        animation.pause();
        animation.currentTime = 0;
      }
    });
  });
  await key.tap();
  await expect(input).toHaveValue('Q');
  await expect(key).toHaveCSS('animation-duration', '0.32s');
  await expect(key).toHaveCSS('background-color', 'rgb(222, 222, 222)');
  await expect(key).toHaveCSS('color', 'rgb(23, 23, 23)');
  await expect(key).toHaveCSS('filter', 'none');
  await expect(key).toHaveCSS('box-shadow', 'none');
  await expect(key).toHaveCSS('transform', 'none');

  await key.evaluate((element) => element.getAnimations().forEach((animation) => animation.finish()));
  await expect(key).not.toHaveClass(/osk-key--flash-/);
  await expect(key).toHaveCSS('background-color', 'rgba(255, 255, 255, 0.08)');
});
