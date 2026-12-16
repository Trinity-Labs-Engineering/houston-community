import { expect, test, type Locator } from '@playwright/test';

test.use({ viewport: { width: 1560, height: 720 } });

async function checkWholeNamImage(panel: Locator) {
  const viewport = (await panel.boundingBox())!;
  const image = (await panel.locator('.nam-native-frame').boundingBox())!;
  await expect(panel.locator('.nam-native-frame')).toHaveAttribute('data-amp-artwork-fit', 'contain');
  expect(image.x).toBeGreaterThanOrEqual(viewport.x - 1);
  expect(image.y).toBeGreaterThanOrEqual(viewport.y - 1);
  expect(image.x + image.width).toBeLessThanOrEqual(viewport.x + viewport.width + 1);
  expect(image.y + image.height).toBeLessThanOrEqual(viewport.y + viewport.height + 1);
  for (const control of await panel.locator('[role="slider"], [data-nam-knob-indicator]').all()) {
    const box = (await control.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(image.x - 1);
    expect(box.y).toBeGreaterThanOrEqual(image.y - 1);
    expect(box.x + box.width).toBeLessThanOrEqual(image.x + image.width + 1);
    expect(box.y + box.height).toBeLessThanOrEqual(image.y + image.height + 1);
  }
  const sliders = await panel.getByRole('slider').all();
  const first = (await sliders[0].boundingBox())!;
  for (const slider of sliders) {
    const box = (await slider.boundingBox())!;
    expect(box.y).toBeCloseTo(first.y, 0);
    expect(box.width).toBeCloseTo(first.width, 0);
  }
}

test('cabinet graphics and all three controls fit and work in Focus Mode', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/tests/browser/harness.html?virtual-loop-drawer=1&amp-stack=1', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Open IR drawer for Virtual Loop 1' }).tap();
  for (const model of [{ id: '4x12', name: '4x12' }, { id: 'bassman', name: 'American' }]) {
    const card = page.getByRole('button', { name: `Choose ${model.name}`, exact: true });
    await card.scrollIntoViewIfNeeded();
    await card.tap();
    const graphic = page.getByRole('img', { name: model.name, exact: true });
    await expect(graphic).toBeVisible();
    await expect.poll(() => graphic.evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0)).toBe(true);
    const imageBox = (await graphic.boundingBox())!;
    expect(imageBox.height).toBeGreaterThan(150);
    const sliders = page.getByRole('slider');
    await expect(sliders).toHaveCount(3);
    const cabinetRow = (await page.getByRole('group', { name: 'Cabinet controls' }).boundingBox())!;
    const plate = (await page.locator('[data-cab-control-surface]').boundingBox())!;
    expect(cabinetRow.y + cabinetRow.height / 2).toBeCloseTo(plate.y + plate.height / 2, 0);
    expect(await sliders.first().evaluate(node => getComputedStyle(node, '::before').filter)).toBe('none');
    for (const label of ['Bass', 'Treble', 'Level']) {
      const slider = page.getByRole('slider', { name: label, exact: true });
      await expect(slider).toBeVisible();
      const box = (await slider.boundingBox())!;
      const surface = (await page.locator('[data-cab-control-surface]').boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(surface.x);
      expect(box.x + box.width).toBeLessThanOrEqual(surface.x + surface.width);
      expect(box.y).toBeGreaterThanOrEqual(surface.y);
      expect(box.y + box.height).toBeLessThanOrEqual(surface.y + surface.height);
      expect(box.x + box.width).toBeLessThanOrEqual(1560);
      expect(box.y).toBeGreaterThanOrEqual(80);
      expect(box.y + box.height).toBeLessThanOrEqual(720);
      const before = Number(await slider.getAttribute('aria-valuenow'));
      await slider.press('ArrowUp');
      await expect(slider).toHaveAttribute('aria-valuenow', String(before + .5));
      await slider.press('ArrowDown');
    }
    if (model.id === '4x12') await page.screenshot({ path: '/tmp/cab-focus-browser.png' });
    await page.getByRole('button', { name: 'Choose Cab', exact: true }).tap();
  }
});

test('selects an amp and IR in the drawer and edits only in Focus Mode', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/tests/browser/harness.html?virtual-loop-drawer=1&amp-stack=1', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Open Amp drawer for Virtual Loop 1' }).tap();
  await expect(page.getByRole('heading', { name: 'Amp Library' })).toBeVisible();
  await expect(page.getByRole('tab')).toHaveCount(0);
  await page.getByRole('button', { name: 'Choose Super Clean', exact: true }).tap();
  await expect(page.locator('[data-amp-stack-drawer]')).toHaveCount(0);
  await expect(page.locator('[data-focus-mode-page]')).toBeVisible();
  await expect(page.getByRole('slider', { name: 'Gain', exact: true })).toBeVisible();
  await expect(page.locator('[data-virtual-loop-editor-page]')).toHaveCount(0);
  await page.screenshot({ path: '/tmp/amp-focus-browser.png' });
  await page.getByRole('button', { name: 'Back', exact: true }).tap();
  await page.getByRole('button', { name: 'Open IR drawer for Virtual Loop 1' }).tap();
  await expect(page.getByRole('button', { name: 'Choose 4x12', exact: true })).toBeVisible();
  await expect(page.getByRole('tab')).toHaveCount(0);
  await page.screenshot({ path: '/tmp/cab-drawer-root.png' });
  await page.getByRole('button', { name: 'IR', exact: true }).tap();
  await page.screenshot({ path: '/tmp/amp-drawer-browser.png' });
  await page.getByRole('button', { name: 'Choose Preview cabinets', exact: true }).tap();
  await expect(page.locator('[data-amp-stack-drawer]')).toHaveCount(0);
  await expect(page.locator('[data-focus-mode-page]')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Choose Cab', exact: true })).toBeVisible();
  await expect(page.getByRole('img', { name: 'Preview cabinets', exact: true })).toBeVisible();
  await expect(page.getByRole('meter')).toHaveCount(0);
});

test('selects and edits all three metal heads from the built-in amp drawer', async ({ page }) => {
  await page.goto('/tests/browser/harness.html?virtual-loop-drawer=1&amp-stack=1');
  await page.getByRole('button', { name: 'Open Amp drawer for Virtual Loop 1' }).tap();
  for (const name of ['Meridian Lead', 'Rectified Red', 'Caliber Lead']) {
    await page.getByRole('button', { name: `Choose ${name}`, exact: true }).tap();
    await expect(page.getByRole('img', { name, exact: true })).toBeVisible();
    for (const label of ['Gain', 'Bass', 'Mid', 'Treble']) {
      const knob = page.getByRole('slider', { name: label, exact: true });
      await expect(knob).toHaveAttribute('aria-valuenow', '0.5');
      await knob.press('ArrowUp');
      await expect.poll(async () => Number(await knob.getAttribute('aria-valuenow'))).toBeGreaterThan(.5);
    }
    await expect(page.getByRole('slider', { name: 'Level', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Choose Amp', exact: true }).tap();
  }
});

test('swipes amp cards horizontally without placing a model', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('/tests/browser/harness.html?virtual-loop-drawer=1&amp-stack=1', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Open Amp drawer for Virtual Loop 1' }).tap();
  const source = page.getByRole('button', { name: 'Choose Vintage Lead', exact: true });
  await expect(source).toBeVisible();
  const box = (await source.boundingBox())!;
  const viewport = page.locator('[data-amp-stack-drawer] .swipe-scroll-viewport');
  const touch = await page.context().newCDPSession(page);
  const x = box.x + box.width * .85;
  const y = box.y + box.height / 2;
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  for (let step = 1; step <= 8; step++) await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x - step * 20, y }] });
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect.poll(() => viewport.evaluate(node => node.scrollLeft)).toBeGreaterThan(50);
  await expect(page.getByTestId('virtual-loop-drawer-stack-count')).toHaveText('0');
  await expect(page.locator('[data-amp-stack-drawer]')).toBeVisible();
});

test('selects a NAM folder and uses the bottom variant bar', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/tests/browser/harness.html?virtual-loop-drawer=1&amp-stack=1', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Open Amp drawer for Virtual Loop 1' }).tap();
  await page.getByRole('button', { name: 'NAM', exact: true }).tap();
  await page.getByRole('button', { name: 'Choose Preview NAM amp', exact: true }).tap();
  const amp = page.getByRole('img', { name: 'Preview NAM amp', exact: true });
  const next = page.getByRole('button', { name: 'Next NAM A Variant', exact: true });
  await expect(amp).toBeVisible();
  await expect(next).toBeEnabled();
  const imageBox = (await page.locator('[data-nam-amp-panel]').boundingBox())!;
  await checkWholeNamImage(page.locator('[data-nam-amp-panel]'));
  const nextBox = (await next.boundingBox())!;
  expect(imageBox.height).toBeGreaterThan(30);
  expect(nextBox.y).toBeGreaterThanOrEqual(imageBox.y + imageBox.height);
  expect((await page.locator('[data-focus-variant-bar]').boundingBox())!.height).toBe(96);
  await next.tap();
  await expect(page.getByText('Variant 2', { exact: true })).toBeVisible();
  await expect(next).toBeDisabled();
  await page.getByRole('button', { name: 'Previous NAM A Variant', exact: true }).tap();
  await expect(page.getByText('Variant 1', { exact: true })).toBeVisible();
  const knob = page.getByRole('slider', { name: 'Input knob', exact: true });
  const output = page.getByRole('slider', { name: 'Output knob', exact: true });
  const outputValue = await output.getAttribute('aria-valuenow');
  const inputBefore = Number(await knob.getAttribute('aria-valuenow'));
  const indicator = page.locator('[data-nam-knob-indicator="input"]');
  const rotationBefore = await indicator.getAttribute('style');
  const box = (await knob.boundingBox())!;
  const touch = await page.context().newCDPSession(page);
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }] });
  await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 - 40 }] });
  await expect.poll(async () => Number(await knob.getAttribute('aria-valuenow'))).toBeGreaterThan(inputBefore);
  expect(await indicator.getAttribute('style')).not.toBe(rotationBefore);
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(output).toHaveAttribute('aria-valuenow', outputValue!);
  await knob.press('Home');
  await expect(knob).toHaveAttribute('aria-valuenow', (await knob.getAttribute('aria-valuemin'))!);
  await page.screenshot({ path: test.info().outputPath('nam-focus.png') });
  await expect(page.getByRole('slider')).toHaveCount(5);
  const add = page.getByRole('button', { name: 'Add NAM Amp' });
  const addBox = (await add.boundingBox())!;
  expect(addBox.y).toBeGreaterThanOrEqual(imageBox.y + imageBox.height);
  const face = (await page.locator('.nam-native-frame').boundingBox())!;
  expect(face.x + face.width / 2).toBeCloseTo(imageBox.x + imageBox.width / 2, 0);
  await add.tap();
  await expect(page.locator('[data-nam-amp-panel]')).toHaveCount(1);
  await page.getByRole('button', { name: 'Close NAM library' }).tap();
  await expect(page.locator('[data-nam-amp-panel]')).toHaveCount(1);
  await add.tap();
  const source = page.getByRole('button', { name: 'Choose Preview NAM amp', exact: true });
  const sourceBox = (await source.boundingBox())!;
  const start = { x: sourceBox.x + sourceBox.width / 2, y: sourceBox.y + sourceBox.height / 2 };
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [start] });
  await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: start.x, y: start.y - 30 }] });
  await expect(page.locator('[data-virtual-drag-ghost]')).toBeVisible();
  await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: addBox.x + addBox.width / 2, y: addBox.y + addBox.height / 2 }] });
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(page.locator('[data-nam-amp-panel]')).toHaveCount(2);
  await expect(page.locator('[data-nam-library-drawer]')).toHaveCount(0);
  const graphics = await page.locator('[data-nam-amp-panel]').all();
  const first = (await graphics[0].boundingBox())!;
  const second = (await graphics[1].boundingBox())!;
  expect(first.x).toBeCloseTo(imageBox.x, 0);
  expect((first.y + second.y + second.height) / 2).toBeCloseTo(imageBox.y + imageBox.height / 2, 0);
  expect(first.width).toBeCloseTo(imageBox.width, 0);
  expect(second.x).toBeCloseTo(first.x, 0);
  expect(second.width).toBeCloseTo(first.width, 0);
  expect(second.y).toBeGreaterThanOrEqual(first.y + first.height);
  expect(second.y + second.height - first.y).toBeCloseTo(2 * imageBox.height, 0);
  const mix = page.getByRole('slider', { name: 'A/B Mix', exact: true });
  await expect(mix).toBeVisible();
  const mixBox = (await mix.boundingBox())!;
  expect(mixBox.y).toBeGreaterThanOrEqual(first.y);
  expect(mixBox.y + mixBox.height).toBeLessThanOrEqual(first.y + first.height);
  for (const graphic of graphics) {
    await checkWholeNamImage(graphic);
    const box = (await graphic.boundingBox())!;
    const variants = (await page.locator('[data-nam-variants]').boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(variants.y);
  }
  const mixBefore = Number(await mix.getAttribute('aria-valuenow'));
  await mix.press('ArrowUp');
  await expect.poll(async () => Number(await mix.getAttribute('aria-valuenow'))).toBeGreaterThan(mixBefore);
  const expressionToggle = page.getByRole('button', { name: 'Toggle expression assignment' });
  await expressionToggle.tap();
  const expressionMenu = page.locator('[data-amp-expression]');
  await expect(expressionMenu).toHaveAttribute('data-expression-layout', 'vertical');
  for (const graphic of graphics) {
    await checkWholeNamImage(graphic);
    expect(await expressionMenu.evaluate(node => node.parentElement === document.body)).toBe(true);
  }
  await expressionToggle.tap();
  await expect(expressionMenu).toHaveCount(0);
  await page.getByRole('button', { name: 'Next NAM B Variant' }).tap();
  await expect(page.locator('[aria-label="NAM B variants"]')).toContainText('Variant 2');
  await expect(page.locator('[aria-label="NAM A variants"]')).toContainText('Variant 1');
  await page.screenshot({ path: test.info().outputPath('nam-dual-controls.png') });
  await page.getByRole('button', { name: 'Back', exact: true }).tap();
  const slot = page.locator('[data-virtual-amp-stage-slot="nam"]');
  const previews = slot.locator('[data-nam-preview-slot]');
  await expect(previews).toHaveCount(2);
  await expect(previews.first().getByRole('img', { name: 'A · variant1' })).toBeVisible();
  await expect(previews.last().getByRole('img', { name: 'B · variant2' })).toBeVisible();
  for (const preview of await previews.all()) {
    const gainPots = preview.locator('[data-bank="gain"] .capture-tone-pot');
    const tonePots = preview.locator('[data-bank="tone"] .capture-tone-pot');
    await expect(gainPots).toHaveCount(2);
    await expect(tonePots).toHaveCount(3);
    expect(await gainPots.first().evaluate(pot => getComputedStyle(pot, '::before').filter)).toBe('none');
    expect(await tonePots.first().evaluate(pot => getComputedStyle(pot, '::before').filter)).toBe('invert(1)');
  }
  const topPreview = (await previews.first().boundingBox())!;
  const bottomPreview = (await previews.last().boundingBox())!;
  expect(bottomPreview.x).toBeCloseTo(topPreview.x, 0);
  expect(bottomPreview.width).toBeCloseTo(topPreview.width, 0);
  expect(bottomPreview.y).toBeGreaterThanOrEqual(topPreview.y + topPreview.height);
  const dualSlot = (await slot.boundingBox())!;
  await page.screenshot({ path: test.info().outputPath('nam-loop-preview-dual.png') });
  await slot.tap();
  await page.getByRole('button', { name: 'Use Single NAM' }).tap();
  await expect(page.locator('[data-nam-amp-panel]')).toHaveCount(1);
  await expect(page.getByRole('slider', { name: 'Input knob', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Back', exact: true }).tap();
  const slotFace = slot.locator('[data-nam-face]');
  await expect(slotFace).toBeVisible();
  const lower = page.getByRole('button', { name: 'Add Second NAM Amp' });
  await expect(lower).toBeVisible();
  const upperBox = (await slot.boundingBox())!;
  const lowerBox = (await lower.boundingBox())!;
  expect(upperBox.y).toBeCloseTo(dualSlot.y, 0);
  expect(lowerBox.y + lowerBox.height).toBeCloseTo(dualSlot.y + dualSlot.height, 0);
  await expect(slotFace.locator('.nam-capture-thumbnail img')).toBeVisible();
  await expect(slotFace.locator('.capture-tone-pot')).toHaveCount(5);
  await expect(slotFace.locator('[data-bank="tone"] .capture-pot-pointer').first()).toHaveCSS('filter', 'invert(1)');
  await page.screenshot({ path: test.info().outputPath('nam-loop-preview.png') });
});


test('selects an imported cab model and changes its variants in Focus Mode', async ({ page }) => {
  await page.goto('/tests/browser/harness.html?virtual-loop-drawer=1&amp-stack=1', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Open IR drawer for Virtual Loop 1' }).tap();
  await page.getByRole('button', { name: 'IR', exact: true }).tap();
  const model = page.getByRole('button', { name: 'Choose Preview cabinets', exact: true });
  await expect(model.getByRole('img')).toHaveAttribute('src', /cab-assemblies\/ir\//);
  await expect(page.getByRole('button', { name: 'Back to folders' })).toHaveCount(0);
  await model.tap();
  await expect(page.getByText('Variant 1 / 2', { exact: true })).toBeVisible();
  const next = page.getByRole('button', { name: 'Next Cab Variant', exact: true });
  const previous = page.getByRole('button', { name: 'Previous Cab Variant', exact: true });
  const graphic = page.getByRole('img', { name: 'Preview cabinets', exact: true });
  const irSurface = page.locator('[data-cab-control-surface]');
  await expect(irSurface).toHaveAttribute('data-skin', 'ir');
  expect(await irSurface.getByRole('slider').first().evaluate(node => getComputedStyle(node, '::before').filter)).toBe('invert(1)');
  await expect(previous).toBeDisabled();
  for (const arrow of [previous, next]) {
    const box = (await arrow.boundingBox())!;
    const imageBox = (await graphic.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(44);
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.y).toBeGreaterThanOrEqual(imageBox.y + imageBox.height);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(1560);
  }
  await next.tap();
  await expect(page.getByText('Variant 2 / 2', { exact: true })).toBeVisible();
  await expect(page.getByText('Preview cabinet 2', { exact: true })).toBeVisible();
  await expect(next).toBeDisabled();
  await previous.tap();
  await expect(page.getByText('Variant 1 / 2', { exact: true })).toBeVisible();
  await page.screenshot({ path: '/tmp/cab-collection-variants.png' });
});


test('keeps the mixer reachable in the canvas, amp focus and cab focus', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('/tests/browser/harness.html?virtual-loop-drawer=1&amp-stack=1&mixer-nav=1');
  const mixer = page.getByRole('button', { name: 'Mixer', exact: true });
  await mixer.tap();
  await expect(page.getByTestId('vle-mixer-opens')).toHaveText('1');
  await page.getByRole('button', { name: 'Open Amp drawer for Virtual Loop 1', exact: true }).tap();
  const cards = page.locator('[data-amp-stack-drawer] button[aria-label^="Choose "]');
  await expect(cards).toHaveCount(16);
  expect((await cards.allTextContents()).slice(0, 4).map(text => text.trim())).toEqual([
    'Vintage Lead', 'British Heavy', 'Mother Russia', 'Classic Drive',
  ]);
  await expect(cards.last()).toHaveAttribute('aria-label', 'Choose British Lead');
  await page.getByRole('button', { name: 'Choose Vintage Lead', exact: true }).tap();
  await page.getByRole('button', { name: 'Solo VL-1', exact: true }).tap();
  await mixer.tap();
  await expect(page.getByTestId('vle-mixer-opens')).toHaveText('2');
  await page.screenshot({ path: '/tmp/vle-amp-mixer.png' });
  await expect(page.getByRole('button', { name: 'Stop Soloing VL-1', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Back', exact: true }).tap();
  await page.getByRole('button', { name: 'Open IR drawer for Virtual Loop 1', exact: true }).tap();
  await page.getByRole('button', { name: 'Choose 4x12', exact: true }).tap();
  await mixer.tap();
  await expect(page.getByTestId('vle-mixer-opens')).toHaveText('3');
  await expect.poll(async () => {
    const bounds = await mixer.boundingBox();
    return bounds ? bounds.x + bounds.width : Infinity;
  }).toBeLessThanOrEqual(1560);
});
