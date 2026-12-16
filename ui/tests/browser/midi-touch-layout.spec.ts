import { expect, test, type Locator } from '@playwright/test';

test.use({ viewport: { width: 1560, height: 720 } });

async function largeControl(control: Locator) {
  await expect(control).toBeVisible();
  const bounds = (await control.boundingBox())!;
  expect(bounds.width).toBeGreaterThanOrEqual(79.5);
  expect(bounds.height).toBeGreaterThanOrEqual(79.5);
  expect(bounds.y).toBeGreaterThanOrEqual(0);
  expect(bounds.y + bounds.height).toBeLessThanOrEqual(720);
}

async function globalSurface(surface: Locator) {
  await expect(surface).toHaveCSS('background-color', 'rgb(18, 18, 18)');
  await expect(surface).toHaveCSS('border-color', 'rgb(241, 80, 37)');
  await expect(surface).toHaveCSS('color', 'rgb(236, 236, 236)');
  const unreadableText = await surface.evaluate(node => [node, ...node.querySelectorAll('*')]
    .filter(element => [...element.childNodes].some(child => child.nodeType === Node.TEXT_NODE && child.textContent?.trim()))
    .filter(element => getComputedStyle(element).color !== 'rgb(236, 236, 236)')
    .map(element => ({ text: element.textContent?.trim(), color: getComputedStyle(element).color })));
  expect(unreadableText).toEqual([]);
}

test('MIDI map keeps independently scrollable PC and CC lists above large global controls', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/tests/browser/midi-harness.html?receive=1&touch-layout=1');
  const pc = page.getByRole('region', { name: 'Program change mappings list', exact: true });
  const cc = page.getByRole('region', { name: 'Control change mappings list', exact: true });
  await expect(pc).toBeVisible();
  await expect(cc).toBeVisible();
  const inputSettings = page.getByRole('region', { name: 'MIDI input settings' });
  await globalSurface(inputSettings);
  await expect(page.getByRole('heading', { name: 'Program Change (PC)', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Control Change (CC)', exact: true })).toBeVisible();
  await expect(page.getByText(/active (PC|CC) messages/)).toHaveCount(0);
  for (const name of ['Previous MIDI input channel', 'Next MIDI input channel', 'Off', 'Receive', 'Thru']) {
    await largeControl(page.getByRole('button', { name, exact: true }));
  }
  await largeControl(page.getByRole('button', { name: /Open MIDI clock/ }));
  const nextChannel = page.getByRole('button', { name: 'Next MIDI input channel' });
  expect(await nextChannel.evaluate(button =>
    Math.abs(button.getBoundingClientRect().height - button.parentElement!.clientHeight))).toBeLessThan(1);
  await nextChannel.tap();
  await expect(page.getByLabel('MIDI input channel', { exact: true })).toHaveText('2');
  await page.getByRole('button', { name: 'Receive', exact: true }).tap();
  await expect(page.getByRole('button', { name: 'Receive', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'Receive', exact: true })).toHaveCSS('border-color', 'rgb(241, 80, 37)');
  await expect(page.getByRole('button', { name: 'Receive', exact: true })).toHaveCSS('color', 'rgb(236, 236, 236)');
  const range = cc.getByText('0–127', { exact: true });
  await expect(range).toHaveCSS('white-space', 'nowrap');
  const geometry = await page.evaluate(() => {
    const a = document.querySelector('[aria-label="Program change mappings list"]')!;
    const b = document.querySelector('[aria-label="Control change mappings list"]')!;
    return { pc: a.getBoundingClientRect().toJSON(), cc: b.getBoundingClientRect().toJSON(), pcScroll: a.scrollHeight > a.clientHeight, ccScroll: b.scrollHeight > b.clientHeight };
  });
  expect(geometry.pc.right).toBeLessThanOrEqual(geometry.cc.left);
  expect(Math.abs(geometry.pc.top - geometry.cc.top)).toBeLessThan(1);
  expect(geometry.pcScroll && geometry.ccScroll).toBe(true);
  const toolbarBounds = (await inputSettings.boundingBox())!;
  expect(geometry.pc.bottom).toBeLessThanOrEqual(toolbarBounds.y);
  expect(geometry.cc.bottom).toBeLessThanOrEqual(toolbarBounds.y);
  const pcBounds = (await pc.boundingBox())!;
  await page.mouse.move(pcBounds.x + pcBounds.width / 2, pcBounds.y + pcBounds.height / 2);
  await page.mouse.wheel(0, 400);
  await expect.poll(() => pc.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
  expect(await cc.evaluate(node => node.scrollTop)).toBe(0);
  const pcScrollTop = await pc.evaluate(node => node.scrollTop);
  const ccBounds = (await cc.boundingBox())!;
  await page.mouse.move(ccBounds.x + ccBounds.width / 2, ccBounds.y + ccBounds.height / 2);
  await page.mouse.wheel(0, 300);
  await expect.poll(() => cc.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
  expect(await pc.evaluate(node => node.scrollTop)).toBe(pcScrollTop);
  await pc.evaluate(node => { node.scrollTop = 0; });
  await cc.evaluate(node => { node.scrollTop = 0; });
  await page.screenshot({ path: '/tmp/houston-midi-map-touch.png' });
  expect(errors).toEqual([]);
});

test('navbar opens large clock controls and mocked clock start, update and stop preserve BPM', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/tests/browser/midi-harness.html?receive=1&touch-layout=1');
  await page.getByRole('button', { name: /Open MIDI clock/ }).tap();
  const input = page.getByRole('textbox', { name: 'MIDI clock output BPM' });
  await largeControl(input);
  await largeControl(page.getByRole('button', { name: 'Start', exact: true }));
  await largeControl(page.getByRole('button', { name: 'Stop', exact: true }));
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeDisabled();
  await input.fill('90');
  await page.getByRole('button', { name: 'Start', exact: true }).tap();
  await expect(page.getByText('Sending 90 BPM', { exact: true })).toBeVisible();
  await input.fill('132');
  await page.getByRole('button', { name: 'Update', exact: true }).tap();
  await expect(page.getByText('Sending 132 BPM', { exact: true })).toBeVisible();
  await globalSurface(page.getByRole('region', { name: 'Send MIDI clock' }));
  await page.screenshot({ path: '/tmp/houston-midi-clock-touch.png' });
  await page.getByRole('button', { name: 'Stop', exact: true }).tap();
  await expect(page.getByText('Clock output stopped', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => (window as any).__midiHarness.calls)).toEqual([{ method: 'start', bpm: 90 }, { method: 'start', bpm: 132 }, { method: 'stop' }]);
  await page.evaluate(() => { (window as any).__midiHarness.failNext = true; });
  await page.getByRole('button', { name: 'Start', exact: true }).tap();
  await expect(page.getByRole('alert')).toHaveText('Preview MIDI output unavailable. Try again.');
  await page.screenshot({ path: '/tmp/houston-midi-clock-error.png' });
});

test('clock tempo remains visible and editable above the real touchscreen numpad', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/tests/browser/midi-harness.html?clock=1&touch-layout=1&keyboard=1');
  const input = page.getByRole('textbox', { name: 'MIDI clock output BPM' });
  await input.tap();
  const keyboard = page.locator('.osk-root--visible');
  await expect(keyboard).toBeVisible();
  await expect.poll(() => page.evaluate(() => {
    const input = document.querySelector('[aria-label="MIDI clock output BPM"]')!.getBoundingClientRect();
    const keyboard = document.querySelector('.osk-root--visible')!.getBoundingClientRect();
    return input.top >= 96 && input.bottom <= keyboard.top + 1;
  })).toBe(true);
  await input.fill('');
  await keyboard.getByRole('button', { name: '9', exact: true }).tap();
  await keyboard.getByRole('button', { name: '0', exact: true }).tap();
  await expect(input).toHaveValue('90');
  await page.screenshot({ path: '/tmp/houston-midi-clock-keyboard.png' });
  await keyboard.getByRole('button', { name: 'HIDE', exact: true }).tap();
  await page.getByRole('button', { name: 'Start', exact: true }).tap();
  await expect(page.getByText('Sending 90 BPM', { exact: true })).toBeVisible();
});
