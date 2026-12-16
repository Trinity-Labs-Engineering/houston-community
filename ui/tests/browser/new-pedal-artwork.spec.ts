import { test, expect } from '@playwright/test';

test.use({ viewport: { width: 1560, height: 720 } });

for (const [id, name, slug, controls, layers] of [
  ['boost3', 'EHX Hogsfoot', 'ehx-hogsfoot', 2, 2],
  ['spring_reverb', 'Spring Reverb', 'spring-reverb', 4, 5],
  ['plate_reverb', 'Dattorro Plate', 'dattorro-plate', 4, 5],
  ['hall_reverb', 'Zita Hall', 'zita-hall', 5, 5],
  ['ambient_reverb', 'JP Ambient', 'jp-ambient', 6, 6],
  ['phase90', 'Phase 90', 'phase-90', 2, 2],
  ['klon_centaur', 'Klon Centaur', 'klon-centaur', 3, 3],
] as const) {
  test(`${name} loads its saved settings on the board and in Focus Mode`, async ({ page }) => {
    await page.goto(`/tests/browser/harness.html?virtual-loop-drawer&artwork-pedal=${id}`);
    const artwork = page.locator(`[data-virtual-pedal-artwork="${slug}"]`);
    await expect(artwork).toHaveAttribute('data-virtual-pedal-renderer', 'layers');
    await expect(artwork.locator('[data-pedal-control-layer]')).toHaveCount(layers);
    await page.getByRole('button', { name: `Expand ${name}; drag to reorder or remove` }).click();
    await expect(artwork).toHaveAttribute('data-virtual-pedal-renderer', 'layers');
    await expect(page.getByRole('slider')).toHaveCount(controls);
    await expect(artwork.locator('[data-pedal-control-layer]')).toHaveCount(layers);
    await expect.poll(() => artwork.locator('img').evaluateAll((images) =>
      images.every((image) => (image as HTMLImageElement).naturalWidth > 0))).toBe(true);

    if (id === 'spring_reverb') {
      const character = page.getByRole('button', { name: /^Character, / });
      await expect(character).toHaveAccessibleName('Character, Balanced');
      await character.tap();
      await expect(character).toHaveAccessibleName('Character, Tight');
      const characterLayer = artwork.locator('[data-pedal-control-layer="character"]');
      const position = () => characterLayer.evaluate((layer: HTMLElement) => layer.style.transform);
      const tightPosition = await position();
      expect(tightPosition).toMatch(/^translateX\(-/);
      await page.getByRole('button', { name: 'Back', exact: true }).tap();
      await expect.poll(position).toBe(tightPosition);
      await page.getByRole('button', { name: `Expand ${name}; drag to reorder or remove` }).tap();
      await expect(character).toHaveAccessibleName('Character, Tight');
      await character.tap();
      await expect(character).toHaveAccessibleName('Character, Wide');
      await expect(artwork.locator('[data-pedal-control-layer="character"]')).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 0, 0)');
      await character.press('Space');
      await expect(character).toHaveAccessibleName('Character, Balanced');
    }

    if (id === 'plate_reverb') {
      const mix = page.getByRole('slider', { name: 'Mix', exact: true });
      const meter = artwork.locator('[data-pedal-control-layer="meter"]');
      const before = await meter.getAttribute('style');
      await mix.press('End');
      await expect(meter).not.toHaveAttribute('style', before!);
      await expect(meter).toHaveAttribute('style', /rotate\(55deg\)/);
    }

    if (id === 'boost3') {
      await page.getByRole('slider', { name: 'Volume', exact: true }).press('End');
      await expect(artwork.locator('[data-pedal-control-layer="volume"]')).toHaveAttribute('style', /rotate\(135deg\)/);
      await page.getByRole('slider', { name: 'Mix', exact: true }).press('Home');
      await expect(artwork.locator('[data-pedal-control-layer="mix"]')).toHaveAttribute('style', /rotate\(-135deg\)/);
    }
  });
}

test('Fuzz Machine Mode advances and wraps with consecutive taps', async ({ page }) => {
  await page.goto('/tests/browser/harness.html?virtual-loop-drawer&artwork-pedal=audition_fuzz_machine');
  await page.getByRole('button', { name: /Expand Fuzz Machine/ }).tap();
  const mode = page.getByRole('button', { name: /^Mode, / });
  await expect(mode).toHaveAccessibleName('Mode, 2');
  const box = (await mode.boundingBox())!;
  expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(48);
  await mode.tap();
  await expect(mode).toHaveAccessibleName('Mode, 1.5');
  await mode.tap();
  await expect(mode).toHaveAccessibleName('Mode, 2');
});

test('Harmonic Percolator Mode and bypass have separate tap targets', async ({ page }) => {
  await page.goto('/tests/browser/harness.html?virtual-loop-drawer&artwork-pedal=audition_percolator_stock');
  await page.getByRole('button', { name: /Expand Harmonic Percolator/ }).tap();
  const mode = page.getByRole('button', { name: /^Mode, / });
  const bypass = page.getByRole('button', { name: /^Bypass Harmonic Percolator/ });
  await mode.tap();
  await expect(mode).toHaveAccessibleName('Mode, Alternate');
  await expect(bypass).toHaveAttribute('aria-pressed', 'true');
  await mode.tap();
  await expect(mode).toHaveAccessibleName('Mode, Stock');
  await bypass.tap();
  await expect(page.getByRole('button', { name: /^Enable Harmonic Percolator/ })).toBeVisible();
});

test('Ruiner shows a centered circular selection ring on each knob', async ({ page }) => {
  await page.goto('/tests/browser/harness.html?virtual-loop-drawer&artwork-pedal=fuzz10');
  await page.getByRole('button', { name: /Expand Ruiner/ }).tap();
  for (const label of ['Mix', 'Level', 'Intensity']) {
    const slider = page.getByRole('slider', { name: label, exact: true });
    await slider.tap();
    const ring = page.locator('[data-control-kind="knob"] > [data-footswitch-selection-overlay="selected"]');
    const selection = (await ring.boundingBox())!;
    const target = (await slider.boundingBox())!;
    expect(Math.abs(selection.width - selection.height)).toBeLessThan(1);
    expect(Math.abs(selection.x + selection.width / 2 - target.x - target.width / 2)).toBeLessThan(1);
    expect(Math.abs(selection.y + selection.height / 2 - target.y - target.height / 2)).toBeLessThan(1);
  }
});
