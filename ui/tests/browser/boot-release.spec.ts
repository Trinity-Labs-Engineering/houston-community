import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 1560, height: 720 } });

test('an update boot goes from splash to illustrated notes while Houston starts', async ({ page }) => {
  let engineReady = false;
  let claims = 0;
  let deliver!: () => void;
  const waiting = new Promise<void>(resolve => { deliver = resolve; });
  await page.addInitScript(() => {
    window.__houstonApiState = { apiPromise: Promise.resolve(null) };
  });
  await page.routeWebSocket('**/*', () => {});
  await page.route('**/startup', route => route.fulfill({ json: { backendReady: engineReady, engineReady } }));
  await page.route('http://127.0.0.1:8764/**', async route => {
    if (new URL(route.request().url()).pathname.endsWith('/release-notes/claim')) {
      claims++;
      await waiting;
      await route.fulfill({ json: { release: {
        title: 'Artemis-OS 1.1.1', changes: ['First change', 'Second change'],
        pages: [
          { title: 'Sample Pads', changes: ['First change'], image: { file: 'sample.png', alt: 'Sample Pads' } },
          { title: 'Recorder', changes: ['Second change'] },
        ],
      } } });
    } else {
      await route.fulfill({ json: { ok: true } });
    }
  });
  await page.goto('/?startup=1&releaseNotes=1');
  await expect.poll(() => claims).toBe(1);
  expect(await page.evaluate(() => getComputedStyle(document.body, '::after').backgroundImage)).toContain('/boot-splash.png');
  deliver();
  const notes = page.getByRole('dialog', { name: 'Welcome to Artemis 1.1.1' });
  await expect(notes).toBeVisible();
  await expect.poll(() => notes.locator('img').evaluate(img => img.naturalWidth)).toBeGreaterThan(0);
  await expect(page.locator('html')).not.toHaveClass(/boot-release-pending/);
  await expect(page.locator('header[data-houston-navbar]')).toHaveCount(0);
  await notes.getByRole('button', { name: 'Next Release Notes Page' }).tap();
  await expect(notes.getByText('Page 2 of 2')).toBeVisible();
  engineReady = true;
  await page.locator('header[data-houston-navbar]').waitFor({ state: 'attached', timeout: 30000 });
  await expect(notes.getByText('Page 2 of 2')).toBeVisible();
  await notes.getByRole('button', { name: 'Done' }).tap();
  await expect(notes).toHaveCount(0);
  await expect(page.locator('header[data-houston-navbar]')).toBeVisible();
  expect(claims).toBe(1);
});

test('ordinary boot shows startup progress while audio is starting', async ({ page }) => {
  await page.route('**/startup', route => route.fulfill({ json: { engineReady: false, message: 'Starting Audio' } }));
  await page.route('http://127.0.0.1:8764/**', route => route.fulfill({ json: { release: null } }));
  await page.goto('/?startup=1');
  await expect(page.getByRole('heading', { name: 'Starting Audio' })).toBeVisible();
  await expect(page.locator('html')).not.toHaveClass(/boot-release-pending/);
  await expect(page.locator('dialog[open]')).toHaveCount(0);
});
