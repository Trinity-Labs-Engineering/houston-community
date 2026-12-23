import type { Song } from '../song-editor/songModels';

type RecordValue = Record<string, unknown>;
const record = (value: unknown): RecordValue => value && typeof value === 'object' && !Array.isArray(value) ? value as RecordValue : {};
const text = (value: unknown): string => typeof value === 'string' ? value : '';
const path = (value: unknown): string => text(value).trim().replace(/\\/g, '/').replace(/\/+$/, '');

/** Shorten file references without changing the capitalisation of player names. */
export function displayManagerName(value: string): string {
  const normalized = value.replace(/\\/g, '/');
  const isPath = normalized.startsWith('/') || /^[a-z]:\//i.test(normalized)
    || (normalized.includes('/') && /\.(?:json|nam|wav|aif|aiff|flac|onnx|ir|safetensors)$/i.test(normalized));
  const name = isPath ? normalized.slice(normalized.lastIndexOf('/') + 1) : value;
  if (isPath) return name.replace(/\.[^.]+$/, '') || name;
  return name.replace(/\.(?:json|nam|wav|aif|aiff|flac|onnx|ir|safetensors)$/i, '') || name;
}

/** Preset bundles and their legacy .json paths identify the same preset. */
export function presetPathKey(value: unknown): string {
  return path(value).toLowerCase().replace(/\/preset\.json$/i, '').replace(/\.json$/i, '');
}

/** Paths identify presets even when their display names are duplicated. */
export function songsUsingPreset(sources: unknown[], presetPath: string): string[] {
  const target = presetPathKey(presetPath);
  return sources.flatMap((source) => {
    const song = record(source);
    const presets = Array.isArray(song.presets) ? song.presets : [];
    const paths = Array.isArray(song.preset_paths) ? song.preset_paths : [];
    const deleted = new Set(Array.isArray(song.deletedSlots) ? song.deletedSlots.map(Number) : []);
    const usesPreset = Array.from({ length: Math.max(presets.length, paths.length) }, (_, index) => {
      const preset = record(presets[index]);
      const slot = typeof preset.id === 'number' ? preset.id : index + 1;
      return !deleted.has(slot) && target !== '' && presetPathKey(preset.path || paths[index]) === target;
    }).some(Boolean);
    const name = text(song.name) || 'Unnamed Song';
    return usesPreset ? [displayManagerName(name)] : [];
  });
}

/** Mirror the setlist resolver's unique ID, restored-path and name fallbacks. */
export function setlistsUsingSong(sources: unknown[], target: Song, songs: Song[]): string[] {
  const normalized = (value: unknown) => path(value).toLowerCase();
  const suffix = (value: unknown) => {
    const valuePath = normalized(value);
    const index = valuePath.lastIndexOf('/songs/');
    return index >= 0 ? valuePath.slice(index + 1) : valuePath;
  };
  const unique = (predicate: (song: Song) => boolean) => {
    const matches = songs.filter(predicate);
    return matches.length === 1 ? matches[0] : undefined;
  };
  const resolve = (value: unknown) => {
    const ref = record(value);
    const id = text(ref.songId);
    const referencePath = normalized(ref.path);
    const referenceName = text(ref.name).trim().toLowerCase();
    return (id ? unique((song) => song.id === id) : undefined)
      ?? (referencePath ? unique((song) => normalized(song.path) === referencePath) : undefined)
      ?? (referencePath ? unique((song) => suffix(song.path) === suffix(ref.path)) : undefined)
      ?? (referenceName ? unique((song) => song.name.trim().toLowerCase() === referenceName) : undefined);
  };
  return sources.flatMap((source) => {
    const setlist = record(source);
    const entries = Array.isArray(setlist.currentSetlistSongs) ? setlist.currentSetlistSongs : [];
    const name = text(setlist.name) || 'Unnamed Setlist';
    return entries.some((entry) => resolve(entry)?.id === target.id) ? [displayManagerName(name)] : [];
  });
}
