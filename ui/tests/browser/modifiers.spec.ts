import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 1560, height: 720 } });

test('modifiers assign across focus pages and the toolkit moves with touch', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/tests/browser/harness.html?virtual-loop-drawer=1&focus-chain=1&mixer-nav=1');
  await page.getByRole('button', { name: /Expand Klon Centaur;/ }).tap();
  const toggle = page.getByRole('button', { name: 'Toggle modifiers assignment' });
  await toggle.tap();
  await page.getByRole('button', { name: 'LFO', exact: true }).tap();
  const menu = page.locator('[data-focus-expression-menu]');
  await page.getByRole('button', { name: 'Triangle waveform' }).tap();
  const handle = page.getByRole('button', { name: 'Move modifiers menu' });
  const before = (await menu.boundingBox())!;
  const grip = (await handle.boundingBox())!;
  const start = { x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 };
  const touch = await page.context().newCDPSession(page);
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [start] });
  for (let i = 1; i <= 8; i++) await touch.send('Input.dispatchTouchEvent', {
    type: 'touchMove', touchPoints: [{ x: start.x + 500 * i / 8, y: start.y }],
  });
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await touch.detach();
  await expect.poll(async () => Math.round((await menu.boundingBox())!.x)).toBe(Math.round(before.x + 500));
  await page.screenshot({ path: '/tmp/houston-modifiers-desktop.png' });
  await toggle.tap();
  await toggle.tap();
  await expect(page.getByRole('button', { name: 'Triangle waveform' })).toHaveAttribute('aria-pressed', 'true');
  const assignment = await page.evaluate(() => Object.values((window as any).__focusHarness.stack.find((pedal: any) => pedal.instanceId === 'focus-klon').metadata.expression_assignments)[0]);
  expect(assignment).toMatchObject({ source: 'modifier', kind: 'lfo', settings: { waveform: 'triangle' } });
  for (const [selector, kind] of [
    ['[data-compressor-focus]', 'Envelope'], ['[data-expanded-virtual-pedal="focus-delay"]', 'Random'],
    ['[data-eq-spectrum-loop]', 'LFO'], ['[data-amp-focus]', 'Pitch tracker'], ['[data-nam-artwork]', 'Random'], ['[data-cab-focus]', 'Envelope'],
  ]) {
    await page.getByRole('button', { name: 'Next effect', exact: true }).tap();
    await expect(page.locator(selector).first()).toBeVisible();
    if (selector === '[data-eq-spectrum-loop]') await page.getByRole('button', { name: 'Add Band', exact: true }).tap();
    await toggle.tap();
    await page.getByRole('button', { name: kind, exact: true }).tap();
    await expect(page.getByRole('button', { name: kind, exact: true })).toHaveAttribute('aria-pressed', 'true');
  }
});

test('modifier controls remain reachable on the pedal display', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 480 });
  await page.goto('/tests/browser/harness.html?virtual-loop-drawer=1&focus-chain=1&mixer-nav=1');
  await page.getByRole('button', { name: /Expand Klon Centaur;/ }).tap();
  const toggle = page.getByRole('button', { name: 'Toggle modifiers assignment' });
  await toggle.tap();
  await page.getByRole('button', { name: 'Envelope', exact: true }).tap();
  const menu = page.locator('[data-focus-expression-menu]');
  const bounds = (await menu.boundingBox())!;
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.y).toBeGreaterThanOrEqual(0);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(800);
  expect(bounds.y + bounds.height).toBeLessThanOrEqual(480);
  await page.getByRole('button', { name: 'Pause', exact: true }).tap();
  await expect(page.getByRole('button', { name: 'Resume', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Remove', exact: true }).tap();
  await expect(page.getByRole('slider', { name: 'Attack', exact: true })).toHaveCount(0);
  await page.screenshot({ path: '/tmp/houston-modifiers-pedal.png' });
});

test('applied modifier output animates every focus surface without changing saved parameters', async ({ page }) => {
  test.setTimeout(120_000);
  page.setDefaultTimeout(10_000);
  await page.goto('/tests/browser/harness.html?virtual-loop-drawer=1&focus-chain=1&focus-meters=1&mixer-nav=1', { timeout: 45_000 });
  await page.evaluate(async () => {
    const fixture = window as any;
    fixture.__modifierOutput = null;
    const api = await fixture.__houstonApiState.apiPromise;
    fixture.__houstonApiState.apiPromise = Promise.resolve(new Proxy(api, {
      get: (target, key) => key === 'getRuntimeModifierStatus'
        ? async () => ({ ok: true, modifiers: { active: true, inputAvailable: true,
          targets: fixture.__modifierOutput ? [fixture.__modifierOutput] : [] } })
        : Reflect.get(target, key),
    }));
  });
  const treble = page.locator('[data-virtual-pedal-artwork="klon-centaur"] [data-pedal-control-layer="treble"]');
  const treblePosition = () => treble.evaluate((layer: HTMLElement) => layer.style.transform);
  const savedTreblePosition = await treblePosition();
  await page.getByRole('button', { name: /Expand Klon Centaur;/ }).tap();
  const toggle = page.getByRole('button', { name: 'Toggle modifiers assignment' });
  const bindings = new Set<string>();
  for (const selector of ['[data-expanded-virtual-pedal="focus-klon"]', '[data-compressor-focus]',
    '[data-expanded-virtual-pedal="focus-delay"]', '[data-eq-spectrum-loop]', '[data-amp-focus]', '[data-nam-focus]', '[data-cab-focus]']) {
    const surface = page.locator(selector).first();
    await expect(surface).toBeVisible();
    if (selector === '[data-eq-spectrum-loop]') await page.getByRole('button', { name: 'Add Band', exact: true }).tap();
    const knob = surface.getByRole('slider').first();
    await knob.tap();
    const base = await knob.getAttribute('aria-valuenow');
    const low = Number(await knob.getAttribute('aria-valuemin'));
    const high = Number(await knob.getAttribute('aria-valuemax'));
    await toggle.tap();
    await page.getByRole('button', { name: 'LFO', exact: true }).tap();
    const allBindings = await page.evaluate(() => (window as any).__focusHarness.stack.flatMap((pedal: any) =>
      Object.entries(pedal.metadata?.expression_assignments ?? {}).filter(([, assignment]: any) => assignment.source === 'modifier')
        .map(([parameter, assignment]) => ({ stackId: 'primary', instanceId: pedal.instanceId, parameter, kind: 'lfo', assignment }))));
    const binding = allBindings.find((entry: any) => !bindings.has(`${entry.instanceId}:${entry.parameter}`));
    expect(binding, selector).toBeTruthy();
    bindings.add(`${binding.instanceId}:${binding.parameter}`);
    const snapshot = () => page.evaluate(() => ({
      parameters: (window as any).__focusHarness.stack.map((pedal: any) => pedal.parameters),
      commits: (window as any).__focusHarness.commits, previews: (window as any).__focusHarness.previews,
    }));
    const saved = await snapshot();
    const setValue = (value: number) => page.evaluate(output => { (window as any).__modifierOutput = output; }, { ...binding, value });
    await setValue(low);
    await expect.poll(async () => Number(await knob.getAttribute('aria-valuenow')), { message: `${selector} low value` }).toBeCloseTo(low, 3);
    const artwork = surface.locator('[data-pedal-control-layer], [data-amp-rotor], [data-nam-knob-indicator], [data-cab-rotor]').first();
    const before = await artwork.count() ? await artwork.evaluate(node => node.getAttribute('style') + node.getAttribute('transform')) : null;
    await toggle.tap();
    await setValue(high);
    await expect.poll(async () => Number(await knob.getAttribute('aria-valuenow')), { message: `${selector} high value with toolkit closed` }).toBeCloseTo(high, 3);
    if (before !== null) await expect.poll(() => artwork.evaluate(node => node.getAttribute('style') + node.getAttribute('transform'))).not.toBe(before);
    expect(await snapshot()).toEqual(saved);
    if (selector.includes('focus-klon') || selector === '[data-amp-focus]') {
      if (selector.includes('focus-klon')) {
        await expect(page.locator('[data-focus-value-readout]')).toHaveCount(0);
      }
      await page.getByRole('button', { name: 'Back', exact: true }).tap();
      const canvasRotor = selector.includes('focus-klon')
        ? page.locator('[data-virtual-pedal-artwork] [data-pedal-control-layer="gain"]').first()
        : page.locator('[data-virtual-amp-stage-slot="head"] [data-amp-rotor="gain"]').first();
      await expect(canvasRotor).toBeVisible();
      await setValue(low);
      await expect.poll(() => canvasRotor.evaluate(node => node.getAttribute('style') + node.getAttribute('transform'))).toContain('-135');
      await setValue(high);
      await expect.poll(() => canvasRotor.evaluate(node => node.getAttribute('style') + node.getAttribute('transform'))).not.toContain('-135');
      if (selector.includes('focus-klon')) {
        await expect.poll(treblePosition).toBe(savedTreblePosition);
      }
      await page.getByRole('button', { name: selector.includes('focus-klon') ? /Expand Klon Centaur;/ : 'Edit Amp for Virtual Loop 1' }).tap();
      await expect.poll(async () => Number(await knob.getAttribute('aria-valuenow'))).toBeCloseTo(high, 3);
    }
    await toggle.tap();
    await page.getByRole('button', { name: 'Pause', exact: true }).tap();
    await expect(knob).toHaveAttribute('aria-valuenow', base!);
    expect(await snapshot()).toEqual(saved);
    await page.getByRole('button', { name: 'Resume', exact: true }).tap();
    await expect.poll(async () => Number(await knob.getAttribute('aria-valuenow'))).toBeCloseTo(high, 3);
    await page.getByRole('button', { name: 'Remove', exact: true }).tap();
    await expect(knob).toHaveAttribute('aria-valuenow', base!);
    expect(await snapshot()).toEqual(saved);
    await toggle.tap();
    if (selector !== '[data-cab-focus]') await page.getByRole('button', { name: 'Next effect', exact: true }).tap();
  }
});
