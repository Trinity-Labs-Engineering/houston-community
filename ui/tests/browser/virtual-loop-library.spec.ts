import { expect, test } from '@playwright/test';

test('amps and cabs share the pedal drawer layout and search across categories', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1560, height: 720 });
  await page.goto('/tests/browser/harness.html?virtual-loop-drawer=1&focus-chain=1&pedal-search=1');
  await page.getByRole('button', { name: 'Open pedal drawer', exact: true }).tap();
  const drawer = page.locator('[data-virtual-loop-library-drawer]');
  const header = drawer.locator('[data-virtual-loop-drawer-top-bar]');
  const categories = drawer.locator('[data-virtual-loop-category-selector]');
  const types = drawer.getByRole('group', { name: 'Library type' });
  const keyboard = page.locator('.osk-root');
  const selectedCategory = categories.locator('[aria-pressed="true"]').first();
  await expect(selectedCategory).toHaveCSS('border-color', 'rgb(241, 80, 37)');
  await expect(selectedCategory).toHaveCSS('background-color', 'rgb(18, 18, 18)');
  await expect.poll(async () => (await drawer.boundingBox())!.y).toBe(358);
  const pedalBox = await drawer.boundingBox();
  const categoryBox = (await categories.boundingBox())!;
  for (const [library, noun, result, query] of [
    ['Amps', 'Amp', 'Preview NAM amp', 'Variant 2'],
    ['Cabs', 'Cab', 'Preview cabinets', 'cab2.wav'],
  ]) {
    await types.getByRole('button', { name: library }).tap();
    await expect.poll(() => drawer.boundingBox()).toEqual(pedalBox);
    const collectionType = library === 'Amps' ? 'NAM' : 'IR';
    const modelled = categories.getByRole('button', { name: 'Modelled', exact: true });
    const browse = categories.getByRole('button', { name: 'Browse TONE3000' });
    const captures = categories.getByRole('button', { name: collectionType, exact: true });
    expect((await modelled.boundingBox())!.x).toBeCloseTo((await categories.boundingBox())!.x, 1);
    const browseBox = (await browse.boundingBox())!;
    const rem = await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize));
    const handleBox = (await header.getByRole('button', { name: 'Close amp drawer' }).boundingBox())!;
    expect(browseBox.x + browseBox.width / 2).toBeCloseTo(handleBox.x + handleBox.width / 2, 0);
    for (const category of [modelled, captures]) {
      expect((await category.boundingBox())!.width).toBeCloseTo((await modelled.boundingBox())!.width, 0);
      expect(await category.evaluate(el => parseFloat(getComputedStyle(el).fontSize))).toBeCloseTo(1.5 * rem);
    }
    expect((await captures.boundingBox())!.x).toBeCloseTo((await modelled.boundingBox())!.x + (await modelled.boundingBox())!.width);
    expect(browseBox.x).toBeCloseTo((await captures.boundingBox())!.x + (await captures.boundingBox())!.width);
    expect((await categories.boundingBox())!.height).toBeCloseTo(categoryBox.height * 1.5, 0);
    expect(browseBox.width).toBeCloseTo(11.25 * rem, 0);
    expect((await browse.locator('img').boundingBox())!.width).toBeCloseTo(7.5 * rem, 0);
    await browse.tap();
    const catalog = page.getByRole('dialog', { name: 'TONE3000 Catalog' });
    await expect(catalog).toBeVisible();
    const topPadding = await catalog.evaluate(el => getComputedStyle(el).paddingTop);
    await expect(catalog).toHaveCSS('padding-left', topPadding);
    await expect(catalog).toHaveCSS('padding-right', topPadding);
    await catalog.getByRole('button', { name: 'Close tone browser' }).tap();
    await modelled.tap();
    const models = await drawer.getByRole('button', { name: /^Choose / }).count();
    await expect(header.locator('output')).toHaveText(`${library} ${models} · ${collectionType} 1`);
    await captures.tap();
    await expect(captures).toHaveAttribute('aria-pressed', 'true');
    await expect(selectedCategory).toHaveCSS('border-width', '4px');
    await expect(selectedCategory).toHaveCSS('border-color', 'rgb(241, 80, 37)');
    await expect(selectedCategory).toHaveCSS('background-color', 'rgb(18, 18, 18)');
    await expect(header.locator('output')).toHaveText(`${library} ${models} · ${collectionType} 1`);
    await expect(header.getByText(noun + ' Library')).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath(library.toLowerCase() + '-drawer.png') });
    const search = header.getByRole('searchbox', { name: 'Search ' + library });
    await search.tap();
    await expect(keyboard).toHaveClass(/osk-root--visible/);
    await expect(search).toHaveCSS('outline-style', 'none');
    await search.fill('xxx missing');
    await expect(header.getByText(`${library} 0 · ${collectionType} 0`)).toBeVisible();
    await expect(drawer.getByText('No Matching ' + library)).toBeVisible();
    await search.fill(query);
    await expect(header.getByText(`${library} 0 · ${collectionType} 1`)).toBeVisible();
    const card = drawer.getByRole('button', { name: 'Choose ' + result, exact: true });
    await expect(card).toBeInViewport();
    const cardBox = (await card.boundingBox())!;
    expect(cardBox.y + cardBox.height).toBeLessThanOrEqual((await keyboard.boundingBox())!.y + 1);
    if (library === 'Cabs') {
      await card.tap();
      await expect(keyboard).not.toHaveClass(/osk-root--visible/);
      await expect(page.getByText('Preview cabinet 2', { exact: true })).toBeVisible();
    }
  }
});

test('opens NAM captures through the Amps category and remembers it on reopen', async ({ page }, testInfo) => {
  test.setTimeout(60_000);
  await page.goto('/tests/browser/harness.html?virtual-loop-drawer=1&amp-stack=1', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Open amp drawer', exact: true }).tap();
  const amps = page.getByRole('group', { name: 'Library type' }).getByRole('button', { name: 'Amps', exact: true });
  await amps.tap();
  await expect(page.getByRole('button', { name: 'Modelled', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'NAM', exact: true }).tap();
  await expect(amps).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'Choose Preview NAM amp', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Modelled', exact: true }).tap();
  await expect(page.getByRole('button', { name: 'Choose Vintage Lead', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'NAM', exact: true }).tap();
  await page.getByRole('button', { name: 'Close amp drawer', exact: true }).tap();
  await page.getByRole('button', { name: 'Open amp drawer', exact: true }).tap();
  await expect(page.getByRole('button', { name: 'NAM', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.screenshot({ path: testInfo.outputPath('nam-category.png') });
  await expect(page.getByTestId('virtual-loop-drawer-stack-count')).toHaveText('0');
  await page.getByRole('button', { name: 'Choose Preview NAM amp', exact: true }).tap();
  await expect(page.getByRole('img', { name: 'Preview NAM amp', exact: true })).toBeVisible();
  await expect(page.getByTestId('virtual-loop-drawer-stack-count')).toHaveText('1');
  await page.getByRole('button', { name: 'Back', exact: true }).tap();
  await expect(page.locator('[data-virtual-amp-stage-slot]')).toHaveCount(2);
  const namSlot = page.getByRole('button', { name: 'Edit NAM for Virtual Loop 1', exact: true });
  await expect(namSlot).toHaveText('');
  await expect(namSlot.getByRole('img', { name: 'NAM', exact: true })).toBeVisible();
  await expect(page.locator('[data-virtual-amp-stage-slot="head"]')).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath('single-nam-slot.png') });
  await page.getByRole('button', { name: 'Open amp drawer', exact: true }).tap();
  await page.getByRole('button', { name: 'Modelled', exact: true }).tap();
  await page.getByRole('button', { name: 'Choose Vintage Lead', exact: true }).tap();
  await expect(page.locator('[data-focus-mode-page]')).toBeVisible();
  await page.getByRole('button', { name: 'Back', exact: true }).tap();
  await expect(page.getByRole('button', { name: 'Edit Amp for Virtual Loop 1', exact: true })).toBeVisible();
  await expect(page.locator('[data-virtual-amp-stage-slot="nam"]')).toHaveCount(0);
  await expect(page.locator('[data-virtual-amp-stage-slot]')).toHaveCount(2);
  await expect(page.getByTestId('virtual-loop-drawer-stack-count')).toHaveText('1');
});

test('lifts the pedal drawer above the keyboard and lets players tap live search results', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1560, height: 720 });
  await page.goto('/tests/browser/harness.html?virtual-loop-drawer=1&continuous-library=1&pedal-search=1', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Open pedal drawer', exact: true }).tap();
  const drawer = page.locator('[data-virtual-loop-library-drawer]');
  const header = drawer.locator('[data-virtual-loop-drawer-top-bar]');
  const categories = drawer.locator('[data-virtual-loop-category-selector]');
  const keyboard = page.locator('.osk-root');
  const search = header.getByRole('searchbox', { name: 'Search Pedals' });
  const searchArea = search.locator('..');
  const handle = header.getByRole('button', { name: 'Close pedal drawer', exact: true });
  const count = header.getByText('28 Pedals', { exact: true });
  await expect(count).toBeVisible();
  await expect(searchArea).toHaveCSS('border-width', '0px');
  await expect(searchArea).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(count.locator('..')).toHaveCSS('align-items', 'baseline');
  const searchBounds = (await searchArea.boundingBox())!;
  const handleBounds = (await handle.boundingBox())!;
  const titleBounds = (await header.getByText('Pedal Library', { exact: true }).boundingBox())!;
  const countBounds = (await count.boundingBox())!;
  const headerBounds = (await header.boundingBox())!;
  const rightPadding = await count.locator('..').evaluate(node => parseFloat(getComputedStyle(node).paddingRight));
  expect(searchBounds.x).toBeLessThan(10);
  expect(searchBounds.x + searchBounds.width).toBeGreaterThan(handleBounds.x - 10);
  expect(titleBounds.x).toBeGreaterThan(handleBounds.x + handleBounds.width);
  expect(headerBounds.x + headerBounds.width - countBounds.x - countBounds.width).toBeCloseTo(rightPadding, 0);
  await expect(categories).toHaveCSS('background-color', 'rgb(18, 18, 18)');
  await expect.poll(async () => {
    const bounds = (await drawer.boundingBox())!;
    return bounds.y + bounds.height;
  }).toBeCloseTo(720, 0);
  expect((await categories.boundingBox())!.y).toBeCloseTo((await header.boundingBox())!.y + (await header.boundingBox())!.height, 0);

  await search.tap();
  await expect(search).toHaveCSS('outline-style', 'none');
  await expect(keyboard).toHaveClass(/osk-root--visible/);
  await expect.poll(async () => {
    const bounds = (await drawer.boundingBox())!;
    return bounds.y + bounds.height - (await keyboard.boundingBox())!.y;
  }).toBeCloseTo(0, 0);
  await keyboard.getByRole('button', { name: /^n$/i }).tap();
  await keyboard.getByRole('button', { name: /^o$/i }).tap();
  await expect(search).toHaveValue('no');
  await expect(header.getByText('1 Pedal', { exact: true })).toBeVisible();
  const result = drawer.getByRole('button', { name: 'Add or drag Noise Gate', exact: true });
  await expect(result).toBeInViewport();
  expect((await result.boundingBox())!.y + (await result.boundingBox())!.height).toBeLessThanOrEqual((await keyboard.boundingBox())!.y);
  await result.tap();
  await expect(page.getByTestId('virtual-loop-drawer-stack-count')).toHaveText('1');
  await expect(keyboard).not.toHaveClass(/osk-root--visible/);
});

test('continuous pedal library jumps between sections and follows scrolling without clipping artwork', async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1560, height: 720 });
  await page.goto('/tests/browser/harness.html?virtual-loop-drawer=1&mixer-nav=1&continuous-library=1', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Open pedal drawer', exact: true }).tap();
  const drawer = page.locator('[data-virtual-loop-library-drawer]');
  const categories = page.locator('[data-virtual-loop-category-selector]');
  const scroll = page.locator('.pedal-library-scroll-viewport');
  await expect(page.getByRole('searchbox', { name: 'Search Pedals' })).toBeVisible();
  await expect(categories.getByRole('button', { name: 'All', exact: true })).toHaveCount(0);
  await expect.poll(async () => {
    const bounds = (await drawer.boundingBox())!;
    return Math.abs(bounds.y + bounds.height - 720);
  }).toBeLessThan(1);
  const drawerBounds = (await drawer.boundingBox())!;
  expect(drawerBounds.height).toBeLessThan(400);
  const selector = page.getByRole('group', { name: 'Library type' });
  const selectorBounds = (await selector.boundingBox())!;
  const pedalTabBounds = (await selector.getByRole('button', { name: 'Pedals', exact: true }).boundingBox())!;
  const categoryBounds = (await categories.boundingBox())!;
  expect(categoryBounds.x).toBeCloseTo(selectorBounds.x + selectorBounds.width, 0);
  expect(categoryBounds.y).toBeCloseTo(pedalTabBounds.y, 0);
  expect(categoryBounds.x + categoryBounds.width).toBeCloseTo(1560, 0);
  await expect(drawer.locator('[data-pedal-library-category]')).toHaveCount(4);
  await expect(drawer.locator('[data-pedal-library-category-divider]')).toHaveCount(3);
  for (const divider of await drawer.locator('[data-pedal-library-category-divider]').all()) {
    await expect(divider).toHaveCSS('border-left-style', 'dashed');
    await expect(divider).toHaveCSS('border-left-color', 'rgb(241, 80, 37)');
  }
  const fullArtwork = async (name: string) => {
    const card = drawer.getByRole('button', { name: `Add or drag ${name}`, exact: true });
    await expect(card).toBeVisible();
    const bounds = (await card.boundingBox())!;
    const viewport = (await scroll.boundingBox())!;
    expect(bounds.height).toBeGreaterThanOrEqual(219.5);
    expect(bounds.width).toBeGreaterThanOrEqual(167.5);
    expect(bounds.x).toBeGreaterThanOrEqual(viewport.x - .5);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(viewport.x + viewport.width + .5);
    expect(bounds.y).toBeGreaterThanOrEqual(viewport.y - .5);
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(Math.min(720, viewport.y + viewport.height) + .5);
  };
  await fullArtwork('Noise Gate');
  await page.screenshot({ path: '/tmp/houston-pedal-library-continuous.png' });
  await categories.getByRole('button', { name: 'Modulation', exact: true }).tap();
  await expect(categories.getByRole('button', { name: 'Modulation', exact: true })).toHaveAttribute('aria-pressed', 'true');
  expect(await scroll.evaluate(node => node.scrollLeft)).toBeGreaterThan(0);
  await expect(drawer.getByRole('button', { name: 'Add or drag Grouped Modulation 0', exact: true })).toBeVisible();
  await categories.getByRole('button', { name: 'Gate', exact: true }).tap();
  await expect(categories.getByRole('button', { name: 'Gate', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(drawer.getByRole('button', { name: 'Add or drag Noise Gate', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Close pedal drawer', exact: true }).tap();
  await page.getByRole('button', { name: 'Open pedal drawer', exact: true }).tap();
  await expect(categories.getByRole('button', { name: 'Gate', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await categories.getByRole('button', { name: 'Delay', exact: true }).tap();
  const viewport = (await scroll.boundingBox())!;
  await page.mouse.move(viewport.x + viewport.width / 2, viewport.y + viewport.height / 2);
  await page.mouse.wheel(100000, 0);
  await expect(categories.getByRole('button', { name: 'Reverb', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await fullArtwork('Grouped Reverb 8');
  await page.screenshot({ path: '/tmp/houston-pedal-library-end.png' });
  await page.mouse.wheel(-100000, 0);
  await expect(categories.getByRole('button', { name: 'Gate', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await fullArtwork('Noise Gate');
  await drawer.getByRole('button', { name: 'Add or drag Grouped Delay 0', exact: true }).tap();
  await expect(page.getByTestId('virtual-loop-drawer-stack-count')).toHaveText('1');
});

test('library selector stays on the left and bottom drags reopen the last type', async ({ page }, testInfo) => {
  test.setTimeout(60_000);
  await page.goto('/tests/browser/harness.html?virtual-loop-drawer=1', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Open pedal drawer' }).tap();
  const { topBarBounds, handleBounds, categoryBounds } = await page.evaluate(() => {
    const rect = (selector: string) => {
      const { x, y, width, height } = document.querySelector(selector)!.getBoundingClientRect();
      return { x, y, width, height };
    };
    return {
      topBarBounds: rect('[data-virtual-loop-drawer-top-bar]'),
      handleBounds: rect('button[aria-label="Close pedal drawer"]'),
      categoryBounds: rect('[data-virtual-loop-category-selector]'),
    };
  });
  expect(handleBounds.x + (handleBounds.width / 2)).toBeCloseTo(400, 0);
  expect(categoryBounds.y).toBeGreaterThanOrEqual(topBarBounds.y + topBarBounds.height);
  expect(categoryBounds.x + categoryBounds.width).toBeCloseTo(800, 0);
  expect(categoryBounds.x).toBeGreaterThan(0);
  for (const [label, stage] of [['Amps', 'head'], ['Cabs', 'ir'], ['Pedals', null]] as const) {
    const selector = page.getByRole('group', { name: 'Library type' });
    await selector.getByRole('button', { name: label }).tap();
    await expect(selector.getByRole('button', { name: label })).toHaveAttribute('aria-pressed', 'true');
    const content = stage ? page.locator(`[data-amp-stack-drawer="${stage}"]`)
      : page.getByRole('button', { name: /^Add or drag / }).first();
    await expect(content).toBeVisible();
    const selectorBounds = (await selector.boundingBox())!;
    const contentBounds = (await content.boundingBox())!;
    expect(selectorBounds.x + selectorBounds.width).toBeLessThanOrEqual(contentBounds.x);
    await page.screenshot({ path: testInfo.outputPath(`library-${label.toLowerCase()}.png`) });

    await page.getByRole('button', { name: stage ? 'Close amp drawer' : 'Close pedal drawer' }).tap();
    const handle = page.getByRole('button', { name: stage ? 'Open amp drawer' : 'Open pedal drawer', exact: true });
    await expect(handle).toHaveAttribute('aria-expanded', 'false');
    // Drag the bar beside the button, which owns the drawer's pan gesture.
    await expect.poll(async () => (await handle.boundingBox())!.y).toBeGreaterThan(420);
    await page.mouse.move(200, 455);
    await page.mouse.down();
    await page.mouse.move(200, 260, { steps: 15 });
    await page.mouse.up();
    await expect(selector.getByRole('button', { name: label })).toHaveAttribute('aria-pressed', 'true');
    await expect(content).toBeVisible();
  }
  await expect(page.getByTestId('virtual-loop-drawer-stack-count')).toHaveText('0');
});
