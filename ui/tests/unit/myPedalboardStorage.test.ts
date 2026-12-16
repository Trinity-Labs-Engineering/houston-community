import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  addMyPedalboardTab,
  loadActiveMyPedalboardNumber,
  loadMyPedalboardNames,
  loadMyPedalboardNumbers,
  loadMyPedalboardState,
  loadMyPedalboardStateFromApi,
  removeMyPedalboardTab,
  renameMyPedalboardTab,
  saveMyPedalboardState,
  setActiveMyPedalboardNumber,
  type StoredMyPedalboardState,
} from '../../src/lib/myPedalboardStorage';

const api = vi.hoisted(() => ({
  loadBoardLibrary: vi.fn(async () => ({ ok: true, boards: [] })),
  loadMyPedalboardState: vi.fn(async () => ({ ok: true, exists: true, pedalboardState: {} })),
  saveBoardLibrary: vi.fn(async () => ({ ok: true })),
  saveMyPedalboardState: vi.fn(async () => ({ ok: true })),
}));

vi.mock('../../src/lib/houstonApi', () => ({
  connectHoustonApi: async () => api,
}));

const tubeScreamer = {
  id: 'tube-screamer',
  name: 'Tube Screamer',
  type: 'overdrive',
  color: '#EF3340',
  active: false,
  shape: 'rounded' as const,
  knobs: [],
};

const legacyState: StoredMyPedalboardState = {
  library: [tubeScreamer],
  slots: [tubeScreamer, null, null, null, null],
  fixedSlots: [null, null],
};

describe('My Pedalboard numbered tabs', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.localStorage.setItem(
      'figma-to-qml.pedalboard-storage-version',
      '2026-08-04-shared-real-pedal-library-v3',
    );
    window.localStorage.setItem('figma-to-qml.my-pedalboard-state', JSON.stringify(legacyState));
    api.saveBoardLibrary.mockClear();
    api.saveMyPedalboardState.mockClear();
    api.loadBoardLibrary.mockReset();
    api.loadBoardLibrary.mockResolvedValue({ ok: true, boards: [] });
    api.loadMyPedalboardState.mockReset();
    api.loadMyPedalboardState.mockResolvedValue({ ok: true, exists: true, pedalboardState: legacyState });
  });

  it('starts with the existing board as tab 1 and adds an empty tab with the shared library', async () => {
    const board1 = loadMyPedalboardState(1)!;

    expect(board1.activeBoardName).toBe('My Pedalboard 1');
    expect(board1.slots[0]?.id).toBe('tube-screamer');
    expect(board1.setupComplete).toBe(true);
    expect(loadMyPedalboardNumbers()).toEqual([1]);

    expect(addMyPedalboardTab()).toBe(2);
    const board2 = loadMyPedalboardState(2)!;
    expect(board2.activeBoardName).toBe('My Pedalboard 2');
    expect(board2.library.map((pedal) => pedal.id)).toEqual(['tube-screamer']);
    expect(board2.slots).toEqual([null, null, null, null, null]);
    expect(board2.setupComplete).toBe(true);
    await vi.waitFor(() => expect(api.saveBoardLibrary).toHaveBeenCalled());
  });

  it('does not rebroadcast an unchanged tab list while the editor reads its board', () => {
    loadMyPedalboardState(1);
    const tabsChanged = vi.fn();
    window.addEventListener('houston:my-pedalboard-tabs-changed', tabsChanged);

    loadMyPedalboardState(1);
    loadMyPedalboardState(1);

    expect(tabsChanged).not.toHaveBeenCalled();
    window.removeEventListener('houston:my-pedalboard-tabs-changed', tabsChanged);
  });

  it('ignores stale browser state when the device reports a factory-fresh board', async () => {
    expect(loadMyPedalboardState(1)?.setupComplete).toBe(true);
    api.loadBoardLibrary.mockResolvedValueOnce({
      ok: true,
      exists: false,
      boards: [{ id: 'my-pedalboard-1', number: 1, state: legacyState }],
    });
    api.loadMyPedalboardState.mockResolvedValueOnce({
      ok: true,
      exists: false,
      pedalboardState: legacyState,
    });

    const board = await loadMyPedalboardStateFromApi(1);

    expect(board?.setupComplete).toBe(false);
    expect(board?.slots).toEqual([null, null, null, null, null]);
    expect(loadMyPedalboardState(1)?.setupComplete).toBe(false);
  });

  it('renames a tab while preserving its board contents and identity', async () => {
    loadMyPedalboardState(1);

    expect(renameMyPedalboardTab(1, 'Ambient Board')).toBe(true);
    expect(loadMyPedalboardNames()).toEqual({ 1: 'Ambient Board' });
    expect(loadMyPedalboardState(1)?.activeBoardName).toBe('Ambient Board');
    expect(loadMyPedalboardState(1)?.slots[0]?.id).toBe('tube-screamer');
    await vi.waitFor(() => expect(api.saveBoardLibrary).toHaveBeenCalled());
  });

  it('collapses unused placeholders retained by the previous three-tab version', () => {
    const emptyState: StoredMyPedalboardState = {
      library: [tubeScreamer],
      slots: [null, null, null, null, null],
      fixedSlots: [null, null],
    };
    window.localStorage.setItem('figma-to-qml.my-pedalboard-tabs-v2', JSON.stringify([
      { id: 'my-pedalboard-1', number: 1, state: legacyState },
      { id: 'my-pedalboard-2', number: 2, state: emptyState },
      { id: 'my-pedalboard-3', number: 3, state: emptyState },
    ]));

    expect(loadMyPedalboardNumbers()).toEqual([1]);
    expect(loadMyPedalboardState(1)?.slots[0]?.id).toBe('tube-screamer');
  });

  it('removes a board without renumbering survivors and never removes the final board', async () => {
    loadMyPedalboardState(1);
    expect(addMyPedalboardTab()).toBe(2);
    expect(addMyPedalboardTab()).toBe(3);
    await vi.waitFor(() => expect(api.saveBoardLibrary).toHaveBeenCalledTimes(2));
    api.saveBoardLibrary.mockClear();
    api.saveMyPedalboardState.mockClear();

    expect(removeMyPedalboardTab(2)).toBe(3);
    expect(loadMyPedalboardNumbers()).toEqual([1, 3]);
    expect(loadActiveMyPedalboardNumber()).toBe(3);
    expect(loadMyPedalboardState(2)).toBeNull();
    expect(loadMyPedalboardState(3)?.activeBoardName).toBe('My Pedalboard 3');
    await vi.waitFor(() => expect(api.saveBoardLibrary).toHaveBeenCalledOnce());
    expect(api.saveBoardLibrary.mock.calls[0][0]).toEqual([
      expect.objectContaining({ id: 'my-pedalboard-1' }),
      expect.objectContaining({ id: 'my-pedalboard-3' }),
    ]);

    expect(removeMyPedalboardTab(3)).toBe(1);
    expect(loadMyPedalboardNumbers()).toEqual([1]);
    expect(removeMyPedalboardTab(1)).toBeNull();
    expect(loadMyPedalboardNumbers()).toEqual([1]);

    expect(addMyPedalboardTab()).toBe(2);
    expect(loadMyPedalboardNumbers()).toEqual([1, 2]);
  });

  it('keeps placements independent and persists only the tabs that have been added', async () => {
    loadMyPedalboardState(1);
    addMyPedalboardTab();
    await vi.waitFor(() => expect(api.saveBoardLibrary).toHaveBeenCalled());
    api.saveBoardLibrary.mockClear();
    api.saveMyPedalboardState.mockClear();
    const board2State: StoredMyPedalboardState = {
      library: [tubeScreamer],
      slots: [null, tubeScreamer, null, null, null],
      fixedSlots: [null, null],
    };

    saveMyPedalboardState(board2State, { progressIntent: 'background' }, 2);
    await vi.waitFor(() => expect(api.saveBoardLibrary).toHaveBeenCalledOnce());

    expect(loadMyPedalboardState(1)?.slots[0]?.id).toBe('tube-screamer');
    expect(loadMyPedalboardState(2)?.slots[1]?.id).toBe('tube-screamer');
    expect(api.saveBoardLibrary.mock.calls[0][0]).toEqual([
      expect.objectContaining({ id: 'my-pedalboard-1', name: 'My Pedalboard 1' }),
      expect.objectContaining({ id: 'my-pedalboard-2', name: 'My Pedalboard 2' }),
    ]);
    expect(api.saveMyPedalboardState).toHaveBeenCalledWith(
      expect.objectContaining({
        activeBoardId: 'my-pedalboard-2',
        activeBoardName: 'My Pedalboard 2',
      }),
      { progressIntent: 'background' },
    );
  });

  it('stops adding at five tabs and remembers the selected board', async () => {
    loadMyPedalboardState(1);
    expect(addMyPedalboardTab()).toBe(2);
    expect(addMyPedalboardTab()).toBe(3);
    expect(addMyPedalboardTab()).toBe(4);
    expect(addMyPedalboardTab()).toBe(5);
    expect(addMyPedalboardTab()).toBeNull();
    expect(loadMyPedalboardNumbers()).toEqual([1, 2, 3, 4, 5]);

    setActiveMyPedalboardNumber(5);

    expect(loadActiveMyPedalboardNumber()).toBe(5);
    expect(loadMyPedalboardState()?.activeBoardName).toBe('My Pedalboard 5');
    await vi.waitFor(() => expect(api.saveBoardLibrary).toHaveBeenCalled());
  });
  it('preserves MIDI associations per board while sharing pedal definitions', async () => {
    const board = loadMyPedalboardState(1)!;
    const device = { id: 'helix', name: 'Helix LT', channel: 1, port: 'din' as const, libraryId: 'guide-helix', pedalId: 'tube-screamer' };
    saveMyPedalboardState({ ...board, midiDevices: [device], library: board.library.map((pedal) => ({ ...pedal, midiCapable: true, midiLibraryId: 'guide-helix' })) }, {}, 1);
    expect(addMyPedalboardTab()).toBe(2);
    expect(loadMyPedalboardState(2)?.midiDevices).toEqual([]);
    expect(loadMyPedalboardState(1)?.midiDevices).toEqual([device]);
    expect(loadMyPedalboardState(2)?.library[0].midiCapable).toBe(true);
    setActiveMyPedalboardNumber(1);
    expect(loadMyPedalboardState()?.midiDevices?.[0].name).toBe('Helix LT');
    await vi.waitFor(() => expect(api.saveBoardLibrary).toHaveBeenCalled());
  });

});
