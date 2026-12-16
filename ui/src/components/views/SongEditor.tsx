import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Copy, Edit2, Plus, Search, Settings, X } from 'lucide-react';
import { type HoustonApi } from '../../lib/houstonApi';
import { LibrarySelectionDialog } from './models/library/LibrarySelectionDialog';
import { LibrarySortChips } from './models/library/LibrarySortChips';
import { PresetLibraryCard } from './models/library/PresetLibraryCard';
import {
  PRESET_LIBRARY_SORT_OPTIONS,
  comparePresetLibraryEntries,
  defaultPresetLibrarySortDirection,
  presetLibrarySortDirectionLabel,
  type PresetLibrarySortBy,
  type PresetLibrarySortDirection,
} from './models/library/presetLibrarySort';
import { collectUniqueTags, relativeDirectoryForPath, slugifyName } from './models/manager/managerBrowser';
import { PresetSlotBoard } from './models/presets/PresetSlotBoard';
import { useKeyboardDialogScroll } from '../../lib/useKeyboardDialogScroll';
import { presetSurfaceStyle } from '../../lib/colorPalettes';
import { FLAME_THEME_COLOR } from '../../lib/themeColorChoices';
import {
  compareSongLibraryEntries,
  defaultPresetSlotForSong,
  defaultSongLibrarySortDirection,
  moveSongPresetSlot,
  remapSongPresetSlotAfterMove,
  SONG_LIBRARY_SORT_OPTIONS,
  songLibrarySortDirectionLabel,
  type Song,
  type SongLibrarySortBy,
  type SongLibrarySortDirection,
  type SongPreset,
} from './models/song-editor/songModels';

interface SongEditorProps {
  song: Song;
  songLibrary: Song[];
  availablePresets: SongPreset[];
  onCreatePreset?: (presetPath?: string) => void;
  onUpdateSong: (updater: (song: Song) => Song) => void;
  getApiClient: () => Promise<HoustonApi | null>;
  persistSongLibraryNow?: (nextSong?: Song) => Promise<void>;
}

function buildSongRelativePath(song: Song, nextName: string): string | undefined {
  const trimmedName = nextName.trim();
  if (!trimmedName) {
    return song.relativePath;
  }

  const currentDirectory = song.relativePath
    ? relativeDirectoryForPath(song.relativePath)
    : '';

  return `${currentDirectory ? `${currentDirectory}/` : ''}${slugifyName(trimmedName)}.json`;
}

export function SongEditor({
  song,
  songLibrary,
  availablePresets,
  onCreatePreset,
  onUpdateSong,
  getApiClient,
  persistSongLibraryNow,
}: SongEditorProps) {
  const [activePresetIndex, setActivePresetIndex] = useState<number | null>(null);
  const [isAddingPreset, setIsAddingPreset] = useState(false);
  const [slotToFill, setSlotToFill] = useState<number | null>(null);
  const [showSongCopyPicker, setShowSongCopyPicker] = useState(false);
  const [songCopyQuery, setSongCopyQuery] = useState('');
  const [songCopySortBy, setSongCopySortBy] = useState<SongLibrarySortBy>('createdAt');
  const [songCopySortDirection, setSongCopySortDirection] = useState<SongLibrarySortDirection>(
    defaultSongLibrarySortDirection('createdAt'),
  );
  const [showSongSettings, setShowSongSettings] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [presetPickerQuery, setPresetPickerQuery] = useState('');
  const [presetPickerSortBy, setPresetPickerSortBy] = useState<PresetLibrarySortBy>('createdAt');
  const [presetPickerSortDirection, setPresetPickerSortDirection] = useState<PresetLibrarySortDirection>(
    defaultPresetLibrarySortDirection('createdAt'),
  );
  const songSettingsNameInputRef = useRef<HTMLInputElement | null>(null);
  const dialogRef = useKeyboardDialogScroll(showSongSettings);

  useEffect(() => {
    if (song.deletedSlots.size >= 5) {
      setActivePresetIndex(null);
      return;
    }

    const preferredIndex =
      defaultPresetSlotForSong(song.deletedSlots, song.defaultPresetSlot) - 1;

    setActivePresetIndex((prev) => {
      if (prev !== null && prev >= 0 && prev < 5 && !song.deletedSlots.has(prev + 1)) {
        return prev;
      }

      return preferredIndex;
    });
  }, [song]);

  useEffect(() => {
    if (!showSongSettings) {
      return;
    }
    const timerId = window.setTimeout(() => {
      songSettingsNameInputRef.current?.focus();
    }, 60);
    return () => window.clearTimeout(timerId);
  }, [showSongSettings]);

  useEffect(() => {
    setIsAddingPreset(false);
    setSlotToFill(null);
    setShowSongCopyPicker(false);
    setSongCopyQuery('');
    setSongCopySortBy('createdAt');
    setSongCopySortDirection(defaultSongLibrarySortDirection('createdAt'));
    setShowSongSettings(false);
    setShowEditModal(false);
    setPresetPickerQuery('');
  }, [song.id]);

  const defaultSlotId = defaultPresetSlotForSong(song.deletedSlots, song.defaultPresetSlot);
  const availableSongTags = useMemo(
    () => collectUniqueTags(songLibrary.map((entry) => entry.tag)),
    [songLibrary],
  );
  const activePreset =
    activePresetIndex !== null && !song.deletedSlots.has(activePresetIndex + 1)
      ? song.presets[activePresetIndex]
      : null;

  const filteredAvailablePresets = useMemo(
    () =>
      availablePresets
        .filter((preset) =>
          `${preset.name} ${preset.tag ?? ''} ${preset.description}`
            .toLowerCase()
            .includes(presetPickerQuery.trim().toLowerCase()),
        )
        .sort((left, right) => comparePresetLibraryEntries(
          left,
          right,
          presetPickerSortBy,
          presetPickerSortDirection,
        )),
    [
      availablePresets,
      presetPickerQuery,
      presetPickerSortBy,
      presetPickerSortDirection,
    ],
  );
  const availablePresetTags = useMemo(
    () => collectUniqueTags(availablePresets.map((preset) => preset.tag ?? preset.description)),
    [availablePresets],
  );

  const songSlotItems = useMemo(
    () =>
      song.presets.map((preset) => ({
        id: preset.id,
        name: preset.name,
        description: preset.description,
        color: preset.color,
      })),
    [song.presets],
  );

  const filteredSongs = useMemo(
    () =>
      songLibrary
        .filter((candidate) => candidate.id !== song.id)
        .filter((candidate) => {
          const query = songCopyQuery.toLowerCase();
          return (
            candidate.name.toLowerCase().includes(query)
            || (candidate.artist ?? '').toLowerCase().includes(query)
            || (candidate.tag ?? '').toLowerCase().includes(query)
          );
        })
        .sort((left, right) => compareSongLibraryEntries(left, right, songCopySortBy, songCopySortDirection)),
    [song.id, songCopyQuery, songCopySortBy, songCopySortDirection, songLibrary],
  );
  const handleActivateSongPreset = useCallback((presetIndex: number) => {
    setActivePresetIndex(presetIndex);
    onUpdateSong((current) => ({
      ...current,
      defaultPresetSlot: presetIndex + 1,
    }));
  }, [onUpdateSong]);

  const handleDeleteSlot = useCallback((slotId: number) => {
    onUpdateSong((current) => {
      const nextDeletedSlots = new Set(current.deletedSlots);
      nextDeletedSlots.add(slotId);

      return {
        ...current,
        deletedSlots: nextDeletedSlots,
        defaultPresetSlot: defaultPresetSlotForSong(nextDeletedSlots, current.defaultPresetSlot),
        presetCount: 5 - nextDeletedSlots.size,
      };
    });
  }, [onUpdateSong]);

  const handleAddPresetClick = useCallback((slotId: number) => {
    setSlotToFill(slotId);
    setPresetPickerQuery('');
    setIsAddingPreset(true);
  }, []);

  const handleMovePresetSlot = useCallback((sourceSlotId: number, targetSlotId: number) => {
    const currentActiveSlotId = activePresetIndex === null ? null : activePresetIndex + 1;
    if (currentActiveSlotId !== null) {
      setActivePresetIndex(
        remapSongPresetSlotAfterMove(
          song.deletedSlots,
          sourceSlotId,
          targetSlotId,
          currentActiveSlotId,
        ) - 1,
      );
    }
    onUpdateSong((current) => moveSongPresetSlot(current, sourceSlotId, targetSlotId));
  }, [activePresetIndex, onUpdateSong, song.deletedSlots]);

  const handleSelectPreset = useCallback((preset: SongPreset) => {
    if (slotToFill === null) {
      return;
    }

    onUpdateSong((current) => {
      const nextPresets = [...current.presets];
      nextPresets[slotToFill - 1] = { ...preset, id: slotToFill };
      const nextDeletedSlots = new Set(current.deletedSlots);
      nextDeletedSlots.delete(slotToFill);

      return {
        ...current,
        presets: nextPresets,
        deletedSlots: nextDeletedSlots,
        defaultPresetSlot: defaultPresetSlotForSong(nextDeletedSlots, current.defaultPresetSlot ?? slotToFill),
        presetCount: 5 - nextDeletedSlots.size,
      };
    });

    setActivePresetIndex(slotToFill - 1);
    setIsAddingPreset(false);
    setPresetPickerQuery('');
    setSlotToFill(null);
  }, [onUpdateSong, slotToFill]);

  const resolveActivePresetPath = useCallback((): string | undefined => {
    if (!activePreset) {
      return undefined;
    }

    if (typeof activePreset.path === 'string' && activePreset.path.trim()) {
      return activePreset.path;
    }

    const match = availablePresets.find(
      (candidate) => candidate.name === activePreset.name && typeof candidate.path === 'string',
    );
    return match?.path;
  }, [activePreset, availablePresets]);

  const persistLibraryBeforeLeaving = useCallback(async (nextSong?: Song) => {
    if (!persistSongLibraryNow) {
      return;
    }

    await persistSongLibraryNow(nextSong);
  }, [persistSongLibraryNow]);

  const handleEditPreset = useCallback(async (mode: 'overwrite' | 'copy') => {
    if (!activePreset || activePresetIndex === null || !onCreatePreset) {
      return;
    }

    const api = await getApiClient();
    if (!api) {
      return;
    }

    const sourcePath = resolveActivePresetPath();

    if (mode === 'overwrite') {
      if (sourcePath) {
        await persistLibraryBeforeLeaving();
        setShowEditModal(false);
        onCreatePreset(sourcePath);
        return;
      }

      const created = await api.createPreset(activePreset.name || 'New Preset');
      if (!created.ok || typeof created.path !== 'string') {
        return;
      }

      const nextPresets = [...song.presets];
      nextPresets[activePresetIndex] = {
        ...nextPresets[activePresetIndex],
        name: activePreset.name,
        path: created.path,
      };
      const nextSong = {
        ...song,
        presets: nextPresets,
      };

      onUpdateSong(() => nextSong);
      await persistLibraryBeforeLeaving(nextSong);
      setShowEditModal(false);
      onCreatePreset(created.path);
      return;
    }

    const createdCopy = await api.createPreset(`${activePreset.name} Copy`);
    if (!createdCopy.ok || typeof createdCopy.path !== 'string') {
      return;
    }

    if (sourcePath) {
      const sourcePreset = await api.loadPreset(sourcePath);
      if (sourcePreset.ok && sourcePreset.preset) {
        await api.savePreset(sourcePreset.preset, createdCopy.path);
      }
    }

    const nextPresets = [...song.presets];
    nextPresets[activePresetIndex] = {
      ...nextPresets[activePresetIndex],
      name: `${activePreset.name} Copy`,
      path: createdCopy.path,
    };
    const nextSong = {
      ...song,
      presets: nextPresets,
    };

    onUpdateSong(() => nextSong);
    await persistLibraryBeforeLeaving(nextSong);
    setShowEditModal(false);
    onCreatePreset(createdCopy.path);
  }, [
    activePreset,
    activePresetIndex,
    getApiClient,
    onCreatePreset,
    onUpdateSong,
    persistLibraryBeforeLeaving,
    resolveActivePresetPath,
    song,
  ]);

  const handleSongNameChange = useCallback((value: string) => {
    onUpdateSong((current) => ({
      ...current,
      name: value,
      path: undefined,
      relativePath: buildSongRelativePath(current, value),
    }));
  }, [onUpdateSong]);

  const handleSongNameBlur = useCallback(() => {
    if (song.name.trim()) {
      return;
    }

    onUpdateSong((current) => ({
      ...current,
      name: 'Untitled Song',
      path: undefined,
      relativePath: buildSongRelativePath(current, 'Untitled Song'),
    }));
  }, [onUpdateSong, song.name]);

  const handleArtistChange = useCallback((value: string) => {
    onUpdateSong((current) => ({
      ...current,
      artist: value,
    }));
  }, [onUpdateSong]);

  const handleTagChange = useCallback((value: string) => {
    onUpdateSong((current) => ({
      ...current,
      tag: value.trim() ? value : undefined,
    }));
  }, [onUpdateSong]);

  const handleCreatePresetFromPicker = useCallback(async () => {
    if (!onCreatePreset) {
      return;
    }

    const api = await getApiClient();
    if (!api) {
      return;
    }

    const created = await api.createPreset('New Preset');
    if (!created.ok || typeof created.path !== 'string') {
      return;
    }

    await persistLibraryBeforeLeaving();
    onCreatePreset(created.path);
  }, [getApiClient, onCreatePreset, persistLibraryBeforeLeaving]);

  const handleCopyLayoutFromSong = useCallback((sourceSong: Song) => {
    const nextDeletedSlots = new Set(sourceSong.deletedSlots);
    const nextPresets = sourceSong.presets.map((preset, index) => ({
      ...preset,
      id: index + 1,
    }));

    onUpdateSong((current) => ({
      ...current,
      presets: nextPresets,
      deletedSlots: nextDeletedSlots,
      presetCount: sourceSong.presetCount,
      defaultPresetSlot: defaultPresetSlotForSong(nextDeletedSlots, sourceSong.defaultPresetSlot),
    }));

    setActivePresetIndex(
      nextDeletedSlots.size >= 5
        ? null
        : defaultPresetSlotForSong(nextDeletedSlots, sourceSong.defaultPresetSlot) - 1,
    );
    setShowSongCopyPicker(false);
    setSongCopyQuery('');
  }, [onUpdateSong]);

  const songLocation = song.relativePath ?? `${slugifyName(song.name || 'song')}.json`;
  const activePresetLabel = activePreset ? `Slot ${activePreset.id}` : 'No preset selected';
  const cornerButtonBaseClass = 'h-20 w-20 border border-white/15 bg-white/5 hover:bg-white/10 flex items-center justify-center transition-all shadow-lg shadow-black/20';
  const songSettingsButton = (
    <button
      type="button"
      onClick={() => setShowSongSettings(true)}
      className={`${cornerButtonBaseClass} rounded-br-2xl border-l-0 border-t-0`}
      title="Song Settings"
    >
      <Settings className="w-7 h-7 text-white" />
    </button>
  );

  return (
    <div className="h-full flex flex-col p-4 gap-3 overflow-hidden">
      <PresetSlotBoard
        slots={songSlotItems}
        deletedSlots={song.deletedSlots}
        activeSlotId={activePresetIndex !== null ? activePresetIndex + 1 : null}
        onSelectSlot={(slotId) => handleActivateSongPreset(slotId - 1)}
        onAddSlot={handleAddPresetClick}
        onDeleteSlot={handleDeleteSlot}
        onMoveSlot={handleMovePresetSlot}
        renderSlotAction={(slot) =>
          slot.id === defaultSlotId ? (
            <div className="flex h-full w-full items-center justify-center rounded-br-xl border-t border-emerald-300/35 bg-emerald-500/20 text-sm font-semibold tracking-[0.1em] text-emerald-100">
              Default
            </div>
          ) : null
        }
        renderActivePanel={(slot) => {
          if (!slot) {
            return (
              <div
                className="backdrop-blur-xl rounded-2xl border h-full relative overflow-hidden"
                style={{
                  backgroundColor: 'var(--app-surface-panel)',
                  borderColor: 'var(--app-border)',
                }}
              >
                <div className="absolute top-0 left-0">
                  {songSettingsButton}
                </div>

                <div className="h-full flex flex-col items-center justify-center text-center px-8 gap-3">
                  <div className="text-[clamp(3.2rem,5.8vw,5rem)] font-bold leading-tight text-white/55">
                    Add or Select a Preset
                  </div>
                  <p className="text-lg text-white/35">
                    Assign up to five presets, then tap one to make it the song&apos;s default.
                  </p>
                </div>

                <div className="absolute bottom-0 right-0">
                  <button
                    type="button"
                    onClick={() => setShowSongCopyPicker(true)}
                    className={`${cornerButtonBaseClass} rounded-tl-2xl border-b-0 border-r-0`}
                    title="Copy Layout from Another Song"
                  >
                    <Copy className="w-7 h-7 text-white" />
                  </button>
                </div>
              </div>
            );
          }

          const currentPreset = song.presets[slot.id - 1];

          return (
            <div
              className="backdrop-blur-xl rounded-2xl border h-full relative overflow-hidden"
              style={{
                backgroundColor: 'var(--app-surface-panel)',
                borderColor: 'var(--app-border)',
              }}
              >
              <div className="absolute top-0 left-0">
                {songSettingsButton}
              </div>

              <div className="absolute top-0 right-0">
                <button
                  type="button"
                  onClick={() => setShowSongCopyPicker(true)}
                  className={`${cornerButtonBaseClass} rounded-bl-2xl border-r-0 border-t-0`}
                  title="Copy Layout from Another Song"
                >
                  <Copy className="w-7 h-7 text-white" />
                </button>
              </div>

              <div className="h-full flex flex-col items-center justify-center text-center px-8 gap-2">
                <div className="text-[clamp(4.25rem,7vw,8rem)] leading-tight">{currentPreset.name}</div>
                <div className="text-xl text-white/55">{currentPreset.description}</div>
              </div>

              <div className="absolute bottom-0 left-0">
                <div className="h-20 w-20 rounded-tr-2xl text-white font-bold text-3xl flex items-center justify-center" style={presetSurfaceStyle(currentPreset.color)}>
                  {currentPreset.id}
                </div>
              </div>

              <div className="absolute bottom-0 right-0">
                <button
                  type="button"
                  onClick={() => setShowEditModal(true)}
                  className={`${cornerButtonBaseClass} rounded-tl-2xl border-b-0 border-r-0`}
                  title="Edit Preset"
                >
                  <Edit2 className="w-7 h-7 text-white" />
                </button>
              </div>
            </div>
          );
        }}
      />

      <LibrarySelectionDialog
        open={isAddingPreset}
        title="Select a Preset"
        prominentTitle
        equalHeaderActions
        accentColor={FLAME_THEME_COLOR}
        jamTheme
        items={filteredAvailablePresets}
        searchValue={presetPickerQuery}
        onSearchChange={setPresetPickerQuery}
        searchPlaceholder="Search presets..."
        searchSuggestions={availablePresetTags}
        onClose={() => {
          setIsAddingPreset(false);
          setPresetPickerQuery('');
          setSlotToFill(null);
        }}
        onSelect={handleSelectPreset}
        getItemKey={(preset) => preset.id}
        renderCard={(preset) => <PresetLibraryCard preset={preset} />}
        emptyTitle="No Presets Found"
        emptySubtitle="Try a different preset name or tag."
        emptyIcon={<Search className="w-16 h-16 text-gray-600 mb-4" />}
        controls={(
          <LibrarySortChips
            value={presetPickerSortBy}
            options={PRESET_LIBRARY_SORT_OPTIONS}
            onChange={(nextSortBy) => {
              setPresetPickerSortBy(nextSortBy);
              setPresetPickerSortDirection(defaultPresetLibrarySortDirection(nextSortBy));
            }}
            directionLabel={presetLibrarySortDirectionLabel(
              presetPickerSortBy,
              presetPickerSortDirection,
            )}
            onToggleDirection={() => setPresetPickerSortDirection((current) => (
              current === 'asc' ? 'desc' : 'asc'
            ))}
          />
        )}
        headerActions={
          onCreatePreset ? (
            <button
              onClick={() => {
                void handleCreatePresetFromPicker();
              }}
              className="app-dialog-control app-dialog-control--nav app-dialog-control--primary flex items-center justify-center gap-2"
            >
              <Plus className="w-5 h-5" />
              Create New Preset
            </button>
          ) : null
        }
      />

      <LibrarySelectionDialog
        open={showSongCopyPicker}
        title="Copy Song Layout"
        subtitle="Choose from your song library"
        items={filteredSongs}
        searchValue={songCopyQuery}
        onSearchChange={setSongCopyQuery}
        searchPlaceholder="Search by song name, artist, or tag..."
        searchSuggestions={availableSongTags}
        onClose={() => {
          setShowSongCopyPicker(false);
          setSongCopyQuery('');
        }}
        onSelect={handleCopyLayoutFromSong}
        getItemKey={(librarySong) => librarySong.id}
        renderCard={(librarySong) => (
          <div className="bg-black/40 backdrop-blur-xl rounded-2xl border border-white/10 hover:border-[#ff9500]/50 transition-all group text-left p-6 h-full">
            <div className="flex items-start justify-between mb-3">
              <div className="flex-1">
                <h3 className="text-[1.7rem] leading-tight font-bold mb-1 group-hover:text-[#ff9500] transition-colors">{librarySong.name}</h3>
                <p className="text-lg text-gray-400">{librarySong.artist ?? 'Unknown artist'}</p>
              </div>
              <div className="w-14 h-14 rounded-2xl border border-[#ff9500]/25 bg-[#ff9500]/20 flex items-center justify-center shrink-0 group-hover:bg-[#ff9500]/30 transition-all">
                <Copy className="w-6 h-6 text-[#ff9500]" />
              </div>
            </div>

            <div className="flex items-center gap-2 text-lg text-gray-500">
              <div className="px-3 py-1.5 rounded-xl bg-white/5 border border-white/10">
                {librarySong.presetCount} presets
              </div>
            </div>
          </div>
        )}
        emptyTitle="No Songs Found"
        emptySubtitle="Try a different search term."
        emptyIcon={<Search className="w-16 h-16 text-gray-600 mb-4" />}
        controls={(
          <LibrarySortChips
            value={songCopySortBy}
            options={SONG_LIBRARY_SORT_OPTIONS}
            onChange={(nextSortBy) => {
              setSongCopySortBy(nextSortBy);
              setSongCopySortDirection(defaultSongLibrarySortDirection(nextSortBy));
            }}
            directionLabel={songLibrarySortDirectionLabel(songCopySortBy, songCopySortDirection)}
            onToggleDirection={() => setSongCopySortDirection((current) => (
              current === 'asc' ? 'desc' : 'asc'
            ))}
          />
        )}
      />

      {showSongSettings ? (
        <div
          data-osk-overlay="true"
          data-osk-persistent="true"
          data-osk-no-scroll="true"
          className="fixed inset-0 z-50 flex items-start justify-center overflow-hidden backdrop-blur-sm"
          style={{
            backgroundColor: 'var(--app-overlay)',
            paddingTop: 'var(--dialog-edge-gap)',
            paddingRight: 'var(--dialog-edge-gap)',
            paddingBottom: 'calc(var(--osk-visible-height, 0px) + var(--dialog-edge-gap))',
            paddingLeft: 'var(--dialog-edge-gap)',
          }}
          onClick={() => setShowSongSettings(false)}
        >
          <div
            ref={dialogRef}
            data-osk-modal="true"
            data-osk-no-scroll="true"
            className="w-full min-h-0 overflow-y-auto overscroll-contain border shadow-2xl"
            style={{
              ['--dialog-modal-width' as '--dialog-modal-width']: 'min(90rem, calc(100vw - (var(--dialog-edge-gap) * 2)))',
              width: 'min(90rem, calc(100vw - (var(--dialog-edge-gap) * 2)))',
              maxWidth: 'min(90rem, calc(100vw - (var(--dialog-edge-gap) * 2)))',
              height: '100%',
              borderRadius: 'var(--dialog-corner-radius)',
              borderColor: 'var(--app-border)',
              background: 'var(--app-surface)',
            }}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="p-4 lg:p-5 border-b" style={{ borderColor: 'var(--app-border)' }}>
              <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,0.95fr)] items-center gap-4">
                <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-3">
                  <label className="text-[1.22rem] font-semibold tracking-wide leading-none" style={{ color: 'var(--app-text-secondary)' }}>
                    Song Name
                  </label>
                  <input
                    ref={songSettingsNameInputRef}
                    type="text"
                    value={song.name}
                    onChange={(event) => handleSongNameChange(event.target.value)}
                    onBlur={handleSongNameBlur}
                    className="h-[3.6rem] w-full rounded-[1rem] border px-5 text-[1.3rem] font-semibold placeholder:text-white/30 focus:outline-none"
                    style={{
                      borderColor: 'var(--app-border)',
                      backgroundColor: 'var(--app-surface-inset)',
                      color: 'var(--app-text-primary)',
                    }}
                    maxLength={48}
                    autoFocus
                  />
                </div>
                <div className="grid w-full max-w-[24rem] grid-cols-2 gap-2 justify-self-end">
                  <button
                    onClick={() => setShowSongSettings(false)}
                    className="app-dialog-control app-dialog-control--nav app-dialog-control--neutral"
                  >
                    Back
                  </button>
                  <button
                    onClick={() => setShowSongSettings(false)}
                    className="app-dialog-control app-dialog-control--nav app-dialog-control--primary"
                  >
                    Done
                  </button>
                </div>
              </div>
            </div>

            <div className="p-4 lg:p-5">
              <div className="grid h-full content-start gap-3 max-w-[86rem]">
                <div className="grid grid-cols-[minmax(7rem,8.75rem)_minmax(0,1fr)] items-center gap-3">
                  <label className="text-[1.22rem] font-semibold tracking-wide leading-none" style={{ color: 'var(--app-text-secondary)' }}>
                    Artist
                  </label>
                  <input
                    type="text"
                    value={song.artist ?? ''}
                    onChange={(event) => handleArtistChange(event.target.value)}
                    className="h-[3.6rem] w-full rounded-[1rem] border px-5 text-[1.3rem] font-semibold placeholder:text-white/30 focus:outline-none"
                    style={{
                      borderColor: 'var(--app-border)',
                      backgroundColor: 'var(--app-surface-inset)',
                      color: 'var(--app-text-primary)',
                    }}
                    maxLength={48}
                  />
                </div>

                <div className="grid grid-cols-[minmax(7rem,8.75rem)_minmax(0,1fr)] items-center gap-3">
                  <label className="text-[1.22rem] font-semibold tracking-wide leading-none" style={{ color: 'var(--app-text-secondary)' }}>
                    Tag
                  </label>
                  <input
                    type="text"
                    value={song.tag ?? ''}
                    onChange={(event) => handleTagChange(event.target.value)}
                    className="h-[3.6rem] w-full rounded-[1rem] border px-5 text-[1.3rem] font-semibold placeholder:text-white/30 focus:outline-none"
                    style={{
                      borderColor: 'var(--app-border)',
                      backgroundColor: 'var(--app-surface-inset)',
                      color: 'var(--app-text-primary)',
                    }}
                    maxLength={32}
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {showEditModal && activePreset ? (
        <div className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 p-8">
          <div className="bg-gradient-to-b from-gray-900 to-black rounded-2xl border border-white/10 w-full max-w-2xl overflow-hidden">
            <div className="p-8 border-b border-white/10">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-3xl font-bold">Edit Preset</h2>
                  <p className="text-gray-400 text-mm mt-1">{song.name} - {activePreset.name}</p>
                </div>
                <button
                  onClick={() => setShowEditModal(false)}
                  className="h-14 w-14 rounded-2xl border border-white/15 bg-white/5 hover:bg-white/10 flex items-center justify-center transition-all"
                >
                  <X className="w-6 h-6" />
                </button>
              </div>
            </div>

            <div className="p-8">
              <div className="text-center mb-6">
                <p className="text-gray-300 text-lg mb-6">
                  Would you like to overwrite the existing preset or create a new copy?
                </p>
              </div>

              <div className="flex flex-col gap-3">
                <button
                  onClick={() => {
                    void handleEditPreset('overwrite');
                  }}
                  className="w-full px-6 py-5 rounded-2xl bg-gradient-to-r from-orange-500 to-orange-600 hover:from-orange-600 hover:to-orange-700 transition-all text-lg font-semibold flex items-center justify-center gap-3 shadow-lg shadow-orange-500/30"
                >
                  <Edit2 className="w-6 h-6" />
                  Overwrite Existing Preset
                </button>

                <button
                  onClick={() => {
                    void handleEditPreset('copy');
                  }}
                  className="w-full px-6 py-5 rounded-2xl bg-white/5 hover:bg-white/10 border border-white/10 text-lg font-semibold transition-all flex items-center justify-center gap-3"
                >
                  <Copy className="w-6 h-6" />
                  Create a Copy
                </button>

                <button
                  onClick={() => setShowEditModal(false)}
                  className="w-full px-6 py-5 rounded-2xl bg-white/5 hover:bg-white/10 border border-white/10 text-lg text-gray-300 hover:text-white font-semibold transition-all"
                >
                  Cancel
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
