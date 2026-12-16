import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

test.use({ viewport: { width: 1560, height: 720 } });

const catalog = JSON.parse(readFileSync(new URL('../../../models/objects/base/lib/pytarix/models/amp_models.json', import.meta.url), 'utf8')) as {
  models: { id: string; name: string; controls: { id: string; label: string }[] }[];
};

test('all supported amp panels fit the device and expose exactly their model controls', async ({ page }) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  for (const model of catalog.models) {
    await page.goto(`/tests/browser/gtx-amp-harness.html?model=${model.id}&meters=1`, { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: model.name, exact: true })).toBeVisible();
    await expect(page.getByRole('slider')).toHaveCount(model.controls.length);
    await expect(page.getByRole('img', { name: model.name, exact: true })).toHaveAttribute('data-amp-background-url', new RegExp(`${model.id}/background\\.svg`));
    await expect(page.locator('[data-amp-rotor]')).toHaveCount(model.controls.length - 1);
    await expect(page.locator('[data-amp-background-url]')).toBeVisible();
    await expect(page.locator('[data-amp-render-mode="svg-layers"]')).toHaveCount(1);
    expect(await page.locator('.amp-artwork-canvas').evaluate(node => getComputedStyle(node).transform)).toBe('none');
    await expect.poll(() => page.locator('[data-virtual-amp-artwork] img').evaluateAll(images =>
      images.every(image => (image as HTMLImageElement).complete && (image as HTMLImageElement).naturalWidth > 0 && (image as HTMLImageElement).src.endsWith('.svg')))).toBe(true);
    const viewport = (await page.locator('[data-amp-control-crop]').boundingBox())!;
    expect(viewport.x, model.id).toBe(0);
    expect(viewport.y, model.id).toBe(96);
    expect(viewport.width, model.id).toBe(1504);
    expect(await page.locator('[data-amp-control-crop]').evaluate(node => [node.scrollLeft, node.scrollTop]), model.id).toEqual([0, 0]);
    const meter = page.getByRole('meter', { name: 'Out right level' });
    await expect(meter).toHaveCount(1);
    await expect(meter).not.toHaveAttribute('aria-valuetext', 'Unavailable');
    await expect(page.getByRole('meter')).toHaveCount(1);
    const rail = (await page.locator('[data-focus-mode-meters]').boundingBox())!;
    const footer = (await page.locator('[data-amp-secondary-navigation]').boundingBox())!;
    expect(rail.x, model.id).toBe(1504);
    expect(rail.width, model.id).toBe(56);
    expect(rail.y, model.id).toBe(96);
    expect(rail.y + rail.height, model.id).toBe(footer.y);
    expect(footer.height, model.id).toBe(96);
    expect(footer.y + footer.height, model.id).toBe(720);
    await expect(page.locator('.amp-artwork-crop')).toHaveCount(0);
    const art = (await page.locator('[data-amp-background-url]').boundingBox())!;
    expect(art.x, model.id).toBeLessThanOrEqual(viewport.x + 1);
    expect(art.y, model.id).toBeLessThanOrEqual(viewport.y + 1);
    expect(art.x + art.width, model.id).toBeGreaterThanOrEqual(viewport.x + viewport.width - 1);
    for (const control of model.controls) {
      const slider = page.getByRole('slider', { name: control.label, exact: true });
      await expect(slider).toBeVisible();
      const box = (await slider.boundingBox())!;
      expect(box.x, `${model.id} ${control.id}`).toBeGreaterThanOrEqual(0);
      expect(box.y, `${model.id} ${control.id}`).toBeGreaterThanOrEqual(80);
      expect(box.x + box.width, `${model.id} ${control.id}`).toBeLessThanOrEqual(1560);
      expect(box.y + box.height, `${model.id} ${control.id}`).toBeLessThanOrEqual(720);
      if (control.id !== 'level') {
        expect(box.x + box.width, `${model.id} ${control.id}`).toBeLessThanOrEqual(1504);
        expect(box.y, `${model.id} ${control.id}`).toBeGreaterThanOrEqual(viewport.y);
        expect(box.y + box.height, `${model.id} ${control.id}`).toBeLessThanOrEqual(viewport.y + viewport.height);
      }
    }
    const geometry = await page.evaluate(() => {
      const artwork = (window as any).__ampHarness.artwork;
      const canvas = document.querySelector('.amp-artwork-canvas')!.getBoundingClientRect();
      const scale = canvas.width / artwork.canvas.width;
      const rect = (node: Element) => { const b = node.getBoundingClientRect(); return { left: b.left, top: b.top, right: b.right, bottom: b.bottom, width: b.width, height: b.height }; };
      return artwork.controls.map((control: any) => ({
        slug: control.slug,
        center: { x: canvas.left + control.hitCenter[0] * scale, y: canvas.top + control.hitCenter[1] * scale },
        diameter: control.hitDiameter * scale,
        label: { left: canvas.left + control.labelBounds[0] * scale, top: canvas.top + control.labelBounds[1] * scale,
          right: canvas.left + control.labelBounds[2] * scale, bottom: canvas.top + control.labelBounds[3] * scale },
        outline: rect(document.querySelector(`[data-amp-pot-outline="${control.slug}"]`)! ),
        readout: rect(document.querySelector(`[data-amp-control="${control.slug}"] output`)! ),
      }));
    });
    for (const control of geometry) {
      const message = `${model.id}: ${control.slug}`;
      expect(control.outline.left + control.outline.width / 2, message).toBeCloseTo(control.center.x, 0);
      expect(control.outline.top + control.outline.height / 2, message).toBeCloseTo(control.center.y, 0);
      expect(control.outline.width, message).toBeCloseTo(control.diameter, 0);
      expect(control.outline.height, message).toBeCloseTo(control.diameter, 0);
      expect(control.label.left, message).toBeGreaterThanOrEqual(viewport.x);
      expect(control.label.top, message).toBeGreaterThanOrEqual(viewport.y);
      expect(control.label.right, message).toBeLessThanOrEqual(rail.x);
      expect(control.label.bottom, message).toBeLessThanOrEqual(footer.y);
      expect(control.readout.bottom, message).toBeLessThanOrEqual(footer.y);
      for (const other of geometry) {
        expect(control.readout.top, `${message}: readout below ${other.slug} label`).toBeGreaterThan(other.label.bottom);
        const nearestX = Math.max(other.label.left, Math.min(control.center.x, other.label.right));
        const nearestY = Math.max(other.label.top, Math.min(control.center.y, other.label.bottom));
        expect(Math.hypot(control.center.x - nearestX, control.center.y - nearestY), `${message}: ring clear of ${other.slug} label`)
          .toBeGreaterThanOrEqual(control.diameter / 2);
      }
    }
    const firstPot = page.locator('[data-amp-control] [role="slider"]').first();
    await firstPot.focus();
    const ring = page.locator('[data-amp-pot-outline] [data-footswitch-selection-overlay="selected"]').first();
    const ringBox = (await ring.boundingBox())!;
    const outlineBox = (await ring.locator('..').boundingBox())!;
    expect(ringBox).toEqual(outlineBox);
    expect(await page.locator('[data-amp-control-crop]').evaluate(node => [node.scrollLeft, node.scrollTop]), model.id).toEqual([0, 0]);
    expect(await ring.evaluate(node => getComputedStyle(node).boxShadow)).toBe('none');
    await page.screenshot({ path: `/tmp/houston-calibrated-${model.id}.png` });
    const toggle = page.getByRole('button', { name: 'Toggle expression assignment' });
    await toggle.tap();
    const menuLocator = page.locator('[data-amp-expression]');
    await expect(menuLocator).toHaveAttribute('data-expression-layout', 'vertical');
    const menu = (await menuLocator.boundingBox())!;
    expect(await menuLocator.evaluate(node => node.parentElement === document.body)).toBe(true);
    const refittedPane = (await page.locator('[data-amp-control-crop]').boundingBox())!;
    expect(menu.x, model.id).toBe(24);
    expect(menu.width, model.id).toBe(390);
    expect(menu.y, model.id).toBeGreaterThanOrEqual(0);
    expect(menu.y + menu.height, model.id).toBeLessThanOrEqual(720);
    expect(refittedPane, model.id).toEqual(viewport);
    for (const slider of await page.locator('[data-amp-control] [role="slider"]').all()) {
      const box = (await slider.boundingBox())!;
      expect(box.x, model.id).toBeGreaterThanOrEqual(refittedPane.x);
      expect(box.y, model.id).toBeGreaterThanOrEqual(refittedPane.y);
      expect(box.x + box.width, model.id).toBeLessThanOrEqual(rail.x);
      expect(box.y + box.height, model.id).toBeLessThanOrEqual(footer.y);
    }
    if (model.id === 'fender-twin-reverb') {
      await page.screenshot({ path: '/tmp/houston-fender-twin-runtime-expression.png' });
    }
    await toggle.tap();
    await expect(menuLocator).toHaveCount(0);
  }
  expect(errors).toEqual([]);
});

test('an amp pot drag commits one scoped value and focus retains navigation and Level', async ({ page }) => {
  await page.goto('/tests/browser/gtx-amp-harness.html?model=ampeg-reverbrocket');
  const gain = page.getByRole('slider', { name: 'Gain', exact: true });
  await expect(page.locator('[data-amp-rotor="gain"]')).toBeVisible();
  const initialRotation = await page.locator('[data-amp-rotor="gain"]').getAttribute('style');
  const box = (await gain.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 - 30, { steps: 12 });
  await page.mouse.up();
  await expect.poll(async () => JSON.parse((await page.getByTestId('amp-commits').textContent())!).length).toBe(1);
  const commits = JSON.parse((await page.getByTestId('amp-commits').textContent())!);
  expect(commits[0].key).toBe('amp_model.ampeg-reverbrocket.gain');
  expect(commits[0].value).toBeGreaterThan(0.5);
  expect(commits[0].value).toBeLessThanOrEqual(1);
  await expect(gain).toHaveAttribute('aria-valuetext', (commits[0].value * 10).toFixed(1));
  await expect(page.locator('[data-amp-control="gain"] output')).toHaveText((commits[0].value * 10).toFixed(1));
  await expect(page.locator('[data-amp-rotor="gain"]')).not.toHaveAttribute('style', initialRotation!);
  await expect(page.getByRole('slider', { name: 'Level', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Back', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Toggle expression assignment', exact: true }).click();
  await page.getByRole('button', { name: 'EXP1', exact: true }).click();
  await expect(page.getByRole('button', { name: 'EXP1', exact: true })).toHaveAttribute('aria-pressed', 'true');
  const minimum = page.getByRole('slider', { name: 'Minimum expression value' });
  const maximum = page.getByRole('slider', { name: 'Maximum expression value' });
  await minimum.press('PageUp');
  await maximum.press('PageDown');
  const geometry = await page.locator('[data-assignment-range-axis]').evaluate(axis => {
    const bounds = (selector: string) => {
      const box = axis.querySelector(selector)!.getBoundingClientRect();
      return { left: box.left, right: box.right };
    };
    return { range: bounds('.assignment-range-span'), fill: bounds('.assignment-range-fill'), marker: bounds('.assignment-range-marker') };
  });
  expect(geometry.fill.left).toBeCloseTo(geometry.range.left, 0);
  expect(geometry.fill.right).toBeLessThanOrEqual(geometry.range.right + 1);
  expect(geometry.marker.left).toBeGreaterThanOrEqual(geometry.range.left - 2);
  expect(geometry.marker.right).toBeLessThanOrEqual(geometry.range.right + 2);
  await page.screenshot({ path: '/tmp/houston-focus-expression-bounded.png' });
  await page.getByRole('button', { name: 'Toggle expression assignment', exact: true }).click();
});

test('virtual pedal library uses PNG previews and focus controls use their layered artwork', async ({ page }) => {
  await page.goto('/tests/browser/harness.html?virtual-loop-drawer&svg-library');
  await page.getByRole('button', { name: 'Open pedal drawer', exact: true }).click();
  const preview = page.locator('[data-virtual-pedal-artwork="digital-delay"] img').first();
  await expect(preview).toHaveAttribute('src', /digital-delay-168\.png/);
  await expect.poll(() => preview.evaluate((image) => (image as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  await page.getByRole('button', { name: 'Add or drag Digital Delay', exact: true }).click();
  await expect(page.locator('[data-expanded-virtual-pedal] [data-virtual-pedal-renderer="layers"]')).toBeVisible();
  await expect(page.getByRole('slider', { name: 'Feedback', exact: true })).toBeVisible();
});

test('revised Marshall and Orange panels expose their updated controls', async ({ page }) => {
  test.setTimeout(90_000);
  for (const id of ['marshall-jtm45', 'marshall-jcm800', 'marshall-jcm900', 'marshall-superlead', 'orange-dark-terror']) {
    await page.goto(`/tests/browser/gtx-amp-harness.html?model=${id}`, { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('slider', { name: 'Bass', exact: true })).toBeVisible();
    await expect(page.getByRole('slider', { name: 'Presence', exact: true })).toHaveCount(0);
    await expect(page.getByRole('slider', { name: 'Shape', exact: true })).toHaveCount(0);
    if (id === 'orange-dark-terror') {
      for (const [label, slug] of [['Bass', 'bass'], ['Mid', 'mid'], ['Treble', 'treble']]) {
        const slider = page.getByRole('slider', { name: label, exact: true });
        await slider.press('ArrowUp');
        const commits = JSON.parse((await page.getByTestId('amp-commits').textContent())!);
        expect(commits.at(-1).key).toBe(`amp_model.orange-dark-terror.${slug}`);
      }
      await page.screenshot({ path: '/home/dev/.cache/orange-marshall-tonestack.png' });
    }
  }
});

test('corrected Fender and Mother Russia rotors turn around the visible pot centres', async ({ page }) => {
  for (const model of ['fender-twin-reverb', 'fender-bassman-5f6a', 'sovtek-mig100']) {
    await page.goto(`/tests/browser/gtx-amp-harness.html?model=${model}&meters=1`);
    const control = page.locator('[data-amp-control]').first();
    const slug = await control.getAttribute('data-amp-control');
    const rotor = page.locator(`[data-amp-rotor="${slug}"]`);
    for (const key of ['Home', 'End']) {
      await control.getByRole('slider').press(key);
      const circle = (await control.locator('[data-amp-pot-outline]').boundingBox())!;
      const rotationCentre = await rotor.evaluate(node => {
        const canvas = node.parentElement!.getBoundingClientRect();
        const style = getComputedStyle(node);
        const origin = style.transformOrigin.split(' ').map(Number.parseFloat);
        return { x: canvas.x + Number.parseFloat(style.left) + origin[0], y: canvas.y + Number.parseFloat(style.top) + origin[1] };
      });
      expect(rotationCentre.x, model).toBeCloseTo(circle.x + circle.width / 2, 0);
      expect(rotationCentre.y, model).toBeCloseTo(circle.y + circle.height / 2, 0);
      await expect(rotor).toHaveAttribute('style', key === 'Home' ? /rotate\(-135deg\)/ : /rotate\(135deg\)/);
      expect(await page.locator('[data-amp-control-crop]').evaluate(node => [node.scrollLeft, node.scrollTop])).toEqual([0, 0]);
    }
  }
});
