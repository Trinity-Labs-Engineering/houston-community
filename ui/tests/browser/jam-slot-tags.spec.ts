import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 1560, height: 720 } });

test('long tags scroll within the slot footer and short tags stay still', async ({ page }) => {
  await page.goto('/tests/browser/jam-slot-tags.html');
  const slot = page.locator('[data-preset-slot-id="1"]');
  const tag = slot.locator('[data-preset-slot-tag]');
  const label = tag.locator('span');
  await expect(label).toHaveClass(/preset-slot-tag-scroll/);
  await expect(page.locator('[data-preset-slot-id="2"] [data-preset-slot-tag] span')).not.toHaveClass(/preset-slot-tag-scroll/);
  const geometry = await slot.evaluate(element => {
    const title = element.querySelector('[data-preset-slot-name]')!.parentElement!.getBoundingClientRect();
    const tag = element.querySelector('[data-preset-slot-tag]')!.getBoundingClientRect();
    const number = element.querySelector('[data-preset-slot-number]')!.getBoundingClientRect();
    return { titleBottom: title.bottom, tagTop: tag.top, tagBottom: tag.bottom, numberTop: number.top, numberBottom: number.bottom };
  });
  expect(geometry.titleBottom).toBeLessThanOrEqual(geometry.numberTop + 1);
  expect(geometry.tagTop).toBeGreaterThanOrEqual(geometry.numberTop - 1);
  expect(geometry.tagBottom).toBeLessThanOrEqual(geometry.numberBottom + 1);
  const animation = await label.evaluate(element => element.getAnimations()[0]?.effect?.getTiming());
  expect(animation?.iterations).toBe(Infinity);
  expect(animation?.direction).toBe('alternate');
  await slot.locator('button').first().tap();
  await expect(page.locator('body')).toHaveAttribute('data-selected', '1');
});
