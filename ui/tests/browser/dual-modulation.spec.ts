// SPDX-License-Identifier: GPL-2.0-or-later
import { test, expect } from '@playwright/test';

test.use({ viewport: { width: 1560, height: 720 } });

for (const supported of [false, true]) test(supported ? 'two capture routes and links' : 'old engine keeps the single picker', async ({ page }, info) => {
  await page.routeWebSocket('**/*', () => {});
  await page.addInitScript(dual => {
    const jobs = ['Optical Pulse', 'Deluxe Phaser', 'Stereo Rotor'].map((name, i) => ({
      name, id: String(i), kind: 'ltvir', bankPath: '/data/LTVIR/' + i + '.vir', downloaded: true,
      status: 'ready', hz: 2, profile: 'detail', noiseDb: -25, guitarDb: -35, unread: false,
      loops: [1], createdAt: i, linkRestriction: i === 2 ? 'Independent Rotor Clocks' : '',
    }));
    const api = new Proxy({ capture: { status: async () => ({ jobs, locked: false, unread: 0,
      dualLoops: dual ? ['loop1'] : [] }) } }, { get(target, key: string) {
      if (key === 'then') return undefined;
      if (key === 'capture') return target.capture;
      if (key.startsWith('subscribe')) return () => () => {};
      return async () => ({ ok: false });
    } });
    Object.assign(window, { __houstonApiState: { apiPromise: Promise.resolve(api) } });
  }, supported);
  await page.goto('/tests/browser/harness.html?virtual-loop-drawer&my-captures&empty-loop&capture-library');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('Open pedal drawer').tap();
  await button('My Captures').tap();
  await expect(page.getByText('Optical Pulse')).toBeVisible();
  if (!supported) { await expect(button('Dual Capture')).toHaveCount(0); return; }
  await button('Dual Capture').tap();
  const choose = async (name: string) => {
    const card = page.getByRole('article').filter({ hasText: name });
    await card.getByRole('button', { name: 'Details' }).tap();
    await button('Add to Chain').tap();
  };
  await choose('Optical Pulse');
  await expect(button('Choose Capture B')).toContainText('Choose Capture');
  await expect(button('Linked Preset')).toBeDisabled();
  await page.screenshot({ path: info.outputPath('one.png') });
  await button('Choose Capture B').tap();
  await choose('Deluxe Phaser');
  await expect(button('Choose Capture A')).toContainText('Optical Pulse');
  await expect(button('Choose Capture B')).toContainText('Deluxe Phaser');
  const knob = (name: string) => page.getByRole('slider', { name, exact: true });
  await page.screenshot({ path: info.outputPath('serial.png') });
  await button('Toggle expression assignment').tap();
  await expect(page.locator('#dual-assignment')).toBeVisible();
  await button('Toggle expression assignment').tap();
  const box = (await knob('A Rate').boundingBox())!;
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  const touch = await page.context().newCDPSession(page);
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y - 54 }] });
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await touch.detach();
  await expect(knob('A Rate')).toHaveAttribute('aria-valuetext', '2.00×');
  await expect(knob('B Rate')).toHaveAttribute('aria-valuetext', '1.00×');
  await button('B Then A').tap();
  await expect(button('B Then A')).toHaveAttribute('aria-pressed','true');
  await button('Parallel').tap();
  await expect(knob('A Mix')).toHaveCount(0);
  await knob('Bias').press('ArrowUp');
  await expect(knob('Bias')).toHaveAttribute('aria-valuetext', '51%');
  await page.screenshot({ path: info.outputPath('routing.png') });
  await button('Link').tap();
  await button('Locked').tap();
  await knob('B Cycles').press('ArrowUp');
  await knob('B Cycles').press('ArrowUp');
  await knob('A Cycles').press('ArrowUp');
  await expect(page.getByText('3:2')).toBeVisible();
  await page.getByRole('switch', { name: 'Manual', exact: true }).tap();
  await knob('Position').press('ArrowUp');
  await expect(knob('Position')).toHaveAttribute('aria-valuetext', '0.1%');
  await page.screenshot({ path: info.outputPath('link.png') });
  await button('Linked Preset').tap();
  await expect(button('Cross-Mod')).toHaveAttribute('aria-pressed','true');
  await page.screenshot({ path: info.outputPath('cross.png') });
  await button('Tempo').tap();
  await button('Tap Tempo').tap();
  await page.waitForTimeout(380);
  await button('Tap Tempo').tap();
  await expect(knob('Tempo')).not.toHaveAttribute('aria-valuenow', '120');
  await page.screenshot({ path: info.outputPath('tempo.png') });
  await button('Independent').tap();
  await button('Routing').tap();
  await button('Choose Capture B').tap();
  await choose('Stereo Rotor');
  await button('Link').tap();
  await expect(button('Locked')).toBeDisabled();
  await expect(page.getByText('Independent Rotor Clocks · Check DSP Load')).toBeVisible();
  await page.getByRole('button', { name: /Back to|Close pedal|Back$/i }).first().tap();
  const art = page.locator('[data-virtual-pedal-artwork="ltvir-dual"]').first();
  await expect(art).toBeVisible();
  await expect(art.locator('[data-pedal-control-layer]')).toHaveCount(5);
  await expect.poll(() => art.locator('img').evaluateAll(images => images.every(image => (image as HTMLImageElement).naturalWidth > 0))).toBe(true);
  await expect(art.locator('[data-pedal-control-layer="rate-a"]')).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 0, 0)');
  await page.waitForTimeout(500); // Let the focus exit transition finish.
  await page.screenshot({ path: info.outputPath('board.png') });
  const stack = await page.evaluate(() => (window as any).__focusHarness.stack);
  expect(stack).toHaveLength(1);
  expect(stack[0].metadata).toMatchObject({ ltvir_id_a:'0', ltvir_id_b:'2' });
  expect(stack[0].parameters).toMatchObject({ bias:.51, route:2, p:3, q:2 });
});
