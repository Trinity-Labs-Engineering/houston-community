import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';

import {
  LoopSlotDrawer,
  type PedalDrawerSortDirection,
  type PedalDrawerTab,
} from '../../src/components/views/models/preset-editor/LoopSlotDrawer';
import type { BeginPresetPointerDrag } from '../../src/components/views/models/preset-editor/usePresetPointerDrag';
import type { Pedal } from '../../src/components/views/models/virtual-stack/types';

const apiHarness = vi.hoisted(() => ({
  getAmpAssetCatalog: vi.fn(),
}));

vi.mock('../../src/lib/houstonApi', () => ({
  connectHoustonApi: async () => apiHarness,
}));

const physicalDrive: Pedal = {
  id: 'tube-screamer',
  name: 'Tube Screamer',
  type: 'overdrive',
  color: '#16A34A',
  shape: 'rounded',
  active: true,
};

const physicalDelay: Pedal = {
  id: 'space-echo',
  name: 'Space Echo',
  type: 'delay',
  color: '#2563EB',
  shape: 'rounded',
  active: true,
};

const virtualDelay: Pedal = {
  id: 'virtual-delay',
  name: 'Digital Delay',
  type: 'delay',
  color: '#7C3AED',
  shape: 'rounded',
  isVirtual: true,
};

const namTemplate: Pedal = {
  id: 'neural-nam',
  name: 'NAM',
  type: 'neural',
  color: '#334155',
  shape: 'rounded',
  parameterDefs: [{ key: 'input', label: 'Input', gtx_name: 'nam.input', min: -40, max: 20 }],
};

function DrawerHarness({
  onPointerDragStart,
  initialTab = 'physical',
  virtualLibrary = [virtualDelay],
  placementKind,
  initialCategory = 'all',
}: {
  onPointerDragStart: BeginPresetPointerDrag;
  initialTab?: PedalDrawerTab;
  virtualLibrary?: Pedal[];
  placementKind?: 'physical' | 'virtual';
  initialCategory?: string;
}) {
  const [activeTab, setActiveTab] = useState<PedalDrawerTab>(initialTab);
  const [category, setCategory] = useState(initialCategory);
  const [sorted, setSorted] = useState(false);
  const [sortDirection, setSortDirection] = useState<PedalDrawerSortDirection>('asc');

  return (
    <LoopSlotDrawer
      drawerHeight={1}
      placementKind={placementKind}
      isDndActive={false}
      onDragEnd={vi.fn()}
      onRequestOpen={vi.fn()}
      onRequestClose={vi.fn()}
      loopDrawerItems={[
        { loopId: 'L1', pedal: physicalDrive },
        { loopId: 'L2', pedal: physicalDelay },
      ]}
      loopLocations={new Map([['L1', 'A1']])}
      selectedLoopId={null}
      onLoopSelect={vi.fn()}
      onOpenPedalboard={vi.fn()}
      virtualLibrary={virtualLibrary}
      virtualLoop1Stack={[]}
      virtualLoop2Stack={[]}
      activePointerDrag={null}
      onPointerDragStart={onPointerDragStart}
      activeTab={activeTab}
      onActiveTabChange={(tab) => {
        setActiveTab(tab);
        setCategory('all');
      }}
      categoryFilter={category}
      onCategoryFilterChange={setCategory}
      isSortedAlphabetically={sorted}
      onSortedAlphabeticallyChange={setSorted}
      sortDirection={sortDirection}
      onSortDirectionChange={setSortDirection}
      footswitchSelectedId={activeTab === 'virtual' ? 'preset-drawer-virtual-virtual-delay' : 'preset-drawer-L1'}
    />
  );
}

describe('preset pedal library drawer', () => {
  it('offers only virtual loop placement for insertion targets despite an existing effect filter', () => {
    const onPointerDragStart = vi.fn<BeginPresetPointerDrag>();
    render(<DrawerHarness onPointerDragStart={onPointerDragStart} initialTab="virtual" initialCategory="delay" placementKind="virtual" />);
    expect(screen.getByRole('heading', { name: 'Add Virtual Loop' })).toBeTruthy();
    expect(screen.queryByLabelText('Preset pedal library categories')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Drag Digital Delay into a virtual loop folder or slot' })).toBeNull();
    for (const loop of [1, 2]) {
      expect((screen.getByRole('button', { name: `Move Virtual Loop ${loop}` }) as HTMLButtonElement).disabled).toBe(false);
    }
    for (const name of [/Move L1 Tube Screamer/, /Move L2 Space Echo/]) {
      const pedal = screen.getByRole('button', { name });
      expect((pedal as HTMLButtonElement).disabled).toBe(true);
      fireEvent.pointerDown(pedal, { pointerId: 1, pointerType: 'touch', isPrimary: true, button: 0 });
    }
    expect(onPointerDragStart).not.toHaveBeenCalled();
  });

  it('matches My Pedalboard library styling, filtering, scrolling, and drag affordances', () => {
    const onPointerDragStart = vi.fn<BeginPresetPointerDrag>();
    const { container } = render(<DrawerHarness onPointerDragStart={onPointerDragStart} />);

    const drawer = container.querySelector('[data-preset-pedal-library-drawer="true"]') as HTMLElement;
    expect(drawer.style.height).toBe('56vh');
    expect(drawer.style.backgroundColor).toBe('rgb(19, 19, 19)');
    expect(drawer.className).not.toContain('backdrop-blur');
    expect(screen.getByRole('heading', { name: 'Library' })).toBeTruthy();

    const categories = screen.getByLabelText('Preset pedal library categories');
    expect(categories.querySelector('[data-preset-library-category-chevron="left"]')).toBeTruthy();
    expect(categories.querySelector('[data-preset-library-category-chevron="right"]')).toBeTruthy();
    const pedalLane = screen.getByLabelText('Scrollable preset pedal library');
    expect(pedalLane.querySelector('[data-preset-library-scroll-chevron="left"]')).toBeNull();
    expect(pedalLane.querySelector('[data-preset-library-scroll-chevron="right"]')).toBeNull();
    expect(screen.getByLabelText('Physical pedal capability legend')).toBeTruthy();
    expect(screen.queryByLabelText('L1: Virtual Capable')).toBeNull();
    expect(screen.getByLabelText('L1: Parallel Capable')).toBeTruthy();
    expect(screen.getByLabelText('L1: Reorderable')).toBeTruthy();
    expect(screen.queryByLabelText('L2: Virtual Capable')).toBeNull();

    for (const loop of [1, 2]) {
      fireEvent.pointerDown(screen.getByRole('button', { name: `Move Virtual Loop ${loop}` }), {
        pointerId: loop, pointerType: 'touch', isPrimary: true, button: 0,
      });
      expect(onPointerDragStart).toHaveBeenLastCalledWith(
        expect.anything(),
        expect.objectContaining({ kind: 'virtual-loop', loop }),
        undefined,
        'threshold',
      );
    }

    fireEvent.click(screen.getByRole('button', { name: 'Delay' }));
    expect(screen.queryByRole('button', { name: /Move L1 Tube Screamer/i })).toBeNull();
    const physicalDragButton = screen.getByRole('button', { name: /Move L2 Space Echo/i });
    fireEvent.pointerDown(physicalDragButton, {
      pointerId: 1,
      pointerType: 'touch',
      isPrimary: true,
      button: 0,
    });
    expect(onPointerDragStart).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ kind: 'drawer', sourceKey: 'drawer:L2' }),
      expect.any(Function),
      'drawer-card',
    );

    fireEvent.click(screen.getByRole('button', { name: 'virtual' }));
    expect(screen.queryByLabelText('Physical pedal capability legend')).toBeNull();
    expect(pedalLane.querySelector('[data-preset-library-scroll-chevron="left"]')).toBeTruthy();
    expect(pedalLane.querySelector('[data-preset-library-scroll-chevron="right"]')).toBeTruthy();
    const virtualDragButton = screen.getByRole('button', { name: 'Drag Digital Delay into a virtual loop folder or slot' });
    expect(virtualDragButton).toBeTruthy();
    expect(container.querySelector('[data-footswitch-nav-id="preset-drawer-virtual-virtual-delay"]')?.getAttribute('data-footswitch-selected')).toBe('true');
    fireEvent.pointerDown(virtualDragButton, {
      pointerId: 2,
      pointerType: 'touch',
      isPrimary: true,
      button: 0,
    });
    expect(onPointerDragStart).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({ kind: 'virtual-library', sourceKey: 'virtual-library:virtual-delay' }),
      undefined,
      'drawer-card',
    );
  });

  it('opens NAM download folders before exposing draggable capture cards', async () => {
    apiHarness.getAmpAssetCatalog.mockResolvedValue({
      ok: true,
      pedalNamFiles: [{
        id: 'centaur',
        kind: 'nam',
        name: 'Centaur',
        path: '/models/Centaur.nam',
        loadable: true,
        collectionId: 'archive:drive-pack',
        collectionName: 'Drive Pack',
        sourceArchive: 'drive-pack.zip',
        assetSource: 't3k',
        importOrigin: 'plugin',
      }],
    });
    const onPointerDragStart = vi.fn<BeginPresetPointerDrag>();
    render(
      <DrawerHarness
        onPointerDragStart={onPointerDragStart}
        initialTab="virtual"
        virtualLibrary={[namTemplate]}
      />,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Open Drive Pack folder' }));
    expect(screen.getByRole('button', { name: 'Back to NAM folders' })).toBeTruthy();
    const capture = await screen.findByRole('button', { name: 'Drag Centaur into a virtual loop folder or slot' });
    expect(capture.parentElement?.querySelector('[data-nam-model-name="true"]')?.textContent).toBe('Centaur');
    expect(capture.parentElement?.querySelector('[data-virtual-pedal-artwork="tone3000"]')).toBeTruthy();
    fireEvent.pointerDown(capture, { pointerId: 3, pointerType: 'touch', isPrimary: true, button: 0 });
    expect(onPointerDragStart).toHaveBeenLastCalledWith(
      expect.anything(),
      expect.objectContaining({
        kind: 'virtual-library',
        pedal: expect.objectContaining({
          id: expect.stringContaining('centaur'),
          metadata: expect.objectContaining({ nam_path: '/models/Centaur.nam', nam_source: 't3k', nam_import_origin: 'plugin' }),
        }),
      }),
      undefined,
      'drawer-card',
    );
  });
});
