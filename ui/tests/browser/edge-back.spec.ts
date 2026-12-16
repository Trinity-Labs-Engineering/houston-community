import { expect, test, type Page } from '@playwright/test';

async function swipe(page: Page, from = { x: 8, y: 240 }, to = { x: 120, y: 245 }, cancel = false) {
  const session = await page.context().newCDPSession(page);
  await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ ...from, id: 1 }] });
  await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...to, id: 1 }] });
  await session.send('Input.dispatchTouchEvent', { type: cancel ? 'touchCancel' : 'touchEnd', touchPoints: [] });
  await session.detach();
}

test.beforeEach(async ({ page }) => {
  await page.goto('/tests/browser/edge-back.html');
  await expect(page.getByRole('button', { name: 'Back', exact: true })).toBeVisible();
});

test('a real edge swipe triggers the editor back action once without starting a page drag', async ({ page }) => {
  await swipe(page);
  await expect(page.getByTestId('backs')).toHaveText('1');
  await expect(page.getByTestId('drags')).toHaveText('0');
  await page.getByRole('button', { name: 'Back', exact: true }).tap();
  await expect(page.getByTestId('backs')).toHaveText('2');
});

test('short, vertical, cancelled, and non-edge touches do not go back', async ({ page }) => {
  await swipe(page, undefined, { x: 30, y: 240 });
  await swipe(page, undefined, { x: 8, y: 340 });
  await swipe(page, undefined, undefined, true);
  await swipe(page, { x: 80, y: 240 }, { x: 180, y: 240 });
  await expect(page.getByTestId('backs')).toHaveText('0');
  await expect(page.getByTestId('drags')).toHaveText('1');
});

test('pages without back navigation keep their existing edge interactions', async ({ page }) => {
  await page.getByRole('button', { name: 'Hide back' }).tap();
  await swipe(page);
  await expect(page.getByTestId('backs')).toHaveText('0');
  await expect(page.getByTestId('drags')).toHaveText('1');
});

test('an overlay prevents swiping the page behind it', async ({ page }) => {
  await page.getByRole('button', { name: 'Open overlay' }).tap();
  await swipe(page);
  await expect(page.getByTestId('backs')).toHaveText('0');
});

test('an interior swipe still scrolls the native viewport', async ({ page }) => {
  await swipe(page, { x: 400, y: 240 }, { x: 180, y: 240 });
  await expect.poll(() => page.getByTestId('surface').evaluate(element => element.scrollLeft)).toBeGreaterThan(0);
  await expect(page.getByTestId('backs')).toHaveText('0');
});
