import { test, expect } from '@playwright/test';

test.use({ viewport: { width: 1560, height: 720 } });

for (const [id, name, controls] of [
  ['studio_compressor', 'Studio Compressor', 7],
  ['fet_compressor', 'FET 76', 7],
  ['opto_compressor', 'Opto Leveler', 6],
] as const) {
  test(`${name} exposes every control on the 1560×720 touchscreen`, async ({ page }, info) => {
    await page.goto(`/tests/browser/harness.html?virtual-loop-drawer&artwork-pedal=${id}`);
    await page.getByRole('button', { name: `Expand ${name}; drag to reorder or remove` }).click();
    const artwork = page.locator(`[data-virtual-pedal-artwork="${id}"]`);
    await expect(artwork).toHaveAttribute('data-virtual-pedal-renderer', 'compressor');
    await expect(page.getByRole('slider')).toHaveCount(controls);
    await expect(page.getByRole('navigation', { name: 'Control pages' })).toHaveCount(0);
    const boxes = [];
    for (const slider of await page.getByRole('slider').all()) {
      await expect(slider).toBeVisible();
      const box = (await slider.boundingBox())!;
      expect(box.width).toBeGreaterThanOrEqual(32);
      expect(box.height).toBeGreaterThanOrEqual(32);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.x+box.width).toBeLessThanOrEqual(1560);
      expect(box.y+box.height).toBeLessThanOrEqual(720);
      boxes.push(box);
    }
    for (let i=0; i<boxes.length; ++i) for (let j=0; j<i; ++j) {
      const a=boxes[i], b=boxes[j];
      expect(a.x >= b.x+b.width || b.x >= a.x+a.width || a.y >= b.y+b.height || b.y >= a.y+a.height).toBe(true);
    }
    await expect(page.getByLabel('Measured Input and Output')).toBeVisible();
    const mix = page.getByRole('slider', { name: 'Mix', exact: true });
    await mix.tap();
    await mix.press('Home');
    await expect(mix).toHaveAttribute('aria-valuenow', '0');
    await expect(artwork.locator('[data-pedal-control-layer="mix"]')).toHaveAttribute('transform', /rotate\(-135 /);
    if (id === 'fet_compressor') {
      await page.getByRole('slider', { name: 'Ratio', exact: true }).press('End');
      await expect(page.locator('[data-focus-value-readout]')).toContainText('20:1');
    }
    await page.screenshot({ path: info.outputPath(`${id}.png`) });
  });
}

for (const [id, name] of [['comp1', 'Compressor'], ['comp2', 'Expander']]) {
  test(`${name} opens the graph and all five controls`, async ({ page }) => {
    await page.goto(`/tests/browser/harness.html?virtual-loop-drawer&artwork-pedal=${id}`);
    await page.getByRole('button', { name: `Expand ${name}; drag to reorder or remove` }).tap();
    await expect(page.getByLabel('Measured Input and Output')).toBeVisible();
    await expect(page.getByRole('slider')).toHaveCount(5);
    await page.getByRole('slider', { name: 'Threshold', exact: true }).tap();
  });
}
