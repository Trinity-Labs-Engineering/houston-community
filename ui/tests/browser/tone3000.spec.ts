import { expect, test } from '@playwright/test';

for (const stage of ['Amp', 'IR'] as const) {
  test(`TONE3000 ${stage} search, audition and placement fit the touch viewport`, async ({ page }) => {
    const kind = stage === 'Amp' ? 'nam' : 'ir';
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.setViewportSize({ width: 780, height: 360 });
    await page.goto('/tests/browser/harness.html?virtual-loop-drawer=1&amp-stack=1&focus-meters=1&focus-keyboard=1');
    await page.getByRole('button', { name: `Open ${stage} drawer for Virtual Loop 1` }).tap();
    const auditionActions: string[] = [];
    await page.exposeFunction('recordToneAudition', (action: string) => auditionActions.push(action));
    await page.evaluate(async kind => {
      const state = (window as any).__houstonApiState;
      const original = await state.apiPromise;
      const tone = { id: 4, title: 'Stage pack', kind, gear: kind === 'ir' ? 'cab' : 'amp', image: '', creator: 'maker', creatorAvatar: '', description: 'Studio capture' };
      const tone3000 = {
        auth: async () => ({ connected: true, configured: true, user: { username: 'guitarist', avatar: '' } }),
        search: async ({ query }: { query: string }) => ({
          tones: query === 'stage' ? [tone] : query === '' ? [
            { ...tone, title: 'Featured pack' },
            ...[5, 6, 7].map(id => ({ ...tone, id, title: `Pack ${id}` })),
          ] : [],
          page: 1,
          totalPages: 1,
        }),
        models: async () => ({ models: [{ id: 9, name: 'Bright', size: '' }], page: 1, totalPages: 1 }),
        download: async () => ({ asset: { id: '9', kind, name: 'Bright', collectionId: 'tone3000:4', collectionName: 'Stage pack',
          assetSource: 't3k', importOrigin: 'api', path: kind === 'nam' ? '/preview/stage.nam' : '/preview/stage.wav' } }),
      };
      state.apiPromise = Promise.resolve(new Proxy({}, { get(_, key) {
        if (key === 'auditionVirtualStack') return async (stack: string, session: string, action: string, payload: unknown) => {
          await (window as any).recordToneAudition(action);
          return original[key](stack, session, action, payload);
        };
        return key === 'tone3000' ? tone3000 : original[key];
      } }));
    }, kind);
    await page.getByRole('button', { name: 'Browse TONE3000' }).tap();
    const catalog = page.getByRole('dialog', { name: 'TONE3000 Catalog' });
    const search = catalog.getByRole('searchbox', { name: 'Search tones' });
    const submit = catalog.getByRole('button', { name: 'Search', exact: true });
    const filters = catalog.getByRole('complementary', { name: 'Tone filters' });
    const dialogBox = (await catalog.boundingBox())!;
    expect(dialogBox.width).toBeCloseTo(780 * .8, 0);
    expect(dialogBox.height).toBeCloseTo(360 * .8, 0);

    for (const control of [search, submit, catalog.getByRole('button', { name: 'Close tone browser' })]) {
      await expect(control).toBeInViewport({ ratio: 1 });
      const box = (await control.boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(54);
      expect(box.width).toBeGreaterThanOrEqual(54);
    }
    for (const name of ['All Tones', 'All Gear']) {
      await expect(filters.getByRole('heading', { name })).toHaveCSS('font-size', '39px');
    }
    await expect(filters.getByRole('button', { name: 'NAM A1' })).toHaveCount(0);
    const gear = filters.getByRole('button', { name: 'Cabinets' });
    for (const control of [filters.getByRole('button', { name: 'Favorites' }), gear]) {
      await control.scrollIntoViewIfNeeded();
      await expect(control).toBeInViewport({ ratio: 1 });
      await expect(control).toHaveText('');
      const box = (await control.boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(62);
      expect(box.width).toBeGreaterThanOrEqual(54);
      expect((await control.locator('svg').boundingBox())!.width).toBeGreaterThanOrEqual(50);
    }
    await gear.tap();
    await expect(gear).toHaveAttribute('aria-pressed', 'true');
    await expect(filters.getByRole('heading', { name: 'Cabinets' })).toBeVisible();
    const searchBox = (await search.boundingBox())!;
    const submitBox = (await submit.boundingBox())!;
    expect(submitBox.x).toBeCloseTo(searchBox.x + searchBox.width, 0);
    expect(submitBox.width).toBe(submitBox.height);

    const featured = catalog.getByRole('button', { name: /Featured pack/ });
    await expect(featured).toBeInViewport({ ratio: 1 });
    const cardBox = (await featured.boundingBox())!;
    expect(cardBox.height).toBeCloseTo(cardBox.width, 0);
    expect(cardBox.width).toBeGreaterThan(150);
    const filterBox = (await filters.boundingBox())!;
    expect(filterBox.x + filterBox.width).toBeLessThan(cardBox.x);

    await search.tap();
    await search.fill('stage');
    await expect(search).toBeInViewport({ ratio: 1 });
    const keyboard = page.locator('.osk-root--visible');
    await expect(keyboard.getByText('Q', { exact: true })).toBeVisible();
    await expect.poll(async () => (await keyboard.boundingBox())!.height).toBeCloseTo(180, 0);
    await expect.poll(async () => {
      const keyboardBox = (await keyboard.boundingBox())!;
      const dialogBox = (await catalog.boundingBox())!;
      return keyboardBox.y - (dialogBox.y + dialogBox.height);
    }).toBeGreaterThanOrEqual(0);
    await expect(featured).toBeInViewport({ ratio: 1 });
    await expect(catalog.getByRole('button', { name: /Pack 7/ })).not.toBeInViewport();

    if (stage === 'Amp') await keyboard.getByText('ENTER', { exact: true }).tap();
    else await submit.tap();
    await catalog.getByRole('button', { name: /Stage pack/ }).tap();
    await expect(catalog.getByRole('button', { name: 'Bright', exact: true })).toBeInViewport({ ratio: 1 });
    await expect(catalog.getByText('Studio capture')).toBeHidden();
    await catalog.getByText('Description', { exact: true }).tap();
    await expect(catalog.getByText('Studio capture')).toBeVisible();
    const audition = catalog.getByRole('button', { name: 'Audition', exact: true });
    const add = catalog.getByRole('button', { name: 'Add to Chain' });
    for (const action of [audition, add]) {
      await expect(action).toBeInViewport({ ratio: 1 });
      expect((await action.boundingBox())!.height).toBeGreaterThanOrEqual(54);
    }
    await audition.tap();
    await expect(catalog.getByText('Auditioning · Bright')).toBeVisible();
    await expect(page.getByTestId('virtual-loop-drawer-stack-count')).toHaveText('0');
    await page.touchscreen.tap(dialogBox.x / 2, dialogBox.y / 2);
    await expect(catalog).toHaveCount(0);
    expect(auditionActions).toEqual(['start', 'stop']);

    await page.getByRole('button', { name: 'Browse TONE3000' }).tap();
    await catalog.getByRole('button', { name: /Featured pack/ }).tap();
    await add.tap();
    await expect(catalog).toHaveCount(0);
    await expect(page.getByTestId('virtual-loop-drawer-stack-count')).toHaveText('1');
    const path = await page.evaluate(kind => {
      const config = (window as any).__focusHarness.stack[0].metadata.amp_stage_config;
      return kind === 'nam' ? config.nam.fileA : config.ir.cabFile;
    }, kind);
    expect(path).toBe(kind === 'nam' ? '/preview/stage.nam' : '/preview/stage.wav');
    expect(errors).toEqual([]);
  });
}

test('My captures scrolls completed models by touch while the catalog controls stay visible', async ({ page }) => {
  await page.goto('/tests/browser/harness.html?virtual-loop-drawer=1&amp-stack=1&my-captures=1');
  await page.getByRole('button', { name: 'Open Amp drawer for Virtual Loop 1' }).tap();
  await page.evaluate(async () => {
    const api = (window as any).__houstonApiState;
    const original = await api.apiPromise;
    api.apiPromise = Promise.resolve({
      ...original,
      tone3000: { auth: async () => ({ connected: true, configured: true }), search: async () => ({ tones: [], totalPages: 1 }) },
      capture: { status: async () => ({ locked: false, unread: 0, jobs: Array.from({ length: 20 }, (_, i) => ({
        id: String(i), name: 'Pedal ' + i, loops: [1], createdAt: 1, unread: false, status: i === 0 ? 'cancelled' : 'ready',
      })) }) },
    });
  });
  await page.getByRole('button', { name: 'Browse TONE3000' }).tap();
  const dialog = page.getByRole('dialog', { name: 'TONE3000 Catalog' });
  await dialog.getByRole('button', { name: 'My Captures' }).tap();
  const list = dialog.getByRole('region', { name: 'My Captures' });
  await expect(list.getByRole('article')).toHaveCount(19);
  await expect(list.getByRole('heading', { name: 'Pedal 0', exact: true })).toHaveCount(0);
  const box = (await list.boundingBox())!;
  const x = box.x + box.width / 2;
  const start = box.y + box.height * .85;
  const touch = await page.context().newCDPSession(page);
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: start }] });
  for (let i = 1; i <= 6; i++) {
    await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: start - box.height * .1 * i }] });
  }
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect.poll(() => list.evaluate(el => el.scrollTop)).toBeGreaterThan(30);
  await expect(dialog.getByRole('button', { name: 'Tone Catalog' })).toBeInViewport({ ratio: 1 });
  await expect(dialog.getByRole('button', { name: 'Close tone browser' })).toBeInViewport({ ratio: 1 });
});
