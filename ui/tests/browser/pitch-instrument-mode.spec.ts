import { expect, test } from '@playwright/test';

for (const viewport of [{ width: 800, height: 480 }, { width: 1560, height: 720 }]) {
  for (const [id, name] of [['mod1', 'Pitch Shift'], ['mod2', 'Dual Pitch'], ['harmoniser', 'Harmoniser'], ['dual_harmoniser', 'Dual Harmoniser'], ['virtual_capo', 'Virtual Capo']]) {
    test(`${name} instrument toggle at ${viewport.width}px`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.goto(`/tests/browser/harness.html?virtual-loop-drawer&artwork-pedal=${id}`);
      await page.getByRole('button', { name: `Expand ${name}; drag to reorder or remove` }).tap();
      const control = page.getByRole('switch', { name: 'Bass mode' });
      await expect(control).toHaveText('Guitar');
      const bounds = (await control.boundingBox())!;
      expect(bounds.x).toBeGreaterThanOrEqual(0);
      expect(bounds.y + bounds.height).toBeLessThanOrEqual(viewport.height);
      await control.tap();
      await expect(control).toHaveText('Bass');
      await expect(control).toHaveAttribute('aria-checked', 'true');
      expect(await page.evaluate(() => (window as any).__focusHarness.stack[0].parameters.bass_mode)).toBe(1);
      if (name === 'Pitch Shift') await page.screenshot({ path: `/tmp/houston-pitch-mode-${viewport.width}.png` });
      if (name === 'Virtual Capo') await page.screenshot({ path: `/tmp/houston-virtual-capo-${viewport.width}.png` });
      await control.tap();
      await expect(control).toHaveText('Guitar');
      expect(await page.evaluate(() => (window as any).__focusHarness.stack[0].parameters.bass_mode)).toBe(0);
      if (name === 'Virtual Capo') {
        const transpose = page.getByRole('slider', { name: 'Transpose', exact: true });
        await expect(page.getByRole('slider')).toHaveCount(1);
        await transpose.press('Home');
        await expect(transpose).toHaveAttribute('aria-valuenow', '-12');
        await transpose.press('ArrowUp');
        await expect(transpose).toHaveAttribute('aria-valuenow', '-11');
        expect(await page.evaluate(() => (window as any).__focusHarness.stack[0].parameters.semitone)).toBe(-11);
        await transpose.press('End');
        await expect(transpose).toHaveAttribute('aria-valuenow', '12');
        await expect(page.locator('[data-pedal-control-layer="semitone"]')).toHaveAttribute('transform', 'rotate(135 84 96)');
        await expect(page.locator('[data-focus-value-readout]')).toHaveText('Transpose · +12 st');
      }
    });
  }
}
