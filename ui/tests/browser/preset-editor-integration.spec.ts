import { expect, test, type Locator, type Page } from '@playwright/test';

test.setTimeout(90_000);

test.beforeEach(async ({ page }) => {
  await page.route(/127\.0\.0\.1:876[456]/, (route) => route.abort());
  await page.routeWebSocket(/:8766/, (socket) => socket.close());
  await page.addInitScript(() => {
    const state = window as any;
    state.__editorCalls = [];
    const physical = ['Drive', 'Chorus', 'Fuzz', 'Delay', 'Reverb', 'Fixed Delay', 'Fixed Reverb'].map((name, index) => ({
      id: `physical-${index}`, loopId: `L${index + 1}`, name, type: 'delay', color: '#2563eb', active: true, shape: 'rounded',
    }));
    const params = new URLSearchParams(location.search);
    const noParallelPedals = params.has('no-parallel-pedals');
    const slots = physical.slice(0, 5).map((pedal, index) => noParallelPedals && index < 3 ? null : pedal);
    const board = { library: physical, slots, fixedSlots: physical.slice(5) };
    localStorage.setItem('figma-to-qml.pedalboard-storage-version', '2026-08-04-shared-real-pedal-library-v3');
    localStorage.setItem('figma-to-qml.my-pedalboard-state', JSON.stringify(board));
    localStorage.setItem('houston:0.9:pedalboard-state', JSON.stringify(board));
    const preset = JSON.parse(localStorage.getItem('test-saved-preset') ?? 'null') ?? {
      name: 'Migration test', bus_a: [
        { name: 'Drive', loop_id: 'L1', enabled: true },
        { name: 'Chorus', loop_id: 'L2', enabled: true },
        { name: 'Delay', loop_id: 'L4', enabled: true },
      ], bus_b: [{ name: 'Fuzz', loop_id: 'L3', enabled: true }], route_misc: 0x30,
      virtual_stack: [{ name: 'Digital Delay', instance_id: 'delay-1', enabled: true }],
      virtual_stacks: { secondary: [{ name: 'Freeverb', instance_id: 'reverb-2', enabled: true }] },
      metadata: { ui_state: { path_b_mode: 'parallel', virtual_loop_1_enabled: true, virtual_loop_2_enabled: true,
        virtual_loop_positions: { 1: 'A-pre', 2: 'B-post' } } },
    };
    if (params.has('empty')) {
      preset.bus_a = []; preset.bus_b = [];
      preset.virtual_stack = []; preset.virtual_stacks = { secondary: [] };
      preset.metadata.ui_state = { path_b_mode: 'parallel' };
    }
    if (params.has('nam-compatibility')) {
      preset.virtual_stack = [{
        id: 'neural-inline-ir', name: 'Inline IR', instance_id: 'inline-ir-1', enabled: true,
        metadata: { runtime_gtx_prefix: 'inline_ir', ir_path: '/captures/cab.wav' },
      }];
    }
    if (noParallelPedals) {
      preset.bus_a = [{ name: 'Delay', loop_id: 'L4', enabled: true }];
      preset.bus_b = [];
    }
    const banks = [
      { path: '/banks/rig/bank.json', name: 'Stage', snapshots: [
        { path: '/banks/rig/a/preset.json', name: 'Intro' },
        { path: '/presets/integration.json', name: 'Clean' },
        { path: '/banks/rig/b/preset.json', name: 'Lead' },
      ] },
      { path: '/banks/studio/bank.json', name: 'Studio', snapshots: [{ path: '/banks/studio/a/preset.json', name: 'Studio A' }] },
      { path: '/banks/travel/bank.json', name: 'Travel', snapshots: [{ path: '/banks/travel/a/preset.json', name: 'Travel A' }] },
    ];
    const bankSummary = (path: string) => ({
      ...banks.find(bank => bank.path === path), tag: '', color: '#F15025',
      used: { primary: { 'delay-1': ['Lead'] }, secondary: {} },
    });
    const snapshotPreset = (path: string) => {
      const bank = banks.find(item => item.snapshots.some(snapshot => snapshot.path === path)) ?? banks[0];
      return {
        ...preset, path, name: bank.snapshots.find(snapshot => snapshot.path === path)?.name ?? 'Clean',
        type: 'Snapshot', bank_path: bank.path,
        bank_revision: 'v1', bank_name: bank.name, tag: 'Clean tone', route_iov: 0x50, route_slots: 1,
        route_misc: 0xc0, virtual_route: { v1: 3, v2: 6 },
        metadata: { recorder_enabled: true, ui_state: { editor_variant: 'virtual-only', path_b_mode: 'parallel' } },
      };
    };
    const methods: Record<string, (...args: any[]) => unknown> = {
      loadPreset: path => ({ ok: true, preset: params.has('snapshot') ? snapshotPreset(path) : preset }),
      listBanks: () => ({ ok: true, banks }),
      bankEditor: path => ({ ok: true, bankEditor: bankSummary(path) }),
      previewBankDraft: (draft, target, appendName) => appendName
        ? { ok: false, error: 'Make changes to the duplicate Snapshot before creating a new one.' }
        : { ok: true, path: target, preset: { ...snapshotPreset(target), route_iov: draft.routeIov }, bankEditor: bankSummary(draft.bankPath) },
      loadMyPedalboardState: () => ({ ok: true, state: board }),
      loadBoardLibrary: () => ({ ok: true, boards: [] }),
      listPresets: () => ({ ok: true, presets: [] }),
      getAmpAssetCatalog: () => ({ ok: true, namMode: params.has('lite') ? 'lite' : 'legacy' }),
      setVirtualPedalEnabled: (_instanceId, enabled) => ({ ok: true, enabled }),
      getVirtualPedalLibrary: () => ({ ok: true, virtualPedals: [] }),
      loadSessionSnapshot: () => ({ ok: true, snapshot: null }),
      createPreset: () => ({ ok: true, path: '/presets/integration.json' }),
      savePreset: (saved: unknown) => {
        localStorage.setItem('test-saved-preset', JSON.stringify(saved));
        return { ok: true, path: '/presets/integration.json' };
      },
    };
    const api = new Proxy(Object.fromEntries([
      ...Object.keys(methods), 'subscribeControlStatus', 'subscribeFootswitchEvents', 'subscribeExpressionEvents',
      'setControlOutputs', 'getControlOutputs', 'setVirtualSplits', 'activatePresetScene', 'sendPresetMidi', 'saveSessionSnapshot',
    ].map(key => [key, undefined])), {
      get(_target, key: string) {
        if (key === 'then') return undefined;
        if (key.startsWith('subscribe')) return () => () => {};
        return async (...args: unknown[]) => {
          state.__editorCalls.push({ method: key, args: structuredClone(args) });
          return methods[key]?.(...args) ?? { ok: true };
        };
      },
    });
    state.__houstonApiState = { apiPromise: Promise.resolve(api) };
  });
});

async function open(page: Page) {
  await page.goto('/tests/browser/preset-editor.html');
  await expect(page.locator('[data-prototype-editor="live"]')).toBeVisible();
  await expect(page.getByText('Loading Preset', { exact: true })).toHaveCount(0);
}

async function drag(page: Page, source: Locator, target: Locator, leadInY = 20) {
  const from = (await source.boundingBox())!;
  const to = (await target.boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2 + 20, from.y + from.height / 2 + leadInY, { steps: 4 });
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 10 });
  await page.mouse.up();
}

const audioCalls = (page: Page) => page.evaluate(() => (window as any).__editorCalls.filter((call: { method: string }) =>
  /^(applyFirmwareRoute|activatePresetScene|syncVirtualStack|syncVirtualStackFor|setMixerStripMute)$/.test(call.method)));

test('snaps split cables from either side of a loop and recalls the receiving blend', async ({ page }, info) => {
  await page.setViewportSize({ width: 1560, height: 720 });
  await open(page);
  const handle = (action: string, side: string) => page.getByRole('button', { name: `${action} split ${side} VL1 to VL2` });
  const target = page.locator('[data-prototype-chain="2"]');
  const center = async (node: Locator) => {
    const rect = (await node.boundingBox())!;
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  };
  const start = await center(handle('Connect', 'before'));
  const end = (await target.boundingBox())!;
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x - 6, end.y + end.height / 2, { steps: 8 });
  await expect(page.locator('[data-split-drop="snapped"]')).toHaveCount(1);
  await page.mouse.up();
  await expect(page.locator('[data-split-cable="VL1-pre"]')).toHaveCount(1);
  const touch = await page.context().newCDPSession(page);
  const from = await center(handle('Connect', 'after'));
  const to = await center(target);
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] });
  for (let step = 1; step <= 6; step++) {
    await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{
      x: from.x + (to.x - from.x) * step / 6,
      y: from.y + (to.y - from.y) * step / 6,
    }] });
  }
  await expect(page.locator('[data-split-drop="snapped"]')).toHaveCount(1);
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await touch.detach();
  await expect(page.locator('[data-split-cable="VL1-post"]')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Connect split after VL2 to VL1' })).toBeDisabled();
  await page.getByRole('button', { name: 'Undo', exact: true }).tap();
  await expect(page.locator('[data-split-cable="VL1-post"]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Redo', exact: true }).tap();
  await expect(page.locator('[data-split-cable="VL1-post"]')).toHaveCount(1);
  await page.screenshot({ path: info.outputPath('connected-splits.png') });
  await page.getByRole('button', { name: /^Edit V2 chain/ }).tap();
  const blend = page.getByRole('slider', { name: 'VL2 input blend' });
  await expect(blend).toHaveAttribute('aria-valuenow', '50');
  await expect(blend).toHaveAttribute('aria-valuetext', '50% Bus B, 50% split');
  const pair = (await page.locator('[data-virtual-amp-slot="loop2"]').boundingBox())!;
  const pot = await center(blend);
  expect(pot.x).toBeGreaterThan(pair.x + pair.width);
  expect((await blend.boundingBox())!.width).toBeGreaterThanOrEqual(44);
  await expect(blend).toBeInViewport({ ratio: 0.99999 });
  await expect(page.getByText('VL1 · Pre + Post', { exact: true })).toBeVisible();
  const latestInput = () => page.evaluate(() => (window as any).__editorCalls.filter((c: any) => c.method === 'setVirtualSplits').at(-1)?.args[0][2]);
  await page.mouse.move(pot.x, pot.y);
  await page.mouse.down();
  await page.mouse.move(pot.x, pot.y - 55, { steps: 5 });
  await expect.poll(() => blend.getAttribute('aria-valuenow').then(Number)).toBeGreaterThan(50);
  const liveValue = Number(await blend.getAttribute('aria-valuenow'));
  await expect.poll(latestInput).toEqual({ taps: ['pre', 'post'], blend: liveValue });
  await page.mouse.up();
  await page.screenshot({ path: info.outputPath('input-blend.png') });
  const thumbTouch = await page.context().newCDPSession(page);
  await thumbTouch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pot] });
  await thumbTouch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: pot.x, y: pot.y + 85 }] });
  await expect.poll(async () => (await latestInput()).blend).toBeLessThan(50);
  await thumbTouch.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
  await expect.poll(async () => (await latestInput()).blend).toBe(liveValue);
  await thumbTouch.detach();
  await blend.focus();
  await page.keyboard.press('End');
  await expect(blend).toHaveAttribute('aria-valuenow', '100');
  await expect.poll(latestInput).toEqual({ taps: ['pre', 'post'], blend: 100 });
  await page.getByRole('button', { name: 'Use only Bus B input for VL2' }).tap();
  await expect(blend).toHaveAttribute('aria-valuenow', '0');
  await page.getByRole('button', { name: 'Use only split input for VL2' }).tap();
  await expect(blend).toHaveAttribute('aria-valuenow', '100');
  await page.evaluate(() => (window as any).__presetEditorSaveHandler());
  await page.reload();
  await expect(page.locator('[data-split-cable="VL1-pre"]')).toHaveCount(1);
  await expect.poll(async () => (await audioCalls(page)).filter((call: any) => call.method === 'activatePresetScene').at(-1)?.args[0].virtualSplits?.[2])
    .toEqual({ taps: ['pre', 'post'], blend: 100 });
  await page.getByRole('button', { name: /^Edit V1 chain/ }).tap();
  await expect(blend).toHaveAttribute('aria-valuenow', '100');
  await blend.press('ArrowDown');
  await expect.poll(latestInput).toEqual({ taps: ['pre', 'post'], blend: 99 });
  await page.getByRole('button', { name: 'Back', exact: true }).tap();
  // With taps in both directions, each editor controls its own receiving mix.
  await drag(page, page.getByRole('button', { name: 'Connect split before VL2 to VL1' }), page.locator('[data-prototype-chain="1"]'));
  await expect(page.locator('[data-split-cable="VL2-pre"]')).toHaveCount(1);
  await page.getByRole('button', { name: /^Edit V1 chain/ }).tap();
  await expect(page.getByRole('button', { name: 'Use only Bus A input for VL1' })).toBeVisible();
  await page.getByRole('slider', { name: 'VL1 input blend' }).press('Home');
  await expect.poll(() => page.evaluate(() => (window as any).__editorCalls.filter((c: any) => c.method === 'setVirtualSplits').at(-1)?.args[0]))
    .toEqual({ 1: { taps: ['pre'], blend: 0 }, 2: { taps: ['pre', 'post'], blend: 99 } });
  await page.getByRole('button', { name: 'Back', exact: true }).tap();
  await page.getByRole('button', { name: 'Remove split before VL2 to VL1' }).tap();
  await expect(page.locator('[data-split-cable="VL2-pre"]')).toHaveCount(0);
  await handle('Remove', 'before').tap();
  await expect(page.locator('[data-split-cable="VL1-pre"]')).toHaveCount(0);
  await handle('Remove', 'after').tap();
  await expect(page.locator('[data-split-cable]')).toHaveCount(0);
  await drag(page, handle('Connect', 'before'), page.locator('[data-preset-drop-bus="A"][data-preset-drop-index="1"]'));
  await expect(page.locator('[data-split-cable]')).toHaveCount(0);
});

test('keeps split handles inline and multiple arrivals distinct on aligned, diagonal and same-bus routes', async ({ page }, info) => {
  await open(page);
  for (const [first, second] of [['A-pre', 'B-pre'], ['B-post', 'A-mid'], ['B-pre', 'B-post'], ['A-mid', 'A-post']]) {
    const sameBus = first[0] === second[0];
    await page.evaluate(async ({ first, second, sameBus }) => {
      const api = await (window as any).__houstonApiState.apiPromise;
      const { preset } = await api.loadPreset();
      preset.metadata.ui_state.virtual_loop_positions = { 1: first, 2: second };
      preset.metadata.virtual_splits = {
        1: { blend: 50, taps: sameBus ? [] : ['pre'] },
        2: { blend: 50, taps: ['pre', 'post'] },
      };
      localStorage.setItem('test-saved-preset', JSON.stringify(preset));
    }, { first, second, sameBus });
    await page.reload();
    await expect(page.locator('[data-split-cable]')).toHaveCount(sameBus ? 2 : 3);
    const source = (await page.locator('[data-prototype-chain="1"]').boundingBox())!;
    const arrivals = [];
    for (const tap of ['pre', 'post'] as const) {
      const before = tap === 'pre';
      const handle = page.getByRole('button', { name: `Remove split ${before ? 'before' : 'after'} VL1 to VL2` });
      const bounds = (await handle.boundingBox())!;
      expect(bounds.y + bounds.height / 2).toBeCloseTo(source.y + source.height / 2, 0);
      expect(bounds.x + bounds.width / 2).toBeCloseTo(source.x + (before ? 0 : source.width), 0);
      const cable = page.locator(`[data-split-cable="VL1-${tap}"]`);
      arrivals.push(await cable.evaluate((node: SVGPathElement) => node.getPointAtLength(node.getTotalLength()).x));
    }
    expect(Math.abs(arrivals[0] - arrivals[1])).toBeGreaterThan(20);
    await page.screenshot({ path: info.outputPath(`splits-${first}-${second}.png`) });
  }
});

test('replaces the gesture hint with undo and redo after a pedal drop', async ({ page }) => {
  await page.goto('/tests/browser/preset-editor.html?empty=1');
  await expect(page.getByText('Loading Preset', { exact: true })).toHaveCount(0);
  const hint = page.getByText('Swipe to Preview', { exact: false });
  const undo = page.getByRole('button', { name: 'Undo', exact: true });
  const redo = page.getByRole('button', { name: 'Redo', exact: true });
  const drawer = page.getByRole('button', { name: 'Open Preset pedal library drawer', exact: true });
  const slot = page.locator('[data-preset-drop-bus="A"][data-preset-drop-index="0"]');
  const dropFromDrawer = async (label: RegExp) => {
    const pedal = page.getByRole('button', { name: label });
    await pedal.click({ trial: true });
    await drag(page, pedal, slot, -30);
  };
  const lastRoute = async () => (await audioCalls(page)).filter((call: any) =>
    call.method === 'activatePresetScene' || call.method === 'applyFirmwareRoute').at(-1)?.args[0];

  await expect(hint).toBeVisible();
  await expect(undo).toHaveCount(0);
  await drawer.tap();
  await expect(hint).toHaveCount(1);
  await expect(undo).toHaveCount(0);
  await dropFromDrawer(/Move L1 Drive/);
  const drive = page.getByRole('button', { name: /^Move Drive from A1/ });
  await expect(drive).toBeVisible();
  await expect.poll(async () => (await lastRoute()).busASlots).toEqual([1]);
  await expect(hint).toHaveCount(0);
  await expect(redo).toBeDisabled();
  for (const button of [undo, redo]) {
    const bounds = (await button.boundingBox())!;
    expect(bounds.height).toBeGreaterThanOrEqual(53);
    expect(bounds.width).toBeGreaterThanOrEqual(72);
  }
  const busModes = page.getByRole('group', { name: 'Bus B mode' }).getByRole('button');
  await expect(busModes).toHaveCount(3);
  for (const mode of await busModes.all()) {
    expect((await mode.boundingBox())?.height).toBeGreaterThanOrEqual(43);
  }

  await undo.tap();
  await expect(drive).toHaveCount(0);
  await expect(undo).toBeDisabled();
  await expect(redo).toBeEnabled();
  await expect.poll(async () => (await lastRoute()).busASlots).toEqual([]);

  await redo.tap();
  await expect(drive).toBeVisible();
  await expect(redo).toBeDisabled();
  await expect.poll(async () => (await lastRoute()).busASlots).toEqual([1]);

  await undo.tap();
  await expect(redo).toBeEnabled();
  await drawer.tap();
  await dropFromDrawer(/Move L2 Chorus/);
  await expect(page.getByRole('button', { name: /^Move Chorus from A1/ })).toBeVisible();
  await expect(redo).toBeDisabled();

  for (const size of [{ width: 800, height: 480 }, { width: 1560, height: 720 }, { width: 480, height: 320 }]) {
    await page.setViewportSize(size);
    await expect.poll(() => page.evaluate(() => {
      const bounds = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
      const viewport = bounds('[data-preset-signal-scroll-viewport]');
      const history = bounds('.prototype-history-controls');
      const selector = bounds('[data-prototype-bus-controls]');
      const inputA = bounds('[data-prototype-input="A"] [data-preset-routing-label]');
      const outputL = bounds('[data-prototype-output="L"] [data-preset-routing-label]');
      const inputB = bounds('[data-prototype-input="B"] [data-preset-routing-label]');
      const drawer = bounds('[data-preset-drawer-handle]');
      return {
        historyFits: history.top > viewport.top && history.bottom < bounds('[data-prototype-bus="A"]').top,
        historyClearsRouting: history.left > inputA.right && history.right < outputL.left,
        selectorFits: selector.bottom < viewport.bottom && selector.top > bounds('[data-prototype-bus="B"]').bottom,
        selectorClearsInput: selector.left - inputB.right >= 6,
        selectorClearsDrawer: drawer.left - selector.right >= 6,
      };
    })).toEqual({
      historyFits: true,
      historyClearsRouting: true,
      selectorFits: true,
      selectorClearsInput: true,
      selectorClearsDrawer: true,
    });
  }

  await page.setViewportSize({ width: 800, height: 480 });
  const dry = page.getByRole('button', { name: 'Dry', exact: true });
  const off = page.getByRole('button', { name: 'Remove Parallel Bus B' });
  await dry.tap();
  await expect(dry).toHaveAttribute('aria-pressed', 'true');
  await off.tap();
  await expect(off).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Add Parallel Bus B' }).tap();
  await expect(page.getByRole('button', { name: 'Effects', exact: true })).toHaveAttribute('aria-pressed', 'true');
});

test('creates a looper template on the device screen', async ({ page }, info) => {
  await page.goto('/tests/browser/preset-editor.html?template');
  const template = page.getByRole('button', { name: /Looper Stereo looping/ });
  await expect(template).toBeEnabled();
  for (const size of [{ width: 800, height: 480 }, { width: 1560, height: 720 }]) {
    await page.setViewportSize(size);
    const cards = page.locator('[data-template-card]');
    await expect(cards).toHaveCount(3);
    for (const card of await cards.all()) {
      await expect(card).toBeInViewport({ ratio: 1 });
      expect(await card.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    }
  }
  await page.setViewportSize({ width: 800, height: 480 });
  await page.screenshot({ path: info.outputPath('looper-templates.png') });
  await template.click();
  await expect(page.getByRole('button', { name: /Edit V1 chain, Bus A Post/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Edit V2 chain, Bus B Post/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Remove Parallel Bus B' })).toBeDisabled();
  await expect.poll(async () => (await audioCalls(page)).at(-1)?.args[0]).toMatchObject({
    virtualRoute: { v1: 3, v2: 6 }, inputRouting: { A: 1, B: 2 }, outputRouting: { A: 1, B: 2 },
    virtualLoop1Enabled: true, virtualLoop2Enabled: true,
  });
  await page.screenshot({ path: info.outputPath('looper-editor.png') });
});

test('keeps mixer edits from pedal focus in the new preset until the preset is saved', async ({ page }) => {
  await page.goto('/?mode=preset-editor');
  const position = page.locator('[data-prototype-position="A-pre"]');
  await position.tap();
  await page.getByRole('button', { name: 'Add Virtual Loop 1 to chain' }).tap();
  await position.tap();
  await page.getByRole('button', { name: 'Open pedal drawer', exact: true }).tap();
  await page.getByRole('button', { name: 'Delay', exact: true }).tap();
  await page.getByRole('button', { name: 'Add or drag Digital Delay', exact: true }).tap();

  const focus = page.locator('[data-focus-mode-page]');
  const mixerButton = focus.getByRole('button', { name: 'Mixer', exact: true });
  await mixerButton.tap();
  const busLevel = page.locator('[data-footswitch-nav-id="mixer-strip-bus-a-gain"]').getByRole('slider');
  await busLevel.tap();
  const level = Number(await busLevel.getAttribute('aria-valuenow'));
  expect(level).toBeGreaterThan(0);
  expect(level).toBeLessThan(100);
  await page.getByRole('button', { name: 'Close Mixer' }).last().tap();
  await expect(busLevel).toHaveCount(0);
  await expect(focus).toContainText('Digital Delay');
  await mixerButton.tap();
  await expect(busLevel).toHaveAttribute('aria-valuenow', String(level));
  await page.getByRole('button', { name: 'Close Mixer' }).first().tap();
  await expect(busLevel).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__editorCalls
    .filter((call: any) => ['createPreset', 'savePreset', 'saveMixer'].includes(call.method)))).toEqual([]);

  await focus.getByRole('button', { name: 'Back', exact: true }).tap();
  await page.getByRole('button', { name: 'Back', exact: true }).tap();
  await page.getByRole('button', { name: 'Back', exact: true }).tap();
  const presetDialog = page.getByRole('dialog', { name: 'Save This Preset?' });
  await presetDialog.getByRole('textbox', { name: 'Preset Name' }).fill('Draft mix');
  await presetDialog.getByRole('button', { name: 'Save', exact: true }).tap();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('test-saved-preset') ?? 'null')))
    .toMatchObject({
      name: 'Draft mix',
      virtual_stack: [expect.objectContaining({ name: 'Digital Delay' })],
      mixer: { channels: expect.arrayContaining([expect.objectContaining({ strip_id: 'bus-a-gain', level })]) },
    });

  await page.goto('/?mode=preset-editor&preset=/presets/integration.json');
  await page.getByRole('button', { name: 'Mixer', exact: true }).tap();
  await expect(busLevel).toHaveAttribute('aria-valuenow', String(level));
  await busLevel.press('ArrowDown');
  await page.getByRole('button', { name: 'Close Mixer' }).last().tap();
  await expect(busLevel).toHaveCount(0);
  await page.getByRole('button', { name: 'Back', exact: true }).tap();
  await presetDialog.getByRole('button', { name: "Don't Save" }).tap();
  await expect(presetDialog).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__editorCalls
    .filter((call: any) => ['savePreset', 'saveMixer'].includes(call.method)))).toEqual([]);
});

test('converts an existing preset through the looper navbar button', async ({ page }, info) => {
  await open(page);
  await page.getByRole('button', { name: 'Looper Settings' }).click();
  await expect(page.getByRole('button', { name: 'Enable Looper' })).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath('looper-conversion.png') });
  await page.getByRole('button', { name: 'Enable Looper' }).click();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Edit V1 chain, Bus A Post/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Edit V2 chain, Bus B Post/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Dry', exact: true })).toBeDisabled();
  await page.evaluate(() => (window as any).__presetEditorSaveHandler());
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('test-saved-preset') ?? 'null')?.metadata.recorder_enabled)).toBe(true);
  await page.reload();
  await expect(page.getByRole('button', { name: /Edit V1 chain, Bus A Post/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Edit V2 chain, Bus B Post/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Move Drive/ })).toBeVisible();
});

test('keeps virtual loop colours consistent across the signal board, library and mixer', async ({ page }) => {
  await open(page);
  const orange = 'rgb(241, 80, 37)';
  const purple = 'rgb(183, 137, 244)';
  const folder1 = page.locator('[data-prototype-chain="1"]');
  const folder2 = page.locator('[data-prototype-chain="2"]');
  await expect(folder1).toHaveCSS('border-color', orange);
  await expect(folder1.getByText('VL-1', { exact: true })).toHaveCount(0);
  await expect(folder2).toHaveCSS('border-color', purple);
  await expect(folder2.getByText('VL-2', { exact: true })).toHaveCount(0);

  await page.locator('[data-prototype-position="A-mid"]').tap();
  await expect(page.locator('[data-preset-virtual-loop-tile="1"]')).toHaveCSS('border-color', orange);
  await expect(page.locator('[data-preset-virtual-loop-tile="2"]')).toHaveCSS('border-color', purple);
  await page.getByRole('button', { name: /^Move Virtual Loop 2 from .* to this position$/ }).tap();
  const movedLoop = folder2.getByRole('button', { name: /Edit V2 chain, Bus A Mid/ });
  await expect(movedLoop).toBeVisible();
  await expect(folder2).toHaveCSS('border-color', purple);

  await movedLoop.tap();
  await expect(page.getByRole('button', { name: 'Virtual Loop 2', exact: true })).toHaveCSS('color', purple);
  await page.getByRole('button', { name: 'Back', exact: true }).tap();
  await page.getByRole('button', { name: 'Mixer', exact: true }).tap();
  for (const strip of ['Input', 'Master']) {
    await expect(page.getByText(`VL-1 ${strip}`, { exact: true })).toHaveCSS('color', orange);
    await expect(page.getByText(`VL-2 ${strip}`, { exact: true })).toHaveCSS('color', purple);
  }
});

test('fits the live editor and commits virtual moves, removal and saved insertion positions', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await open(page);
  for (const size of [{ width: 1560, height: 720 }, { width: 800, height: 480 }]) {
    await page.setViewportSize(size);
    await expect.poll(() => page.evaluate(() => {
      const viewport = document.querySelector('[data-preset-signal-scroll-viewport]')!.getBoundingClientRect();
      return Array.from(document.querySelectorAll('[data-prototype-position], [data-preset-drop-bus], [data-prototype-input], [data-prototype-output], [data-prototype-fixed-loop], [data-prototype-mixer], [data-prototype-bus-controls]')).every((node) => {
        const bounds = node.getBoundingClientRect();
        return bounds.width > 0 && bounds.left >= viewport.left && bounds.right <= viewport.right
          && bounds.top >= viewport.top && bounds.bottom <= viewport.bottom;
      });
    })).toBe(true);
    for (const name of ['Back', 'Preset Settings', 'CTRL Outputs', 'Midi', 'Mixer', 'Tuner']) {
      const bounds = (await page.getByRole('button', { name, exact: true }).boundingBox())!;
      expect(bounds.x).toBeGreaterThanOrEqual(0);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(size.width);
    }
    await page.screenshot({ path: info.outputPath(`live-editor-${size.width}.png`) });
  }
  const scene = async () => (await audioCalls(page)).filter((call: any) => call.method === 'activatePresetScene').at(-1)?.args;
  const route = async () => (await scene())?.[0];
  const stacks = async () => (await scene())?.[1];
  await drag(page, page.locator('[data-prototype-position="A-pre"]'), page.locator('[data-prototype-position="B-mid"]'));
  await expect(page.locator('[data-prototype-position="B-mid"]')).toHaveAccessibleName(/Edit V1/);
  await expect.poll(async () => (await route())?.virtualRoute).toEqual({ v1: 5, v2: 6 });
  const originalStacks = await stacks();
  expect(originalStacks.primary).toEqual([expect.objectContaining({ instance_id: 'delay-1' })]);
  await drag(page, page.locator('[data-prototype-position="B-mid"]'), page.locator('[data-preset-removal-bin]'));
  await expect(page.locator('[data-prototype-chain="1"]')).toHaveCount(0);
  await expect.poll(async () => (await route())?.virtualRoute).toEqual({ v1: 0, v2: 6 });
  expect((await route())?.virtualLoop1Enabled).toBe(false);
  expect(await stacks()).toEqual({ primary: [], secondary: originalStacks.secondary });

  await page.getByRole('button', { name: 'Undo', exact: true }).tap();
  await expect(page.locator('[data-prototype-position="B-mid"]')).toHaveAccessibleName(/Edit V1/);
  expect(await stacks()).toEqual(originalStacks);
  await page.getByRole('button', { name: 'Redo', exact: true }).tap();
  await expect(page.locator('[data-prototype-chain="1"]')).toHaveCount(0);
  expect(await stacks()).toEqual({ primary: [], secondary: originalStacks.secondary });

  await page.locator('[data-prototype-position="A-post"]').tap();
  await expect(page.locator('[data-preset-virtual-loop-tile="1"]')).toHaveCSS('opacity', '1');
  const placedTile = page.locator('[data-preset-virtual-loop-tile="2"]');
  await expect(placedTile).toHaveCSS('opacity', '0.65');
  await expect(placedTile).toContainText('Bus B · post');
  const moveLoop2 = page.getByRole('button', { name: /^Move Virtual Loop 2 from .* to this position$/ });
  await expect(moveLoop2).toHaveText('Move Here');
  await expect(moveLoop2).toBeEnabled();
  await page.getByRole('button', { name: 'Add Virtual Loop 1 to chain' }).tap();
  await expect(page.locator('[data-prototype-position="A-post"]')).toHaveAccessibleName(/Edit V1/);
  await expect.poll(async () => (await route())?.virtualRoute).toEqual({ v1: 3, v2: 6 });
  expect((await route())?.virtualLoop1Enabled).toBe(true);
  expect(await stacks()).toEqual({ primary: [], secondary: originalStacks.secondary });
  await page.locator('[data-prototype-position="B-mid"]').tap();
  await moveLoop2.tap();
  await expect(page.locator('[data-prototype-position="B-mid"]')).toHaveAccessibleName(/Edit V2/);
  await expect(page.locator('[data-prototype-position="B-post"]')).toHaveAccessibleName(/empty virtual position/);
  await expect.poll(async () => (await route())?.virtualRoute).toEqual({ v1: 3, v2: 5 });
  await page.evaluate(() => (window as any).__presetEditorSaveHandler());
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('test-saved-preset') ?? 'null'))).toMatchObject({
    virtual_stack: [],
    virtual_stacks: { secondary: originalStacks.secondary },
    metadata: { ui_state: { virtual_loop_positions: { 1: 'A-post', 2: 'B-mid' } } },
  });
  await page.reload();
  await expect(page.locator('[data-prototype-position="A-post"]')).toHaveAccessibleName(/Edit V1/);
  expect(errors).toEqual([]);
});

test('shows compatible pedal blocks after rejecting a drop onto Bus B', async ({ page }) => {
  await open(page);
  const source = page.getByRole('button', { name: /Move Delay from A/ });
  const destination = page.locator('[data-preset-drop-bus="B"][data-preset-drop-index="1"]');
  await expect(source).toBeVisible();
  await drag(page, source, destination);

  const dialog = page.getByRole('alertdialog', { name: 'Bus B Requires a Parallel-Capable Loop: Try These Instead' });
  const pedalBlocks = dialog.getByRole('list', { name: 'Pedals compatible with Bus B' }).getByRole('img');
  const gotIt = dialog.getByRole('button', { name: 'Got It' });
  const openPedalboard = dialog.getByRole('button', { name: 'Go to My Pedalboard' });
  await expect(pedalBlocks).toHaveCount(3);
  for (const [index, name] of ['Drive', 'Chorus', 'Fuzz'].entries()) {
    await expect(pedalBlocks.nth(index)).toHaveAccessibleName(name);
    await expect(pedalBlocks.nth(index)).toHaveAttribute('data-physical-pedal-block', 'true');
  }
  for (const size of [{ width: 800, height: 480 }, { width: 1560, height: 720 }]) {
    await page.setViewportSize(size);
    await expect(dialog.getByRole('heading')).toBeInViewport({ ratio: 1 });
    for (const block of await pedalBlocks.all()) await expect(block).toBeInViewport({ ratio: 1 });
    for (const action of [gotIt, openPedalboard]) {
      await expect(action).toBeInViewport({ ratio: 1 });
      expect((await action.boundingBox())?.height).toBeGreaterThanOrEqual(78);
    }
  }
  await expect(gotIt).toHaveCSS('background-color', 'rgb(241, 80, 37)');
  await gotIt.tap();
  await expect(dialog).toBeHidden();
  await expect(source).toBeVisible();
});

test('directs the user to My Pedalboard when there are no compatible pedal assignments', async ({ page }) => {
  await page.goto('/tests/browser/preset-editor.html?no-parallel-pedals');
  await expect(page.getByText('Loading Preset', { exact: true })).toHaveCount(0);
  const source = page.getByRole('button', { name: /Move Delay from A/ });
  await expect(source).toBeVisible();
  await drag(page, source, page.locator('[data-preset-drop-bus="B"][data-preset-drop-index="1"]'));
  const dialog = page.getByRole('alertdialog', { name: 'Bus B Requires a Parallel-Capable Loop', exact: true });
  await expect(dialog).toHaveAccessibleDescription('Assign a pedal to L1, L2, or L3 in My Pedalboard.');
  await expect(dialog.getByRole('img')).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Go to My Pedalboard' })).toBeVisible();
});

test('drags physical loops through the original routing and opens live virtual controls', async ({ page }) => {
  await page.setViewportSize({ width: 1560, height: 720 });
  await open(page);
  await drag(page, page.getByRole('button', { name: /Move Drive/ }), page.locator('[data-preset-drop-bus="B"][data-preset-drop-index="1"]'));
  await expect.poll(async () => (await audioCalls(page)).filter((call: any) => call.method === 'applyFirmwareRoute').at(-1)?.args[0].busBSlots).toEqual([3, 1]);
  // The visible virtual folder stays at its chosen position while L1 changes buses.
  await expect(page.locator('[data-prototype-position="A-pre"]')).toHaveAccessibleName(/Edit V1/);
  const beforeIllegalMove = await audioCalls(page);
  await drag(page, page.getByRole('button', { name: /Move Delay/ }), page.locator('[data-preset-drop-bus="B"][data-preset-drop-index="2"]'));
  expect(await audioCalls(page)).toEqual(beforeIllegalMove);
  await page.getByRole('button', { name: /Close|Got It|Cancel/i }).first().click();
  await page.locator('[data-prototype-position="B-post"]').tap();
  await expect(page.getByRole('button', { name: 'Turn VL-2 Off' })).toBeVisible();
  await page.getByRole('button', { name: 'Turn VL-2 Off' }).tap();
  await expect.poll(async () => (await audioCalls(page)).filter((call: any) => call.method === 'setMixerStripMute').at(-1)?.args).toEqual(['virtual-loop-in-2', true]);
  await page.getByRole('button', { name: 'Turn VL-2 On' }).tap();
  await expect.poll(async () => (await audioCalls(page)).filter((call: any) => call.method === 'setMixerStripMute').at(-1)?.args).toEqual(['virtual-loop-in-2', false]);
  await page.getByRole('button', { name: 'Open pedal drawer', exact: true }).tap();
  await page.getByRole('button', { name: 'Delay', exact: true }).tap();
  await page.getByRole('button', { name: 'Add or drag Digital Delay', exact: true }).tap();
  await expect.poll(async () => (await audioCalls(page)).filter((call: any) => call.method === 'syncVirtualStackFor').at(-1)?.args[1]).toBe('secondary');
});

test('starts empty and inserts only a virtual loop before populating its independent signal path', async ({ page }, info) => {
  await page.setViewportSize({ width: 1560, height: 720 });
  await page.goto('/tests/browser/preset-editor.html?empty=1');
  await expect(page.getByText('Loading Preset', { exact: true })).toHaveCount(0);
  await expect(page.locator('[data-prototype-editor="live"]')).toBeVisible();
  await expect(page.locator('[data-prototype-chain]')).toHaveCount(0);
  await page.locator('[data-prototype-position="A-pre"]').tap();
  await expect(page.getByRole('heading', { name: 'Add Virtual Loop' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Move L1 Drive/ })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'virtual', exact: true })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('empty-insertion-drawer.png') });
  await page.getByRole('button', { name: 'Add Virtual Loop 1 to chain' }).tap();
  await expect.poll(async () => (await audioCalls(page)).filter((call: any) => call.method === 'activatePresetScene').at(-1)?.args[0]).toMatchObject({
    virtualRoute: { v1: 1, v2: 0 }, virtualLoop1Enabled: true, busASlots: [], busBSlots: [],
  });
  await page.locator('[data-prototype-position="A-pre"]').tap();
  await expect(page.getByRole('button', { name: 'Turn VL-1 Off' })).toBeVisible();
  const initial = (await audioCalls(page)).filter((call: any) => call.method !== 'syncVirtualStack');
  await page.getByRole('button', { name: 'Open pedal drawer', exact: true }).tap();
  await page.getByRole('button', { name: 'Delay', exact: true }).tap();
  await page.getByRole('button', { name: 'Add or drag Digital Delay', exact: true }).tap();
  await expect.poll(async () => (await audioCalls(page)).some((call: any) => call.method === 'syncVirtualStack'
    && call.args[0].some((pedal: any) => pedal.name === 'Digital Delay'))).toBe(true);
  await page.getByRole('slider', { name: 'Level', exact: true }).press('ArrowUp');
  await expect.poll(() => page.evaluate(() => (window as any).__editorCalls.some((call: any) =>
    call.method === 'setVirtualPedalParameter'))).toBe(true);
  await expect(page.locator('[data-focus-mode-meters]')).toHaveAttribute('data-loop-meters-active', 'true');
  expect((await audioCalls(page)).filter((call: any) => call.method !== 'syncVirtualStack')).toEqual(initial);
});

test('swipes through live effect previews and opens their quick controls on touch', async ({ page }, info) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await open(page);
  await page.evaluate(async () => {
    await (window as any).__presetEditorSaveHandler();
    const preset = JSON.parse(localStorage.getItem('test-saved-preset')!);
    preset.virtual_stack.push({
      id: 'virtual-amp-stack', instance_id: 'amp-1', name: 'Virtual Amp', type: 'amp', category: 'amp', enabled: true,
      metadata: { source_id: 'virtual-amp-stack', amp_stage_config: {
        head: { enabled: true, tubeIndex: 0, modelId: 'ampeg-vl501', controls: { gain: .4 } },
        nam: { enabled: false, dualMode: false, fileA: '', fileB: '' },
        ir: { enabled: true, modelId: 'marshall', cabFile: '', micFile: '' },
      } },
    });
    localStorage.setItem('test-saved-preset', JSON.stringify(preset));
  });
  await page.reload();
  const chain = page.locator('[data-prototype-chain="1"]');
  const preview = chain.locator('.prototype-chain-pedals');
  await expect(chain).toHaveAttribute('data-prototype-folder-page', 'pedals');
  await preview.tap();
  await expect(page.locator('[data-virtual-loop-editor-page]')).toBeVisible();
  await expect(page.locator('[data-expanded-virtual-pedal], [data-focus-mode-page]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Back', exact: true }).tap();
  const touch = await page.context().newCDPSession(page);
  const swipe = async () => {
    const box = (await preview.boundingBox())!;
    const start = { x: box.x + box.width * .8, y: box.y + box.height * .45 };
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [start] });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: start.x - Math.max(50, box.width * .65), y: start.y }] });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  await swipe();
  await expect(chain).toHaveAttribute('data-prototype-folder-page', 'pedal:delay-1');
  const pedalArtwork = preview.locator('[data-virtual-pedal-artwork]');
  await expect(pedalArtwork).toBeVisible();
  const artBounds = (await pedalArtwork.boundingBox())!;
  const previewBounds = (await preview.boundingBox())!;
  expect(artBounds.width).toBeGreaterThan(20);
  expect(artBounds.height).toBeGreaterThan(40);
  expect(artBounds.height).toBeLessThanOrEqual(previewBounds.height);
  await page.screenshot({ path: info.outputPath('individual-pedal-preview.png') });
  await preview.tap();
  await expect(page.locator('[data-expanded-virtual-pedal="delay-1"]')).toBeVisible();
  await page.getByRole('button', { name: 'Solo VL-1', exact: true }).tap();
  await expect.poll(() => page.evaluate(() => (window as any).__editorCalls.filter(call => call.method === 'setMixerStripSolo').at(-1)?.args)).toEqual(['bus-a-gain', true]);
  await page.locator('.pedal-art-focus-stage').tap({ position: { x: 50, y: 100 } });
  await expect(page.locator('[data-focus-mode-page]')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => (window as any).__editorCalls.filter(call => call.method === 'setMixerStripSolo').at(-1)?.args)).toEqual(['bus-a-gain', false]);
  await expect(chain).toHaveAttribute('data-prototype-folder-page', 'pedal:delay-1');
  await swipe();
  await expect(chain).toHaveAttribute('data-prototype-folder-page', 'amp');
  await expect(chain.locator('[data-virtual-amp-model="ampeg-vl501"]')).toBeVisible();
  await page.screenshot({ path: info.outputPath('selected-amp-preview.png') });
  await preview.tap();
  await expect(page.locator('[data-focus-mode-page]')).toBeVisible();
  await expect(page.locator('[data-amp-focus]')).toBeVisible();
  await page.getByRole('button', { name: 'Solo VL-1', exact: true }).tap();
  await expect(page.getByRole('button', { name: 'Stop Soloing VL-1' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Back', exact: true }).tap();
  await expect(chain).toHaveAttribute('data-prototype-folder-page', 'amp');
  await expect.poll(() => page.evaluate(() => (window as any).__editorCalls.filter(call => call.method === 'setMixerStripSolo').at(-1)?.args)).toEqual(['bus-a-gain', false]);
  await chain.getByRole('button', { name: 'V1 cab page' }).tap();
  await expect(preview.locator('img')).toHaveAttribute('src', /cab-assemblies\/marshall\/thumbnail/);
  await page.screenshot({ path: info.outputPath('selected-cab-preview.png') });
  await preview.tap();
  await expect(page.locator('[data-focus-mode-page]')).toBeVisible();
  await expect(page.locator('[data-cab-focus]')).toBeVisible();
  await page.getByRole('button', { name: 'Solo VL-1', exact: true }).tap();
  await expect(page.getByRole('button', { name: 'Stop Soloing VL-1' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Back', exact: true }).tap();
  await expect(chain).toHaveAttribute('data-prototype-folder-page', 'cab');
  await expect.poll(() => page.evaluate(() => (window as any).__editorCalls.filter(call => call.method === 'setMixerStripSolo').at(-1)?.args)).toEqual(['bus-a-gain', false]);
  await page.reload();
  await expect(chain).toHaveAttribute('data-prototype-folder-page', 'pedals');
  expect(errors).toEqual([]);
});

test('fits navbar titles with their icon and keeps the compact drawer header aligned', async ({ page }, info) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await open(page);
  const title = page.locator('button[title="Migration test"]');
  await title.click();
  await page.locator('input[maxlength="18"]').fill('FX');
  await page.locator('input[maxlength="18"]').press('Enter');
  const shortTitle = page.locator('button[title="FX"]');
  await expect.poll(() => shortTitle.locator('span').evaluate(node => parseFloat(getComputedStyle(node).fontSize))).toBeGreaterThan(32);
  await shortTitle.click();
  await page.locator('input[maxlength="18"]').fill('qypg Pedal Preset');
  await page.locator('input[maxlength="18"]').press('Enter');
  for (const width of [800, 1280, 1920]) {
    await page.setViewportSize({ width, height: 720 });
    await expect.poll(() => page.locator('button[title="qypg Pedal Preset"]').evaluate(button => {
      const text = button.querySelector('span')!;
      const range = document.createRange();
      range.selectNodeContents(text);
      const box = range.getBoundingClientRect();
      const bounds = button.getBoundingClientRect();
      const icon = button.querySelector('svg')!.getBoundingClientRect();
      return box.left >= bounds.left && box.right <= icon.left && box.top >= bounds.top && box.bottom <= bounds.bottom;
    })).toBe(true);
  }
  const openingHandle = (await page.getByRole('button', { name: 'Open Preset pedal library drawer' }).boundingBox())!;
  await page.mouse.move(openingHandle.x + openingHandle.width / 2, openingHandle.y + openingHandle.height / 2);
  await page.mouse.down();
  await page.mouse.move(openingHandle.x + openingHandle.width / 2, openingHandle.y - 120, { steps: 12 });
  await page.mouse.up();
  await expect(page.locator('[data-preset-pedal-library-drawer]')).toHaveAttribute('data-drawer-open', 'true');
  await expect(page.getByRole('button', { name: 'Sort Name', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'virtual', exact: true })).toHaveCount(0);
  await expect.poll(async () => {
    const heading = await page.getByRole('heading', { name: 'Library', exact: true }).boundingBox();
    const handle = await page.getByRole('button', { name: 'Close preset pedal library drawer' }).boundingBox();
    return Math.abs(heading!.y + heading!.height / 2 - handle!.y - handle!.height / 2);
  }).toBeLessThan(5);
  await page.screenshot({ path: info.outputPath('compact-preset-drawer.png') });
  await page.getByRole('button', { name: 'Close preset pedal library drawer' }).click();
  const inputLabel = await page.locator('[data-prototype-input="A"] [data-preset-routing-label]').boundingBox();
  const hint = await page.locator('.prototype-gesture-hint').boundingBox();
  expect(Math.abs(inputLabel!.y + inputLabel!.height / 2 - hint!.y - hint!.height / 2)).toBeLessThan(2);
  const lowerLabel = await page.locator('[data-prototype-input="B"] [data-preset-routing-label]').boundingBox();
  const busControls = await page.locator('[data-prototype-bus-controls]').boundingBox();
  const alignmentHandle = (await page.locator('[data-preset-drawer-handle]').boundingBox())!;
  expect(Math.abs(busControls!.y + busControls!.height / 2 - lowerLabel!.y - lowerLabel!.height / 2)).toBeLessThan(2);
  const expectedCentre = (lowerLabel!.x + lowerLabel!.width + alignmentHandle.x) / 2;
  expect(Math.abs(busControls!.x + busControls!.width / 2 - expectedCentre)).toBeLessThan(2);
  await expect(page.locator('.prototype-gesture-action')).toHaveText(['Swipe', 'Tap', 'Hold', 'Double Tap']);
  await page.screenshot({ path: info.outputPath('preset-label-alignment.png') });
  const touchHandle = (await page.locator('[data-preset-drawer-handle]').boundingBox())!;
  const touch = await page.context().newCDPSession(page);
  const x = touchHandle.x + touchHandle.width / 2;
  const y = touchHandle.y + touchHandle.height / 2;
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  for (const offset of [15, 40, 80, 120]) {
    await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y - offset }] });
  }
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(page.locator('[data-preset-pedal-library-drawer]')).toHaveAttribute('data-drawer-open', 'true');
  await expect(page.getByRole('heading', { name: 'Library', exact: true })).toBeVisible();
});

test('removes a pedal at the edge of the Preset Editor bin', async ({ page }) => {
  await page.setViewportSize({ width: 1560, height: 720 });
  await open(page);
  const pedal = page.getByRole('button', { name: /^Move Drive from A1/ });
  const source = (await pedal.boundingBox())!;
  const bin = page.locator('[data-preset-removal-bin]');
  expect(await bin.boundingBox()).toEqual({ x: 0, y: 624, width: 1560, height: 96 });
  const x = source.x + source.width / 2;
  const y = source.y + source.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 24, y, { steps: 4 });
  await expect(bin).toHaveAttribute('aria-hidden', 'false');
  await page.mouse.move(1548, 672, { steps: 10 });
  await expect(bin).toHaveAttribute('data-removal-highlighted', 'true');
  await page.mouse.up();
  await expect(pedal).toHaveCount(0);
});

test('keeps the Bank title and places navigation over the closed drawer without extra text', async ({ page }) => {
  await page.setViewportSize({ width: 1560, height: 720 });
  await page.goto('/tests/browser/preset-editor.html?snapshot');
  const navbar = page.locator('header[data-houston-navbar]');
  const previous = page.getByRole('button', { name: 'Previous Snapshot, Intro' });
  const next = page.getByRole('button', { name: 'Next Snapshot, Lead' });
  await expect(navbar.getByRole('button', { name: 'Stage' })).toBeVisible();
  await expect(navbar.getByRole('button', { name: 'Stage' })).toHaveCSS('color', 'rgb(255, 255, 255)');
  await expect(page.getByRole('button', { name: 'Clean', exact: true })).toHaveCount(0);
  await expect(page.locator('[data-virtual-mode-hint]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toHaveCount(0);
  await expect(next).toBeEnabled();
  const bar = (await navbar.boundingBox())!;
  const boardViewport = page.locator('[data-native-touch-scroll]').filter({
    has: page.locator('[data-virtual-only-board-frame]'),
  });
  expect((await boardViewport.boundingBox())!.y).toBe(bar.y + bar.height);
  const left = (await previous.boundingBox())!;
  const right = (await next.boundingBox())!;
  expect(left.x).toBe(0);
  expect(right.x + right.width).toBe(bar.width);
  expect(left.y + left.height).toBe(720);
  expect(right.y + right.height).toBe(720);
  const labelSize = await next.getByText('Lead').evaluate(label =>
    parseFloat(getComputedStyle(label).fontSize) / parseFloat(getComputedStyle(document.documentElement).fontSize));
  expect(labelSize).toBeGreaterThanOrEqual(1.5);
  await expect(next).toHaveText('Lead');
  await next.click({ trial: true });
  await page.getByRole('button', { name: /Open (pedal|amp) drawer/ }).click();
  await expect(previous).toBeHidden();
  await expect(next).toBeHidden();
});

test('uses the Bank editor footswitches for snapshots, duplicate warnings and wrapping Banks', async ({ page }) => {
  await page.setViewportSize({ width: 1560, height: 720 });
  await page.goto('/tests/browser/preset-editor.html?snapshot');
  const previous = (name: string) => page.getByRole('button', { name: `Previous Snapshot, ${name}` });
  const next = (name: string) => page.getByRole('button', { name: `Next Snapshot, ${name}` });
  const navbar = page.locator('header[data-houston-navbar]');
  await expect(next('Lead')).toBeEnabled({ timeout: 20_000 });
  await page.keyboard.press('3');
  await expect(next('Clean')).toBeEnabled();
  await page.keyboard.press('5');
  await expect(next('Lead')).toBeEnabled();
  await page.keyboard.press('5');
  await expect(previous('Clean')).toBeEnabled();
  await page.keyboard.press('5');
  const warning = page.getByRole('alertdialog', { name: 'Bank Warning' });
  await expect(warning).toContainText('Make changes to the duplicate Snapshot before creating a new one.');
  await warning.getByRole('button', { name: 'OK' }).click();
  await page.keyboard.press('1');
  await expect(navbar.getByRole('button', { name: 'Travel' })).toBeVisible();
  await expect(next('Snapshot 2')).toBeEnabled();
  await page.keyboard.press('2');
  await expect(navbar.getByRole('button', { name: 'Stage' })).toBeVisible();
  await expect(next('Clean')).toBeEnabled();
  await page.keyboard.press('2');
  await expect(navbar.getByRole('button', { name: 'Studio' })).toBeVisible();
});

test('keeps edited Bank inputs and outputs when recalling another Snapshot', async ({ page }) => {
  await page.setViewportSize({ width: 1560, height: 720 });
  await page.goto('/tests/browser/preset-editor.html?snapshot');
  const next = page.getByRole('button', { name: 'Next Snapshot, Lead' });
  await expect(next).toBeEnabled({ timeout: 20_000 });
  await page.getByRole('button', { name: /VL-1 input 1/ }).click();
  await page.getByRole('button', { name: /Left Output Source BUSA/ }).click();
  await next.click();
  await expect(page.getByRole('button', { name: 'Previous Snapshot, Clean' })).toBeEnabled();
  await expect(page.getByRole('button', { name: /VL-1 input 2/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Left Output Source MIX/ })).toBeVisible();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Save Bank' })).toBeVisible();
});

test('confirms removing a Bank effect used by another Snapshot', async ({ page }) => {
  await page.setViewportSize({ width: 1560, height: 720 });
  await page.goto('/tests/browser/preset-editor.html?snapshot');
  await expect(page.getByRole('button', { name: 'Next Snapshot, Lead' })).toBeEnabled();
  const pedal = page.getByRole('button', { name: /^Expand Digital Delay;/ });
  await pedal.scrollIntoViewIfNeeded();
  const box = (await pedal.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 18, y, { steps: 3 });
  const bin = (await page.locator('[data-virtual-removal-bin]').boundingBox())!;
  expect(bin).toEqual({ x: 0, y: 624, width: 1560, height: 96 });
  await page.mouse.move(bin.x + 12, bin.y + bin.height / 2, { steps: 10 });
  await expect(page.locator('[data-virtual-removal-bin]')).toHaveAttribute('data-removal-highlighted', 'true');
  await page.mouse.up();
  const warning = page.getByRole('alertdialog', { name: 'Effect Used by Snapshots' });
  await expect(warning).toContainText('Digital Delay is enabled in Lead');
  const bounds = (await warning.boundingBox())!;
  expect(bounds.y + bounds.height / 2).toBeCloseTo(360, 0);
  await warning.getByRole('button', { name: 'Bypass and Remove' }).click();
  await expect(warning).toBeHidden();
  await expect(pedal).toHaveCount(0);
  await page.keyboard.press('2');
  const save = page.getByRole('dialog', { name: 'Save This Bank?' });
  await expect(save.getByRole('button', { name: 'Save Bank' })).toBeVisible();
  await save.getByRole('button', { name: "Don't Save" }).click();
  await expect(page.locator('header[data-houston-navbar]').getByRole('button', { name: 'Studio' })).toBeVisible();
});

test('warns on opening a standard preset and confirms removal of an effect bypassed by Legacy NAM', async ({ page }) => {
  await page.setViewportSize({ width: 1560, height: 720 });
  await page.goto('/tests/browser/preset-editor.html?nam-compatibility');
  const warning = page.getByRole('alertdialog', { name: 'Preset Warning' });
  await expect(warning).toContainText('inline IRs are bypassed in Legacy mode');
  await warning.getByRole('button', { name: 'OK' }).tap();
  await expect(page.locator('[data-prototype-chain="1"] [data-nam-bypass-indicator]')).toBeVisible();
  await page.getByRole('button', { name: /^Edit V1 chain/ }).tap();
  await expect(warning).toBeHidden();
  await expect(page.locator('[data-nam-bypass-indicator]')).toBeVisible();
  await expect(page.locator('[data-block-bypass-indicator]')).toHaveCount(0);

  const pedal = page.getByRole('button', { name: /^Expand Inline IR;/ });
  await pedal.tap();
  const focusBar = page.locator('[data-focus-navigation-bar]');
  await focusBar.getByRole('button', { name: 'Bypass', exact: true }).tap();
  await focusBar.getByRole('button', { name: 'Enable', exact: true }).tap();
  await expect(focusBar.getByRole('button', { name: 'Bypass', exact: true })).toBeVisible();
  await focusBar.getByRole('button', { name: 'Back', exact: true }).tap();
  await expect(page.locator('[data-nam-bypass-indicator]')).toBeVisible();

  const bin = page.locator('[data-virtual-removal-bin]');
  const remove = page.getByRole('alertdialog', { name: 'Remove NAM-Bypassed Effect' });
  await drag(page, pedal, bin, 0);
  await expect(remove).toContainText('Inline IR will work as expected in Lite NAM mode.');
  await remove.getByRole('button', { name: 'Cancel' }).tap();
  await expect(page.locator('[data-slot="alert-dialog-overlay"]')).toHaveCount(0);
  await expect(pedal).toBeVisible();
  await drag(page, pedal, bin, 0);
  await expect(remove).toBeVisible();
  await remove.getByRole('button', { name: 'Remove', exact: true }).tap();
  await expect(pedal).toHaveCount(0);
});

for (const mode of ['legacy', 'lite']) {
  test(`shows the correct NAM compatibility in a Bank Snapshot in ${mode} mode`, async ({ page }) => {
    await page.setViewportSize({ width: 1560, height: 720 });
    await page.goto(`/tests/browser/preset-editor.html?snapshot&nam-compatibility&${mode}`);
    const warning = page.getByRole('alertdialog', { name: 'Bank Warning' });
    const badge = page.locator('[data-virtual-only-signal-row="loop1"] [data-nam-bypass-indicator]');
    if (mode === 'legacy') {
      await expect(warning).toContainText('inline IRs are bypassed in Legacy mode');
      await warning.getByRole('button', { name: 'OK' }).tap();
      await expect(badge).toBeVisible();
    } else {
      await expect(page.getByRole('button', { name: /^Expand Inline IR;/ })).toBeVisible();
      await expect(warning).toBeHidden();
      await expect(badge).toHaveCount(0);
    }
  });
}


test('new bank settings retain text typed on the onscreen keyboard and colour', async ({ page }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 1560, height: 720 });
  await page.goto('/tests/browser/preset-editor.html?template&bank');
  await page.getByRole('button', { name: /^Bank/ }).tap();
  await expect(page.getByText('New Bank', { exact: true })).toBeVisible();
  await page.getByText('New Bank', { exact: true }).tap();
  const dialog = page.getByRole('dialog', { name: 'Bank Settings' });
  const name = dialog.getByRole('textbox', { name: 'Bank name' });
  await name.tap();
  await name.fill('');
  await page.locator('.osk-key').filter({ hasText: /^r$/i }).first().tap();
  await page.locator('.osk-key').filter({ hasText: /^i$/ }).first().tap();
  await page.locator('.osk-key').filter({ hasText: /^g$/ }).first().tap();
  await expect(name).toHaveValue('rig');
  await dialog.getByRole('button', { name: 'Done' }).tap();
  await expect(page.getByText('rig', { exact: true })).toBeVisible();
  await page.getByText('rig', { exact: true }).tap();
  await expect(name).toHaveValue('rig');
  const tag = dialog.getByRole('textbox', { name: 'Tag' });
  await tag.tap();
  await page.locator('.osk-key').filter({ hasText: /^r$/i }).first().tap();
  await page.locator('.osk-key').filter({ hasText: /^o$/ }).first().tap();
  await page.locator('.osk-key').filter({ hasText: /^c$/ }).first().tap();
  await page.locator('.osk-key').filter({ hasText: /^k$/ }).first().tap();
  await dialog.getByRole('button', { name: 'Select bank settings colour 3' }).tap();
  await dialog.getByRole('button', { name: 'Done' }).tap();
  await expect(page.getByText('rig', { exact: true })).toBeVisible();
  await page.getByText('rig', { exact: true }).tap();
  await expect(name).toHaveValue('rig');
  await expect(tag).toHaveValue('Rock');
  await expect(dialog.getByRole('button', { name: 'Select bank settings colour 3' })).toHaveAttribute('aria-pressed', 'true');
});
