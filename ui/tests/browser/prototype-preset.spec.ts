import { expect, test, type Page } from '@playwright/test';

test.use({ viewport: { width: 1920, height: 1080 } });
test.setTimeout(60000);

const HEARTBEAT_URL = 'http://127.0.0.1:8764/api/recovery/heartbeat';
test.beforeEach(async ({ page }) => {
  // Never update the real device supervisor from a test browser.
  await page.route('http://127.0.0.1:8764/api/recovery/**', (route) => route.fulfill({
    json: { ok: true },
    headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' },
  }));
  await page.route('http://127.0.0.1:8765/**', (route) => route.abort());
  await page.routeWebSocket(/:8766/, (socket) => socket.close());
});

// Layout/gesture regressions exercise a populated chain explicitly; fresh drafts
// now start with both virtual loops in the drawer.
async function openPopulatedPrototype(page: Page) {
  await page.goto('/?mode=prototype');
  await expect(page.locator('[data-preset-signal-scroll-viewport]')).toBeVisible({ timeout: 30000 });
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('artemis.preset-editor-prototype.v1'))).not.toBeNull();
  const changed = await page.evaluate(() => {
    const key = 'artemis.preset-editor-prototype.v1';
    const state = JSON.parse(sessionStorage.getItem(key)!);
    if (state.loops.some((loop: { position: string | null }) => loop.position !== null)) return false;
    state.loops[0].position = 'A-pre';
    state.loops[1].position = 'B-post';
    sessionStorage.setItem(key, JSON.stringify(state));
    return true;
  });
  if (changed) await page.reload();
}

async function selectLoop(page: Page, id: 1 | 2) {
  await page.getByRole('button', { name: 'Open Preset pedal library drawer' }).tap();
  await page.getByRole('button', { name: 'physical', exact: true }).tap();
  await page.getByRole('button', { name: `Move Virtual Loop ${id}`, exact: true }).tap();
  await expect(page.getByRole('button', { name: 'Open Preset pedal library drawer' })).toBeVisible();
}

async function addDelayToStack(page: Page) {
  await page.getByRole('button', { name: 'Open pedal drawer', exact: true }).click();
  await page.getByRole('button', { name: 'Delay', exact: true }).click();
  await page.getByRole('button', { name: 'Add or drag Digital Delay', exact: true }).click();
  await expect(page.getByRole('button', { name: /^Expand Digital Delay;/ })).toBeVisible();
  await page.locator('[data-expanded-virtual-pedal]').click({ position: { x: 8, y: 8 } });
  await expect(page.locator('[data-expanded-virtual-pedal]')).toHaveCount(0);
}

async function removeStackPedal(page: Page, name?: string) {
  const pedal = page.getByRole('button', { name: name ? new RegExp(`^Expand ${name};`) : /^Expand / }).first();
  await pedal.scrollIntoViewIfNeeded();
  const box = (await pedal.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 18, box.y + box.height / 2, { steps: 3 });
  const bin = (await page.locator('[data-virtual-removal-bin]').boundingBox())!;
  await page.mouse.move(bin.x + bin.width / 2, bin.y + bin.height / 2, { steps: 10 });
  await page.mouse.up();
}

async function backToPreset(page: Page) {
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page.locator('[data-prototype-editor]')).toBeVisible();
}

async function expectBoardFits(page: Page, expectedChains = 2) {
  await expect(page.locator('[data-preset-signal-scroll-viewport]')).toBeVisible({ timeout: 30000 });
  await expect(page.locator('[data-prototype-chain]')).toHaveCount(expectedChains, { timeout: 30000 });
  await expect.poll(() => page.evaluate(() => {
    const viewport = document.querySelector('[data-preset-signal-scroll-viewport]')!.getBoundingClientRect();
    const elements = document.querySelectorAll('[data-preset-signal-board-frame], [data-prototype-position], [data-prototype-chain], [data-preset-physical-signal-board], [data-preset-drop-bus], [data-prototype-input], [data-prototype-output], .prototype-routing-control > div > span:not([hidden]), [data-prototype-fixed-loop], [data-prototype-mixer], [data-prototype-bus-controls]');
    return Array.from(elements).every((element) => {
      const bounds = element.getBoundingClientRect();
      return bounds.width > 0 && bounds.left >= viewport.left && bounds.right <= viewport.right
        && bounds.top >= viewport.top && bounds.bottom <= viewport.bottom;
    });
  })).toBe(true);
}

async function expectChainsInline(page: Page) {
  await expect.poll(() => page.locator('[data-prototype-chain]').evaluateAll((chains) => chains.every((chain) => {
    const insert = chain.closest('.prototype-insert')!;
    const position = insert.querySelector('[data-prototype-position]')!.getAttribute('data-prototype-position')!;
    const [bus, point] = position.split('-');
    const slots = Array.from(document.querySelectorAll(`[data-preset-drop-bus="${bus}"]`));
    const bounds = chain.getBoundingClientRect();
    const first = slots[0].getBoundingClientRect();
    const after = point === 'pre' ? -1 : point === 'mid' ? (bus === 'A' ? 1 : 0) : slots.length - 1;
    const aligned = Math.abs(bounds.y + bounds.height / 2 - first.y - first.height / 2) < 1;
    const sameSize = Math.abs(bounds.width - first.width) < 1 && Math.abs(bounds.height - first.height) < 1;
    const followsPrevious = after < 0 || bounds.left > slots[after].getBoundingClientRect().right;
    const precedesNext = after === slots.length - 1 || bounds.right < slots[after + 1].getBoundingClientRect().left;
    return sameSize && aligned && followsPrevious && precedesNext;
  }))).toBe(true);
  await expect.poll(() => page.evaluate(() => {
    const bounds = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
    const upper = Array.from(document.querySelectorAll('[data-preset-drop-bus="A"], [data-prototype-position^="A-"]'))
      .map((node) => (node.closest('[data-prototype-chain]') ?? node).getBoundingClientRect()).sort((a, b) => a.x - b.x);
    const upperFullSize = Array.from(document.querySelectorAll('[data-preset-drop-bus="A"], [data-prototype-chain] [data-prototype-position^="A-"]'))
      .map((node) => (node.closest('[data-prototype-chain]') ?? node).getBoundingClientRect());
    const lower = Array.from(document.querySelectorAll('[data-preset-drop-bus="B"], [data-prototype-position^="B-"]'))
      .map((node) => ({ bounds: (node.closest('[data-prototype-chain]') ?? node).getBoundingClientRect(),
        physical: node.hasAttribute('data-preset-drop-bus') })).sort((a, b) => a.bounds.x - b.bounds.x);
    const scale = Number(document.querySelector('[data-preset-signal-board-frame]')!.getAttribute('data-preset-board-scale'));
    const alignedAndCompact = lower.every(({ bounds: b, physical }, index) => {
      const centre = b.x + b.width / 2;
      const previousRight = index ? lower[index - 1].bounds.right : bounds('[data-preset-signal-board-frame]').left;
      const candidates = physical ? upperFullSize : upper;
      const aligned = candidates.some((a) => Math.abs(a.x + a.width / 2 - centre) < 1);
      // There must not be an earlier aligned centre where this item would fit.
      const skippedSpace = candidates.some((a) => a.x + a.width / 2 < centre - 1
        && a.x + a.width / 2 - b.width / 2 >= previousRight + 12 * scale - .5);
      return aligned && !skippedSpace && b.left >= previousRight + 12 * scale - .5;
    });
    return alignedAndCompact && lower[lower.length - 1].bounds.right <= upper[upper.length - 1].right + 1;
  })).toBe(true);
}

async function expectInputsAtPre(page: Page) {
  await expect.poll(() => page.evaluate(() => (['A', 'B'] as const).every((bus) => {
    const input = document.querySelector(`[data-prototype-input="${bus}"]`)!.getBoundingClientRect();
    const node = document.querySelector(`[data-prototype-position="${bus}-pre"]`)!;
    const pre = (node.closest('[data-prototype-chain]') ?? node).getBoundingClientRect();
    const path = document.querySelector(`[data-prototype-wire="input-${bus}"]`) as SVGPathElement;
    const scale = Number(document.querySelector('[data-preset-signal-board-frame]')!.getAttribute('data-preset-board-scale'));
    const inputY = bus === 'A' ? input.bottom : input.top;
    const preY = bus === 'A' ? pre.top : pre.bottom;
    const start = path.getPointAtLength(0);
    const end = path.getPointAtLength(Math.max(0, Math.abs(inputY - preY) / scale - .01));
    const from = new DOMPoint(start.x, start.y).matrixTransform(path.getScreenCTM()!);
    const to = new DOMPoint(end.x, end.y).matrixTransform(path.getScreenCTM()!);
    return Math.abs(input.x + input.width / 2 - pre.x - pre.width / 2) < 1
      && Math.abs(from.x - to.x) < 1 && Math.abs(from.x - pre.x - pre.width / 2) < 1
      && Math.abs(from.y - inputY) < 1 && Math.abs(to.y - preY) < 1;
  }))).toBe(true);
}

for (const size of [{ width: 1560, height: 720 }, { width: 800, height: 480 }]) {
  test(`starts with unplaced virtual loops and offers compatible add pills at ${size.width}px`, async ({ page }) => {
    await page.setViewportSize(size);
    const errors: string[] = [];
    const runtimeRequests: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('request', (request) => {
      if (/:(8764|8765|8766)\//.test(request.url()) && request.url() !== HEARTBEAT_URL) runtimeRequests.push(request.url());
    });
    await page.goto('/?mode=prototype');
    await expectBoardFits(page, 0);
    const stored = () => page.evaluate(() => JSON.parse(sessionStorage.getItem('artemis.preset-editor-prototype.v1')!));
    const original = await stored();
    expect(original.loops.map((loop: { position: string | null }) => loop.position)).toEqual([null, null]);
    const drawer = page.locator('[data-preset-pedal-library-drawer]');
    const settledDrawer = async () => {
      await expect.poll(() => drawer.evaluate((node) => Math.abs(node.getBoundingClientRect().bottom - innerHeight))).toBeLessThan(1);
    };
    const physicalCards = drawer.getByRole('button', { name: /^Move L[1-5] / });
    const virtualCards = drawer.getByRole('button', { name: /^Move Virtual Loop / });
    await page.locator('[data-prototype-position="A-mid"]').tap();
    await expect(drawer.getByRole('heading', { name: 'Add Virtual Loop' })).toBeVisible();
    await expect(drawer.getByRole('button', { name: /^Add Virtual Loop .* to chain$/ })).toHaveCount(2);
    await expect(physicalCards).toHaveCount(5);
    for (const card of await physicalCards.all()) await expect(card).toBeDisabled();
    for (const card of await virtualCards.all()) await expect(card).toBeEnabled();
    await expect(drawer.getByRole('button', { name: /^Add L[1-5] .* pedal$/ })).toHaveCount(0);
    await settledDrawer();
    const disabled = (await physicalCards.first().boundingBox())!;
    await page.mouse.click(disabled.x + disabled.width / 2, disabled.y + disabled.height / 2);
    expect(await stored()).toEqual(original);
    const addFirst = drawer.getByRole('button', { name: 'Add Virtual Loop 1 to chain', exact: true });
    const pill = (await addFirst.boundingBox())!;
    expect(pill.y + pill.height).toBeLessThanOrEqual(size.height);
    const lane = (await drawer.getByLabel('Scrollable preset pedal library', { exact: true }).boundingBox())!;
    expect(pill.y + pill.height).toBeLessThan(lane.y + lane.height - 4);
    await page.screenshot({ path: `/tmp/prototype-add-virtual-${size.width}.png` });
    await addFirst.tap();
    await expect(page.locator('[data-prototype-position="A-mid"]')).toHaveAccessibleName(/V1/);
    await expect(drawer).toHaveAttribute('data-drawer-open', 'false');
    await expect(page.locator('[data-prototype-virtual-editor]')).toHaveCount(0);
    await page.locator('[data-prototype-position="B-pre"]').tap();
    await drawer.getByRole('button', { name: 'Add Virtual Loop 2 to chain', exact: true }).tap();
    await expect(page.locator('[data-prototype-position="B-pre"]')).toHaveAccessibleName(/V2/);
    await expectBoardFits(page);

    await page.getByRole('button', { name: 'Add Pedal to A4', exact: true }).tap();
    await expect(drawer.getByRole('heading', { name: 'Add Pedal', exact: true })).toBeVisible();
    for (const card of await virtualCards.all()) await expect(card).toBeDisabled();
    for (const card of await physicalCards.all()) await expect(card).toBeEnabled();
    await expect(drawer.getByRole('button', { name: /^Add Virtual Loop .* to chain$/ })).toHaveCount(0);
    await expect(drawer.getByRole('button', { name: /^Add L[1-5] .* pedal$/ })).toHaveCount(5);
    await settledDrawer();
    await expect(drawer.locator('[data-preset-drawer-virtual-loop="1"]')).toHaveCSS('filter', 'grayscale(1)');
    const addPedal = drawer.getByRole('button', { name: 'Add L2 RAT pedal', exact: true });
    await addPedal.scrollIntoViewIfNeeded();
    const physicalPill = (await addPedal.boundingBox())!;
    expect(physicalPill.y + physicalPill.height).toBeLessThanOrEqual(size.height);
    const physicalLane = (await drawer.getByLabel('Scrollable preset pedal library', { exact: true }).boundingBox())!;
    expect(physicalPill.y + physicalPill.height).toBeLessThan(physicalLane.y + physicalLane.height - 4);
    await page.screenshot({ path: `/tmp/prototype-add-physical-${size.width}.png` });
    await addPedal.tap();
    await expect(page.getByRole('button', { name: /Move RAT from A4/ })).toBeVisible();
    await expect(drawer).toHaveAttribute('data-drawer-open', 'false');
    await page.getByRole('button', { name: 'Undo', exact: true }).tap();
    await expect(page.getByRole('button', { name: 'Add Pedal to A4', exact: true })).toBeVisible();
    const placed = await stored();
    expect(placed.loops).toEqual(original.loops.map((loop: object, index: number) => ({ ...loop, position: index ? 'B-pre' : 'A-mid' })));
    await page.reload();
    await expectBoardFits(page);
    expect(await stored()).toEqual(placed);

    // Cancelling a targeted drawer must clear its restrictions for normal browsing.
    await page.getByRole('button', { name: 'Add Pedal to A4', exact: true }).tap();
    await page.getByRole('button', { name: 'Close preset pedal library drawer', exact: true }).tap();
    await page.getByRole('button', { name: 'Open Preset pedal library drawer', exact: true }).tap();
    await expect(drawer.getByRole('heading', { name: 'Library', exact: true })).toBeVisible();
    for (const card of await virtualCards.all()) await expect(card).toBeEnabled();
    for (const card of await physicalCards.all()) await expect(card).toBeEnabled();
    await expect(drawer.getByRole('button', { name: /^Add (Virtual Loop|L[1-5])/ })).toHaveCount(0);
    expect(errors).toEqual([]);
    expect(runtimeRequests).toEqual([]);
  });
}

test('uses the physical block artwork with My Pedalboard names, colours and bypass state', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 480 });
  const requests: string[] = [];
  page.on('request', (request) => {
    if (['fetch', 'xhr'].includes(request.resourceType()) && !request.url().includes('/@vite/') && request.url() !== HEARTBEAT_URL) requests.push(request.url());
  });
  await openPopulatedPrototype(page);
  await expectBoardFits(page);
  await page.evaluate(() => {
    const key = 'artemis.preset-editor-prototype.v1';
    const draft = JSON.parse(sessionStorage.getItem(key)!);
    draft.slotsB[2] = { ...draft.slotsA[0], active: false };
    draft.slotsA[0] = null;
    sessionStorage.setItem(key, JSON.stringify(draft));
    localStorage.setItem('figma-to-qml.pedalboard-storage-version', '2026-08-04-shared-real-pedal-library-v3');
    localStorage.removeItem('figma-to-qml.my-pedalboard-tabs-v3');
    localStorage.setItem('figma-to-qml.my-pedalboard-state', JSON.stringify({
      library: [], fixedSlots: [], slots: [
        { id: 'custom-drive', name: 'Custom & Drive', color: '#FAFAFA', type: 'drive' },
        { id: 'custom-delay', name: 'SupercalifragilisticexpialidociousDelay', color: '#16324F', type: 'delay' },
      ],
    }));
  });
  await page.reload();
  await expectBoardFits(page);
  const slot = page.locator('[data-preset-drop-bus="B"][data-preset-drop-index="2"]');
  const block = slot.locator('[data-physical-pedal-block]');
  await expect(block).toHaveAttribute('data-pedal-colour', '#FAFAFA');
  await expect(block).toHaveAttribute('data-pedal-led', 'off');
  await expect(block).toHaveAccessibleName('Custom & Drive');
  const enclosure = (await block.boundingBox())!;
  const bypass = slot.locator('xpath=ancestor::div[contains(@class, "prototype-physical-slot")]')
    .locator('[data-bypass-signal-direction="horizontal"]');
  const detour = (await bypass.boundingBox())!;
  expect(detour.x).toBeLessThan(enclosure.x);
  expect(detour.x + detour.width).toBeGreaterThan(enclosure.x + enclosure.width);
  expect(detour.y + detour.height).toBeGreaterThan(enclosure.y + enclosure.height);

  await expect(block.locator('[data-effect-symbol]')).toHaveAttribute('data-effect-symbol', 'drive');
  await expect(block.locator('[data-hardware-pedal-name]')).toHaveCSS('color', 'rgb(0, 0, 0)');
  const longName = page.locator('[data-preset-drop-bus="A"][data-preset-drop-index="1"] [data-physical-pedal-block]');
  await expect(longName).toHaveAttribute('data-pedal-colour', '#16324F');
  await expect(longName.locator('[data-hardware-pedal-name]')).toHaveCSS('color', 'rgb(255, 255, 255)');
  await expect(longName.locator('[data-effect-symbol]')).toHaveAttribute('data-effect-symbol', 'delay');
  expect(await longName.locator('[data-hardware-pedal-name]').evaluate((label) => {
    const area = label.parentElement!;
    return label.scrollWidth <= area.clientWidth && label.scrollHeight <= area.clientHeight + 1;
  })).toBe(true);
  await slot.getByRole('button').dblclick();
  await expect(block).toHaveAttribute('data-pedal-led', 'on');
  await page.getByRole('button', { name: 'Undo', exact: true }).tap();
  await expect(block).toHaveAttribute('data-pedal-led', 'off');
  await page.screenshot({ path: '/tmp/prototype-physical-block-custom.png' });
  await page.getByRole('button', { name: 'Open Preset pedal library drawer' }).tap();
  const drawerBlock = page.getByRole('button', { name: /Move L1 Custom & Drive/ }).locator('..').locator('[data-physical-pedal-block]');
  await expect(drawerBlock).toHaveAttribute('data-pedal-colour', '#FAFAFA');
  await expect(drawerBlock).toHaveAccessibleName('Custom & Drive');
  await expect(drawerBlock.locator('[data-effect-symbol]')).toHaveAttribute('data-effect-symbol', 'drive');
  await page.screenshot({ path: '/tmp/prototype-physical-block-drawer.png' });
  expect(requests).toEqual([]);
});

test('draws one detour around consecutive bypassed pedals and splits it when the middle pedal is enabled', async ({ page }) => {
  await openPopulatedPrototype(page);
  const bus = page.locator('[data-prototype-bus="A"]');
  const slots = bus.locator('[data-preset-drop-bus="A"]');
  for (let index = 0; index < 3; index++) await slots.nth(index).getByRole('button').dblclick();

  const detours = bus.locator('[data-bypass-signal-direction="horizontal"]');
  await expect(detours).toHaveCount(1);
  const first = (await slots.nth(0).boundingBox())!;
  const last = (await slots.nth(2).boundingBox())!;
  const route = (await detours.boundingBox())!;
  expect(route.x).toBeLessThan(first.x);
  expect(route.x + route.width).toBeGreaterThan(last.x + last.width);

  // The old centreline must also be absent from the gap between bypassed pedals.
  const second = (await slots.nth(1).boundingBox())!;
  const gap = { x: (first.x + first.width + second.x) / 2, y: first.y + first.height / 2 };
  expect(await page.locator('[data-prototype-wire="input-A"]').evaluate((node, point) => {
    const wire = node as SVGPathElement;
    return wire.isPointInStroke(new DOMPoint(point.x, point.y).matrixTransform(wire.getScreenCTM()!.inverse()));
  }, gap)).toBe(false);

  await slots.nth(1).getByRole('button').dblclick();
  await expect(detours).toHaveCount(2);
  await page.getByRole('button', { name: 'Undo', exact: true }).tap();
  await expect(detours).toHaveCount(1);
});

test('previews physical drop targets and undoes a move, swap and removal', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 480 });
  await openPopulatedPrototype(page);
  await expectBoardFits(page);
  const stored = () => page.evaluate(() => JSON.parse(sessionStorage.getItem('artemis.preset-editor-prototype.v1')!));
  const original = await stored();
  const slot = (index: number) => page.locator(`[data-preset-drop-bus="A"][data-preset-drop-index="${index}"]`);
  const frame = (await page.locator('[data-preset-signal-board-frame]').boundingBox())!;
  const start = async () => {
    const box = (await slot(0).boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, box.y - 12, { steps: 5 });
    await expect(page.locator('.prototype-physical-slot[data-prototype-drop-state="allowed"]')).toHaveCount(7);
  };
  for (const index of [3, 1]) {
    await start();
    const target = (await slot(index).boundingBox())!;
    await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 8 });
    const preview = page.locator('.prototype-drop-preview.physical');
    await expect(preview).toHaveAttribute('data-prototype-drop-preview', original.slotsA[0].name);
    await expect(preview).toContainText(index === 1 ? 'Swap pedals' : 'Place here');
    expect(await page.locator('[data-preset-signal-board-frame]').boundingBox()).toEqual(frame);
    await page.screenshot({ path: `/tmp/prototype-drop-preview-${index}.png` });
    await page.mouse.up();
    await expect.poll(async () => (await stored()).slotsA[index]).toEqual(original.slotsA[0]);
    await page.getByRole('button', { name: 'Undo', exact: true }).tap();
    await expect.poll(stored).toEqual(original);
  }
  await start();
  const bin = (await page.locator('[data-preset-removal-bin]').boundingBox())!;
  await page.mouse.move(bin.x + bin.width / 2, bin.y + bin.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await stored()).slotsA[0]).toBeNull();
  await expect(page.getByRole('status')).toContainText('Pedal removed');
  await page.getByRole('button', { name: 'Undo', exact: true }).tap();
  await expect.poll(stored).toEqual(original);
  await page.reload();
  await expectBoardFits(page);
  expect(await stored()).toEqual(original);
});

test('highlights available virtual positions, previews the destination and undoes folder moves', async ({ page }) => {
  await page.setViewportSize({ width: 1560, height: 720 });
  await openPopulatedPrototype(page);
  await expectBoardFits(page);
  const stored = () => page.evaluate(() => JSON.parse(sessionStorage.getItem('artemis.preset-editor-prototype.v1')!));
  const original = await stored();
  const position = (id: string) => page.locator(`[data-prototype-position="${id}"]`);
  const start = async () => {
    const box = (await position('A-pre').boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, box.y - 15, { steps: 5 });
    await expect(page.locator('.prototype-insert[data-prototype-drop-state="allowed"]')).toHaveCount(4);
    await expect(page.locator('.prototype-insert[data-prototype-drop-state="blocked"]')).toHaveCount(1);
  };
  await start();
  const target = (await position('B-mid').boundingBox())!;
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 8 });
  await expect(page.locator('[data-prototype-drop-preview="Virtual loop 1"]')).toBeVisible();
  await page.screenshot({ path: '/tmp/prototype-virtual-drop-preview.png' });
  await page.mouse.up();
  await expect(position('B-mid')).toHaveAccessibleName(/V1/);
  await page.getByRole('button', { name: 'Undo', exact: true }).tap();
  await expect.poll(stored).toEqual(original);
  await start();
  const occupied = (await position('B-post').boundingBox())!;
  await page.mouse.move(occupied.x + occupied.width / 2, occupied.y + occupied.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(page.getByRole('status')).toContainText('occupied');
  expect(await stored()).toEqual(original);
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toHaveCount(0);
});

test('removes virtual loops by mouse or touch, undoes removal and reinserts empty loops from the drawer', async ({ page }) => {
  test.setTimeout(120000);
  await page.setViewportSize({ width: 800, height: 480 });
  const errors: string[] = [];
  const runtimeRequests: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => {
    if (/:(8764|8765|8766)\//.test(request.url()) && request.url() !== HEARTBEAT_URL) runtimeRequests.push(request.url());
  });
  await openPopulatedPrototype(page);
  const chains = page.locator('[data-prototype-chain]');
  await expect(chains).toHaveCount(2, { timeout: 30000 });
  const stored = () => page.evaluate(() => JSON.parse(sessionStorage.getItem('artemis.preset-editor-prototype.v1')!));
  const original = await stored();
  const bin = page.locator('[data-preset-removal-bin]');
  const startMouse = async (id: number) => {
    const box = (await page.locator(`[data-prototype-chain="${id}"] .prototype-chain-pedals`).boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, box.y - 12, { steps: 5 });
    await expect(bin).toHaveAttribute('aria-hidden', 'false');
    const target = (await bin.boundingBox())!;
    await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 8 });
    await expect(bin).toHaveAttribute('data-removal-highlighted', 'true');
  };
  // Cancelling over Remove leaves the loop untouched.
  await startMouse(1);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(bin).not.toHaveClass(/visible/);
  expect(await stored()).toEqual(original);
  await startMouse(1);
  await page.mouse.up();
  await expect(chains).toHaveCount(1);
  await expect.poll(async () => (await stored()).loops[0]).toEqual({ id: 1, position: null, enabled: false, pedals: [], cab: null });
  await page.getByRole('button', { name: 'Undo', exact: true }).tap();
  await expect.poll(stored).toEqual(original);
  await expect(chains).toHaveCount(2);
  await startMouse(1);
  await page.mouse.up();
  await expect(chains).toHaveCount(1);

  const touch = await page.context().newCDPSession(page);
  const source = (await page.locator('[data-prototype-chain="2"] .prototype-chain-pedals').boundingBox())!;
  const from = { x: source.x + source.width / 2, y: source.y + source.height / 2 };
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] });
  await expect(bin).toHaveAttribute('aria-hidden', 'false');
  const target = (await bin.boundingBox())!;
  for (let step = 1; step <= 8; step++) await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{
    x: from.x + (target.x + target.width / 2 - from.x) * step / 8,
    y: from.y + (target.y + target.height / 2 - from.y) * step / 8,
  }] });
  await expect(bin).toHaveAttribute('data-removal-highlighted', 'true');
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(chains).toHaveCount(0);
  await expect.poll(async () => (await stored()).loops.map((loop: { position: string | null }) => loop.position)).toEqual([null, null]);
  await page.reload();
  await expect(page.locator('[data-preset-signal-scroll-viewport]')).toBeVisible({ timeout: 30000 });
  await expect(chains).toHaveCount(0);
  await page.getByRole('button', { name: 'Open Preset pedal library drawer' }).tap();
  await expect(page.getByRole('button', { name: 'Move Virtual Loop 1', exact: true })).toContainText('Available');
  await expect(page.getByRole('button', { name: 'Move Virtual Loop 2', exact: true })).toContainText('Available');
  const drawerLoop = (await page.getByRole('button', { name: 'Move Virtual Loop 1', exact: true }).boundingBox())!;
  const destination = (await page.locator('[data-prototype-position="A-pre"]').boundingBox())!;
  await page.mouse.move(drawerLoop.x + drawerLoop.width / 2, drawerLoop.y + drawerLoop.height / 2);
  await page.mouse.down();
  await page.mouse.move(drawerLoop.x + drawerLoop.width / 2, drawerLoop.y - 12, { steps: 5 });
  await page.mouse.move(destination.x + destination.width / 2, destination.y + destination.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(chains).toHaveCount(1);
  await selectLoop(page, 2);
  await page.locator('[data-prototype-position="B-post"]').tap();
  await expect(chains).toHaveCount(2);
  await expect.poll(async () => (await stored()).loops).toEqual([
    { id: 1, position: 'A-pre', enabled: true, pedals: [], cab: null },
    { id: 2, position: 'B-post', enabled: true, pedals: [], cab: null },
  ]);
  // Individual virtual effects are still available inside the stack editor.
  await page.locator('[data-prototype-chain="1"] .prototype-chain-pedals').tap();
  await page.getByRole('button', { name: 'Open pedal drawer', exact: true }).tap();
  await page.getByRole('button', { name: 'Delay', exact: true }).tap();
  await page.getByRole('button', { name: 'Add or drag Digital Delay', exact: true }).tap();
  await expect(page.getByRole('heading', { name: 'Digital Delay', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Back', exact: true }).tap();
  await backToPreset(page);
  await expect(page.locator('[data-prototype-chain="1"] .prototype-mini-pedal')).toHaveCount(1);
  expect(errors).toEqual([]);
  expect(runtimeRequests).toEqual([]);
});

test('shows bypass symbols and undoes folder edits in the correct order', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 480 });
  await openPopulatedPrototype(page);
  await expectBoardFits(page);
  await page.evaluate(() => {
    const key = 'artemis.preset-editor-prototype.v1';
    const state = JSON.parse(sessionStorage.getItem(key)!);
    state.fixedSlots = state.slotsA.slice(0, 2);
    state.fixedLoopsStereo = false;
    sessionStorage.setItem(key, JSON.stringify(state));
  });
  await page.reload();
  await expectBoardFits(page);
  const original = await page.evaluate(() => JSON.parse(sessionStorage.getItem('artemis.preset-editor-prototype.v1')!));
  const chain = page.locator('[data-prototype-chain="1"]');
  await expect(chain.locator('.prototype-folder-pages button svg')).toHaveCount(3);
  await chain.locator('.prototype-chain-pedals').dblclick();
  await expect(chain.getByRole('img', { name: 'Bypassed', exact: true })).toBeVisible();
  const physical = page.locator('[data-preset-drop-bus="A"][data-preset-drop-index="0"]');
  await physical.getByRole('button').dblclick();
  await expect(physical.locator('../..').getByRole('img', { name: 'Bypassed', exact: true })).toBeVisible();
  const fixed = page.locator('[data-prototype-fixed-loop="L6"]');
  await fixed.dblclick();
  await expect(fixed.getByRole('img', { name: 'Bypassed', exact: true })).toBeVisible();
  await page.screenshot({ path: '/tmp/prototype-bypass-indicators.png' });
  for (let edit = 0; edit < 3; edit++) await page.getByRole('button', { name: 'Undo', exact: true }).tap();
  await expect(page.getByRole('img', { name: 'Bypassed', exact: true })).toHaveCount(0);
  // Full-stack edits share the prototype's history.
  await chain.locator('.prototype-chain-pedals').tap();
  await expect(page.locator('[data-prototype-virtual-editor="1"]')).toBeVisible();
  const effect = original.loops[0].pedals[0].name;
  await page.getByRole('button', { name: new RegExp(`^Expand ${effect};`) }).press('ArrowRight');
  await removeStackPedal(page, effect);
  await expect(page.getByRole('button', { name: new RegExp(`^Expand ${effect};`) })).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo', exact: true }).tap();
  await expect(page.getByRole('button', { name: new RegExp(`^Expand ${effect};`) })).toBeVisible();
  await page.getByRole('button', { name: 'Undo', exact: true }).tap();
  await expect.poll(() => page.evaluate(() => JSON.parse(sessionStorage.getItem('artemis.preset-editor-prototype.v1')!))).toEqual(original);
});

for (const size of [{ width: 1560, height: 720 }, { width: 800, height: 480 }]) {
  test(`switches Bus B between Off, Dry and Effects locally at ${size.width}x${size.height}`, async ({ page }) => {
    await page.setViewportSize(size);
    const requests: string[] = [];
    const sockets: string[] = [];
    page.on('request', (request) => {
      if (['fetch', 'xhr'].includes(request.resourceType()) && !request.url().includes('/@vite/') && request.url() !== HEARTBEAT_URL) requests.push(request.url());
    });
    page.on('websocket', (socket) => { if (!socket.url().includes('127.0.0.1:4174')) sockets.push(socket.url()); });
    await openPopulatedPrototype(page);
    await expectBoardFits(page);
    const stored = () => page.evaluate(() => JSON.parse(sessionStorage.getItem('artemis.preset-editor-prototype.v1')!));
    const before = await stored();
    const frame = (await page.locator('[data-preset-signal-board-frame]').boundingBox())!;
    const slot = page.locator('[data-preset-drop-bus="A"]').first();
    const originalSize = (await slot.boundingBox())!;
    const controls = page.locator('[data-prototype-bus-controls]');
    const controlBox = (await controls.boundingBox())!;
    const input = (await page.locator('[data-prototype-input="B"]').boundingBox())!;
    const drawer = (await page.getByRole('button', { name: 'Open Preset pedal library drawer' }).boundingBox())!;
    const inputLabel = (await page.locator('[data-prototype-input="B"] [data-preset-routing-detail]').boundingBox())!;
    expect(controlBox.x).toBeGreaterThan(Math.max(input.x + input.width, inputLabel.x + inputLabel.width));
    expect(controlBox.x + controlBox.width).toBeLessThan(drawer.x);
    await expect(page.getByRole('button', { name: 'Effects', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: 'Dry', exact: true }).tap();
    await expect(page.getByRole('button', { name: 'Dry', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('[data-prototype-bus="B"]')).toHaveCount(0);
    await expect(page.locator('[data-prototype-wire="input-B"]')).toBeAttached();
    await expect(page.locator('[data-prototype-input="B"]').getByRole('button')).toBeDisabled();
    await expectBoardFits(page, 1);
    expect((await stored()).slotsB).toEqual(before.slotsB);
    expect((await stored()).loops).toEqual(before.loops);
    await page.screenshot({ path: `/tmp/prototype-bus-b-dry-${size.width}.png` });
    await page.reload();
    await expectBoardFits(page, 1);
    await expect(page.getByRole('button', { name: 'Dry', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: 'Effects', exact: true }).tap();
    await expectBoardFits(page);
    await expectChainsInline(page);
    await expectInputsAtPre(page);
    await page.getByRole('button', { name: 'Off', exact: true }).tap();
    await expect(page.locator('[data-prototype-input="B"], [data-prototype-wire="input-B"], [data-prototype-bus="B"]')).toHaveCount(0);
    await expectBoardFits(page, 1);
    const singleSlot = (await slot.boundingBox())!;
    const mixer = (await page.locator('[data-prototype-mixer]').boundingBox())!;
    expect(singleSlot.y + singleSlot.height / 2).toBeCloseTo(mixer.y + mixer.height / 2);
    expect(singleSlot.width).toBeCloseTo(originalSize.width);
    expect(singleSlot.height).toBeCloseTo(originalSize.height);
    expect(await page.locator('[data-preset-signal-board-frame]').boundingBox()).toEqual(frame);
    await page.screenshot({ path: `/tmp/prototype-bus-b-removed-${size.width}.png` });
    await page.reload();
    await expectBoardFits(page, 1);
    await page.getByRole('button', { name: 'Effects', exact: true }).tap();
    await expectBoardFits(page);
    await expectChainsInline(page);
    expect((await stored()).slotsB).toEqual(before.slotsB);
    expect((await stored()).loops).toEqual(before.loops);
    expect(requests).toEqual([]);
    expect(sockets).toEqual([]);
    const feedback = (await page.locator('.prototype-edit-feedback').boundingBox())!;
    const navbar = (await page.locator('header').boundingBox())!;
    const rowTop = await page.locator('[data-prototype-bus="A"] .prototype-physical-slot').evaluateAll((slots) =>
      Math.min(...slots.map((slot) => slot.getBoundingClientRect().top)));
    expect(feedback.x + feedback.width / 2).toBeCloseTo(size.width / 2);
    expect(feedback.y - navbar.y - navbar.height).toBeCloseTo(8, 0);
    expect(feedback.y + feedback.height).toBeLessThan(rowTop);
    await expect(page.locator('.prototype-gesture-hint')).toBeHidden();
    await page.screenshot({ path: `/tmp/prototype-bus-b-effects-${size.width}.png` });
    await page.getByRole('button', { name: 'Undo', exact: true }).tap();
    await expect(page.getByRole('button', { name: 'Off', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.prototype-gesture-hint')).toBeVisible();
  });
}

test('uses the full pedal drawer locally with a floating handle and inputs centred on Pre', async ({ page }) => {
  await page.setViewportSize({ width: 1560, height: 720 });
  const runtimeRequests: string[] = [];
  const runtimeSockets: string[] = [];
  page.on('request', (request) => {
    if (['fetch', 'xhr'].includes(request.resourceType()) && !request.url().includes('/@vite/') && request.url() !== HEARTBEAT_URL) runtimeRequests.push(request.url());
  });
  page.on('websocket', (socket) => { if (!socket.url().includes('127.0.0.1:4174')) runtimeSockets.push(socket.url()); });
  await openPopulatedPrototype(page);
  await expectBoardFits(page);
  await expect(page.locator('footer')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Add physical pedal', exact: true })).toHaveCount(0);
  const handle = page.getByRole('button', { name: 'Open Preset pedal library drawer' });
  const bounds = (await handle.boundingBox())!;
  expect(bounds.x + bounds.width / 2).toBeCloseTo(780, 0);
  expect(bounds.y).toBeGreaterThan(660);
  expect(bounds.y + bounds.height).toBeLessThanOrEqual(720);
  const viewport = (await page.locator('[data-preset-signal-scroll-viewport]').boundingBox())!;
  const inputA = (await page.locator('[data-prototype-input="A"]').boundingBox())!;
  const inputB = (await page.locator('[data-prototype-input="B"]').boundingBox())!;
  await expectInputsAtPre(page);
  expect(inputA.y - viewport.y).toBeCloseTo(12, 0);
  expect(viewport.y + viewport.height - inputB.y - inputB.height).toBeCloseTo(12, 0);
  const frame = (await page.locator('[data-preset-signal-board-frame]').boundingBox())!;

  await page.getByRole('button', { name: 'Add Pedal to A4' }).tap();
  await page.getByRole('button', { name: /Move L2 RAT/ }).tap();
  await expect(page.getByRole('button', { name: /Move RAT from A4/ })).toBeVisible();

  const dragTo = async (source: ReturnType<Page['locator']>, target: ReturnType<Page['locator']>) => {
    await source.click({ trial: true });
    const from = (await source.boundingBox())!;
    const to = (await target.boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    // Lift vertically before moving sideways, leaving horizontal swipes for browsing.
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2 - 35, { steps: 5 });
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 12 });
    await page.mouse.up();
  };
  await handle.tap();
  await dragTo(page.getByRole('button', { name: /Move L3 Space Echo/ }), page.getByRole('button', { name: 'Add Pedal to B3' }));
  await expect(page.getByRole('button', { name: /Move Space Echo from B3/ })).toBeVisible();

  await handle.tap();
  await expect(page.getByRole('button', { name: 'virtual', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Drag .* into a virtual loop/ })).toHaveCount(0);
  // Read all bounds together so drawer animation cannot skew their comparison.
  const { physicalTile, tiles } = await page.getByRole('button', { name: /Move L1 Tube Screamer/ }).evaluate((physical) => {
    const bounds = (node: Element) => {
      const { x, y, width, height } = node.getBoundingClientRect();
      return { x, y, width, height };
    };
    return { physicalTile: bounds(physical), tiles: Array.from(document.querySelectorAll('[data-preset-virtual-loop-tile]')).map(bounds) };
  });
  expect(tiles).toHaveLength(2);
  for (const tile of tiles) {
    expect(tile.width).toBeCloseTo(physicalTile.width);
    expect(tile.height).toBeCloseTo(physicalTile.height);
    expect(tile.y).toBeCloseTo(physicalTile.y);
  }
  expect(tiles[1].x).toBeGreaterThan(tiles[0].x + tiles[0].width);
  expect(physicalTile.x).toBeGreaterThan(tiles[1].x + tiles[1].width);
  const lastTile = (await page.getByRole('button', { name: /Move L5 / }).boundingBox())!;
  expect(lastTile.x + lastTile.width).toBeLessThanOrEqual(1560);
  await page.getByRole('button', { name: 'Close preset pedal library drawer' }).tap();
  await selectLoop(page, 2);
  await page.locator('[data-prototype-position="A-post"]').tap();
  await expect(page.locator('[data-prototype-position="A-post"]')).toHaveAccessibleName(/V2/);
  await handle.tap();
  await dragTo(page.getByRole('button', { name: 'Move Virtual Loop 1', exact: true }), page.locator('[data-prototype-position="B-pre"]'));
  await expect(page.locator('[data-prototype-position="B-pre"]')).toHaveAccessibleName(/V1/);
  expect(await page.locator('[data-preset-signal-board-frame]').boundingBox()).toEqual(frame);
  await expectBoardFits(page);
  await expectChainsInline(page);
  expect(runtimeRequests).toEqual([]);
  expect(runtimeSockets).toEqual([]);
  await page.screenshot({ path: '/tmp/prototype-floating-drawer-closed.png', animations: 'disabled' });
  await handle.tap();
  const drawer = page.locator('[data-preset-pedal-library-drawer]');
  await expect.poll(() => drawer.evaluate((node) => Math.abs(node.getBoundingClientRect().bottom - innerHeight))).toBeLessThan(1);
  await expect.poll(() => page.locator('[data-preset-virtual-loop-tile]').evaluateAll((tiles) => tiles.every((tile) => tile.getBoundingClientRect().bottom <= innerHeight))).toBe(true);
  await page.screenshot({ path: '/tmp/prototype-floating-drawer-open.png', animations: 'disabled' });
  await page.setViewportSize({ width: 800, height: 480 });
  await expect.poll(() => page.locator('[data-preset-virtual-loop-tile]').evaluateAll((tiles) => tiles.every((tile) => {
    const box = tile.getBoundingClientRect();
    return box.left >= 0 && box.right <= innerWidth && box.bottom <= innerHeight;
  }))).toBe(true);
  await page.screenshot({ path: '/tmp/prototype-floating-drawer-open-800.png', animations: 'disabled' });
});

test('prototype sends only the UI heartbeat and moves two independent chains across both buses', async ({ page }) => {
  const runtimeRequests: string[] = [];
  const runtimeSockets: string[] = [];
  page.on('request', (request) => {
    if (['fetch', 'xhr'].includes(request.resourceType()) && !request.url().includes('/@vite/') && request.url() !== HEARTBEAT_URL) runtimeRequests.push(request.url());
  });
  page.on('websocket', (socket) => {
    if (!socket.url().includes('127.0.0.1:4174')) runtimeSockets.push(socket.url());
  });
  await openPopulatedPrototype(page);
  const position = (id: string) => page.locator(`[data-prototype-position="${id}"]`);
  await expect(position('A-pre')).toHaveAccessibleName(/V1/, { timeout: 30000 });
  await expect(page.locator('[data-prototype-position]')).toHaveCount(6);
  await expect(page.locator('[data-prototype-chain]')).toHaveCount(2);
  const contents = await page.locator('[data-prototype-chain="1"] .prototype-mini-pedal').evaluateAll((pedals) => pedals.map((pedal) => pedal.getAttribute('aria-label')));

  // The other navbar actions remain previews; only the experiment button exits.
  const draft = await page.evaluate(() => sessionStorage.getItem('artemis.preset-editor-prototype.v1'));
  const navbar = page.locator('header');
  await expect(navbar.getByRole('button')).toHaveCount(10);
  for (const button of await navbar.getByRole('button').all()) {
    if (await button.getAttribute('aria-label') !== 'Return to Normal Preset Editor') await button.tap();
  }
  await expect(page).toHaveURL(/\?mode=prototype$/);
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  expect(await page.evaluate(() => sessionStorage.getItem('artemis.preset-editor-prototype.v1'))).toBe(draft);

  await selectLoop(page, 1);
  await expect(position('B-post')).toBeDisabled();
  await expect(position('A-pre')).toHaveAccessibleName(/V1/);
  await expect(position('B-post')).toHaveAccessibleName(/V2/);

  for (const [index, id] of ['A-mid', 'A-post', 'B-pre', 'B-mid', 'A-pre'].entries()) {
    if (index > 0) {
      await selectLoop(page, 1);
    }
    await position(id).click();
    await expect(position(id)).toHaveAccessibleName(/V1/);
    await expectChainsInline(page);
    expect(await page.locator('[data-prototype-chain="1"] .prototype-mini-pedal').evaluateAll((pedals) => pedals.map((pedal) => pedal.getAttribute('aria-label')))).toEqual(contents);
  }

  // A real pointer drag moves the entire chain to a different bus.
  const from = (await position('A-pre').boundingBox())!;
  const to = (await position('B-mid').boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 12 });
  await page.mouse.up();
  await expect(position('B-mid')).toHaveAccessibleName(/V1/);
  const moved = (await position('B-mid').boundingBox())!;
  const occupied = (await position('B-post').boundingBox())!;
  await page.mouse.move(moved.x + moved.width / 2, moved.y + moved.height / 2);
  await page.mouse.down();
  await page.mouse.move(occupied.x + occupied.width / 2, occupied.y + occupied.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(position('B-mid')).toHaveAccessibleName(/V1/);
  await expect(position('B-post')).toHaveAccessibleName(/V2/);
  await expect(page.getByRole('status')).toContainText('occupied by V2');
  await position('B-mid').dblclick();
  await expect(page.locator('[data-prototype-chain="1"]')).toHaveClass(/bypassed/);
  await page.waitForTimeout(350);
  await page.reload();
  await expect(position('B-mid')).toHaveAccessibleName(/V1/);
  await expect(page.locator('[data-prototype-chain="1"]')).toHaveClass(/bypassed/);
  expect(runtimeRequests).toEqual([]);
  expect(runtimeSockets).toEqual([]);
});

test('returns from prototype to the normal preset editor using the experiment button', async ({ page }) => {
  await page.routeWebSocket('ws://127.0.0.1:8766/**', (socket) => socket.close());
  await openPopulatedPrototype(page);
  await expectBoardFits(page);
  const draft = await page.evaluate(() => sessionStorage.getItem('artemis.preset-editor-prototype.v1'));
  await page.getByRole('button', { name: 'Return to Normal Preset Editor', exact: true }).tap();
  await expect(page.locator('[data-prototype-editor]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Prototype mode', exact: true })).toBeVisible({ timeout: 30000 });
  await expect(page).toHaveURL(/\/$/);
  expect(await page.evaluate(() => sessionStorage.getItem('artemis.preset-editor-prototype.v1'))).toBe(draft);
});

test('edits the inline chain and keeps neighbouring inserts separate on Bus B', async ({ page }) => {
  await openPopulatedPrototype(page);
  await selectLoop(page, 1);
  await page.locator('[data-prototype-position="B-pre"]').click();
  await selectLoop(page, 2);
  await page.locator('[data-prototype-position="B-mid"]').click();
  const first = (await page.locator('[data-prototype-chain="1"]').boundingBox())!;
  const second = (await page.locator('[data-prototype-chain="2"]').boundingBox())!;
  expect(first.x + first.width).toBeLessThan(second.x);
  await expectChainsInline(page);
  await page.getByRole('button', { name: 'Edit V1 chain, Bus B Pre', exact: true }).click();
  await addDelayToStack(page);
  await page.getByRole('button', { name: /^Expand Digital Delay;/ }).press('ArrowLeft');
  await backToPreset(page);
  await expect(page.locator('[data-prototype-chain="1"] .prototype-mini-pedal')).toHaveCount(3);
  await expect(page.locator('[data-prototype-chain="1"] .prototype-mini-pedal').nth(1)).toHaveAccessibleName('Digital Delay');
  await expectChainsInline(page);
  await page.screenshot({ path: '/tmp/prototype-preset-bus-b.png' });

  // Different-length chains can share a column on separate buses without clipping.
  await selectLoop(page, 2);
  await page.locator('[data-prototype-position="A-pre"]').click();
  await expectChainsInline(page);
  await expectBoardFits(page);
});

test('supports tapping and dragging at the scaled size on a small touch display', async ({ page }) => {
  // Device UIs opened over plain HTTP do not expose crypto.randomUUID.
  await page.addInitScript(() => Object.defineProperty(window.crypto, 'randomUUID', { value: undefined }));
  await page.setViewportSize({ width: 800, height: 480 });
  await openPopulatedPrototype(page);
  await selectLoop(page, 2);
  const target = page.locator('[data-prototype-position="A-mid"]');
  await expectBoardFits(page);
  await target.tap();
  await expect(target).toHaveAccessibleName(/V2/);
  await expect(page.locator('[data-prototype-chain="2"]')).toHaveCount(1);
  const destination = page.locator('[data-prototype-position="B-pre"]');
  const from = (await target.boundingBox())!;
  const to = (await destination.boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 10 });
  await page.mouse.up();
  await expect(destination).toHaveAccessibleName(/V2/);
  await expectBoardFits(page);

  const physicalSource = page.getByRole('button', { name: /Move Tube Screamer from A1/ });
  const physicalTarget = page.getByRole('button', { name: 'Add Pedal to A4' });
  const pedal = (await physicalSource.boundingBox())!;
  const slot = (await physicalTarget.boundingBox())!;
  await page.mouse.move(pedal.x + pedal.width / 2, pedal.y + pedal.height / 2);
  await page.mouse.down();
  await page.mouse.move(slot.x + slot.width / 2, slot.y + slot.height / 2, { steps: 12 });
  await page.mouse.up();
  const movedPedal = page.getByRole('button', { name: /Move Tube Screamer from A4/ });
  await expect(movedPedal).toBeVisible();
  await movedPedal.dblclick();
  await expect.poll(() => page.evaluate(() => JSON.parse(sessionStorage.getItem('artemis.preset-editor-prototype.v1')!).slotsA[3].active)).toBe(false);
  await page.mouse.move(slot.x + slot.width / 2, slot.y + slot.height / 2);
  await page.mouse.down();
  await page.mouse.move(slot.x + slot.width / 2 + 12, slot.y + slot.height / 2, { steps: 2 });
  const bin = (await page.locator('[data-preset-removal-bin]').boundingBox())!;
  await page.mouse.move(bin.x + bin.width / 2, bin.y + bin.height / 2, { steps: 12 });
  await page.mouse.up();
  await expect(page.getByRole('button', { name: 'Add Pedal to A4' })).toBeVisible();
});

test('previews only the first four pedals in two rows while keeping the full chain editable', async ({ page }) => {
  await page.addInitScript(() => {
    const pedals = Array.from({ length: 16 }, (_, index) => ({
      id: `effect-${index}`, name: `Long virtual effect name ${index + 1}`, type: 'delay', color: '#8844aa', shape: 'rounded',
    }));
    sessionStorage.setItem('artemis.preset-editor-prototype.v1', JSON.stringify({
      name: 'Long chains', slotsA: [], slotsB: [], fixedSlots: [], fixedLoopsStereo: false,
      loops: [
        { id: 1, position: 'A-pre', enabled: true, pedals },
        { id: 2, position: 'B-post', enabled: true, pedals: pedals.slice(0, 7) },
      ],
    }));
  });
  await openPopulatedPrototype(page);
  const previews = page.locator('[data-prototype-chain="1"] .prototype-mini-pedal');
  await expect(previews).toHaveCount(4, { timeout: 30000 });
  await expect(page.locator('[data-prototype-chain="2"] .prototype-mini-pedal')).toHaveCount(4);
  await expect(page.locator('[data-prototype-chain="1"] .prototype-folder-pages button')).toHaveCount(3);
  expect(await previews.evaluateAll((pedals) => pedals.map((pedal) => pedal.getAttribute('aria-label'))))
    .toEqual([1, 2, 3, 4].map((index) => `Long virtual effect name ${index}`));
  const cells = await previews.evaluateAll((pedals) => pedals.map((pedal) => {
    const { x, y } = pedal.getBoundingClientRect();
    return { x, y };
  }));
  expect(cells[0].y).toBeCloseTo(cells[1].y);
  expect(cells[2].y).toBeCloseTo(cells[3].y);
  expect(cells[2].y).toBeGreaterThan(cells[0].y);
  expect(cells[0].x).toBeCloseTo(cells[2].x);
  expect(cells[1].x).toBeCloseTo(cells[3].x);
  expect(cells[1].x).toBeGreaterThan(cells[0].x);
  await page.getByRole('button', { name: 'Edit V1 chain, Bus A Pre', exact: true }).click();
  await expect(page.getByRole('button', { name: /^Expand Long virtual effect name / })).toHaveCount(16);
  await page.getByRole('button', { name: /^Expand Long virtual effect name 5;/ }).press('ArrowLeft');
  await backToPreset(page);
  await expect(previews.nth(3)).toHaveAccessibleName('Long virtual effect name 5');
  const frame = (await page.locator('[data-preset-signal-board-frame]').boundingBox())!;
  const first = (await page.locator('[data-prototype-chain="1"]').boundingBox())!;
  const second = (await page.locator('[data-prototype-chain="2"]').boundingBox())!;
  expect(first.y).toBeGreaterThanOrEqual(frame.y);
  expect(second.y + second.height).toBeLessThanOrEqual(frame.y + frame.height);
  await expectBoardFits(page);
  await expectChainsInline(page);
  await page.setViewportSize({ width: 1560, height: 720 });
  await expectBoardFits(page);
  const height = await page.locator('[data-prototype-chain="1"]').evaluate((element) => (element as HTMLElement).offsetHeight);
  await page.setViewportSize({ width: 800, height: 480 });
  await expectBoardFits(page);
  expect(await page.locator('[data-prototype-chain="1"]').evaluate((element) => (element as HTMLElement).offsetHeight)).toBe(height);
});

test('compacts Bus B on aligned slots and adapts spacing without resizing the blocks', async ({ page }) => {
  await page.setViewportSize({ width: 1560, height: 720 });
  await openPopulatedPrototype(page);
  await expectBoardFits(page);
  await page.evaluate(() => {
    const key = 'artemis.preset-editor-prototype.v1';
    const state = JSON.parse(sessionStorage.getItem(key)!);
    const effects = [...state.loops[0].pedals, ...state.loops[1].pedals];
    state.slotsA = Array.from({ length: 5 }, (_, index) => ({ ...state.slotsA[index % 3], id: `physical-${index}` }));
    state.loops = state.loops.map((loop: { id: number }, index: number) => ({
      ...loop, position: index === 0 ? 'A-pre' : 'A-post',
      pedals: [...effects, { id: `amp-${index}`, name: 'Prototype amp', type: 'amp' }],
    }));
    sessionStorage.setItem(key, JSON.stringify(state));
  });
  await page.reload();
  await expectBoardFits(page);
  await expectChainsInline(page);
  await expect(page.locator('.prototype-mini-pedal')).toHaveCount(8);
  const sizes = () => page.evaluate(() => {
    const dimensions = (selector: string) => {
      const { width, height } = document.querySelector(selector)!.getBoundingClientRect();
      return [width, height];
    };
    return [
      Number(document.querySelector('[data-preset-signal-board-frame]')!.getAttribute('data-preset-board-scale')),
      ...dimensions('[data-preset-signal-board-frame]'),
      ...dimensions('[data-preset-drop-bus="A"][data-preset-drop-index="0"]'),
      ...dimensions('[data-prototype-chain="1"]'),
      ...dimensions('.prototype-mini-art'),
    ];
  });
  const fullSize = await sizes();
  const wires = () => page.locator('[data-prototype-wire^="input-"]').evaluateAll((paths) => paths.map((path) => path.getAttribute('d')));
  const expectFixedSize = async () => {
    (await sizes()).forEach((value, index) => expect(value).toBeCloseTo(fullSize[index], 3));
    await expectBoardFits(page);
    await expectChainsInline(page);
    await expectInputsAtPre(page);
    const gaps = await page.evaluate(() => {
      const nodes = Array.from(document.querySelectorAll('[data-preset-drop-bus="A"], [data-prototype-position^="A-"]'))
        .map((node) => (node.closest('[data-prototype-chain]') ?? node).getBoundingClientRect()).sort((a, b) => a.left - b.left);
      return nodes.slice(1).map((node, index) => node.left - nodes[index].right);
    });
    expect(gaps).toHaveLength(7);
    for (const gap of gaps) expect(Math.abs(gap - gaps[0])).toBeLessThan(.1);
  };
  await expectFixedSize();
  await page.screenshot({ path: '/tmp/prototype-compact-b-full-a.png' });
  for (const [id, position] of [[2, 'B-post'], [1, 'B-pre'], [2, 'B-mid'], [1, 'A-mid'], [2, 'A-post']] as const) {
    await selectLoop(page, id);
    await page.locator(`[data-prototype-position="${position}"]`).click();
    await expect(page.locator(`[data-prototype-position="${position}"]`)).toHaveAccessibleName(new RegExp(`V${id}`));
    await expectFixedSize();
    if (position === 'B-mid') await page.screenshot({ path: '/tmp/prototype-compact-b-mid.png' });
  }
  const fixedWires = await wires();
  await page.getByRole('button', { name: 'Edit V1 chain, Bus A Mid', exact: true }).click();
  for (let index = 0; index < 2; index++) await removeStackPedal(page);
  await backToPreset(page);
  await expect(page.locator('[data-prototype-chain="1"] .prototype-mini-pedal')).toHaveCount(2);
  await expectFixedSize();
  expect(await wires()).toEqual(fixedWires);
  await page.evaluate(() => {
    const key = 'artemis.preset-editor-prototype.v1';
    const state = JSON.parse(sessionStorage.getItem(key)!);
    state.slotsA = [];
    state.slotsB = [];
    state.loops[1].pedals = [];
    sessionStorage.setItem(key, JSON.stringify(state));
  });
  await page.reload();
  await expect(page.locator('.prototype-mini-pedal')).toHaveCount(2);
  await expectFixedSize();
  expect(await wires()).toEqual(fixedWires);
});

test('edits amps inside the virtual chain without losing them when moving the loop', async ({ page }) => {
  // Multiple artwork-picker visits and a reload can be slow on the shared device.
  test.setTimeout(120000);
  await page.setViewportSize({ width: 1560, height: 720 });
  await openPopulatedPrototype(page);
  await expectBoardFits(page);
  const chain = page.locator('[data-prototype-chain="1"]');
  const effects = await chain.locator('.prototype-mini-pedal').evaluateAll((pedals) => pedals.map((pedal) => pedal.getAttribute('aria-label')));
  await expectChainsInline(page);
  await page.getByRole('button', { name: 'Edit V1 chain, Bus A Pre', exact: true }).click();
  await page.getByRole('button', { name: 'Open amp pages for Virtual Loop 1' }).click();
  await page.getByRole('button', { name: 'Choose first amp' }).click();
  const firstName = await page.getByRole('button', { name: /^Selected amp model / }).getAttribute('aria-label');
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await backToPreset(page);
  await selectLoop(page, 1);
  await page.locator('[data-prototype-position="A-post"]').click();
  await expectChainsInline(page);
  await page.getByRole('button', { name: 'Edit V1 chain, Bus A Post', exact: true }).click();
  await addDelayToStack(page);
  await backToPreset(page);
  await page.reload();
  await expectBoardFits(page);
  expect((await chain.locator('.prototype-mini-pedal').evaluateAll((pedals) => pedals.map((pedal) => pedal.getAttribute('aria-label')))).slice(0, effects.length)).toEqual(effects);
  await expect(chain.locator('.prototype-mini-pedal').last()).toHaveAccessibleName('Digital Delay');
  await page.getByRole('button', { name: 'Edit V1 chain, Bus A Post', exact: true }).click();
  await page.getByRole('button', { name: 'Open amp pages for Virtual Loop 1' }).click();
  await expect(page.getByRole('button', { name: /^Selected amp model / })).toHaveAccessibleName(firstName!);
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await backToPreset(page);
  await expectBoardFits(page);
  await expectChainsInline(page);
});

test('previews folder pages in place and opens their editors only on tap', async ({ page }) => {
  test.setTimeout(120000);
  await page.addInitScript(() => Object.defineProperty(window.crypto, 'randomUUID', { value: undefined }));
  await page.setViewportSize({ width: 1560, height: 720 });
  const runtimeRequests: string[] = [];
  const errors: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.hostname === '127.0.0.1' && url.port !== '4174' && request.url() !== HEARTBEAT_URL) runtimeRequests.push(request.url());
  });
  page.on('websocket', (socket) => { if (!socket.url().includes(':4174')) runtimeRequests.push(socket.url()); });
  page.on('pageerror', (error) => errors.push(error.message));
  await openPopulatedPrototype(page);
  await expectBoardFits(page);
  const chain = page.locator('[data-prototype-chain="1"]');
  const initialBox = (await chain.boundingBox())!;
  const initialPedals = await chain.locator('.prototype-mini-pedal').evaluateAll((items) => items.map((item) => item.getAttribute('aria-label')));
  await expect(chain.locator('.prototype-folder-pages button')).toHaveCount(3);
  const touch = await page.context().newCDPSession(page);
  const swipe = async (direction: -1 | 1) => {
    const box = (await chain.boundingBox())!;
    const startX = box.x + box.width * (direction === 1 ? .82 : .18);
    const endX = box.x + box.width * (direction === 1 ? .18 : .82);
    const y = box.y + box.height * .4;
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: startX, y }] });
    for (let step = 1; step <= 6; step++) await touch.send('Input.dispatchTouchEvent', {
      type: 'touchMove', touchPoints: [{ x: startX + (endX - startX) * step / 6, y }],
    });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  const openPreview = async (id: 1 | 2, view: 'amp' | 'cab') => {
    const folder = page.locator(`[data-prototype-chain="${id}"]`);
    await expect(folder).toHaveAttribute('data-prototype-folder-page', view);
    await expect(page.locator('[data-prototype-virtual-editor]')).toHaveCount(0);
    await expect(page.locator('[data-preset-signal-board-frame]')).toBeVisible();
    await folder.locator('.prototype-chain-pedals').tap();
    await expect(page.locator(`[data-prototype-virtual-editor="${id}"]`)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Open pedal drawer', exact: true })).toBeVisible();
    await page.screenshot({ path: `/tmp/prototype-shared-stack-${page.viewportSize()!.width}.png` });
    await page.getByRole('button', { name: `Open amp pages for Virtual Loop ${id}` }).click();
    if (view === 'cab') {
      await page.getByRole('button', { name: 'Next amp page: NAM' }).click();
      await page.getByRole('button', { name: 'Next amp page: IR' }).click();
    }
  };
  await swipe(1);
  await expect(chain).toContainText('Add amp');
  expect(await chain.boundingBox()).toEqual(initialBox);
  await openPreview(1, 'amp');
  await page.getByRole('button', { name: 'Choose first amp', exact: true }).click();
  const ampName = (await page.getByRole('button', { name: /^Selected amp model / }).getAttribute('aria-label'))!;
  const knob = page.getByRole('slider').first();
  const before = Number(await knob.getAttribute('aria-valuenow'));
  await knob.press(before < .9 ? 'ArrowRight' : 'ArrowLeft');
  const editedValue = (await knob.getAttribute('aria-valuenow'))!;
  expect(Number(editedValue)).not.toBe(before);
  await page.screenshot({ path: '/tmp/prototype-folder-amp-editor.png' });
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await backToPreset(page);
  await expect(chain).toHaveAttribute('data-prototype-folder-page', 'amp');
  await expect(chain.getByRole('button', { name: 'V1 amp page', exact: true })).toHaveAttribute('aria-pressed', 'true');
  expect(await chain.boundingBox()).toEqual(initialBox);
  await swipe(1);
  await expect(chain).toContainText('Add cab');
  expect(await chain.boundingBox()).toEqual(initialBox);
  await openPreview(1, 'cab');
  await page.getByRole('button', { name: 'Next IR file', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Selected IR file 1×12 Open Back', exact: true })).toBeVisible();
  await page.screenshot({ path: '/tmp/prototype-folder-cab-editor.png' });
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await backToPreset(page);
  await expect(chain).toHaveAttribute('data-prototype-folder-page', 'cab');
  await expect(chain.getByRole('img', { name: '1×12 Open Back', exact: true })).toBeVisible();
  expect(await chain.boundingBox()).toEqual(initialBox);
  await swipe(-1);
  await expect(chain.getByRole('img')).toHaveAccessibleName(ampName.replace('Selected amp model ', ''));
  await openPreview(1, 'amp');
  await expect(page.getByRole('button', { name: /^Selected amp model / })).toHaveAccessibleName(ampName);
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await backToPreset(page);
  await swipe(-1);
  await expect(chain).toHaveAttribute('data-prototype-folder-page', 'pedals');
  await expect(page.locator('[data-prototype-virtual-editor]')).toHaveCount(0);
  expect(await chain.locator('.prototype-mini-pedal').evaluateAll((items) => items.map((item) => item.getAttribute('aria-label')))).toEqual(initialPedals);
  await chain.getByRole('button', { name: 'V1 cab page', exact: true }).click();
  await expect(chain.getByRole('img', { name: '1×12 Open Back', exact: true })).toBeVisible();
  await page.screenshot({ path: '/tmp/prototype-folder-cab-preview.png' });
  await openPreview(1, 'cab');
  await page.getByRole('button', { name: 'Selected IR file 1×12 Open Back', exact: true }).click();
  await page.getByRole('button', { name: 'Select No File', exact: true }).click();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await backToPreset(page);
  await expect(chain).toContainText('Add cab');
  await page.setViewportSize({ width: 800, height: 480 });
  await expectBoardFits(page);
  await swipe(-1);
  await openPreview(1, 'amp');
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await backToPreset(page);
  await chain.getByRole('button', { name: 'V1 pedals page', exact: true }).click();
  await expectChainsInline(page);
  await page.screenshot({ path: '/tmp/prototype-folder-small.png' });
  await page.getByRole('button', { name: 'V2 cab page', exact: true }).click();
  await openPreview(2, 'cab');
  await page.getByRole('button', { name: 'Next IR file', exact: true }).click();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await backToPreset(page);
  await page.reload();
  await expectBoardFits(page);
  await chain.getByRole('button', { name: 'V1 amp page', exact: true }).click();
  await openPreview(1, 'amp');
  await expect(page.getByRole('button', { name: /^Selected amp model / })).toHaveAccessibleName(ampName);
  await expect(page.getByRole('slider').first()).toHaveAttribute('aria-valuenow', editedValue);
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await backToPreset(page);
  await page.getByRole('button', { name: 'V2 cab page', exact: true }).click();
  await openPreview(2, 'cab');
  await expect(page.getByRole('button', { name: 'Selected IR file 1×12 Open Back', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await backToPreset(page);
  const stored = await page.evaluate(() => JSON.parse(sessionStorage.getItem('artemis.preset-editor-prototype.v1')!));
  expect(stored.loops[0].cab).toBeNull();
  expect(stored.loops[1].cab.name).toBe('1×12 Open Back');
  await selectLoop(page, 2);
  await page.locator('[data-prototype-position="A-mid"]').tap();
  await expect(page.locator('[data-prototype-chain="2"]')).toHaveAttribute('data-prototype-folder-page', 'cab');
  await expectChainsInline(page);
  expect(runtimeRequests).toEqual([]);
  expect(errors).toEqual([]);
});

test('keeps forward and reverse swipes as previews when they leave the folder edges', async ({ page }) => {
  await openPopulatedPrototype(page);
  await expectBoardFits(page);
  await selectLoop(page, 1);
  await page.locator('[data-prototype-position="A-mid"]').tap();
  await expect(page.locator('[data-prototype-position="A-mid"]')).toHaveAccessibleName(/V1/);
  const touch = await page.context().newCDPSession(page);
  const positions = () => page.locator('[data-prototype-chain]').evaluateAll((chains) => chains.map((chain) =>
    chain.querySelector('[data-prototype-position]')!.getAttribute('data-prototype-position')));
  const initialPositions = await positions();
  for (const viewport of [{ width: 1560, height: 720 }, { width: 800, height: 480 }]) {
    await page.setViewportSize(viewport);
    await expectBoardFits(page);
    for (const id of [1, 2]) {
      const chain = page.locator(`[data-prototype-chain="${id}"]`);
      for (const [direction, preview] of [[1, 'amp'], [1, 'cab'], [1, 'cab'], [-1, 'amp'], [-1, 'pedals'], [-1, 'pedals']] as const) {
        const box = (await chain.boundingBox())!;
        const start = { x: box.x + box.width / 2, y: box.y + box.height * .4 };
        // Travel past the card boundary in both directions, with a little vertical
        // drift. Previously this converted the swipe into a reorder mid-gesture.
        const distance = Math.max(70, box.width * .9);
        await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [start] });
        for (let step = 1; step <= 6; step++) await touch.send('Input.dispatchTouchEvent', {
          type: 'touchMove', touchPoints: [{ x: start.x - direction * distance * step / 6, y: start.y + step }],
        });
        await expect(chain).not.toHaveClass(/is-dragging/);
        await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await expect(chain).toHaveAttribute('data-prototype-folder-page', preview);
        await expect(page.locator('[data-prototype-virtual-editor], [role="dialog"]')).toHaveCount(0);
        expect(await positions()).toEqual(initialPositions);
      }
    }
    await expectChainsInline(page);
  }
});

for (const width of [800, 1560]) {
  test(`drags virtual blocks horizontally and diagonally with a matching ghost at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 800 ? 480 : 720 });
    await openPopulatedPrototype(page);
    await expectBoardFits(page);
    const chain = page.locator('[data-prototype-chain="1"]');
    const touch = await page.context().newCDPSession(page);
    const ghost = page.locator('body > .prototype-drag-ghost');
    const from = (await chain.boundingBox())!;
    const start = { x: from.x + from.width / 2, y: from.y + from.height * .4 };
    const border = await chain.evaluate((element) => getComputedStyle(element).borderColor);
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [start] });
    // Begin moving immediately, staying horizontal throughout pickup.
    for (let step = 1; step <= 4; step++) {
      await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: start.x + step * 12, y: start.y }] });
      await page.waitForTimeout(70);
    }
    await expect(chain).toHaveClass(/is-dragging/);
    await expect(ghost).toBeVisible();
    const ghostBox = (await ghost.boundingBox())!;
    expect(ghostBox.width).toBeCloseTo(from.width, 0);
    expect(ghostBox.height).toBeCloseTo(from.height, 0);
    expect(ghostBox.x).toBeCloseTo(from.x + 48, 0);
    expect(ghostBox.y).toBeCloseTo(from.y, 0);
    await expect(ghost.locator('.prototype-folder-pages button')).toHaveCount(3);
    await expect(ghost.locator('[data-prototype-chain], [data-prototype-position]')).toHaveCount(0);
    expect(await ghost.locator('.prototype-chain-bubble').evaluate((element) => getComputedStyle(element).borderColor)).toBe(border);
    await page.screenshot({ path: `/tmp/prototype-block-drag-ghost-${width}.png` });
    const target = (await page.locator('[data-prototype-position="A-mid"]').boundingBox())!;
    const targetCell = (await page.locator('[data-prototype-position="A-mid"]').locator('xpath=ancestor::div[contains(@class, "prototype-insert")]').boundingBox())!;
    await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: targetCell.x - 24, y: start.y }] });
    await expect.poll(async () => {
      const box = (await ghost.boundingBox())!;
      return Math.abs(box.x + box.width / 2 - target.x - target.width / 2);
    }).toBeLessThan(1);
    const snapped = (await ghost.boundingBox())!;
    expect(snapped.y + snapped.height / 2).toBeCloseTo(target.y + target.height / 2, 0);
    await page.screenshot({ path: `/tmp/prototype-block-snap-${width}.png` });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect(page.locator('[data-prototype-position="A-mid"]')).toHaveAccessibleName(/V1/);
    await expect(ghost).toHaveCount(0);
    await expect(chain).toHaveAttribute('data-prototype-folder-page', 'pedals');

    // A shallow diagonal previously got locked into the swipe path.
    const moved = (await chain.boundingBox())!;
    const diagonalStart = { x: moved.x + moved.width / 2, y: moved.y + moved.height * .4 };
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [diagonalStart] });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: diagonalStart.x - 24, y: diagonalStart.y + 12 }] });
    await expect(chain).toHaveClass(/is-dragging/);
    await expect(ghost).toBeVisible();
    const lower = (await page.locator('[data-prototype-position="B-pre"]').boundingBox())!;
    await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: lower.x + lower.width / 2, y: lower.y + lower.height / 2 }] });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect(page.locator('[data-prototype-position="B-pre"]')).toHaveAccessibleName(/V1/);
    await expect(chain).toHaveAttribute('data-prototype-folder-page', 'pedals');
    await expect(ghost).toHaveCount(0);
    await expect(page.locator('[data-prototype-virtual-editor]')).toHaveCount(0);
  });
}

test('holds folders to drag in any direction and accepts the full insertion area', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 480 });
  await openPopulatedPrototype(page);
  await expectBoardFits(page);
  const chain = page.locator('[data-prototype-chain="1"]');
  const frame = (await page.locator('[data-preset-signal-board-frame]').boundingBox())!;
  await chain.getByRole('button', { name: 'V1 amp page', exact: true }).tap();
  await expect(chain).toHaveAttribute('data-prototype-folder-page', 'amp');
  const touch = await page.context().newCDPSession(page);
  const start = async () => {
    const box = (await chain.boundingBox())!;
    const point = { x: box.x + box.width / 2, y: box.y + box.height * .4 };
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
    return point;
  };
  const move = async (from: { x: number; y: number }, to: { x: number; y: number }) => {
    for (let step = 1; step <= 8; step++) await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{
      x: from.x + (to.x - from.x) * step / 8, y: from.y + (to.y - from.y) * step / 8,
    }] });
  };
  const end = () => touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  // A hold picks up immediately, before movement, and can move horizontally.
  let from = await start();
  await expect(chain).toHaveClass(/is-dragging/);
  const cell = (await page.locator('[data-prototype-position="A-mid"]').locator('..').locator('..').boundingBox())!;
  const orb = (await page.locator('[data-prototype-position="A-mid"]').boundingBox())!;
  const to = { x: cell.x + cell.width / 2, y: cell.y + cell.height - 8 };
  expect(to.y).toBeGreaterThan(orb.y + orb.height + 8);
  await move(from, to);
  await end();
  await expect(page.locator('[data-prototype-position="A-mid"]')).toHaveAccessibleName(/V1/);
  await expect(chain).toHaveAttribute('data-prototype-folder-page', 'amp');
  await expect(page.locator('[data-prototype-virtual-editor]')).toHaveCount(0);
  // Holding also supports diagonal movement across both buses.
  from = await start();
  await expect(chain).toHaveClass(/is-dragging/);
  const lower = (await page.locator('[data-prototype-position="B-pre"]').boundingBox())!;
  await move(from, { x: lower.x + lower.width / 2, y: lower.y + lower.height / 2 });
  await end();
  await expect(page.locator('[data-prototype-position="B-pre"]')).toHaveAccessibleName(/V1/);
  await expect(chain).toHaveAttribute('data-prototype-folder-page', 'amp');
  await expectChainsInline(page);
  expect(await page.locator('[data-preset-signal-board-frame]').boundingBox()).toEqual(frame);
  // A vertical move picks up directly, leaving horizontal movement for swiping.
  from = await start();
  const upper = (await page.locator('[data-prototype-position="A-pre"]').boundingBox())!;
  await move(from, { x: upper.x + upper.width / 2, y: upper.y + upper.height / 2 });
  await end();
  await expect(page.locator('[data-prototype-position="A-pre"]')).toHaveAccessibleName(/V1/);
  // Cancelling a picked-up folder must not move it or open its editor afterwards.
  await start();
  await expect(chain).toHaveClass(/is-dragging/);
  await touch.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
  await expect(chain).not.toHaveClass(/is-dragging/);
  await expect(page.locator('[data-prototype-position="A-pre"]')).toHaveAccessibleName(/V1/);
  await expect(page.locator('[data-prototype-virtual-editor]')).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('splits the output corners and connects the lower stereo loop to both outputs', async ({ page }) => {
  await page.setViewportSize({ width: 1560, height: 720 });
  await openPopulatedPrototype(page);
  await expectBoardFits(page);
  const frame = (await page.locator('[data-preset-signal-board-frame]').boundingBox())!;
  const a = (await page.locator('[data-prototype-input="A"]').boundingBox())!;
  const b = (await page.locator('[data-prototype-input="B"]').boundingBox())!;
  const output = (await page.locator('[data-prototype-output="R"]').boundingBox())!;
  await expectInputsAtPre(page);
  expect(a.y).toBeCloseTo(frame.y);
  expect(b.y + b.height).toBeCloseTo(frame.y + frame.height);
  expect(output.width).toBeCloseTo(output.height);
  expect(frame.x + frame.width - output.x - output.width).toBeLessThan(output.width / 4);
  expect(output.y + output.height).toBeCloseTo(frame.y + frame.height);
  const leftOutput = (await page.locator('[data-prototype-output="L"]').boundingBox())!;
  expect(leftOutput.y).toBeCloseTo(frame.y);
  expect(leftOutput.x).toBeCloseTo(output.x);
  expect(leftOutput.width).toBeCloseTo(leftOutput.height);
  const mixer = (await page.locator('[data-prototype-mixer]').boundingBox())!;
  const lastPedal = (await page.locator('[data-preset-drop-bus="A"][data-preset-drop-index="4"]').boundingBox())!;
  expect(mixer.x).toBeGreaterThan(lastPedal.x + lastPedal.width);
  const upperLoop = (await page.locator('[data-prototype-fixed-loop="L6"]').boundingBox())!;
  const lowerLoop = (await page.locator('[data-prototype-fixed-loop="L7"]').boundingBox())!;
  await expect(page.locator('[data-prototype-fixed-loop="L6"] [data-physical-pedal-block]')).toHaveCount(1);
  await expect(page.locator('[data-prototype-fixed-loop="L7"] [data-physical-pedal-block]')).toHaveCount(1);
  expect(upperLoop.y + upperLoop.height).toBeLessThan(mixer.y);
  expect(lowerLoop.y).toBeGreaterThan(mixer.y + mixer.height);
  expect(lowerLoop.y + lowerLoop.height).toBeLessThan(output.y);
  expect(mixer.x + mixer.width / 2).toBeCloseTo(upperLoop.x + upperLoop.width / 2);
  expect(mixer.x + mixer.width / 2).toBeCloseTo(lowerLoop.x + lowerLoop.width / 2);
  expect(mixer.x + mixer.width / 2).toBeCloseTo(output.x + output.width / 2);
  await page.screenshot({ path: '/tmp/prototype-fixed-mono-pedals.png' });
  const expectWiresConnected = async () => expect(await page.evaluate(() => {
    const linked = Boolean(document.querySelector('[data-prototype-fixed-loop="L6/7"]'));
    const mixer = document.querySelector('[data-prototype-mixer]')!.getBoundingClientRect();
    return (['L', 'R'] as const).every((channel) => {
      const fixed = document.querySelector(`[data-prototype-fixed-loop="${linked ? 'L6/7' : channel === 'L' ? 'L6' : 'L7'}"]`)!.getBoundingClientRect();
      const output = document.querySelector(`[data-prototype-output="${channel}"]`)!.getBoundingClientRect();
      const end = (wire: string) => {
        const path = document.querySelector(`[data-prototype-wire="${wire}"]`) as SVGPathElement;
        const point = path.getPointAtLength(path.getTotalLength());
        return new DOMPoint(point.x, point.y).matrixTransform(path.getScreenCTM()!);
      };
      const fixedPoint = end(`mixer-fixed-${channel}`);
      const outputPoint = end(`fixed-output-${channel}`);
      const wireBounds = document.querySelector(`[data-prototype-wire="mixer-fixed-${channel}"]`)!.getBoundingClientRect();
      const clearsMixer = linked || channel === 'R' ? wireBounds.top >= mixer.bottom - 1 : wireBounds.bottom <= mixer.top + 1;
      return Math.abs(fixedPoint.y - (linked || channel === 'R' ? fixed.top : fixed.bottom)) < 1
        && clearsMixer && wireBounds.width < .1
        && Math.abs(mixer.x + mixer.width / 2 - fixed.x - fixed.width / 2) < 1
        && fixedPoint.x >= fixed.left && fixedPoint.x <= fixed.right
        && Math.abs(outputPoint.y - (channel === 'R' ? output.top : output.bottom)) < 1
        && outputPoint.x >= output.left && outputPoint.x <= output.right;
    });
  })).toBe(true);
  await expectWiresConnected();
  await expect(page.locator('[data-prototype-wire]')).toHaveCount(6);
  await expect(page.getByRole('button', { name: /Use L6 and L7/ })).toHaveCount(0);
  // Stereo may still come from a saved draft; the canvas no longer has a toggle.
  const setStereo = async (stereo: boolean) => {
    await page.evaluate((fixedLoopsStereo) => {
      const key = 'artemis.preset-editor-prototype.v1';
      sessionStorage.setItem(key, JSON.stringify({ ...JSON.parse(sessionStorage.getItem(key)!), fixedLoopsStereo }));
    }, stereo);
    await page.reload();
    await expectBoardFits(page);
  };
  await setStereo(true);
  const stereoLoop = page.locator('[data-prototype-fixed-loop="L6/7"]');
  await expect(stereoLoop).toBeVisible();
  await expect(stereoLoop.locator('[data-physical-pedal-block]')).toHaveCount(2);
  await expect(stereoLoop.locator('[data-pedal-led="on"]')).toHaveCount(2);
  const stereo = (await stereoLoop.boundingBox())!;
  expect(stereo.y).toBeGreaterThan(mixer.y + mixer.height);
  expect(stereo.y + stereo.height).toBeLessThan(output.y);
  await expectWiresConnected();
  await expectBoardFits(page);
  await page.screenshot({ path: '/tmp/prototype-amp-stereo-corner.png' });
  await setStereo(false);
  await expect(page.locator('[data-prototype-fixed-loop]')).toHaveCount(2);
  await page.locator('[data-prototype-input="A"]').click();
  await expect(page.locator('[data-prototype-input="A"]').getByRole('button')).toHaveAccessibleName('Bus A input 2. Select next input');
  await expect(page.locator('[data-prototype-input="A"] [data-preset-routing-circle]')).toHaveText('2');
  const leftOutputControl = page.locator('[data-prototype-output="L"] [data-preset-routing-circle]');
  const rightOutputControl = page.locator('[data-prototype-output="R"] [data-preset-routing-circle]');
  const leftOutputWires = page.locator('[data-prototype-wire="mixer-fixed-L"], [data-prototype-wire="fixed-output-L"]');
  const rightOutputWires = page.locator('[data-prototype-wire="mixer-fixed-R"], [data-prototype-wire="fixed-output-R"]');
  const expectWireColor = (wires: typeof leftOutputWires, color: string) => expect.poll(
    () => wires.evaluateAll((paths) => paths.map((path) => path.getAttribute('stroke'))),
  ).toEqual([color, color]);
  await expect(leftOutputControl).toHaveText('L');
  await expect(rightOutputControl).toHaveText('R');
  await expectWireColor(leftOutputWires, '#FACC15');
  await expectWireColor(rightOutputWires, '#3B82F6');
  await page.locator('[data-prototype-output="L"]').click();
  await expect(leftOutputControl).toHaveText('MIX');
  await expect(rightOutputControl).toHaveText('R');
  await expectWireColor(leftOutputWires, '#22C55E');
  await page.locator('[data-prototype-output="R"]').click();
  await expect(leftOutputControl).toHaveText('MIX');
  await expect(rightOutputControl).toHaveText('MIX');
  await expectWireColor(rightOutputWires, '#22C55E');
  await page.locator('[data-prototype-output="L"]').click();
  await expect(leftOutputControl).toHaveText('L');
  await expect(rightOutputControl).toHaveText('MIX');
  await page.locator('[data-prototype-output="R"]').click();
  await expect(leftOutputControl).toHaveText('L');
  await expect(rightOutputControl).toHaveText('R');

  await page.getByRole('button', { name: 'Off', exact: true }).click();
  await expect(leftOutputControl).toHaveText('MIX');
  await expect(rightOutputControl).toHaveText('MIX');
  await expectWireColor(leftOutputWires, '#22C55E');
  await expectWireColor(rightOutputWires, '#22C55E');
  await leftOutputControl.click();
  await expect(page.getByRole('alertdialog')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Outputs Are Fixed to MIX' })).toBeVisible();
  await page.getByRole('button', { name: 'Got It' }).click();
  await expect(leftOutputControl).toHaveText('MIX');
  await expect(rightOutputControl).toHaveText('MIX');
  await page.getByRole('button', { name: 'Effects', exact: true }).click();
  await expect(leftOutputControl).toBeEnabled();
  await expect(rightOutputControl).toBeEnabled();

  await page.evaluate(() => {
    const key = 'artemis.preset-editor-prototype.v1';
    const state = JSON.parse(sessionStorage.getItem(key)!);
    state.fixedSlots = ['Echo', 'Reverb'].map((name) => ({ id: name, name, type: 'delay', color: '#8844aa', shape: 'rounded', active: true }));
    sessionStorage.setItem(key, JSON.stringify(state));
  });
  await page.reload();
  await page.locator('[data-prototype-fixed-loop="L6"]').dblclick();
  await expect(page.locator('[data-prototype-fixed-loop="L6"]')).toHaveClass(/bypassed/);
  await expect(page.locator('[data-prototype-fixed-loop="L7"]')).not.toHaveClass(/bypassed/);
  await setStereo(true);
  await page.locator('[data-prototype-fixed-loop="L6/7"]').dblclick();
  await expect.poll(() => page.evaluate(() => JSON.parse(sessionStorage.getItem('artemis.preset-editor-prototype.v1')!).fixedSlots.every((pedal: { active: boolean }) => pedal.active))).toBe(true);
  await page.locator('[data-prototype-fixed-loop="L6/7"]').dblclick();
  await expect(page.locator('[data-prototype-fixed-loop="L6/7"]')).toHaveClass(/bypassed/);

  // Empty chains make the shortest board; its wires must still clear the larger mixer.
  await page.evaluate(() => {
    const key = 'artemis.preset-editor-prototype.v1';
    const state = JSON.parse(sessionStorage.getItem(key)!);
    state.loops.forEach((loop: { pedals: unknown[] }) => { loop.pedals = []; });
    sessionStorage.setItem(key, JSON.stringify(state));
  });
  await page.reload();
  await expectBoardFits(page);
  await expectWiresConnected();
});

test('keeps the supervised UI alive past the twelve-second watchdog timeout', async ({ page }) => {
  const heartbeats: unknown[] = [];
  page.on('request', (request) => {
    if (request.url() === HEARTBEAT_URL && request.method() === 'POST') heartbeats.push(request.postDataJSON());
  });
  await page.clock.install();
  await openPopulatedPrototype(page);
  await expect(page.locator('[data-prototype-editor]')).toBeVisible();
  await expect.poll(() => heartbeats.length).toBeGreaterThanOrEqual(1);
  await page.clock.runFor(16000);
  await expect.poll(() => heartbeats.length).toBeGreaterThanOrEqual(8);
  expect(heartbeats.every((body) => JSON.stringify(body) === JSON.stringify({ runtime: 'houston' }))).toBe(true);
});

test('keeps the complete board and controls on screen while resizing and rotating', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await openPopulatedPrototype(page);
  for (const size of [{ width: 1560, height: 720 }, { width: 1280, height: 600 }, { width: 800, height: 480 }, { width: 720, height: 1560 }, { width: 390, height: 844 }, { width: 1920, height: 1080 }]) {
    await page.setViewportSize(size);
    await expectBoardFits(page);
    await expectChainsInline(page);
    await expectInputsAtPre(page);
    const board = (await page.locator('[data-preset-signal-board-frame]').boundingBox())!;
    expect(board.width).toBeGreaterThanOrEqual(size.width - 26);
    const navbar = (await page.locator('header').boundingBox())!;
    for (const [topSelector, bottomSelector] of [
      ['[data-prototype-input="A"]', '[data-prototype-input="B"]'],
      ['[data-prototype-output="L"]', '[data-prototype-output="R"]'],
    ]) {
      const top = (await page.locator(topSelector).boundingBox())!;
      const bottom = (await page.locator(bottomSelector).boundingBox())!;
      const topGap = top.y - navbar.y - navbar.height;
      const bottomGap = size.height - bottom.y - bottom.height;
      expect(topGap).toBeCloseTo(12, 0);
      expect(topGap).toBeCloseTo(bottomGap, 0);
    }
    if (size.width === 1560) {
      // Keep the shared five-slot grid readable with two occupied virtual columns.
      const pedal = (await page.locator('[data-preset-drop-bus="A"][data-preset-drop-index="0"]').boundingBox())!;
      expect(pedal.width).toBeGreaterThan(140);
      expect((await page.locator('[data-prototype-input="A"]').boundingBox())!.width).toBeGreaterThan(70);
      const fontSize = await page.locator('[data-hardware-pedal-name]').first().evaluate((element) => {
        const scale = Number(document.querySelector('[data-preset-signal-board-frame]')!.getAttribute('data-preset-board-scale'));
        return parseFloat(getComputedStyle(element).fontSize) * scale * 1.5;
      });
      expect(fontSize).toBeGreaterThan(20);
    }
    for (const selector of ['header', '.prototype-gesture-hint']) {
      const bounds = (await page.locator(selector).boundingBox())!;
      expect(bounds.x).toBeGreaterThanOrEqual(0);
      expect(bounds.y).toBeGreaterThanOrEqual(0);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(size.width);
      expect(bounds.y + bounds.height).toBeLessThanOrEqual(size.height);
    }
    for (const label of ['Back', 'Preset Settings', 'Disable Input Buffers', 'Return to Normal Preset Editor', 'CTRL output 1', 'CTRL output 2', 'Midi', 'Mixer', 'Tuner', 'Open Preset pedal library drawer']) {
      const bounds = (await page.getByRole('button', { name: label, exact: true }).boundingBox())!;
      expect(bounds.x).toBeGreaterThanOrEqual(0);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(size.width);
    }
    await page.screenshot({ path: `/tmp/prototype-fit-${size.width}x${size.height}.png` });
  }
  expect(errors).toEqual([]);
});
