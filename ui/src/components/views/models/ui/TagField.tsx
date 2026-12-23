import { useEffect, useState } from 'react';
import { connectHoustonApi } from '../../../../lib/houstonApi';

type TagSource = Record<string, unknown>;

function tagsFromSources(sources: unknown[]): string[] {
  const values: string[] = [];
  const visit = (source: unknown) => {
    if (!source || typeof source !== 'object' || Array.isArray(source)) return;
    const item = source as TagSource;
    for (const value of [item.tag, item.artist, ...(Array.isArray(item.tags) ? item.tags : [])]) {
      if (typeof value === 'string') values.push(...value.split(',').map(part => part.trim()).filter(Boolean));
    }
    if (item.metadata && typeof item.metadata === 'object') visit(item.metadata);
    if (Array.isArray(item.snapshots)) item.snapshots.forEach(visit);
  };
  sources.forEach(visit);
  const unique = new Map<string, string>();
  for (const value of values) if (!unique.has(value.toLocaleLowerCase())) unique.set(value.toLocaleLowerCase(), value);
  return [...unique.values()].sort((a, b) => a.localeCompare(b));
}

let pendingTags: Promise<string[]> | null = null;
function loadSavedTags(): Promise<string[]> {
  if (pendingTags) return pendingTags;
  const request = (async () => {
    const api = await connectHoustonApi();
    if (!api) return [];
    const calls = [
      () => api.listPresets(),
      () => api.loadSongLibrary(),
      () => api.loadSetlistLibrary(),
      () => api.listBanks(),
    ];
    const responses = await Promise.allSettled(calls.map(call => Promise.resolve().then(call)));
    const sources: unknown[] = [];
    for (const response of responses) {
      if (response.status !== 'fulfilled' || !response.value?.ok) continue;
      for (const key of ['presets', 'songs', 'setlists', 'banks'] as const) {
        const entries = response.value[key];
        if (Array.isArray(entries)) sources.push(...entries);
      }
    }
    return tagsFromSources(sources);
  })().catch(() => []);
  pendingTags = request;
  void request.finally(() => { if (pendingTags === request) pendingTags = null; });
  return request;
}

interface TagFieldProps {
  id?: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  suggestions?: string[];
}

export function TagField({ id, label, value, onChange, suggestions = [] }: TagFieldProps) {
  const [savedTags, setSavedTags] = useState<string[]>([]);
  useEffect(() => {
    let active = true;
    void loadSavedTags().then(tags => { if (active) setSavedTags(tags); });
    return () => { active = false; };
  }, []);

  const available = tagsFromSources([{ tags: [...savedTags, ...suggestions] }]);
  const selected = value.split(',').map(part => part.trim()).filter(Boolean);
  const toggleTag = (tag: string) => {
    const matches = (entry: string) => entry.toLocaleLowerCase() === tag.toLocaleLowerCase();
    onChange((selected.some(matches) ? selected.filter(entry => !matches(entry)) : [...selected, tag]).join(', '));
  };

  return (
    <div className={`grid min-w-0 items-center gap-2 ${available.length ? 'grid-cols-2' : 'grid-cols-1'}`}>
      <input id={id} aria-label={id ? undefined : label} type="text" value={value}
        onChange={event => onChange(event.target.value)}
        className="h-[3.6rem] min-w-0 w-full rounded-[1rem] border px-5 text-[1.3rem] font-semibold placeholder:text-white/30 focus-visible:outline-2 focus-visible:outline-[#F15025]"
        style={{ borderColor: 'var(--app-border)', backgroundColor: 'var(--app-surface-inset)', color: 'var(--app-text-primary)' }} />
      {available.length > 0 && <div role="group" aria-label={`Saved ${label} Choices`}
        className="flex min-w-0 items-center gap-2 overflow-x-auto overscroll-x-contain touch-pan-x" data-no-swipe="true">
        {available.map(tag => {
          const isSelected = selected.some(entry => entry.toLocaleLowerCase() === tag.toLocaleLowerCase());
          return <button key={tag} type="button" aria-pressed={isSelected} onClick={() => toggleTag(tag)}
            className="min-h-12 shrink-0 rounded-xl border px-4 text-lg font-semibold focus-visible:outline-2 focus-visible:outline-[#F15025]"
            style={{ borderColor: isSelected ? 'var(--app-highlight)' : 'var(--app-border)', backgroundColor: isSelected ? 'var(--app-highlight)' : 'var(--app-surface-inset)', color: 'var(--app-text-primary)' }}>{tag}</button>;
        })}
      </div>}
    </div>
  );
}
