import { timestampForSort } from '../../../../lib/sortTimestamps';

export type PresetLibrarySortBy = 'createdAt' | 'name' | 'tag';
export type PresetLibrarySortDirection = 'asc' | 'desc';

interface PresetLibrarySortable {
  name: string;
  description?: string;
  tag?: string;
  createdAt?: string;
}

export const PRESET_LIBRARY_SORT_OPTIONS = [
  { value: 'createdAt', label: 'Recent' },
  { value: 'name', label: 'Name' },
  { value: 'tag', label: 'Tag' },
] as const satisfies readonly { value: PresetLibrarySortBy; label: string }[];

export function defaultPresetLibrarySortDirection(
  sortBy: PresetLibrarySortBy,
): PresetLibrarySortDirection {
  return sortBy === 'createdAt' ? 'desc' : 'asc';
}

export function presetLibrarySortDirectionLabel(
  sortBy: PresetLibrarySortBy,
  direction: PresetLibrarySortDirection,
): string {
  if (sortBy === 'createdAt') {
    return direction === 'desc' ? 'Newest' : 'Oldest';
  }
  return direction === 'desc' ? 'Z-A' : 'A-Z';
}

export function comparePresetLibraryEntries<T extends PresetLibrarySortable>(
  left: T,
  right: T,
  sortBy: PresetLibrarySortBy,
  direction: PresetLibrarySortDirection,
): number {
  let comparison = 0;
  if (sortBy === 'createdAt') {
    comparison = timestampForSort(left.createdAt) - timestampForSort(right.createdAt);
  } else if (sortBy === 'name') {
    comparison = left.name.localeCompare(right.name);
  } else {
    comparison = (left.tag ?? left.description ?? '').localeCompare(
      right.tag ?? right.description ?? '',
    );
  }

  const directed = direction === 'asc' ? comparison : -comparison;
  return directed || left.name.localeCompare(right.name);
}
