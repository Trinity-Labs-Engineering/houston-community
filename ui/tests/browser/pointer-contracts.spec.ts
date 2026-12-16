import { expect, test, type CDPSession, type Locator, type Page } from '@playwright/test';

interface Point {
  x: number;
  y: number;
}

async function centre(page: Page, testId: string): Promise<Point> {
  const box = await page.getByTestId(testId).boundingBox();
  if (!box) {
    throw new Error(`No bounding box for ${testId}`);
  }
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

async function locatorCentre(locator: Locator): Promise<Point> {
  const box = await locator.boundingBox();
  if (!box) {
    throw new Error('No bounding box for locator');
  }
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

async function dispatchTouch(
  session: CDPSession,
  type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel',
  point?: Point,
): Promise<void> {
  await session.send('Input.dispatchTouchEvent', {
    type,
    touchPoints: point
      ? [{ x: point.x, y: point.y, id: 1, radiusX: 1, radiusY: 1, force: 1 }]
      : [],
  });
}

test.beforeEach(async ({ page }) => {
  await page.goto('/tests/browser/harness.html');
  await expect(page.getByTestId('fader')).toBeVisible();
});

test('a real touch fader gesture previews locally and commits once on release', async ({ page }) => {
  const session = await page.context().newCDPSession(page);
  const start = await centre(page, 'fader');
  const moved = { x: start.x, y: start.y - 80 };

  await dispatchTouch(session, 'touchStart', start);
  await dispatchTouch(session, 'touchMove', moved);
  await page.waitForTimeout(70);
  await expect(page.getByTestId('fader-previews')).not.toHaveText('[]');
  await expect(page.getByTestId('fader-commits')).toHaveText('[]');

  await dispatchTouch(session, 'touchEnd');
  await expect(page.getByTestId('fader-commits')).toHaveText(/^\[[^,]+\]$/);
  await page.waitForTimeout(80);
  await expect(page.getByTestId('fader-commits')).toHaveText(/^\[[^,]+\]$/);
});

test('touch cancellation restores the last committed fader value once', async ({ page }) => {
  const session = await page.context().newCDPSession(page);
  const start = await centre(page, 'fader');

  await dispatchTouch(session, 'touchStart', start);
  await dispatchTouch(session, 'touchMove', { x: start.x, y: start.y - 80 });
  await page.waitForTimeout(70);
  await expect(page.getByTestId('fader-previews')).not.toHaveText('[]');
  await dispatchTouch(session, 'touchCancel');

  await expect(page.getByTestId('fader-commits')).toHaveText('[0.5]');
  await expect(page.getByTestId('fader')).toHaveAttribute('data-rendered-value', '0.5');
});

test('touch drag performs no structural mutation before drop and one on drop', async ({ page }) => {
  const session = await page.context().newCDPSession(page);
  const source = await centre(page, 'drag-source');
  const target = await centre(page, 'drop-target');

  await dispatchTouch(session, 'touchStart', source);
  await dispatchTouch(session, 'touchMove', target);
  await page.waitForTimeout(50);
  await expect(page.getByTestId('drop-count')).toHaveText('0');

  await dispatchTouch(session, 'touchEnd');
  await expect(page.getByTestId('drop-count')).toHaveText('1');
  await page.waitForTimeout(50);
  await expect(page.getByTestId('drop-count')).toHaveText('1');
});

test('unmounting an inactive drag view cancels its pending gesture', async ({ page }) => {
  const session = await page.context().newCDPSession(page);
  const source = await centre(page, 'drag-source');
  const target = await centre(page, 'drop-target');

  await dispatchTouch(session, 'touchStart', source);
  await dispatchTouch(session, 'touchMove', target);
  await page.evaluate(() => {
    (document.querySelector('[data-testid="hide-drag"]') as HTMLButtonElement).click();
  });
  await expect(page.getByTestId('drag-source')).toHaveCount(0);
  await dispatchTouch(session, 'touchEnd');
  await page.waitForTimeout(50);

  await expect(page.getByTestId('drop-count')).toHaveText('0');
});

test('a real horizontal touch swipe uses native scrolling and crosses a full card', async ({ page }) => {
  const session = await page.context().newCDPSession(page);
  const content = page.getByTestId('native-swipe-content');
  const viewport = content.locator('..');
  const box = await viewport.boundingBox();
  if (!box) {
    throw new Error('No native swipe viewport');
  }
  const y = box.y + box.height / 2;

  await dispatchTouch(session, 'touchStart', { x: box.x + box.width - 40, y });
  await dispatchTouch(session, 'touchMove', { x: box.x + box.width - 200, y });
  await page.waitForTimeout(16);
  await dispatchTouch(session, 'touchMove', { x: box.x + box.width - 400, y });
  await page.waitForTimeout(16);
  await dispatchTouch(session, 'touchMove', { x: box.x + 80, y });
  await dispatchTouch(session, 'touchEnd');
  await page.waitForTimeout(200);

  const scrollLeft = await viewport.evaluate((element) => element.scrollLeft);
  expect(scrollLeft).toBeGreaterThan(220);
});

test('a real touch starting on a drawer pedal scrolls horizontally instead of dragging it', async ({ page }) => {
  await page.goto('/tests/browser/harness.html?drawer-gesture=1');
  await expect(page.getByTestId('drawer-card-drag-source')).toBeVisible();
  const session = await page.context().newCDPSession(page);
  const source = await centre(page, 'drawer-card-drag-source');
  const content = page.getByTestId('drawer-card-swipe-content');
  const viewport = content.locator('..');

  await dispatchTouch(session, 'touchStart', source);
  await dispatchTouch(session, 'touchMove', { x: source.x - 180, y: source.y + 3 });
  await page.waitForTimeout(16);
  await dispatchTouch(session, 'touchMove', { x: source.x - 420, y: source.y + 4 });
  await dispatchTouch(session, 'touchEnd');
  await page.waitForTimeout(200);

  await expect(page.getByTestId('drawer-card-drop-count')).toHaveText('0');
  await expect.poll(() => viewport.evaluate((element) => element.scrollLeft)).toBeGreaterThan(300);
});

test('an upward touch from a drawer pedal still promotes into a placement drag', async ({ page }) => {
  await page.goto('/tests/browser/harness.html?drawer-gesture=1');
  await expect(page.getByTestId('drawer-card-drag-source')).toBeVisible();
  const session = await page.context().newCDPSession(page);
  const source = await centre(page, 'drawer-card-drag-source');
  const target = await centre(page, 'drawer-card-drop-target');

  await dispatchTouch(session, 'touchStart', source);
  await dispatchTouch(session, 'touchMove', target);
  await page.waitForTimeout(50);
  await expect(page.getByTestId('drawer-card-drop-count')).toHaveText('0');
  await dispatchTouch(session, 'touchEnd');

  await expect(page.getByTestId('drawer-card-drop-count')).toHaveText('1');
});

test('a diagonal first move from a preset drawer pedal promotes into a placement drag', async ({ page }) => {
  await page.goto('/tests/browser/harness.html?drawer-gesture=1');
  await expect(page.getByTestId('drawer-card-drag-source')).toBeVisible();
  const session = await page.context().newCDPSession(page);
  const source = await centre(page, 'drawer-card-drag-source');
  const target = await centre(page, 'drawer-card-drop-target');

  await dispatchTouch(session, 'touchStart', source);
  await dispatchTouch(session, 'touchMove', { x: source.x - 180, y: source.y - 70 });
  await expect(page.locator('[data-preset-drag-ghost="true"]')).toBeVisible();
  await dispatchTouch(session, 'touchMove', target);
  await dispatchTouch(session, 'touchEnd');

  await expect(page.getByTestId('drawer-card-drop-count')).toHaveText('1');
});

test('VirtualLoopEditor collapses its drawer and places a pedal after an upward touch drag', async ({ page }) => {
  await page.setViewportSize({ width: 1560, height: 720 });
  await page.goto('/tests/browser/harness.html?virtual-loop-drawer=1');
  await expect(page.getByRole('button', { name: 'V1-1', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'V1-1', exact: true }).click();

  const session = await page.context().newCDPSession(page);
  const source = await locatorCentre(page.getByRole('button', { name: 'Add or drag Browser Drawer Delay' }));
  await dispatchTouch(session, 'touchStart', source);
  await dispatchTouch(session, 'touchMove', { x: source.x + 2, y: source.y - 100 });

  await expect(page.locator('[data-virtual-library-drag-active="true"]')).toBeVisible();
  const target = await locatorCentre(page.locator('[data-footswitch-nav-id="vl-slot-loop1-0"]'));
  await dispatchTouch(session, 'touchMove', target);
  await page.waitForTimeout(50);
  await expect(page.locator('[data-virtual-pointer-drag-target="loop1:0"]')).toBeVisible();
  await expect(page.getByTestId('virtual-loop-drawer-stack-count')).toHaveText('0');
  await dispatchTouch(session, 'touchEnd');

  await expect(page.getByTestId('virtual-loop-drawer-stack-count')).toHaveText('1');
});

test('VirtualLoopEditor accepts a diagonal first move from its pedal library', async ({ page }) => {
  await page.setViewportSize({ width: 1560, height: 720 });
  await page.goto('/tests/browser/harness.html?virtual-loop-drawer=1');
  await page.getByRole('button', { name: 'V1-1', exact: true }).click();

  const session = await page.context().newCDPSession(page);
  const source = await locatorCentre(page.getByRole('button', { name: 'Add or drag Browser Drawer Delay' }));
  const diagonalX = source.x < 780 ? source.x + 180 : source.x - 180;
  await dispatchTouch(session, 'touchStart', source);
  await dispatchTouch(session, 'touchMove', { x: diagonalX, y: source.y - 70 });
  await expect(page.locator('[data-virtual-library-drag-active="true"]')).toBeVisible();

  const target = await locatorCentre(page.locator('[data-footswitch-nav-id="vl-slot-loop1-0"]'));
  await dispatchTouch(session, 'touchMove', target);
  await dispatchTouch(session, 'touchEnd');

  await expect(page.getByTestId('virtual-loop-drawer-stack-count')).toHaveText('1');
});

test('pedal library drawers overlay the editor on every open', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto('/tests/browser/harness.html?pedalboard-library=1');

  const content = page.locator('[data-pedalboard-editor-content="true"]');
  const initialBox = await content.boundingBox();
  expect(initialBox).not.toBeNull();

  for (let openCount = 0; openCount < 2; openCount += 1) {
    await page.getByRole('button', { name: 'Open pedalboard library drawer' }).click();
    await expect(page.getByRole('button', { name: 'Close pedalboard library drawer' })).toBeVisible();
    const openBox = await content.boundingBox();
    expect(openBox?.height).toBeCloseTo(initialBox!.height, 0);
    await page.getByRole('button', { name: 'Close pedalboard library drawer' }).click();
  }
});

test('virtual pedal drawers overlay the editor on every open', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto('/tests/browser/harness.html?virtual-loop-drawer=1');

  const slot = page.locator('[data-footswitch-nav-id="vl-slot-loop1-0"]');
  const initialBox = await slot.boundingBox();
  expect(initialBox).not.toBeNull();

  for (let openCount = 0; openCount < 2; openCount += 1) {
    await page.getByRole('button', { name: 'V1-1', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Close pedal drawer' })).toBeVisible();
    const openBox = await slot.boundingBox();
    expect(openBox?.y).toBeCloseTo(initialBox!.y, 0);
    await page.getByRole('button', { name: 'Close pedal drawer' }).click();
  }
});
