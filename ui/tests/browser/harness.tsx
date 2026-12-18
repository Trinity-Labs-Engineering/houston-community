import { CaptureProvider } from '../../src/lib/useCaptureController';
import legacyDiwk from '../fixtures/legacy-diwk.json';
import { installFocusMeterFixture } from './focus-runtime-fixture';
import { VIRTUAL_PEDALS } from '../../src/lib/presetPedalCatalog';
import { useState } from 'react';
import { LoopSlotDrawer, type PedalDrawerTab } from '../../src/components/views/models/preset-editor/LoopSlotDrawer';
import { createRoot } from 'react-dom/client';
import { OnScreenKeyboard } from '@artemis-os/on-screen-keyboard';
import '../../src/index.css';
import { usePresetPointerDrag, type PresetPointerDragItem } from '../../src/components/views/models/preset-editor/usePresetPointerDrag';
import { useBoundedVerticalControl } from '../../src/components/views/models/virtual-stack/useBoundedVerticalControl';
import { SwipeScrollViewport } from '../../src/components/views/models/manager/managerBrowser';
import { AddPedalDialog, CustomisePedalDialog } from '../../src/components/views/models/pedalboard/PedalboardDialogs';
import { PedalboardEditor } from '../../src/components/views/PedalboardEditor';
import { JamMode, type JamTempoControl } from '../../src/components/views/JamMode';
import { TopNavigationBar } from '../../src/components/views/models/navigation/TopNavigationBar';
import { VirtualLoopEditor, buildDefaultAmpInstance } from '../../src/components/views/VirtualLoopEditor';
import { isSpectrumEqPedal } from '../../src/components/views/EqSpectrumEditor';
import { withAmpParameterValue, withAmpStageUpdate } from '../../src/components/views/models/virtual-stack/ampStageConfig';
import { withParameterExpressionAssignment } from '../../src/lib/presetExpressionAssignments';
import type { Pedal } from '../../src/components/views/models/virtual-stack/types';
import { DEFAULT_APP_THEME } from '../../src/lib/appTheme';

const drag: PresetPointerDragItem = {
  kind: 'drawer',
  sourceKey: 'drawer:L1',
  label: 'Loop 1',
  item: { loopId: 'L1', pedal: null },
};

function VerticalControl() {
  const [value, setValue] = useState(0.5);
  const [commits, setCommits] = useState<number[]>([]);
  const [previews, setPreviews] = useState<number[]>([]);
  const control = useBoundedVerticalControl({
    value,
    min: 0,
    max: 1,
    interactionPrefix: 'browser-fader',
    onPreview: (nextValue) => setPreviews((current) => [...current, nextValue]),
    onCommit: (nextValue) => {
      setValue(nextValue);
      setCommits((current) => [...current, nextValue]);
    },
  });

  return (
    <section>
      <div
        data-testid="fader"
        data-rendered-value={control.renderedValue}
        style={{
          position: 'absolute',
          left: 40,
          top: 40,
          width: 100,
          height: 240,
          background: '#246',
          touchAction: 'none',
        }}
        {...control.pointerProps}
      />
      <output data-testid="fader-commits">{JSON.stringify(commits)}</output>
      <output data-testid="fader-previews">{JSON.stringify(previews)}</output>
    </section>
  );
}

function PointerDrag({ onDrop }: { onDrop: () => void }) {
  const pointerDrag = usePresetPointerDrag({
    canDrop: () => true,
    onDrop,
  });
  return (
    <section data-preset-pointer-surface>
      <button
        type="button"
        data-testid="drag-source"
        onPointerDown={(event) => pointerDrag.beginDrag(event, drag)}
        style={{
          position: 'absolute',
          left: 220,
          top: 60,
          width: 120,
          height: 90,
          touchAction: 'none',
        }}
      >
        Loop 1
      </button>
      <div
        data-testid="drop-target"
        data-preset-drop-bus="A"
        data-preset-drop-index="2"
        style={{
          position: 'absolute',
          left: 500,
          top: 60,
          width: 140,
          height: 120,
          background: '#642',
        }}
      />
    </section>
  );
}

function NativeSwipeScroll() {
  return (
    <SwipeScrollViewport
      direction="horizontal"
      nativeTouchScroll
      style={{
        position: 'absolute',
        left: 40,
        top: 320,
        width: 720,
        height: 110,
        overflowX: 'auto',
        overflowY: 'hidden',
        background: '#222',
      }}
    >
      <div
        data-testid="native-swipe-content"
        style={{
          display: 'flex',
          width: 2000,
          height: 110,
          gap: 20,
        }}
      >
        {Array.from({ length: 8 }, (_, index) => (
          <button
            key={index}
            type="button"
            style={{ width: 220, height: 100, flex: '0 0 220px' }}
          >
            Card {index + 1}
          </button>
        ))}
      </div>
    </SwipeScrollViewport>
  );
}

function DrawerCardSwipe({ onDrop }: { onDrop: () => void }) {
  const pointerDrag = usePresetPointerDrag({
    canDrop: () => true,
    onDrop,
  });

  return (
    <section data-preset-pointer-surface>
      <div
        data-testid="drawer-card-drop-target"
        data-preset-drop-bus="A"
        data-preset-drop-index="1"
        style={{
          position: 'absolute',
          left: 640,
          top: 80,
          width: 140,
          height: 80,
          background: '#642',
        }}
      />
      <SwipeScrollViewport
        direction="horizontal"
        nativeTouchScroll={false}
        style={{
          position: 'absolute',
          left: 40,
          top: 240,
          width: 720,
          height: 150,
          overflowX: 'auto',
          overflowY: 'hidden',
          background: '#222',
        }}
      >
        <div
          data-testid="drawer-card-swipe-content"
          style={{
            display: 'flex',
            width: 2200,
            height: 150,
            gap: 20,
            paddingLeft: 560,
          }}
        >
          <button
            type="button"
            data-testid="drawer-card-drag-source"
            onPointerDown={(event) => pointerDrag.beginDrag(
              event,
              drag,
              undefined,
              'drawer-card',
            )}
            style={{ width: 220, height: 140, flex: '0 0 220px', touchAction: 'none' }}
          >
            Drawer pedal
          </button>
          {Array.from({ length: 5 }, (_, index) => (
            <button
              key={index}
              type="button"
              style={{ width: 220, height: 140, flex: '0 0 220px' }}
            >
              Drawer card {index + 2}
            </button>
          ))}
        </div>
      </SwipeScrollViewport>
    </section>
  );
}

function BrowserHarness() {
  const [dropCount, setDropCount] = useState(0);
  const [dragVisible, setDragVisible] = useState(true);
  return (
    <main>
      <VerticalControl />
      <NativeSwipeScroll />
      {dragVisible ? <PointerDrag onDrop={() => setDropCount((count) => count + 1)} /> : null}
      <button
        type="button"
        data-testid="hide-drag"
        onClick={() => setDragVisible(false)}
        style={{ position: 'absolute', left: 680, top: 60 }}
      >
        Hide
      </button>
      <output data-testid="drop-count">{dropCount}</output>
    </main>
  );
}

function DrawerGestureHarness() {
  const [dropCount, setDropCount] = useState(0);
  return (
    <main>
      <DrawerCardSwipe onDrop={() => setDropCount((count) => count + 1)} />
      <output data-testid="drawer-card-drop-count">{dropCount}</output>
    </main>
  );
}

const virtualDrawerPedal: Pedal = {
  id: 'browser-drawer-delay',
  name: 'Browser Drawer Delay',
  type: 'delay',
  color: '#2563eb',
  shape: 'rounded',
  enabled: true,
};

const largeVirtualLibrary: Pedal[] = Array.from({ length: 70 }, (_, index) => ({
  ...virtualDrawerPedal, id: `effect-${index}`, name: `Effect ${index}`,
}));

const continuousVirtualLibrary: Pedal[] = [
  ...Array.from({ length: 9 }, (_, index) => ({ ...virtualDrawerPedal, id: `group-delay-${index}`, name: `Grouped Delay ${index}`, type: 'delay' })),
  ...Array.from({ length: 9 }, (_, index) => ({ ...virtualDrawerPedal, id: `group-mod-${index}`, name: `Grouped Modulation ${index}`, type: 'mod' })),
  { ...virtualDrawerPedal, id: 'group-gate', name: 'Noise Gate', type: 'comp' },
  ...Array.from({ length: 9 }, (_, index) => ({ ...virtualDrawerPedal, id: `group-reverb-${index}`, name: `Grouped Reverb ${index}`, type: 'reverb' })),
];

function PresetDrawerHarness() {
  const [drawerHeight, setDrawerHeight] = useState(1);
  const [tab, setTab] = useState<PedalDrawerTab>('virtual');
  const [drops, setDrops] = useState(0);
  const drag = usePresetPointerDrag({
    canDrop: () => true,
    onDrop: () => setDrops((count) => count + 1),
    onDragStart: () => setDrawerHeight(0),
  });
  return (
    <main data-preset-pointer-surface style={{ width: '100vw', height: '100vh' }}>
      <div data-testid="preset-target" data-preset-drop-virtual-loop="1" style={{ position: 'absolute', left: 250, top: 120, width: 96, height: 92, background: '#345' }} />
      <div data-testid="preset-hardware-target" data-preset-drop-bus="A" data-preset-drop-index="0" style={{ position: 'absolute', left: 500, top: 120, width: 168, height: 220, background: '#345' }} />
      <output data-testid="preset-drawer-drops">{drops}</output>
      <LoopSlotDrawer
        drawerHeight={drawerHeight} isDndActive={Boolean(drag.activeDrag)}
        onDragEnd={() => undefined} onRequestOpen={() => setDrawerHeight(1)} onRequestClose={() => setDrawerHeight(0)}
        loopDrawerItems={Array.from({ length: 5 }, (_, index) => ({ loopId: `L${index + 1}`, pedal: { ...virtualDrawerPedal, name: `Physical ${index + 1}`, isVirtual: false } }))}
        loopLocations={new Map()} selectedLoopId={null} onLoopSelect={() => undefined} onOpenPedalboard={() => undefined}
        virtualLibrary={largeVirtualLibrary} virtualLoop1Stack={[]} virtualLoop2Stack={[]}
        activePointerDrag={drag.activeDrag} onPointerDragStart={drag.beginDrag}
        activeTab={tab} onActiveTabChange={setTab} categoryFilter="all" onCategoryFilterChange={() => undefined}
        isSortedAlphabetically={false} onSortedAlphabeticallyChange={() => undefined}
        sortDirection="asc" onSortDirectionChange={() => undefined}
      />
    </main>
  );
}

function JamTempoHarness() {
  const [control, setControl] = useState<JamTempoControl | null>(null);
  const [update, setUpdate] = useState<unknown>(null);
  const song = {
    token: 0, songId: 'song-one', songName: 'Tempo Song', tempo: 95, tempoSource: 'manual' as const,
    presets: [{ id: 1, name: 'Clean', description: '', color: '#826AED', path: '/clean/preset.json' }],
    deletedSlots: new Set([2, 3, 4, 5]), defaultPresetSlot: 1,
  };
  return <main className="h-screen bg-[#141414] pt-20 text-white">
    <TopNavigationBar currentView="jam" jamTempoControl={control} onViewChange={() => undefined}
      isTunerOpen={false} isMixerOpen={false} onMixerToggle={() => undefined} />
    <JamMode initialSongSession={song} onTempoControlChange={setControl} onSongUpdate={setUpdate}
      songChain={harnessParams.has('setlist') ? { source: 'setlist', activeIndex: 0,
        songs: [{ ...song, id: song.songId, name: song.songName }] } : null} />
    <output data-testid="song-tempo-update" className="hidden">{JSON.stringify(update)}</output>
    <OnScreenKeyboard />
  </main>;
}

function focusChainAmpFixture(): Pedal {
  const amp = withAmpStageUpdate(withAmpStageUpdate(buildDefaultAmpInstance('loop1'), 'head', { enabled: true, modelId: 'marshall-jcm800' }), 'ir', { enabled: true, modelId: '4x12' });
  if (harnessParams.has('bypassed-amp')) {
    const bypassed = withAmpStageUpdate(amp, 'head', { enabled: false });
    return harnessParams.has('bypassed-cab') ? withAmpStageUpdate(bypassed, 'ir', { enabled: false }) : bypassed;
  }
  return { ...amp, metadata: { ...amp.metadata, amp_stage_config: { ...(amp.metadata!.amp_stage_config as Record<string, unknown>), nam: { enabled: true, dualMode: false, fileA: '/preview/variant1.nam' } } } };
}

function VirtualLoopDrawerHarness() {
  const [mixerOpens, setMixerOpens] = useState(0);
  const snapshotNav = harnessParams.has('snapshot-nav');
  const tempoMode = harnessParams.has('tempo');
  const focusKeyboard = harnessParams.has('focus-keyboard');
  const artworkPedal = VIRTUAL_PEDALS.find((pedal) => pedal.id === harnessParams.get('artwork-pedal'));
  const [loop1Stack, setLoop1Stack] = useState<Pedal[]>(harnessParams.has('focus-chain') ? [
    { ...VIRTUAL_PEDALS.find(pedal => pedal.id === 'klon_centaur')!, instanceId: 'focus-klon', enabled: true },
    { ...VIRTUAL_PEDALS.find(pedal => pedal.name === 'Compressor')!, instanceId: 'focus-compressor', enabled: true },
    focusChainAmpFixture(),
    { ...VIRTUAL_PEDALS.find(pedal => pedal.name === 'Digital Delay')!, instanceId: 'focus-delay', enabled: true },
    { ...VIRTUAL_PEDALS.find(isSpectrumEqPedal)!, instanceId: 'focus-eq', enabled: harnessParams.get('return-test') !== '4' },
    ...(harnessParams.get('return-test') === '5' ? [{ ...virtualDrawerPedal, instanceId: 'last-delay', enabled: false }] : []),
  ] : harnessParams.has('legacy-diwk') ? legacyDiwk.Drive.primary.map(pedal => ({ ...buildDefaultAmpInstance('loop1'), ...pedal, instanceId: pedal.instance_id })) as Pedal[] : tempoMode ? [{
    id: 'digital-delay', instanceId: 'delay-1', name: 'Digital Delay', type: 'delay',
    color: '#64748b', shape: 'rounded', enabled: true, parameters: { tempo: 120 },
    parameterDefs: [{ key: 'tempo', label: 'Tempo', gtx_name: 'dide.bpm', min: 24, max: 360, step: 1 }],
  }] : artworkPedal && !harnessParams.has('empty-loop') ? [{ ...artworkPedal, instanceId: 'artwork-pedal', enabled: true }] : []);
  const [loop2Stack, setLoop2Stack] = useState<Pedal[]>([]);
  (window as any).__focusHarness = { ...focusEvents, stack: loop1Stack };
  return (
    <main style={{ height: '100vh', paddingBottom: focusKeyboard ? 'var(--osk-safe-area, 0px)' : undefined, boxSizing: 'border-box' }}>
      <output data-testid="vle-mixer-opens" hidden>{mixerOpens}</output>
      <VirtualLoopEditor
        onChangeNamMode={snapshotNav ? () => {} : undefined}
        simultaneousLoops={snapshotNav}
        snapshotNavigation={snapshotNav ? { previous: 'Clean', next: 'Snapshot 2', disabled: false, move: () => {} } : undefined}
        onOpenSignalMixer={harnessParams.has('mixer-nav') ? () => setMixerOpens(count => count + 1) : undefined}
        onEqSoloChange={harnessParams.has('mixer-nav') ? async () => undefined : undefined}
        ampOnly={harnessParams.has('amp-stack')}
        runtimeEnabled={harnessParams.has('focus-meters') || (!harnessParams.has('amp-stack') && !harnessParams.has('nam-pedal') && !harnessParams.has('focus-chain') && !artworkPedal)}
        previewPedalNamFiles={harnessParams.has('nam-pedal') ? [1, 2].map(index => ({
          id: `pedal-nam-${index}`, kind: 'nam', name: `Drive variant ${index}`,
          path: `/preview/pedals/drive${index}.nam`, relativePath: `pedals/drive${index}.nam`, assetSource: 't3k',
          collectionId: 'drive-pack', collectionName: 'Preview drive pack',
        })) : undefined}
        previewNamFiles={harnessParams.has('amp-stack') || harnessParams.has('focus-chain') ? [1, 2].map(index => ({ id: `nam-${index}`, kind: 'nam', name: `Variant ${index}`, path: `/preview/variant${index}.nam`, assetSource: 't3k', collectionId: 'nam-pack', collectionName: 'Preview NAM amp' })) : undefined}
        previewIrFiles={harnessParams.has('amp-stack') || harnessParams.has('focus-chain') ? [{ id: 'preview-ir', kind: 'ir', name: 'Preview cabinet', path: '/preview/cab.wav', relativePath: 'cab.wav', source: 'file', collectionId: 'preview', collectionName: 'Preview cabinets' }, { id: 'preview-ir-2', kind: 'ir', name: 'Preview cabinet 2', path: '/preview/cab2.wav', relativePath: 'cab2.wav', source: 'file', collectionId: 'preview', collectionName: 'Preview cabinets' }] : undefined}
        virtualLoop1Stack={loop1Stack}
        virtualLoop2Stack={loop2Stack}
        virtualLoop1Enabled
        virtualLoop2Enabled
        onClose={() => undefined}
        onCommitToneStack={async (loop, stack) => { (loop === 'loop1' ? setLoop1Stack : setLoop2Stack)(stack); }}
        onUpdateLoop1Stack={setLoop1Stack}
        onUpdateLoop2Stack={setLoop2Stack}
        onLoop1EnabledChange={() => undefined}
        onLoop2EnabledChange={() => undefined}
        onLoop1ParameterChange={(instanceId, parameter, value) => {
          focusEvents.commits.push({ instanceId, parameter, value });
          setLoop1Stack((stack) => stack.map((pedal) => pedal.instanceId === instanceId ? withAmpParameterValue(pedal, parameter, value) : pedal));
        }}
        onLoop1ParameterPreview={(instanceId, parameter, value, interactionId, sequence) => focusEvents.previews.push({ instanceId, parameter, value, interactionId, sequence })}
        onLoop1ExpressionAssignmentChange={(instanceId, ...change) => setLoop1Stack((stack) => stack.map((pedal) => pedal.instanceId === instanceId
          ? { ...pedal, metadata: withParameterExpressionAssignment(pedal.metadata, ...change) } : pedal))}
        onLoop2ParameterChange={() => undefined}
        onLoop1NamFileChange={async () => null}
        onLoop2NamFileChange={async () => null}
        onLoop1AmpStageChange={async () => null}
        onLoop2AmpStageChange={async () => null}
        onLoop1AmpStageStatusRefresh={async () => null}
        onLoop2AmpStageStatusRefresh={async () => null}
        onLoop1TogglePedalEnabled={(instanceId, enabled) => setLoop1Stack(stack => stack.map(pedal =>
          pedal.instanceId === instanceId ? { ...pedal, enabled } : pedal))}
        onLoop2TogglePedalEnabled={() => undefined}
        virtualLibrary={harnessParams.has('capture-library') ? VIRTUAL_PEDALS.filter(pedal => pedal.name === 'NAM' || pedal.id === 'mod-ltvir' || pedal.id === 'mod-ltvir-dual') : harnessParams.has('nam-pedal') ? VIRTUAL_PEDALS.filter(pedal => pedal.name === 'NAM') : harnessParams.has('continuous-library') ? continuousVirtualLibrary : harnessParams.has('large-library') ? largeVirtualLibrary : harnessParams.has('svg-library') ? VIRTUAL_PEDALS.filter((pedal) => pedal.name === 'Digital Delay') : harnessParams.has('category-library') ? [virtualDrawerPedal, { ...virtualDrawerPedal, id: 'browser-chorus', name: 'Browser Chorus', type: 'modulation' }] : [artworkPedal ?? virtualDrawerPedal]}
        theme={DEFAULT_APP_THEME}
        renderNavigation={snapshotNav ? ({ virtualLoadIndicator }) => <nav className="flex h-16">{virtualLoadIndicator}<input aria-label="Snapshot name" /></nav> : harnessParams.has('mixer-nav') ? undefined : () => null}
      />
      <output
        data-testid="virtual-loop-drawer-stack-count"
        style={{ position: 'fixed', left: 0, top: 0, zIndex: 500 }}
      >
        {loop1Stack.length}
      </output>
      {tempoMode || focusKeyboard || harnessParams.has('pedal-search') ? <OnScreenKeyboard squareOverlay={harnessParams.has('pedal-search')} /> : null}
    </main>
  );
}

function PedalDialogHarness({ mode }: { mode: 'add' | 'edit' }) {
  const [open, setOpen] = useState(true);
  const categoryOptions = ['overdrive', 'distortion', 'delay', 'reverb', 'modulation'];
  return (
    <main>
      {mode === 'edit' ? (
        <CustomisePedalDialog
          pedal={{ name: 'Edit Pedal', color: '#2563eb', shape: 'rounded', type: 'delay' }}
          open={open}
          onClose={() => setOpen(false)}
          onSave={() => undefined}
          customCategories={[]}
          onAddCategory={() => undefined}
          shapeOptions={[]}
          categoryOptions={categoryOptions}
        />
      ) : (
        <AddPedalDialog
          open={open}
          onClose={() => setOpen(false)}
          onAdd={() => undefined}
          customCategories={[]}
          onAddCategory={() => undefined}
          shapeOptions={[]}
          categoryOptions={categoryOptions}
        />
      )}
      <OnScreenKeyboard />
    </main>
  );
}

function PedalboardLibraryHarness() {
  return (
    <div style={{ width: '100vw', height: '100vh' }}>
      <PedalboardEditor />
      <OnScreenKeyboard />
    </div>
  );
}

const harnessParams = new URLSearchParams(window.location.search);
const expressionListeners = new Set<(event: { pedal: 1 | 2; value: number }) => void>();
const focusEvents = {
  sendExpression(pedal: 1 | 2, value: number) {
    expressionListeners.forEach(listener => listener({ pedal, value }));
  },
  commits: [] as any[], previews: [] as any[], apiCalls: [] as any[] };
const showDrawerGesture = harnessParams.has('drawer-gesture');
const showVirtualLoopDrawer = harnessParams.has('virtual-loop-drawer');
const showPresetDrawer = harnessParams.has('preset-drawer');
if (showVirtualLoopDrawer || showPresetDrawer) {
  installFocusMeterFixture();
  window.WebSocket = class { constructor() { throw new Error('Editor harness does not connect to hardware'); } } as unknown as typeof WebSocket;
  window.__houstonApiState ??= { apiPromise: Promise.resolve(new Proxy({}, {
    get: (_target, key) => typeof key !== 'string' || key === 'then' ? undefined
      : key === 'subscribeExpressionEvents' ? (listener: (event: { pedal: 1 | 2; value: number }) => void) => {
          expressionListeners.add(listener);
          return () => expressionListeners.delete(listener);
        }
      : key.startsWith('subscribe') ? () => () => {}
      : async (...args: unknown[]) => { focusEvents.apiCalls.push({ method: key, args }); return { ok: true }; },
  }) as any) };
}
const showPedalDialog = harnessParams.has('pedal-dialog');
const showPedalboardLibrary = harnessParams.has('pedalboard-library');
const showPedalboardFirstRun = harnessParams.has('pedalboard-first-run');

if (showPedalboardLibrary || showPedalboardFirstRun) {
  window.WebSocket = class HarnessWebSocket {
    constructor() {
      throw new Error('Pedalboard library harness uses seeded local state');
    }
  } as unknown as typeof WebSocket;
  if (showPedalboardFirstRun) {
    window.__houstonApiState = { apiPromise: Promise.resolve({
      loadBoardLibrary: async () => ({ ok: true, boards: JSON.parse(localStorage.getItem('harness-boards') || '[]') }),
      loadMyPedalboardState: async () => ({ ok: true, exists: false }),
      saveBoardLibrary: async (boards: unknown[]) => {
        localStorage.setItem('harness-boards', JSON.stringify(boards));
        return { ok: true };
      },
      saveMyPedalboardState: async () => ({ ok: true }),
      runSystemAction: async (action: string, mode?: string, page?: string) => {
        localStorage.setItem('harness-system-action', JSON.stringify({ action, mode, page }));
        return { ok: false, error: 'Simulated handoff failure' };
      },
    } as any) };
  }
  const pedalboardState = showPedalboardFirstRun ? {
    library: [],
    setupComplete: false,
    slots: [null, null, null, null, null],
    fixedSlots: [null, null],
  } : {
    library: [
      { id: 'tube-screamer', name: 'Tube Screamer', type: 'overdrive', color: '#ef3340', active: false, shape: 'rounded', knobs: [] },
      { id: 'space-echo', name: 'Space Echo', type: 'delay', color: '#2563eb', active: false, shape: 'rounded', knobs: [] },
    ],
    slots: [
      { id: 'tube-screamer', name: 'Tube Screamer', type: 'overdrive', color: '#ef3340', active: false, shape: 'rounded', knobs: [] },
      null,
      null,
      null,
      null,
    ],
    fixedSlots: [null, null],
  };
  window.localStorage.setItem('figma-to-qml.pedalboard-storage-version', '2026-08-04-shared-real-pedal-library-v3');
  window.localStorage.setItem('figma-to-qml.my-pedalboard-state', JSON.stringify(pedalboardState));
  window.localStorage.setItem('houston:0.9:pedalboard-state', JSON.stringify(pedalboardState));
}

createRoot(document.getElementById('root')!).render(
  harnessParams.has('jam-tempo') ? <JamTempoHarness /> : showPresetDrawer
      ? <PresetDrawerHarness />
    : showDrawerGesture
      ? <DrawerGestureHarness />
      : showVirtualLoopDrawer
        ? (harnessParams.has('my-captures') ? <CaptureProvider><VirtualLoopDrawerHarness /></CaptureProvider> : <VirtualLoopDrawerHarness />)
        : showPedalDialog
          ? <PedalDialogHarness mode={harnessParams.get('pedal-dialog') === 'edit' ? 'edit' : 'add'} />
          : showPedalboardLibrary || showPedalboardFirstRun
            ? <PedalboardLibraryHarness />
            : <BrowserHarness />,
);
