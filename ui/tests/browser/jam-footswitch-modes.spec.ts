import { expect, test, type Page } from '@playwright/test';

async function emit(page: Page, slot: number, pressed: boolean) {
  await page.evaluate(({ slot, pressed }) => (window as any).__modeEvent(slot, pressed), { slot, pressed });
}
async function calls(page: Page) {
  return page.evaluate(() => (window as any).__modeCalls as number[]);
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const listeners = new Set<(event: unknown) => void>();
    (window as any).__modeCalls = [];
    (window as any).__stompboxRoutes = 0;
    (window as any).__modeEvents = [];
    (window as any).__modeEvent = (switchId: number, pressed: boolean) =>
      listeners.forEach(listener => listener({ switchId, pressed }));
    const slots = ['Clean', 'Release', 'Momentary', 'Other', 'Momentary 2'].map((name, index) => ({
      name, path: `/${index + 1}/preset.json`, color: '#826AED',
      footswitchMode: ['press', 'release', 'momentary', 'press', 'momentary'][index],
    }));
    const api = new Proxy({
      getVirtualPedalLibrary: async () => ({ ok: true, virtualPedals: ['drive','delay'].map(type => ({
        id: type, name: type, type, parameters: { gain: 1 }, parameter_defs: [{ key: 'gain', label: 'Gain', min: 0, max: 10 }],
      })) }),
      loadMyPedalboardState: async () => ({ ok: true, exists: true, pedalboardState: {
        setupComplete: true, library: [], slots: [null, null, null, null, null],
      } }),
      applyFirmwareRoute: async (route: unknown, source: string) => {
        if (source === 'stompbox') (window as any).__liveBoard = route;
        if (source === 'stompbox') (window as any).__stompboxRoutes += 1;
        return { ok: true };
      },
      subscribeFootswitchEvents: (listener: (event: unknown) => void) => {
        listeners.add(listener); return () => listeners.delete(listener);
      },
      loadJamState: async () => ({ ok: true, jam: { selectedPreset: 1, deletedSlots: [], slots } }),
      saveJamState: async (state: unknown) => { (window as any).__savedModeState = state; return { ok: true }; },
      reportTestEvent: async (name: string, payload: unknown) => {
        (window as any).__modeEvents.push({ name, payload }); return { ok: true };
      },
      savePreset: async (payload: unknown) => {
        (window as any).__savedStompboxPreset = payload;
        return { ok: true, path: '/stompbox/preset.json' };
      },
      listPresets: async () => ({ ok: true, presets: [] }),
      loadSongLibrary: async () => ({ ok: true, songs: [] }),
      loadPreset: async () => ({ ok: true, preset: {
        name: 'Sound', mixer: { schema_version: '2.0', data: [[100, 100, 100, 100, 100, 100], 0] },
        virtual_stacks: { primary: [], secondary: [] },
      } }),
      prepareSongScenes: async (songId: string, revision: string) => ({ ok: true,
        preparedSongScenes: { songId, revision, state: 'ready', readySlots: [1, 2, 3, 4, 5] },
      }),
      activatePreparedSongScene: async (_song: string, _revision: string, slot: number) => {
        (window as any).__modeCalls.push(slot);
        if ((window as any).__delayActivation) await new Promise(resolve => setTimeout(resolve, 150));
        return { ok: true };
      },
    } as Record<string, unknown>, {
      get(target, key: string) {
        if (key === 'then') return undefined;
        if (key in target) return target[key];
        if (key.startsWith('subscribe')) return () => () => {};
        return async () => ({ ok: true });
      },
    });
    (window as any).__houstonApiState = { apiPromise: Promise.resolve(api) };
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Jam Page', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Preset 3 Footswitch Options: Momentary', exact: true })).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => page.evaluate(() => Boolean((window as any).__savedModeState))).toBe(true);
  await page.evaluate(() => { (window as any).__modeCalls = []; });
});

test.describe('preset copy controls', () => {
  test.use({ viewport: { width: 1560, height: 720 } });

  test('selected slots can be removed or confirm all copies', async ({ page }) => {
    const slot = (id: number) => page.locator(`[data-preset-slot-id="${id}"]`);
    await slot(1).getByRole('button', { name: 'Choose slots to receive preset 1', exact: true }).tap();
    await slot(2).locator('button').first().tap({ position: { x: 20, y: 80 } });
    await slot(3).locator('button').first().tap({ position: { x: 20, y: 80 } });
    await expect(slot(1).getByText('Source', { exact: true })).toHaveCSS('font-size', '21.6px');
    await expect(slot(2).getByText('Copy Here', { exact: true })).toHaveCSS('font-size', '21.6px');
    await slot(2).getByRole('button', { name: 'Remove Slot 2 From Copy', exact: true }).tap();
    await expect(slot(2).getByText('Copy Here', { exact: true })).toHaveCount(0);
    await slot(2).locator('button').first().tap({ position: { x: 20, y: 80 } });
    await slot(3).getByRole('button', { name: 'Copy Preset 1 to 2 Selected Slots', exact: true }).tap();
    await expect.poll(() => page.evaluate(() => (window as any).__savedModeState.slots.slice(1, 3).map((entry: any) => entry.name))).toEqual(['Clean', 'Clean']);
  });
});

test('Press stays immediate, Release waits for release, and Momentary returns on release', async ({ page }) => {
  await emit(page, 4, true);
  await expect.poll(() => calls(page)).toEqual([4]);
  await emit(page, 4, false);
  await emit(page, 2, true);
  expect(await calls(page)).toEqual([4]);
  await emit(page, 2, false);
  await expect.poll(() => calls(page)).toEqual([4, 2]);
  await emit(page, 3, true);
  await expect.poll(() => calls(page)).toEqual([4, 2, 3]);
  await emit(page, 3, false);
  await expect.poll(() => calls(page)).toEqual([4, 2, 3, 2]);
});

test('Release holds do not activate the sound on either edge', async ({ page }) => {
  await page.getByRole('button', { name: 'Preset 3 Footswitch Options: Momentary', exact: true }).click();
  await page.getByRole('button', { name: 'Activate on release', exact: true }).click();
  await page.getByRole('button', { name: 'Close footswitch options', exact: true }).click();
  await emit(page, 3, true);
  await expect.poll(() => page.evaluate(() => (window as any).__modeEvents.some(
    (event: any) => event.payload.action === 'toggle_tuner_overlay' && event.payload.eventName === 'action_invoked',
  ))).toBe(true);
  await emit(page, 3, false);
  expect(await calls(page)).toEqual([]);
});

test('Momentary handles a quick release before activation completes and ignores duplicate presses', async ({ page }) => {
  await page.evaluate(() => { (window as any).__delayActivation = true; });
  await emit(page, 3, true);
  await expect.poll(() => calls(page)).toEqual([3]);
  await emit(page, 3, true);
  await emit(page, 3, false);
  await expect.poll(() => calls(page)).toEqual([3, 1]);
  await page.waitForTimeout(200);
  expect(await calls(page)).toEqual([3, 1]);
});

test('another selection supersedes a momentary return; keyboard edges also work', async ({ page }) => {
  await emit(page, 3, true);
  await expect.poll(() => calls(page)).toEqual([3]);
  await emit(page, 4, true);
  await expect.poll(() => calls(page)).toEqual([3, 4]);
  await emit(page, 4, false);
  await emit(page, 3, false);
  expect(await calls(page)).toEqual([3, 4]);
  await page.keyboard.down('3');
  await expect.poll(() => calls(page)).toEqual([3, 4, 3]);
  await page.keyboard.up('3');
  await expect.poll(() => calls(page)).toEqual([3, 4, 3, 4]);
});

test('mode icon opens the viewport menu, reflects saved choices without activating audio, and toggles closed', async ({ page }) => {
  const toggle = page.getByRole('button', { name: 'Preset 1 Footswitch Options: Press', exact: true });
  await expect(toggle.locator('.lucide-arrow-down-to-line')).toBeVisible();
  const copy = page.getByRole('button', { name: 'Choose slots to receive preset 1', exact: true });
  const modeBounds = await toggle.boundingBox();
  const copyBounds = await copy.boundingBox();
  expect(modeBounds!.width).toBe(copyBounds!.width);
  expect(modeBounds!.height).toBe(copyBounds!.height);
  expect(modeBounds!.x + modeBounds!.width).toBe(copyBounds!.x);
  await toggle.tap();
  const menu = page.getByRole('dialog', { name: 'Footswitch', exact: true });
  await expect(menu).toBeVisible();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('button', { name: 'Edit Preset', exact: true })).not.toBeVisible();
  await expect(menu.getByRole('button', { name: 'Activate on press', exact: true })).toHaveAttribute('aria-pressed', 'true');
  expect(await calls(page)).toEqual([]);
  await menu.getByRole('button', { name: 'Activate on release', exact: true }).tap();
  await expect(menu.getByRole('button', { name: 'Activate on release', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => page.evaluate(() => (window as any).__savedModeState.slots[0].footswitchMode)).toBe('release');
  await expect(page.getByRole('button', { name: 'Preset 1 Footswitch Options: Release', exact: true }).locator('.lucide-arrow-up-from-line')).toBeVisible();
  await menu.getByRole('button', { name: 'Momentary', exact: true }).tap();
  await expect.poll(() => page.evaluate(() => (window as any).__savedModeState.slots[0].footswitchMode)).toBe('momentary');
  await expect(page.getByRole('button', { name: 'Preset 1 Footswitch Options: Momentary', exact: true }).locator('.lucide-arrow-down-up')).toBeVisible();
  expect(await calls(page)).toEqual([]);
  await page.getByRole('button', { name: 'Preset 1 Footswitch Options: Momentary', exact: true }).tap();
  await expect(menu).not.toBeVisible();
  await expect(page.getByRole('button', { name: 'Edit Preset', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Preset 1 Footswitch Options: Momentary', exact: true }).tap();
  await expect(menu.getByRole('button', { name: 'Momentary', exact: true })).toHaveAttribute('aria-pressed', 'true');
});

test('menu follows another preset icon and closes with the flame X or Escape', async ({ page }) => {
  await page.getByRole('button', { name: 'Preset 1 Footswitch Options: Press', exact: true }).tap();
  const menu = page.getByRole('dialog', { name: 'Footswitch', exact: true });
  await expect(menu.getByText('Clean', { exact: true })).toBeVisible();
  await expect(menu.getByText('Previous Song', { exact: true })).toBeVisible();
  const secondToggle = page.getByRole('button', { name: 'Preset 2 Footswitch Options: Release', exact: true });
  await secondToggle.tap();
  await expect(menu.getByText('Release', { exact: true }).first()).toBeVisible();
  await expect(menu.getByText('Next Song', { exact: true })).toBeVisible();
  await expect(menu.getByRole('button', { name: 'Activate on release', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'Preset 1 Footswitch Options: Press', exact: true })).toHaveAttribute('aria-expanded', 'false');
  const close = menu.getByRole('button', { name: 'Close footswitch options', exact: true });
  await expect(close).toHaveCSS('color', 'rgb(241, 80, 37)');
  await close.tap();
  await expect(menu).not.toBeVisible();
  await expect(secondToggle).toBeFocused();
  await secondToggle.tap();
  await page.keyboard.press('Escape');
  await expect(menu).not.toBeVisible();
  await expect(secondToggle).toBeFocused();
  expect(await calls(page)).toEqual([]);
});

test('release displays the configured hold assignment and duration', async ({ page }) => {
  await page.evaluate(() => localStorage.setItem('houston.footswitch.config.v1', JSON.stringify({
    holdDurationSeconds: 2.5,
    switches: [{ holdAssignment: 'Select Preset 4' }],
  })));
  await page.reload();
  await page.getByRole('button', { name: 'Jam Page', exact: true }).click();
  await page.getByRole('button', { name: 'Preset 1 Footswitch Options: Press', exact: true }).tap();
  const menu = page.getByRole('dialog', { name: 'Footswitch', exact: true });
  await expect(menu.getByText('Hold · 2.5s', { exact: true })).toBeVisible();
  await expect(menu.getByText('Preset 4', { exact: true })).toBeVisible();
  const release = menu.getByRole('button', { name: 'Activate on release', exact: true });
  expect(await release.evaluate(element => element.scrollHeight <= element.clientHeight)).toBe(true);
  await expect(release).toHaveAccessibleDescription('Hold · 2.5s Preset 4');
});

for (const viewport of [{ width: 800, height: 480 }, { width: 1560, height: 720 }]) {
  test(`visual footswitch choices fit the song viewport at ${viewport.width}×${viewport.height}`, async ({ page }, testInfo) => {
    await page.setViewportSize(viewport);
    await page.getByRole('button', { name: 'Preset 3 Footswitch Options: Momentary', exact: true }).tap();
    const menu = page.getByRole('dialog', { name: 'Footswitch', exact: true });
    await expect(menu.getByText('Tuner', { exact: true })).toBeVisible();
    await expect(menu.getByText('Hold · 1s', { exact: true })).toBeVisible();
    const panelBounds = (await page.locator('[data-preset-active-panel]').boundingBox())!;
    const menuBounds = (await menu.boundingBox())!;
    expect(menuBounds).toEqual(panelBounds);
    expect(await menu.locator('.jam-footswitch-surface').evaluate(element => element.scrollHeight <= element.clientHeight)).toBe(true);
    for (const button of await menu.getByRole('button').all()) {
      const bounds = (await button.boundingBox())!;
      expect(bounds.width).toBeGreaterThanOrEqual(44);
      expect(bounds.height).toBeGreaterThanOrEqual(44);
      expect(bounds.x).toBeGreaterThanOrEqual(panelBounds.x);
      expect(bounds.y).toBeGreaterThanOrEqual(panelBounds.y);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(panelBounds.x + panelBounds.width);
      expect(bounds.y + bounds.height).toBeLessThanOrEqual(panelBounds.y + panelBounds.height);
      expect(await button.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
      expect(await button.evaluate(element => element.scrollHeight <= element.clientHeight)).toBe(true);
    }
    await page.screenshot({ path: testInfo.outputPath('jam-footswitch-menu.png') });
  });
}

test.describe('Stompbox', () => {
  test.describe.configure({ timeout: 60_000 });
  test.use({ viewport: { width: 1560, height: 720 } });
  test('FS1 to FS4 hold exits Stompbox Mode without toggling a loop', async ({ page }) => {
    const enter = page.getByRole('button', { name: 'Enter Stompbox Mode' });
    const leave = page.getByRole('button', { name: 'Leave Stompbox Mode' });
    const routes = () => page.evaluate(() => (window as any).__stompboxRoutes as number);

    await enter.click();
    await expect(leave).toBeEnabled();
    const initialRoutes = await routes();
    await emit(page, 3, true);
    expect(await routes()).toBe(initialRoutes);
    await emit(page, 3, false);
    await expect.poll(routes).toBe(initialRoutes + 1);
    await expect(leave).toBeEnabled();

    for (const slot of [1, 2, 3, 4]) {
      const beforeHold = await routes();
      await emit(page, slot, true);
      await expect(enter).toBeVisible();
      await emit(page, slot, false);
      expect(await routes()).toBe(beforeHold);
      await expect(page.getByRole('button', { name: 'Preset 3 Footswitch Options: Momentary', exact: true })).toBeVisible();
      await enter.click();
      await expect(leave).toBeEnabled();
    }

    const beforeKeyboardHold = await routes();
    await page.keyboard.down('2');
    await expect(enter).toBeVisible();
    await page.keyboard.up('2');
    expect(await routes()).toBe(beforeKeyboardHold);
  });

  test('Save as Preset captures Stompbox input and loop settings', async ({ page }) => {
    const song = await page.getByRole('button', { name: 'Save as Song' }).boundingBox();
    await page.getByRole('button', { name: 'Enter Stompbox Mode' }).tap();
    const save = page.getByRole('button', { name: 'Save as Preset' });
    await expect(save).toBeEnabled();
    expect(await save.boundingBox()).toEqual(song);
    await page.getByRole('button', { name: /Path A input 1/ }).tap();
    await page.getByRole('button', { name: /Path B input 1/ }).tap();
    await emit(page, 3, true);
    await emit(page, 3, false);
    await save.tap();
    const dialog = page.getByRole('dialog', { name: 'Edit preset' });
    await dialog.getByLabel('Preset Name').fill('my stomp');
    await dialog.getByLabel('Tag', { exact: true }).fill('stage');
    await dialog.getByRole('button', { name: 'Done' }).tap();
    await expect(dialog).toHaveCount(0);
    const saved = await page.evaluate(() => (window as any).__savedStompboxPreset);
    expect(saved).toMatchObject({ name: 'my stomp', tag: 'stage', bus_b: [],
      metadata: { ui_state: { path_b_mode: 'choose', bus_input_routing: { A: 2, B: 2 } } } });
    expect(saved.bus_a.map((slot: { enabled: boolean }) => slot.enabled)).toEqual([false, false, true, false, false]);
  });

  test('FS5 opens Bus B, assigns L2 and edits a live virtual loop', async ({ page }) => {
    const tap = async (id: number) => { await emit(page, id, true); await emit(page, id, false); };
    const hold = async (id: number, label: string) => {
      await emit(page, id, true);
      await expect(page.getByText(label, { exact: true }).first()).toBeVisible();
      await emit(page, id, false);
    };
    await page.getByRole('button', { name: 'Enter Stompbox Mode' }).tap();
    await expect(page.getByRole('button', { name: 'Save as Preset' })).toBeEnabled();
    const live = () => page.evaluate(() => (window as any).__liveBoard);
    expect((await live()).mixerTargets).toContainEqual(expect.objectContaining({ bus: 'b', mute: true }));
    const preview = page.getByRole('button', { name: /Virtual Loop 2, Bus A Post/ });
    await preview.click({ delay: 1600 });
    await expect(page.getByText('Add Effect').first()).toBeVisible();
    await page.locator('[data-preset-active-panel]').getByRole('button', { name: 'Back' }).tap();
    await expect(preview).toHaveAttribute('aria-pressed', 'false');
    await hold(5, 'Virtual Loop 1');
    await tap(3);
    await expect(page.getByText('Move a Pedal to Bus B 1')).toBeVisible();
    await tap(4);
    await expect(page.getByText('Loop 2', { exact: true })).toBeVisible();
    const route = await live();
    expect(route.busBSlots).toEqual([2]);
    expect(route.mixerTargets).toContainEqual(expect.objectContaining({ bus: 'b', mute: false }));
    await page.getByRole('button', { name: /Left Output Source MIX/ }).tap();
    await expect(page.getByRole('button', { name: /Left Output Source BUSA/ })).toBeEnabled();
    const v1 = page.getByRole('button', { name: /Virtual Loop 1, Bus A Pre/ });
    await v1.dragTo(page.locator('[data-insert="B-mid"]'));
    const moved = page.getByRole('button', { name: /Virtual Loop 1, Bus B Mid/ });
    await expect(moved).toHaveAttribute('aria-pressed', 'false');
    expect((await live()).virtualRoute.v1).toBe(5);
    await tap(1);
    await expect(moved).toHaveAttribute('aria-pressed', 'true');
    await hold(1, 'Add Effect');
    await expect(page.getByRole('button', { name: /Path A input/ })).toHaveCount(0);
    await tap(1);
    await expect(page.getByText(/Preview · 1/)).toBeVisible();
    await tap(5);
    await expect(page.getByText(/Preview · 2/)).toBeVisible();
    await tap(4);
    await expect(page.locator('[data-parameter-control]').first()).toBeVisible();
    const knob = page.getByRole('slider', { name: 'Gain' });
    const bounds = (await knob.boundingBox())!;
    expect(bounds.width).toBeGreaterThan(130);
    await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
    await page.mouse.down();
    await page.mouse.move(bounds.x + bounds.width / 2, bounds.y - 50, { steps: 10 });
    await page.mouse.up();
    await expect(knob).not.toHaveAttribute('aria-valuenow', '1');
    await tap(1);
    await expect(page.locator('[data-preset-slot-id="1"] button')).toHaveAttribute('aria-pressed', 'false');
    await page.locator('[data-preset-slot-id="1"] button').dragTo(page.locator('[data-preset-slot-id="4"] button'));
    await expect(page.locator('[data-preset-slot-id="4"] button')).toHaveAccessibleName(/drive|delay/i);
    await hold(5, 'Virtual Loop 1');
    await hold(5, 'Return to A');
    await page.getByRole('button', { name: 'Save as Preset' }).tap();
    const dialog = page.getByRole('dialog', { name: 'Edit preset' });
    await dialog.getByLabel('Preset Name').fill('Split');
    await dialog.getByRole('button', { name: 'Done' }).tap();
    await expect(dialog).toHaveCount(0);
    const saved = await page.evaluate(() => (window as any).__savedStompboxPreset);
    expect(saved.bus_b[0]).toMatchObject({ loop_id: 'L2', enabled: true });
    expect(saved.virtual_stack[0]).toMatchObject({ enabled: false, metadata: { virtual_slot_index: 3 } });
    expect(saved.virtual_stack[0].parameters.gain).toBeGreaterThan(1);
    expect(saved.metadata.ui_state.virtual_loop_1_enabled).toBe(true);
    expect(saved.virtual_route.v1).toBe(5);
  });
});
