import { test, expect } from '@playwright/test';

test('harmonic tremolo exposes five working controls on the touchscreen', async ({ page }, info) => {
  await page.goto('/tests/browser/harness.html?virtual-loop-drawer&artwork-pedal=harmonic_tremolo');
  await page.getByRole('button', { name: 'Expand Harmonic Tremolo; drag to reorder or remove' }).click();
  const artwork = page.locator('[data-virtual-pedal-artwork="harmonic_tremolo"]');
  await expect(artwork).toHaveAttribute('data-virtual-pedal-renderer', 'harmonic-tremolo');
  await expect(page.getByRole('slider')).toHaveCount(5);
  await expect(page.getByRole('navigation', { name: 'Control pages' })).toHaveCount(0);
  const boxes = [];
  for (const slider of await page.getByRole('slider').all()) {
    await expect(slider).toBeVisible();
    const box = (await slider.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(32);
    expect(box.height).toBeGreaterThanOrEqual(32);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(800);
    expect(box.y + box.height).toBeLessThanOrEqual(480);
    boxes.push(box);
  }
  for (let i=0; i<boxes.length; ++i) for (let j=0; j<i; ++j) {
    const a=boxes[i], b=boxes[j];
    expect(a.x >= b.x+b.width || b.x >= a.x+a.width || a.y >= b.y+b.height || b.y >= a.y+a.height).toBe(true);
  }
  const mix = page.getByRole('slider', { name: 'Mix', exact: true });
  await mix.press('Home');
  await expect(mix).toHaveAttribute('aria-valuenow', '0');
  await expect(artwork.locator('[data-pedal-control-layer="wet_dry"]')).toHaveAttribute('transform', /rotate\(-135 /);
  await mix.press('End');
  await expect(mix).toHaveAttribute('aria-valuenow', '100');
  await page.screenshot({ path: info.outputPath('harmonic-tremolo.png') });
});

for (const [id, name, label, minimum, middle] of [
  ['phase90', 'Phase 90', 'Rate (Hz)', .1, 1],
  ['mod4', 'Mono Flanger', 'BPM', 3, 32.9],
  ['mod5', 'Mono Flanger Plus', 'BPM', 3, 32.9],
] as const) {
  test(`${name} gives the slow sweep half the knob travel`, async ({ page }, info) => {
    await page.goto(`/tests/browser/harness.html?virtual-loop-drawer&artwork-pedal=${id}`);
    await page.getByRole('button', { name: `Expand ${name}; drag to reorder or remove` }).click();
    const rate = page.getByRole('slider', { name: label, exact: true });
    await rate.press('Home');
    await expect(rate).toHaveAttribute('aria-valuenow', String(minimum));
    const box = (await rate.boundingBox())!;
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    // Drag down/up from a point with enough room in the 480 px viewport.
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y - 104, { steps: 10 });
    await page.mouse.up();
    await expect.poll(async () => Number(await rate.getAttribute('aria-valuenow'))).toBeCloseTo(middle, 3);
    if (id === 'phase90') {
      await expect(page.locator('[data-pedal-control-layer="rate"]')).toHaveAttribute('style', /rotate\(0deg\)/);
    }
    await page.screenshot({ path: info.outputPath(`${id}.png`) });
  });
}

test('chorus reaches the increased wet-voice level', async ({ page }) => {
  await page.goto('/tests/browser/harness.html?virtual-loop-drawer&artwork-pedal=mod3');
  await page.getByRole('button', { name: 'Expand Mono Chorus; drag to reorder or remove' }).click();
  const level = page.getByRole('slider', { name: 'Level', exact: true });
  await level.press('End');
  await expect(level).toHaveAttribute('aria-valuenow', '2');
  await expect(page.getByRole('slider', { name: 'Mix', exact: true })).toHaveAttribute('aria-valuenow', '100');
});
