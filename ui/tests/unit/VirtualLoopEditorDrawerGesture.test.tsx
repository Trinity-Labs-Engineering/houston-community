import { Profiler, type ComponentProps } from 'react';
import { installRafController } from './rafController';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { hydrateVirtualStack, serialiseVirtualStack } from '../../src/lib/presetEditorState';
import { DEFAULT_APP_THEME } from '../../src/lib/appTheme';
import { VirtualLoopEditor } from '../../src/components/views/VirtualLoopEditor';
import type { Pedal } from '../../src/components/views/models/virtual-stack/types';

vi.mock('../../src/lib/houstonApi', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../src/lib/houstonApi')>(),
  connectHoustonApi: vi.fn(async () => null),
}));

const libraryPedal: Pedal = {
  id: 'drawer-delay',
  name: 'Drawer Delay',
  type: 'delay',
  color: '#2563eb',
  shape: 'rounded',
  enabled: true,
};

function renderEditor(overrides: Partial<ComponentProps<typeof VirtualLoopEditor>> = {}, onRender = vi.fn()) {
  return render(
    <Profiler id="editor" onRender={onRender}>
    <VirtualLoopEditor
      virtualLoop1Stack={[]}
      virtualLoop2Stack={[]}
      virtualLoop1Enabled
      virtualLoop2Enabled
      onClose={vi.fn()}
      onUpdateLoop1Stack={vi.fn()}
      onUpdateLoop2Stack={vi.fn()}
      onLoop1EnabledChange={vi.fn()}
      onLoop2EnabledChange={vi.fn()}
      onLoop1ParameterChange={vi.fn()}
      onLoop2ParameterChange={vi.fn()}
      onLoop1NamFileChange={vi.fn(async () => null)}
      onLoop2NamFileChange={vi.fn(async () => null)}
      onLoop1AmpStageChange={vi.fn(async () => null)}
      onLoop2AmpStageChange={vi.fn(async () => null)}
      onLoop1AmpStageStatusRefresh={vi.fn(async () => null)}
      onLoop2AmpStageStatusRefresh={vi.fn(async () => null)}
      onLoop1TogglePedalEnabled={vi.fn()}
      onLoop2TogglePedalEnabled={vi.fn()}
      virtualLibrary={[libraryPedal]}
      theme={DEFAULT_APP_THEME}
      renderNavigation={() => null}
      {...overrides}
    />
    </Profiler>,
  );
}

describe('VirtualLoopEditor drawer drag intent', () => {
  it('shows the pedal count beside the library title and filters across categories', () => {
    const eqPedal: Pedal = {
      ...libraryPedal,
      id: 'drawer-eq',
      name: 'Drawer EQ',
      type: 'eq',
    };
    const { container } = renderEditor({ virtualLibrary: [libraryPedal, eqPedal] });

    fireEvent.click(screen.getByRole('button', { name: 'Open pedal drawer' }));

    const drawer = container.querySelector('[data-virtual-loop-library-drawer="true"]') as HTMLElement;
    const topBar = container.querySelector('[data-virtual-loop-drawer-top-bar="true"]') as HTMLElement;
    const categories = container.querySelector('[data-virtual-loop-category-selector="true"]') as HTMLElement;
    const handle = screen.getByRole('button', { name: 'Close pedal drawer' });
    expect(drawer.style.height).toMatch(/^min\(52vh,/);
    expect(topBar.className).toContain('grid-cols-[minmax(0,1fr)_6rem_minmax(0,1fr)]');
    const search = within(topBar).getByRole('searchbox', { name: 'Search Pedals' });
    expect(within(topBar).getByText('Pedal Library')).toBeTruthy();
    expect(within(topBar).getByText('2 Pedals')).toBeTruthy();
    expect(topBar.contains(categories)).toBe(false);
    expect(topBar.nextElementSibling?.contains(categories)).toBe(true);
    expect(categories.contains(screen.getByRole('group', { name: 'Library type' }))).toBe(false);
    expect(topBar.contains(handle)).toBe(true);
    expect(handle.className).toContain('col-start-2');
    const categoryButtons = within(categories).getAllByRole('button');
    expect(categoryButtons.length).toBeGreaterThan(1);
    expect(within(categories).queryByRole('button', { name: 'All', exact: true })).toBeNull();
    expect(categoryButtons.every((button) => !button.className.includes('rounded'))).toBe(true);
    fireEvent.change(search, { target: { value: 'eQ' } });
    expect(within(topBar).getByText('1 Pedal')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add or drag Drawer EQ' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add or drag Drawer Delay' })).toBeNull();
    fireEvent.change(search, { target: { value: 'unknown' } });
    expect(screen.getByText('No Matching Pedals')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Clear Pedal Search' }));
    expect(within(topBar).getByText('2 Pedals')).toBeTruthy();
  });

  it('keeps all categories in one continuous library when category navigation changes', () => {
    const chorusPedal: Pedal = {
      ...libraryPedal,
      id: 'drawer-chorus',
      name: 'Wide Chorus',
      type: 'modulation',
    };
    const { container } = renderEditor({ virtualLibrary: [libraryPedal, chorusPedal] });
    fireEvent.click(screen.getByRole('button', { name: 'Open pedal drawer' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delay' }));

    const drawer = container.querySelector('[data-virtual-loop-library-drawer="true"]') as HTMLElement;
    expect(drawer.hasAttribute('data-virtual-loop-search-editing')).toBe(false);
    expect(drawer.style.height).toMatch(/^min\(52vh,/);
    expect(drawer.hasAttribute('data-osk-size')).toBe(false);
    expect(screen.getByRole('searchbox')).toBeTruthy();
    expect(screen.getByRole('group', { name: 'Library type' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add or drag Drawer Delay' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add or drag Wide Chorus' })).toBeTruthy();
    const library = container.querySelector('[data-windowed-pedal-library]');
    fireEvent.click(screen.getByRole('button', { name: 'Modulation' }));
    expect(screen.getByRole('button', { name: 'Modulation' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Add or drag Wide Chorus' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add or drag Drawer Delay' })).toBeTruthy();
    expect(container.querySelector('[data-windowed-pedal-library]')).toBe(library);
    expect(container.querySelectorAll('[data-pedal-library-category]')).toHaveLength(2);
  });

  it('retains the category when the drawer closes and reopens', () => {
    const eqPedal: Pedal = {
      ...libraryPedal,
      id: 'drawer-eq-retained',
      name: 'Retained EQ',
      type: 'eq',
    };
    renderEditor({ virtualLibrary: [libraryPedal, eqPedal] });
    fireEvent.click(screen.getByRole('button', { name: 'Open pedal drawer' }));
    fireEvent.click(screen.getByRole('button', { name: 'EQ' }));
    expect(screen.getByRole('button', { name: 'EQ' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Close pedal drawer' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open pedal drawer' }));
    expect(screen.getByRole('button', { name: 'EQ' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Add or drag Retained EQ' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add or drag Drawer Delay' })).toBeTruthy();
  });

  it('does not offer the standalone Low/High Pass Filter in the EQ drawer', () => {
    const lowHighPass: Pedal = {
      ...libraryPedal,
      id: 'eq-low-high-pass-filter',
      name: 'Low/High Pass Filter',
      type: 'eq',
    };
    const graphicEq: Pedal = {
      ...libraryPedal,
      id: 'eq-11-band-graphic',
      name: '11-Band Graphic EQ',
      type: 'eq',
    };
    renderEditor({ virtualLibrary: [lowHighPass, graphicEq] });

    fireEvent.click(screen.getByRole('button', { name: 'Open pedal drawer' }));

    expect(screen.queryByRole('button', { name: 'Add or drag Low/High Pass Filter' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Add or drag 11-Band Graphic EQ' })).toBeTruthy();
  });

  it('places an effect in a tapped later slot and restores the gap from a saved stack', () => {
    const onUpdate = vi.fn();
    const rendered = renderEditor({ onUpdateLoop1Stack: onUpdate });
    fireEvent.click(screen.getByRole('button', { name: 'V1-4', exact: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Add or drag Drawer Delay' }));
    expect(onUpdate).toHaveBeenCalledExactlyOnceWith([
      expect.objectContaining({ id: libraryPedal.id, metadata: expect.objectContaining({ virtual_slot_index: 3 }) }),
    ]);
    const saved = serialiseVirtualStack(onUpdate.mock.calls[0][0]);
    rendered.unmount();

    const restored = renderEditor({ virtualLoop1Stack: hydrateVirtualStack(saved), onUpdateLoop1Stack: onUpdate });
    const slot = restored.container.querySelector('[data-footswitch-nav-id="vl-slot-loop1-3"]') as HTMLElement;
    const pedal = within(slot).getByRole('button', { name: /Expand Drawer Delay;/ });
    expect((screen.getByRole('button', { name: 'V1-1', exact: true }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.keyDown(pedal, { key: 'ArrowLeft' });
    expect(onUpdate).toHaveBeenLastCalledWith([
      expect.objectContaining({ id: libraryPedal.id, metadata: expect.objectContaining({ virtual_slot_index: 2 }) }),
    ]);
  });

  it('snaps a placed pedal beside another slot when reordering', () => {
    const raf = installRafController();
    const onUpdate = vi.fn();
    const first = { ...libraryPedal, instanceId: 'first' };
    const second = { ...libraryPedal, id: 'other', name: 'Other Delay', instanceId: 'second' };
    const { container } = renderEditor({ virtualLoop1Stack: [first, second], onUpdateLoop1Stack: onUpdate });
    const source = screen.getByRole('button', { name: /Expand Drawer Delay;/ });
    const target = container.querySelector('[data-footswitch-nav-id="vl-slot-loop1-1"]')!;
    vi.spyOn(target, 'getBoundingClientRect').mockReturnValue({
      x: 300, y: 100, top: 100, left: 300, right: 468, bottom: 320, width: 168, height: 220, toJSON: () => ({}),
    });
    const pointer = { pointerId: 91, pointerType: 'touch', isPrimary: true, button: 0, clientX: 150, clientY: 200 };
    fireEvent.pointerDown(source, pointer);
    fireEvent.pointerMove(source, { ...pointer, clientX: 280 });
    raf.flush();
    expect((container.querySelector('[data-virtual-drag-ghost]') as HTMLElement).style.transform).toBe('translate3d(300px, 100px, 0)');
    fireEvent.pointerUp(source, { ...pointer, clientX: 280 });
    expect(onUpdate).toHaveBeenCalledExactlyOnceWith([
      expect.objectContaining({ instanceId: 'second' }), expect.objectContaining({ instanceId: 'first' }),
    ]);
  });

  it('refreshes a snapped target on scrolling before the pointer moves again', () => {
    const raf = installRafController();
    const { container } = renderEditor();
    fireEvent.click(screen.getByRole('button', { name: 'Open pedal drawer' }));
    const source = screen.getByRole('button', { name: 'Add or drag Drawer Delay' });
    const target = container.querySelector('[data-footswitch-nav-id="vl-slot-loop1-0"]')!;
    const readRect = vi.spyOn(target, 'getBoundingClientRect').mockReturnValue({
      x: 100, y: 100, top: 100, left: 100, right: 268, bottom: 320, width: 168, height: 220, toJSON: () => ({}),
    });
    const pointer = { pointerId: 92, pointerType: 'touch', isPrimary: true, button: 0, clientX: 300, clientY: 760 };
    fireEvent.pointerDown(source, pointer);
    fireEvent.pointerMove(source, { ...pointer, clientY: 200 });
    raf.flush();
    const ghost = container.querySelector('[data-virtual-drag-ghost]') as HTMLElement;
    expect(ghost.style.transform).toBe('translate3d(100px, 100px, 0)');
    readRect.mockReturnValue({ x: 120, y: 100, top: 100, left: 120, right: 288, bottom: 320, width: 168, height: 220, toJSON: () => ({}) });
    fireEvent.scroll(window);
    raf.flush();
    expect(ghost.style.transform).toBe('translate3d(120px, 100px, 0)');
    fireEvent.pointerCancel(source, pointer);
  });

  it.each([false, true])('snaps a library pedal beside a slot and commits only on release (cancel: %s)', (cancelled) => {
    const raf = installRafController();
    const onUpdate = vi.fn();
    const { container } = renderEditor({ onUpdateLoop1Stack: onUpdate });
    fireEvent.click(screen.getByRole('button', { name: 'Open pedal drawer' }));
    const source = screen.getByRole('button', { name: 'Add or drag Drawer Delay' });
    const surface = container.firstElementChild!;
    const slot = container.querySelector('[data-footswitch-nav-id="vl-slot-loop1-0"]')!;
    vi.spyOn(slot, 'getBoundingClientRect').mockReturnValue({
      x: 100, y: 100, top: 100, left: 100, right: 268, bottom: 320, width: 168, height: 220, toJSON: () => ({}),
    });
    const pointer = { pointerId: 90, pointerType: 'touch', isPrimary: true, button: 0, clientX: 300, clientY: 760 };
    fireEvent.pointerDown(source, pointer);
    fireEvent.pointerMove(surface, { ...pointer, clientY: 200 });
    raf.flush();
    const ghost = container.querySelector('[data-virtual-drag-ghost]') as HTMLElement;
    expect(ghost.style.transform).toBe('translate3d(100px, 100px, 0)');
    expect(onUpdate).not.toHaveBeenCalled();
    // Moving well away restores the free ghost and its original size.
    fireEvent.pointerMove(surface, { ...pointer, clientX: 500, clientY: 200 });
    raf.flush();
    expect(ghost.style.transform).toBe('translate3d(416px, 90px, 0)');
    fireEvent.pointerMove(surface, { ...pointer, clientY: 200 });
    raf.flush();
    (cancelled ? fireEvent.pointerCancel : fireEvent.pointerUp)(surface, { ...pointer, clientY: 200 });
    if (cancelled) expect(onUpdate).not.toHaveBeenCalled();
    else expect(onUpdate).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ id: libraryPedal.id })]));
    expect(container.querySelector('[data-virtual-drag-ghost]')).toBeNull();
  });

  it('keeps the drawer out of the editor layout when it opens', () => {
    const { container } = renderEditor();

    fireEvent.click(screen.getByRole('button', { name: 'Open pedal drawer' }));

    const drawer = container.querySelector('[data-virtual-loop-library-drawer="true"]');
    expect(drawer?.className).toContain('fixed');
    expect(drawer?.className).not.toContain('absolute');
    expect(screen.getByRole('button', { name: 'Dismiss virtual loop drawer' }).className).toContain('fixed');
  });

  it.each(['loop1', 'loop2'] as const)('switches library types without changing %s and reopens the last type', (loop) => {
    const onUpdate = vi.fn();
    const { container } = renderEditor({
      initialLoop: loop, runtimeEnabled: false,
      onUpdateLoop1Stack: onUpdate, onUpdateLoop2Stack: onUpdate,
    });
    fireEvent.click(screen.getByRole('button', { name: 'Open pedal drawer' }));
    const types = () => within(screen.getByRole('group', { name: 'Library type' }));
    expect(types().getByRole('button', { name: 'Pedals' }).getAttribute('aria-pressed')).toBe('true');
    for (const [label, stage] of [['Amps', 'head'], ['Cabs', 'ir']]) {
      fireEvent.click(types().getByRole('button', { name: label }));
      expect(container.querySelector(`[data-amp-stack-drawer="${stage}"]`)).toBeTruthy();
      expect(types().getByRole('button', { name: label }).getAttribute('aria-pressed')).toBe('true');
      fireEvent.click(screen.getByRole('button', { name: 'Close amp drawer' }));
      fireEvent.click(screen.getByRole('button', { name: 'Open amp drawer' }));
      expect(container.querySelector(`[data-amp-stack-drawer="${stage}"]`)).toBeTruthy();
      // The drawer content is remounted on reopen.
      fireEvent.click(within(screen.getByRole('group', { name: 'Library type' })).getByRole('button', { name: 'Pedals' }));
    }
    fireEvent.click(screen.getByRole('button', { name: 'Close pedal drawer' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open pedal drawer' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add or drag Drawer Delay' }));
    expect(onUpdate).toHaveBeenCalledExactlyOnceWith(expect.arrayContaining([expect.objectContaining({ id: libraryPedal.id })]));
  });

  it('selects the matching library type when an empty slot is pressed', () => {
    const { container } = renderEditor({ runtimeEnabled: false });
    for (const [slot, label, stage] of [
      ['Open Amp drawer for Virtual Loop 1', 'Amps', 'head'],
      ['Open IR drawer for Virtual Loop 1', 'Cabs', 'ir'],
      ['V1-1', 'Pedals', null],
    ]) {
      fireEvent.click(screen.getByRole('button', { name: slot! }));
      expect(within(screen.getByRole('group', { name: 'Library type' }))
        .getByRole('button', { name: label! }).getAttribute('aria-pressed')).toBe('true');
      if (stage) expect(container.querySelector(`[data-amp-stack-drawer="${stage}"]`)).toBeTruthy();
      else expect(screen.getByRole('button', { name: 'Add or drag Drawer Delay' })).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Dismiss virtual loop drawer' }));
    }
  });

  it.each(['delay', 'nam', 'eq', 'compressor'])('double taps %s to bypass without opening', (type) => {
    const onToggle = vi.fn();
    const rendered = renderEditor({ virtualLoop1Stack: [{ ...libraryPedal, type, instanceId: 'placed-delay' }], onLoop1TogglePedalEnabled: onToggle });
    const source = screen.getByRole('button', { name: /Expand Drawer Delay;/ });
    const pointer = { pointerId: 70, pointerType: 'touch', isPrimary: true, button: 0, clientX: 150, clientY: 150 };
    for (let i = 0; i < 2; i++) {
      fireEvent.pointerDown(source, pointer);
      fireEvent.pointerUp(source, pointer);
      fireEvent.click(source, { detail: i + 1 });
    }
    expect(onToggle).toHaveBeenCalledExactlyOnceWith('placed-delay', false);
    expect(rendered.container.querySelector('[data-expanded-virtual-pedal]')).toBeNull();
  });

  it('double taps the amp to bypass and drags only the head stage to remove it', async () => {
    const raf = installRafController();
    const onUpdate = vi.fn();
    const onStageChange = vi.fn(async () => ({ ok: true }));
    const rendered = renderEditor({
      virtualLoop1Stack: [{
        ...libraryPedal,
        type: 'amp',
        instanceId: 'amp',
        metadata: {
          amp_stage_config: {
            head: { enabled: true, tubeIndex: 1, modelId: 'deluxe' },
            nam: { enabled: true, dualMode: false, fileA: '/captures/amp.nam', fileB: '' },
            ir: { enabled: true, cabFile: '/irs/cab.wav', micFile: '' },
          },
        },
      }],
      onUpdateLoop1Stack: onUpdate,
      onLoop1AmpStageChange: onStageChange,
    });
    const source = screen.getByRole('button', { name: 'Edit Amp for Virtual Loop 1' });
    const pointer = { pointerId: 71, pointerType: 'touch', isPrimary: true, button: 0, clientX: 150, clientY: 150 };
    for (let i = 0; i < 2; i++) {
      fireEvent.pointerDown(source, pointer);
      fireEvent.pointerUp(source, pointer);
    }
    expect(onStageChange).toHaveBeenCalledExactlyOnceWith('amp', 'head', { enabled: false });
    expect(onUpdate).not.toHaveBeenCalled();
    await act(async () => {});
    const bin = rendered.container.querySelector('[data-virtual-removal-bin]')!;
    vi.spyOn(bin, 'getBoundingClientRect').mockReturnValue({ x: 400, y: 700, left: 400, top: 700, right: 600, bottom: 800, width: 200, height: 100, toJSON: () => ({}) });
    fireEvent.pointerDown(source, pointer);
    fireEvent.pointerMove(source, { ...pointer, clientX: 500, clientY: 750 });
    raf.flush();
    expect(rendered.container.querySelector('[data-virtual-amp-stage-drag-preview="head"]')).toBeTruthy();
    expect(rendered.container.querySelector('[data-virtual-drag-ghost]')!.textContent).toBe('');
    fireEvent.pointerUp(source, { ...pointer, clientX: 500, clientY: 750 });
    expect(onUpdate).not.toHaveBeenCalled();
    expect(onStageChange).toHaveBeenLastCalledWith('amp', 'head', { enabled: false, tubeIndex: 18, modelId: '' });
  });

  it.each([
    ['NAM', 'nam', { enabled: false, dualMode: false, fileA: '', fileB: '' }],
    ['IR', 'ir', { enabled: false, cabFile: '', micFile: '', modelId: '' }],
  ] as const)('drags only the %s stage to remove it', (slot, stage, clearedStage) => {
    const raf = installRafController();
    const onUpdate = vi.fn();
    const onStageChange = vi.fn(async () => ({ ok: true }));
    const rendered = renderEditor({
      virtualLoop1Stack: [{
        ...libraryPedal,
        type: 'amp',
        instanceId: 'amp',
        metadata: {
          amp_stage_config: {
            head: { enabled: false, tubeIndex: 18 },
            nam: { enabled: true, dualMode: true, fileA: '/captures/a.nam', fileB: '/captures/b.nam' },
            ir: { enabled: true, cabFile: '/irs/cab.wav', micFile: '' },
          },
        },
      }],
      onUpdateLoop1Stack: onUpdate,
      onLoop1AmpStageChange: onStageChange,
    });
    const source = screen.getByRole('button', { name: `Edit ${slot === 'IR' ? 'Cab' : slot} for Virtual Loop 1` });
    const bin = rendered.container.querySelector('[data-virtual-removal-bin]')!;
    vi.spyOn(bin, 'getBoundingClientRect').mockReturnValue({ x: 400, y: 700, left: 400, top: 700, right: 600, bottom: 800, width: 200, height: 100, toJSON: () => ({}) });
    const pointer = { pointerId: stage === 'nam' ? 73 : 74, pointerType: 'touch', isPrimary: true, button: 0, clientX: 150, clientY: 150 };
    fireEvent.pointerDown(source, pointer);
    fireEvent.pointerMove(source, { ...pointer, clientX: 500, clientY: 750 });
    raf.flush();
    const preview = rendered.container.querySelector(`[data-virtual-drag-ghost] [data-virtual-amp-stage-drag-preview="${stage}"]`);
    expect(preview).toBeTruthy();
    expect(preview!.querySelector('button, input')).toBeNull();
    fireEvent.pointerUp(source, { ...pointer, clientX: 500, clientY: 750 });

    expect(onUpdate).not.toHaveBeenCalled();
    expect(onStageChange).toHaveBeenCalledExactlyOnceWith('amp', stage, clearedStage);
  });

  it.each([
    ['Amp', 'Amp Library'],
    ['IR', 'Cab Library'],
  ])('opens the %s slot directly on its library', (slot, title) => {
    renderEditor({ renderNavigation: () => <div id="virtual-amp-stage-navbar" /> });
    fireEvent.click(screen.getByRole('button', { name: `Open ${slot} drawer for Virtual Loop 1` }));
    expect(screen.getByRole('heading', { name: title })).toBeTruthy();
  });

  it('shows one amp slot and one cab slot', () => {
    const rendered = renderEditor();
    const stack = rendered.container.querySelector('[data-virtual-amp-slot="loop1"]')!;
    expect(stack.querySelectorAll('[data-virtual-amp-stage-slot]')).toHaveLength(2);
    const head = stack.querySelector('[data-virtual-amp-stage-slot="head"]') as HTMLElement;
    const cab = stack.querySelector('[data-virtual-amp-stage-slot="ir"]') as HTMLElement;
    expect(parseFloat(cab.style.width)).toBeLessThan(parseFloat(head.style.width));
    expect(cab.style.height).toBe(cab.style.width);
    expect((stack as HTMLElement).style.height).toBe(cab.style.height);
    expect(screen.queryByRole('button', { name: /Turn amp (off|on) for Virtual Loop 1/ })).toBeNull();
  });

  it('does not render stage artwork until that stage has a selected model or file', () => {
    const rendered = renderEditor({
      virtualLoop1Stack: [{ ...libraryPedal, type: 'amp', instanceId: 'amp' }],
    });
    const stack = rendered.container.querySelector('[data-virtual-amp-slot="loop1"]')!;
    for (const stage of ['head', 'ir']) {
      const slot = stack.querySelector(`[data-virtual-amp-stage-slot="${stage}"]`)!;
      expect(slot.querySelector('img, [data-virtual-amp-artwork="true"]')).toBeNull();
    }
  });

  it.each([
    ['NAM', 'nam', false],
    ['IR', 'ir', true],
  ] as const)('double taps the %s slot to toggle only that stage', (slot, stage, enabled) => {
    const onStageChange = vi.fn(async () => ({ ok: true }));
    const onUpdate = vi.fn();
    renderEditor({
      virtualLoop1Stack: [{ ...libraryPedal, type: 'amp', instanceId: 'amp', metadata: { amp_stage_config: { nam: { enabled: true, fileA: '/a.nam' }, ir: { enabled: false, cabFile: '/cab.wav' } } } }],
      onLoop1AmpStageChange: onStageChange,
      onUpdateLoop1Stack: onUpdate,
    });
    const source = screen.getByRole('button', { name: `Edit ${slot === 'IR' ? 'Cab' : slot} for Virtual Loop 1` });
    const pointer = { pointerId: 72, pointerType: 'touch', isPrimary: true, button: 0, clientX: 150, clientY: 150 };
    for (let i = 0; i < 2; i++) {
      fireEvent.pointerDown(source, pointer);
      fireEvent.pointerUp(source, pointer);
    }
    expect(onStageChange).toHaveBeenCalledExactlyOnceWith('amp', stage, { enabled });
    expect(onUpdate).not.toHaveBeenCalled();
  });

  it.each(['loop1', 'loop2'] as const)('opens a usable drawer from the handle for %s and avoids same-target renders', (loop) => {
    const raf = installRafController();
    const onRender = vi.fn();
    const onUpdate = vi.fn();
    const rendered = renderEditor({ initialLoop: loop, onUpdateLoop1Stack: onUpdate, onUpdateLoop2Stack: onUpdate }, onRender);
    fireEvent.click(screen.getByRole('button', { name: 'Open pedal drawer' }));
    const source = screen.getByRole('button', { name: 'Add or drag Drawer Delay' });
    const surface = rendered.container.firstElementChild!;
    const slot = rendered.container.querySelector(`[data-footswitch-nav-id="vl-slot-${loop}-0"]`)!;
    const readRect = vi.spyOn(slot, 'getBoundingClientRect').mockReturnValue({
      x: 100, y: 100, top: 100, left: 100, right: 268, bottom: 320, width: 168, height: 220, toJSON: () => ({}),
    });
    const pointer = { pointerId: 51, pointerType: 'touch', isPrimary: true, button: 0, clientX: 150, clientY: 760 };
    fireEvent.pointerDown(source, pointer);
    expect(readRect).not.toHaveBeenCalled();
    fireEvent.pointerMove(surface, { ...pointer, clientY: 200 });
    raf.flush();
    expect(surface.getAttribute('data-virtual-library-drag-active')).toBe('true');
    expect(readRect).toHaveBeenCalledTimes(1);
    onRender.mockClear();
    for (let i = 0; i < 10; i += 1) {
      fireEvent.pointerMove(surface, { ...pointer, clientY: 200, clientX: 150 + i });
      raf.flush();
    }
    expect(onRender).not.toHaveBeenCalled();
    expect(readRect).toHaveBeenCalledTimes(1);
    fireEvent.pointerUp(surface, { ...pointer, clientY: 200, clientX: 160 });
    expect(onUpdate).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ id: libraryPedal.id })]));
  });

  it('expands on a tap without starting a drag', async () => {
    const pedal = { ...libraryPedal, instanceId: 'placed-delay' };
    const rendered = renderEditor({ virtualLoop1Stack: [pedal] });
    const source = screen.getByRole('button', { name: /Expand Drawer Delay;/ });
    const pointer = { pointerId: 60, pointerType: 'touch', isPrimary: true, button: 0, clientX: 150, clientY: 150 };
    fireEvent.pointerDown(source, pointer);
    fireEvent.pointerMove(source, { ...pointer, clientX: 152 });
    expect(rendered.container.querySelector('[data-virtual-removal-bin]')?.className).toContain('opacity-0');
    fireEvent.pointerUp(source, { ...pointer, clientX: 152 });
    fireEvent.click(source, { detail: 1 });
    await waitFor(() => expect(rendered.container.querySelector('[data-expanded-virtual-pedal="placed-delay"]')).toBeTruthy());
  });

  it.each([false, true])('removes only on release over the bin (cancelled: %s)', (cancelled) => {
    const raf = installRafController();
    const onUpdate = vi.fn();
    const rendered = renderEditor({ virtualLoop1Stack: [{ ...libraryPedal, instanceId: 'placed-delay' }], onUpdateLoop1Stack: onUpdate });
    const source = screen.getByRole('button', { name: /Expand Drawer Delay;/ });
    const bin = rendered.container.querySelector('[data-virtual-removal-bin]')!;
    vi.spyOn(bin, 'getBoundingClientRect').mockReturnValue({ x: 400, y: 700, left: 400, top: 700, right: 600, bottom: 800, width: 200, height: 100, toJSON: () => ({}) });
    const pointer = { pointerId: 61, pointerType: 'touch', isPrimary: true, button: 0, clientX: 150, clientY: 150 };
    fireEvent.pointerDown(source, pointer);
    fireEvent.pointerMove(source, { ...pointer, clientX: 500, clientY: 750 });
    raf.flush();
    expect(bin.className).toContain('opacity-100');
    expect(rendered.container.querySelector('[data-expanded-virtual-pedal]')).toBeNull();
    expect(onUpdate).not.toHaveBeenCalled();
    if (cancelled) fireEvent.pointerCancel(source, { ...pointer, clientX: 500, clientY: 750 });
    else fireEvent.pointerUp(source, { ...pointer, clientX: 500, clientY: 750 });
    if (cancelled) expect(onUpdate).not.toHaveBeenCalled();
    else expect(onUpdate).toHaveBeenCalledExactlyOnceWith([]);
    expect(bin.className).toContain('opacity-0');
  });

  it('promotes an upward move reported by the editor surface after leaving the drawer card', () => {
    const rendered = renderEditor();
    fireEvent.click(screen.getByRole('button', { name: 'V1-1' }));

    const source = screen.getByRole('button', { name: 'Add or drag Drawer Delay' });
    const editorSurface = rendered.container.querySelector('[data-virtual-library-drag-active]')
      ?? rendered.container.firstElementChild;
    expect(editorSurface).toBeTruthy();

    fireEvent.pointerDown(source, {
      pointerId: 41,
      pointerType: 'touch',
      isPrimary: true,
      button: 0,
      clientX: 400,
      clientY: 760,
    });
    fireEvent.pointerMove(editorSurface as Element, {
      pointerId: 41,
      pointerType: 'touch',
      isPrimary: true,
      clientX: 402,
      clientY: 680,
    });

    expect(editorSurface?.getAttribute('data-virtual-library-drag-active')).toBe('true');

    fireEvent.pointerCancel(editorSurface as Element, {
      pointerId: 41,
      pointerType: 'touch',
      isPrimary: true,
      clientX: 402,
      clientY: 680,
    });
    expect(editorSurface?.hasAttribute('data-virtual-library-drag-active')).toBe(false);
  });

  it('promotes a mostly-sideways upward diagonal move without requiring a vertical lead-in', () => {
    const rendered = renderEditor();
    fireEvent.click(screen.getByRole('button', { name: 'V1-1' }));

    const source = screen.getByRole('button', { name: 'Add or drag Drawer Delay' });
    const editorSurface = rendered.container.querySelector('[data-virtual-library-drag-active]')
      ?? rendered.container.firstElementChild;
    expect(editorSurface).toBeTruthy();

    const pointer = {
      pointerId: 42,
      pointerType: 'touch',
      isPrimary: true,
      button: 0,
      clientX: 400,
      clientY: 760,
    };
    fireEvent.pointerDown(source, pointer);
    fireEvent.pointerMove(editorSurface as Element, {
      ...pointer,
      clientX: 220,
      clientY: 690,
    });

    expect(editorSurface?.getAttribute('data-virtual-library-drag-active')).toBe('true');

    fireEvent.pointerCancel(editorSurface as Element, {
      ...pointer,
      clientX: 220,
      clientY: 690,
    });
  });
});
