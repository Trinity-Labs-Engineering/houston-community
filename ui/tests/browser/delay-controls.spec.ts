import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 1560, height: 720 } });

for (const [id, name] of [['delay1', 'Delay'], ['delay2', 'Digital Delay'], ['delay3', 'Duck Delay'],
  ['delay4', 'Echo'], ['delay5', 'Reverse Delay']]) {
  test(`${name} offers a logarithmic millisecond knob and preserves native BPM`, async ({ page }, info) => {
    await page.goto(`/tests/browser/harness.html?virtual-loop-drawer&artwork-pedal=${id}`);
    await page.getByRole('button', { name: `Expand ${name}; drag to reorder or remove` }).click();
    const time = page.getByRole('slider', { name: 'Time (ms)', exact: true });
    await expect(time).toHaveAttribute('aria-valuenow', '500');
    await expect(page.locator('[data-delay-time-label]')).toHaveCount(0);
    await time.press('End');
    await expect(time).toHaveAttribute('aria-valuetext', '2500 ms');
    await expect.poll(() => page.evaluate(() => (window as any).__focusHarness.commits.at(-1).value)).toBe(24);
    await time.press('Home');
    await expect(time).toHaveAttribute('aria-valuetext', '10 ms');
    await expect.poll(() => page.evaluate(() => (window as any).__focusHarness.commits.at(-1).value)).toBe(6000);
    const box = (await time.boundingBox())!;
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y - 104, { steps: 10 });
    await page.mouse.up();
    await expect.poll(async () => Number(await time.getAttribute('aria-valuenow'))).toBeCloseTo(158, 1);
    await expect(page.locator('[data-focus-value-readout]')).toContainText('158 ms');
    await expect.poll(() => page.evaluate(() => 60000 / (window as any).__focusHarness.commits.at(-1).value)).toBeCloseTo(158, 1);
    await page.screenshot({ path: info.outputPath(`${id}-time.png`) });
  });
}

test('delay BPM entry, tap tempo and short clock subdivisions are available in the expression panel', async ({ page }, info) => {
  await page.goto('/tests/browser/harness.html?virtual-loop-drawer&artwork-pedal=delay2');
  await page.getByRole('button', { name: 'Expand Digital Delay; drag to reorder or remove' }).click();
  const time = page.getByRole('slider', { name: 'Time (ms)', exact: true });
  await time.tap();
  await page.getByRole('button', { name: 'Toggle expression assignment' }).tap();
  await expect(page.getByText('Tempo (BPM)', { exact: true })).toBeVisible();
  const input = page.getByRole('textbox', { name: 'Manual tempo BPM' });
  await input.fill('750');
  await page.getByRole('button', { name: 'Apply', exact: true }).tap();
  await expect(time).toHaveAttribute('aria-valuetext', '80 ms');
  await input.fill('120');
  await page.getByRole('button', { name: 'Apply', exact: true }).tap();
  for (let i = 0; i < 3; ++i) await page.getByRole('button', { name: 'Next subdivision' }).tap();
  await expect(time).toHaveAttribute('aria-valuetext', '125 ms');
  await expect(page.getByRole('button', { name: 'Tap Tempo', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Clock', exact: true }).tap();
  for (let i = 0; i < 3; ++i) await page.getByRole('button', { name: 'Next subdivision' }).tap();
  await expect(page.getByText('16th note', { exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as any).__focusHarness.stack[0].metadata.expression_assignments.bpm))
    .toEqual({ source: 'clock', subdivision: 4 });
  await page.screenshot({ path: info.outputPath('delay-clock.png') });
});
