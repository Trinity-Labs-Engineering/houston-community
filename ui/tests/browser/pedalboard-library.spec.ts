import { expect, test, type CDPSession, type Locator } from '@playwright/test';

interface Point {
  x: number;
  y: number;
}

async function centre(locator: Locator): Promise<Point> {
  const box = await locator.boundingBox();
  if (!box) {
    throw new Error('No bounding box for pedalboard library control');
  }
  return { x: box.x + (box.width / 2), y: box.y + (box.height / 2) };
}

async function dispatchTouch(
  session: CDPSession,
  type: 'touchStart' | 'touchMove' | 'touchEnd',
  point?: Point,
): Promise<void> {
  await session.send('Input.dispatchTouchEvent', {
    type,
    touchPoints: point
      ? [{ x: point.x, y: point.y, id: 1, radiusX: 1, radiusY: 1, force: 1 }]
      : [],
  });
}

test('the pedal library shows category chevrons and removes a pedal with its bin control', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto('/tests/browser/harness.html?pedalboard-library=1');

  await page.getByRole('button', { name: 'Open pedalboard library drawer' }).click();

  const categoryStrip = page.getByLabel('Pedal library categories');
  await expect(categoryStrip).toBeVisible();
  await expect(categoryStrip.locator('[data-pedal-library-category-chevron="left"]')).toBeVisible();
  await expect(categoryStrip.locator('[data-pedal-library-category-chevron="right"]')).toBeVisible();

  const pedalStrip = page.getByLabel('Scrollable pedal library');
  await expect(pedalStrip.locator('[data-pedal-library-scroll-chevron="left"]')).toBeVisible();
  await expect(pedalStrip.locator('[data-pedal-library-scroll-chevron="right"]')).toBeVisible();

  const removeTubeScreamer = page.getByRole('button', { name: 'Remove Tube Screamer from Library' });
  await expect(removeTubeScreamer).toBeVisible();
  const placement = await removeTubeScreamer.evaluate((button) => {
    const pedal = button.closest('[data-pedalboard-drag-preview="true"]')!;
    const title = pedal.querySelector('[data-hardware-pedal-name]')!;
    const buttonBox = button.getBoundingClientRect();
    const pedalBox = pedal.getBoundingClientRect();
    const titleBox = title.getBoundingClientRect();
    return {
      rightHalf: buttonBox.left + (buttonBox.width / 2) > pedalBox.left + (pedalBox.width / 2),
      topHalf: buttonBox.top + (buttonBox.height / 2) < pedalBox.top + (pedalBox.height / 2),
      clearsTitle: buttonBox.bottom < titleBox.top,
    };
  });
  expect(placement).toEqual({ rightHalf: true, topHalf: true, clearsTitle: true });

  const session = await page.context().newCDPSession(page);
  const spaceEchoDragButton = page.getByRole('button', { name: 'Drag Space Echo into a loop slot' });
  await expect(spaceEchoDragButton).toBeInViewport({ ratio: 1 });
  const dragSource = await centre(spaceEchoDragButton);
  await dispatchTouch(session, 'touchStart', dragSource);
  await dispatchTouch(session, 'touchMove', { x: dragSource.x + 120, y: dragSource.y - 55 });
  await expect(page.locator('[data-pedalboard-drag-ghost="true"]')).toBeVisible();

  const slotTarget = await centre(page.locator('[data-pedalboard-drop-kind="slot"][data-pedalboard-drop-index="1"]'));
  await dispatchTouch(session, 'touchMove', slotTarget);
  await page.waitForTimeout(50);
  await dispatchTouch(session, 'touchEnd');
  await expect(page.getByRole('button', { name: 'Edit Space Echo' })).toBeVisible();

  await page.getByRole('button', { name: 'Open pedalboard library drawer' }).click();
  await removeTubeScreamer.click();

  await expect(removeTubeScreamer).toBeHidden();
  await expect(page.getByRole('button', { name: 'Drag Tube Screamer into a loop slot' })).toBeHidden();
  await expect(page.getByRole('button', { name: 'Remove Space Echo from Library' })).toBeVisible();
  await expect(page.locator('[aria-label="Edit Tube Screamer"]')).toHaveCount(1);
});

test('a deliberate sideways gesture still scrolls the pedal library', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/tests/browser/harness.html?pedalboard-library=1');

  await page.getByRole('button', { name: 'Open pedalboard library drawer' }).click();
  const dragButton = page.getByRole('button', { name: 'Drag Tube Screamer into a loop slot' });
  await expect(dragButton).toBeInViewport({ ratio: 0.98 });
  const viewport = dragButton.locator('xpath=ancestor::div[contains(@class, "swipe-scroll-viewport")]');
  await expect.poll(() => viewport.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);

  const session = await page.context().newCDPSession(page);
  const start = await centre(dragButton);
  await dispatchTouch(session, 'touchStart', start);
  await dispatchTouch(session, 'touchMove', { x: start.x - 18, y: start.y + 1 });
  await expect.poll(() => viewport.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
  const firstScrollPosition = await viewport.evaluate((element) => element.scrollLeft);

  await dispatchTouch(session, 'touchMove', { x: start.x - 70, y: start.y + 3 });
  await expect.poll(() => viewport.evaluate((element) => element.scrollLeft)).toBeGreaterThan(
    firstScrollPosition + 10,
  );
  await dispatchTouch(session, 'touchEnd');

  await expect(page.locator('[data-pedalboard-drag-ghost="true"]')).toHaveCount(0);
});


test('the compact drawer restores library editing and updates the placed pedal', async ({ page }) => {
  await page.setViewportSize({ width: 1560, height: 720 });
  await page.goto('/tests/browser/harness.html?pedalboard-library=1');
  await page.getByRole('button', { name: 'Open pedalboard library drawer' }).click();
  await expect(page.getByText('Reorderable Loops')).toBeVisible();
  await expect(page.getByLabel('Reorderable loop routing assignments')).toBeVisible();
  const boardBottom = await page.locator('[data-pedalboard-editor-content]').evaluate(element => element.getBoundingClientRect().bottom);
  await expect.poll(async () => (await page.getByRole('button', { name: 'Close pedalboard library drawer' }).locator('xpath=ancestor::div[contains(@class, "fixed bottom-0")]').boundingBox())!.y).toBeGreaterThanOrEqual(boardBottom - 1);
  const edit = page.getByRole('button', { name: 'Edit Tube Screamer in library' });
  await expect(edit).toBeVisible();
  const spacing = await edit.evaluate(button => {
    const card = button.closest('[data-pedalboard-drag-preview]')!.getBoundingClientRect();
    const drawer = button.closest('.fixed.bottom-0')!.getBoundingClientRect();
    return { height: drawer.height, gap: drawer.bottom - card.bottom };
  });
  expect(spacing.height).toBeLessThanOrEqual(328);
  expect(spacing.gap).toBeLessThanOrEqual(28);
  await edit.click();
  const dialog = page.locator('[data-pedalboard-dialog="customise"]');
  await expect(dialog.locator('[data-physical-pedal-block]')).toHaveCount(1);
  await page.getByLabel('Pedal Name', { exact: true }).fill('My Green Drive');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Edit My Green Drive in library' })).toBeVisible();
  await page.getByRole('button', { name: 'Close pedalboard library drawer' }).click();
  await expect(page.getByRole('button', { name: 'Edit My Green Drive', exact: true })).toBeVisible();
  await expect(page.locator('[data-pedalboard-drop-kind="slot"][data-pedalboard-drop-index="0"]').getByRole('img', { name: 'My Green Drive', exact: true })).toBeVisible();
});

test('loop slots remain visible above the open drawer on the compact display', async ({ page }) => {
  await page.goto('/tests/browser/harness.html?pedalboard-library=1');
  await page.getByRole('button', { name: 'Open pedalboard library drawer' }).click();

  const drawer = page.getByRole('button', { name: 'Close pedalboard library drawer' }).locator('xpath=ancestor::div[contains(@class, "fixed bottom-0")]');
  const drawerBox = await drawer.boundingBox();
  expect(drawerBox).not.toBeNull();
  for (const kind of ['slot', 'fixed']) {
    const slots = page.locator(`[data-pedalboard-drop-kind="${kind}"]`);
    for (const slot of await slots.all()) {
      await expect(slot).toBeVisible();
      const box = await slot.boundingBox();
      expect(box!.width).toBeGreaterThan(0);
      expect(box!.y + box!.height).toBeLessThanOrEqual(drawerBox!.y);
    }
  }
});
