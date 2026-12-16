import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 1560, height: 720 } });

test('empty pedal and amp slots connect at their borders on the device screen', async ({ page }) => {
  const width = 1560, height = 720;
  await page.route('http://127.0.0.1:8765/**', route => route.abort());
  await page.routeWebSocket(/:8766/, socket => socket.close());
  await page.goto('/tests/browser/harness.html?virtual-loop-drawer=1');
  const loop = page.getByRole('region', { name: 'Effects Loop' });
  await expect(loop.getByText('Effects Loop', { exact: true })).toHaveCount(0);
  await expect(loop.locator('[data-signal-connector-color]')).toHaveCount(4);
  await expect(page.locator('[data-loop-signal-lead]')).toHaveCount(3);
  await expect(loop).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  const slots = loop.locator('[data-footswitch-nav-id^="vl-slot-"]');
  await expect(slots).toHaveCount(5);
  const boxes = await slots.evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().toJSON()));
  const gap = boxes[1].left - boxes[0].right;
  expect(gap).toBeGreaterThan(boxes[0].width * 0.35);
  await expect(loop.locator('[data-loop-signal-lead="output"]')).toHaveText('Row2');
  expect((boxes[0].left + boxes[4].right) / 2).toBeCloseTo(width / 2, 1);
  for (const [index, box] of boxes.entries()) {
    expect(box.top).toBeCloseTo(boxes[0].top, 1);
    expect(box.right).toBeLessThan(width);
    if (index) expect(box.left - boxes[index - 1].right).toBeCloseTo(gap, 1);
  }
  const stack = page.getByRole('region', { name: 'Amp Stack' });
  await expect(stack.getByRole('heading', { name: 'Amp Stack' })).toHaveCount(0);
  await expect(stack).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  const amp = (await stack.locator('[data-virtual-amp-stage-slot="head"]').boundingBox())!;
  const cab = (await page.locator('[data-virtual-amp-stage-slot="ir"]').boundingBox())!;
  expect(Math.min(amp.y, cab.y)).toBeGreaterThan(boxes[0].bottom);
  expect(amp.height).toBeCloseTo(cab.height, 1);
  expect(amp.width).toBeGreaterThan(2 * cab.width);
  expect(cab.x).toBeGreaterThan(amp.x + amp.width);
  expect(cab.y + cab.height / 2).toBeCloseTo(amp.y + amp.height / 2, 1);
  const closedFrame = await loop.boundingBox();
  const mode = page.locator('[data-virtual-mode-hint]');
  await expect(mode).toHaveCount(0);
  const input = (await stack.getByText('Unplaced', { exact: true }).boundingBox())!;
  const mix = (await stack.locator('.virtual-input-blend').boundingBox())!;
  expect((amp.x + mix.x + mix.width) / 2).toBeCloseTo(width / 2, 1);
  expect(amp.x).toBeCloseTo(boxes[0].left, 1);
  expect(mix.x - cab.x - cab.width).toBeCloseTo(cab.x - amp.x - amp.width, 1);
  const marker = loop.getByLabel('No Bus');
  const inputMarker = (await marker.boundingBox())!;
  expect(inputMarker.x + inputMarker.width).toBeLessThan(boxes[0].left);
  expect(inputMarker.width).toBeCloseTo(70.17, 1);
  expect((await loop.getByLabel('Row 2').boundingBox())!.width).toBeCloseTo(inputMarker.width, 1);
  expect(input.x).toBeGreaterThan(cab.x + cab.width);
  expect(input.x + input.width).toBeLessThan(width);
  const links = loop.locator('[data-signal-connector-color]');
  for (const [index, box] of boxes.slice(1).entries()) {
    const link = (await links.nth(index).boundingBox())!;
    expect(link.x + link.width).toBeCloseTo(box.left, 1);
    expect(link.x).toBeCloseTo(boxes[index].right, 1);
  }
  const firstAmpLead = (await stack.locator('[data-loop-signal-lead="amp-input"]').boundingBox())!;
  expect(firstAmpLead.x + firstAmpLead.width).toBeCloseTo(amp.x, 1);
  const ampLink = (await stack.locator('[data-signal-connector-color]').first().boundingBox())!;
  expect(ampLink.x).toBeCloseTo(amp.x + amp.width, 1);
  expect(ampLink.x + ampLink.width).toBeCloseTo(cab.x, 1);
  const drawer = page.locator('[data-virtual-loop-library-drawer]');
  await page.getByRole('button', { name: 'Open pedal drawer', exact: true }).tap();
  await expect.poll(async () => {
    const bounds = (await drawer.boundingBox())!;
    return Math.abs(bounds.y + bounds.height - height);
  }).toBeLessThan(1);
  const frame = (await loop.boundingBox())!;
  expect(frame.y + frame.height).toBeLessThan((await drawer.boundingBox())!.y);
  expect((await slots.last().boundingBox())!.width).toBeGreaterThanOrEqual(44);
  for (const library of ['Pedals', 'Amps', 'Cabs']) {
    await page.getByRole('group', { name: 'Library type' }).getByRole('button', { name: library }).tap();
    expect(await loop.boundingBox()).toEqual(closedFrame);
    expect(await page.locator('[data-virtual-amp-stage-slot="head"]').boundingBox()).toEqual(amp);
    expect(await page.locator('[data-virtual-amp-stage-slot="ir"]').boundingBox()).toEqual(cab);
  }
});

test('the navigation action bypasses and restores the effects loop', async ({ page }) => {
  await page.setViewportSize({ width: 1560, height: 720 });
  await page.route('http://127.0.0.1:8765/**', route => route.abort());
  await page.routeWebSocket(/:8766/, socket => socket.close());
  await page.goto('/tests/browser/harness.html?virtual-loop-drawer=1&focus-chain=1&mixer-nav=1');
  const bypass = page.getByRole('button', { name: 'Bypass Effects Loop' });
  await expect(bypass).toBeEnabled();
  await bypass.tap();
  const restore = page.getByRole('button', { name: 'Restore Effects Loop' });
  await expect(restore).toBeVisible();
  const slots = page.locator('[data-footswitch-nav-id^="vl-slot-loop1-"]');
  const firstDetour = slots.nth(0).locator('path[data-bypass-signal-direction="horizontal"]');
  const nextDetour = slots.nth(1).locator('path[data-bypass-signal-direction="horizontal"]');
  await expect(slots.nth(0).getByRole('img', { name: /Bypassed/ })).toBeVisible();
  await expect(slots.nth(0).locator('[data-block-bypass-indicator]')).toBeVisible();
  await expect(nextDetour).toBeAttached();
  const join = await page.locator('[data-virtual-effects-loop]').evaluate(grid => {
    const [first, next] = grid.querySelectorAll('[data-footswitch-nav-id^="vl-slot-loop1-"]');
    const firstPath = first.querySelector<SVGPathElement>('path[data-bypass-signal-direction="horizontal"]')!;
    const nextPath = next.querySelector<SVGPathElement>('path[data-bypass-signal-direction="horizontal"]')!;
    const start = firstPath.getPointAtLength(0).matrixTransform(firstPath.getScreenCTM()!);
    const end = firstPath.getPointAtLength(firstPath.getTotalLength()).matrixTransform(firstPath.getScreenCTM()!);
    const nextStart = nextPath.getPointAtLength(0).matrixTransform(nextPath.getScreenCTM()!);
    const connector = grid.querySelectorAll('[data-signal-connector-color]')[0].getBoundingClientRect();
    const firstSlot = first.getBoundingClientRect();
    return {
      startX: start.x,
      slotLeft: firstSlot.left,
      slotBottom: firstSlot.bottom,
      endX: end.x,
      endY: end.y,
      nextX: nextStart.x,
      nextY: nextStart.y,
      connectorLeft: connector.left,
      connectorRight: connector.right,
      connectorY: connector.y + connector.height / 2,
    };
  });
  expect(join.startX).toBeCloseTo(join.slotLeft, 1);
  expect(join.endY).toBeGreaterThan(join.slotBottom);
  expect(join.endX).toBeCloseTo(join.connectorLeft, 1);
  expect(join.nextX).toBeCloseTo(join.connectorRight, 1);
  expect(join.endY).toBeCloseTo(join.connectorY, 1);
  expect(join.nextY).toBeCloseTo(join.connectorY, 1);
  await restore.tap();
  await expect(bypass).toBeVisible();
  await expect(firstDetour).toHaveCount(0);
  await expect(slots.nth(0).locator('[data-block-bypass-indicator]')).toHaveCount(0);
  const finalPedal = (await slots.last().boundingBox())!;
  const output = (await page.locator('[data-loop-signal-lead="output"]').boundingBox())!;
  expect(output.x).toBeCloseTo(finalPedal.x + finalPedal.width, 1);
  expect(output.x + output.width).toBeLessThan(1560);
  expect(output.y + output.height / 2).toBeCloseTo(finalPedal.y + finalPedal.height / 2, 1);
  const lastAmp = (await page.locator('[data-virtual-amp-stage-slot]').first().boundingBox())!;
  const input = (await page.locator('[data-loop-signal-lead="amp-input"]').boundingBox())!;
  expect(input.x).toBeGreaterThan(0);
  await expect(page.locator('[data-loop-signal-lead="amp-input"]')).toHaveText('Row1');
  expect(input.x + input.width).toBeCloseTo(lastAmp.x, 1);
  expect(input.y + input.height / 2).toBeCloseTo(lastAmp.y + lastAmp.height / 2, 1);
});

for (const dual of [false, true]) {
  test(`the amp bypass clears the ${dual ? 'top' : 'bottom'} in the ${dual ? 'dual' : 'single'} loop layout`, async ({ page }) => {
    await page.setViewportSize({ width: 1560, height: 720 });
    await page.route('http://127.0.0.1:8765/**', route => route.abort());
    await page.routeWebSocket(/:8766/, socket => socket.close());
    await page.goto(`/tests/browser/harness.html?virtual-loop-drawer=1&focus-chain=1&bypassed-amp=1${dual ? '&snapshot-nav=1' : ''}`);

    const amp = page.getByRole('button', { name: 'Edit Amp for Virtual Loop 1' });
    await expect(amp.getByRole('img', { name: 'Amp Bypassed' })).toBeVisible();
    await amp.hover();
    const route = await amp.evaluate((tile, dual) => {
      const path = tile.querySelector<SVGPathElement>('path[data-bypass-signal-direction="horizontal"]')!;
      const bounds = tile.getBoundingClientRect();
      const start = path.getPointAtLength(0).matrixTransform(path.getScreenCTM()!);
      const end = path.getPointAtLength(path.getTotalLength()).matrixTransform(path.getScreenCTM()!);
      const detour = path.getBoundingClientRect();
      const connectors = dual
        ? tile.closest('[data-virtual-only-signal-row]')!.querySelectorAll('[data-signal-connector-color]')
        : tile.closest('section')!.querySelectorAll('[data-loop-signal-lead="amp-input"]');
      const port = connectors[connectors.length - 1]?.getBoundingClientRect();
      return {
        entryOffsetX: start.x - bounds.left,
        inputOverlap: port && port.right - start.x,
        entryBelow: start.y - bounds.bottom,
        inputOffsetY: port && start.y - (port.top + port.height / 2),
        clearance: dual ? bounds.top - detour.top : detour.bottom - bounds.bottom,
        clearanceRight: end.x - bounds.right,
      };
    }, dual);
    if (dual) {
      expect(route.inputOverlap).toBeGreaterThanOrEqual(-0.1);
      expect(route.inputOffsetY).toBeCloseTo(0, 1);
    } else {
      expect(route.entryOffsetX).toBeCloseTo(0, 1);
      expect(route.entryBelow).toBeGreaterThan(0);
      expect(route.inputOverlap).toBeCloseTo(0, 1);
      expect(route.inputOffsetY).toBeCloseTo(0, 1);
    }
    expect(route.clearance).toBeGreaterThan(0);
    expect(route.clearanceRight).toBeGreaterThan(0);
  });
}

test('the bypass runs straight from the amp to the cab when both are bypassed', async ({ page }) => {
  await page.goto('/tests/browser/harness.html?virtual-loop-drawer=1&focus-chain=1&bypassed-amp=1&bypassed-cab=1');
  const amp = page.getByRole('button', { name: 'Edit Amp for Virtual Loop 1' });
  const cab = page.getByRole('button', { name: 'Edit Cab for Virtual Loop 1' });
  await expect(cab.getByRole('img', { name: 'Cab Bypassed' })).toBeVisible();
  await expect(amp.locator('[data-block-bypass-indicator]')).toBeVisible();
  await expect(cab.locator('[data-block-bypass-indicator]')).toBeVisible();
  await cab.hover();
  const pathAt = (tile: typeof amp, atEnd: boolean) => tile.locator('path[data-bypass-signal-direction]').evaluate((node, end) => {
    const path = node as SVGPathElement;
    const p = path.getPointAtLength(end ? path.getTotalLength() : 0).matrixTransform(path.getScreenCTM()!);
    return { x: p.x, y: p.y };
  }, atEnd);
  const exit = await pathAt(amp, true);
  const entry = await pathAt(cab, false);
  const bounds = (await cab.boundingBox())!;
  expect(entry.x).toBeCloseTo(bounds.x, 1);
  expect(entry.y).toBeGreaterThan(bounds.y + bounds.height);
  const link = (await page.getByRole('region', { name: 'Amp Stack' }).locator('[data-virtual-amp-slot] > [data-signal-connector-color], [data-virtual-amp-slot] > div > [data-signal-connector-color]').last().boundingBox())!;
  expect(exit.x).toBeCloseTo(link.x, 1);
  expect(entry.x).toBeCloseTo(link.x + link.width, 1);
  expect(link.y + link.height / 2).toBeCloseTo(exit.y, 1);
  expect(exit.y).toBeCloseTo(entry.y, 1);
  const output = await pathAt(cab, true);
  expect(output.x).toBeGreaterThan(bounds.x + bounds.width);
  expect(output.y).toBeCloseTo(bounds.y + bounds.height / 2, 1);
});

for (const count of [4, 5]) {
  test(`the last of ${count} occupied pedals connects to the following wire`, async ({ page }) => {
    await page.goto(`/tests/browser/harness.html?virtual-loop-drawer=1&focus-chain=1&return-test=${count}&bypassed-amp=1`);
    const loop = page.getByRole('region', { name: 'Effects Loop' });
    const last = loop.locator('[data-footswitch-nav-id^="vl-slot-"]').nth(count - 1);
    const path = last.locator('path[data-bypass-signal-direction]');
    await expect(path).toBeVisible();
    const ports = await path.evaluate(node => {
      const bypass = node as SVGPathElement;
      const endpoint = (path: SVGPathElement, length: number) => {
        const p = path.getPointAtLength(length).matrixTransform(path.getScreenCTM()!);
        return { x: p.x, y: p.y };
      };
      return { input: endpoint(bypass, 0), output: endpoint(bypass, bypass.getTotalLength()) };
    });
    const bounds = (await last.boundingBox())!;
    const connectors = loop.locator('[data-signal-connector-color]');
    await expect(connectors).toHaveCount(4);
    const link = (await connectors.nth(count - 2).boundingBox())!;
    expect(link.x + link.width).toBeCloseTo(ports.input.x, 1);
    expect(ports.input.x).toBeLessThan(bounds.x);
    const output = count === 5 ? loop.locator('[data-loop-signal-lead="output"]') : connectors.nth(count - 1);
    const followingLink = (await output.boundingBox())!;
    expect(followingLink.x).toBeCloseTo(ports.output.x, 1);
    expect(followingLink.y + followingLink.height / 2).toBeCloseTo(ports.output.y, 1);
    if (count === 5) expect(ports.output.y).toBeGreaterThan(bounds.y + bounds.height);
    else expect(ports.output.y).toBeCloseTo(bounds.y + bounds.height / 2, 1);

    // With only the amp bypassed, the cab's input starts at the amp's outer lead.
    const stack = page.getByRole('region', { name: 'Amp Stack' });
    const ampPath = stack.locator('[data-virtual-amp-stage-slot="head"] path[data-bypass-signal-direction]');
    const ampExit = await ampPath.evaluate(node => {
      const p = node as SVGPathElement;
      return p.getPointAtLength(p.getTotalLength()).matrixTransform(p.getScreenCTM()!).x;
    });
    expect((await stack.locator('[data-virtual-amp-slot] > div > [data-signal-connector-color]').last().boundingBox())!.x).toBeCloseTo(ampExit, 1);
  });
}

test('mode choices fill one button row and summaries fit on one line', async ({ page }) => {
  await page.goto('/tests/browser/harness.html?virtual-loop-drawer=1&nam-pedal=1&snapshot-nav=1');
  await page.getByRole('button', { name: 'Show VL-1 virtual load' }).tap();
  await page.getByRole('button', { name: 'Change Mode' }).tap();
  const group = page.getByRole('group', { name: 'NAM mode' });
  await expect(group.locator(':scope > *')).toHaveCount(3);
  const boxes = await group.getByRole('button').evaluateAll(nodes => nodes.map(n => n.getBoundingClientRect().toJSON()));
  for (const box of boxes) {
    expect(box.y).toBe(boxes[0].y);
    expect(box.width).toBeCloseTo(boxes[0].width, 0);
    expect(box.width).toBeGreaterThan(300);
  }
  for (const mode of ['Single', 'Lite', 'Legacy']) {
    await group.getByRole('button', { name: mode }).tap();
    const summary = page.getByRole('dialog').locator('p[aria-live]');
    expect(await summary.evaluate(n => n.clientHeight <= Math.ceil(parseFloat(getComputedStyle(n).lineHeight)))).toBe(true);
    const body = page.getByRole('dialog').locator('.overflow-y-auto');
    expect(await body.evaluate(n => n.scrollHeight <= n.clientHeight + 1)).toBe(true);
  }
});
