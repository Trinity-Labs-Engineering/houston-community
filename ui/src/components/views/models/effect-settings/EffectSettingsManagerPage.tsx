import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Folder, SlidersHorizontal, Trash2 } from 'lucide-react';
import { connectHoustonApi, type HoustonApi } from '../../../../lib/houstonApi';
import {
  buildEffectSettingSubtitle,
  normaliseEffectSettings,
  type SavedEffectSetting,
} from '../../../../lib/effectSettings';
import {
  buildManagerBreadcrumbs,
  buildManagerEntries,
  ManagerToolbar,
  SwipeScrollViewport,
  parentManagerPath,
} from '../manager/managerBrowser';
import {
  EffectSettingMetadataDialog,
  EffectSettingOverwriteDialog,
} from './EffectSettingDialogs';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '../ui/alert-dialog';

interface EffectSettingsManagerPageProps {
  embedded?: boolean;
}

type EffectManagerSortBy = 'name' | 'context' | 'updatedAt';
type EffectManagerSortDirection = 'asc' | 'desc';

function defaultEffectManagerSortDirection(sortBy: EffectManagerSortBy): EffectManagerSortDirection {
  return sortBy === 'updatedAt' ? 'desc' : 'asc';
}

function effectManagerSortDirectionLabel(
  sortBy: EffectManagerSortBy,
  sortDirection: EffectManagerSortDirection,
): string {
  if (sortBy === 'updatedAt') {
    return sortDirection === 'desc' ? 'Newest' : 'Oldest';
  }
  return sortDirection === 'desc' ? 'Z-A' : 'A-Z';
}

function timestampForSort(value: string): number {
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function effectBadge(setting: SavedEffectSetting): string {
  return setting.context.kind === 'amp' ? 'AMP' : setting.context.category.toUpperCase();
}

export function EffectSettingsManagerPage({
  embedded = false,
}: EffectSettingsManagerPageProps) {
  const [settings, setSettings] = useState<SavedEffectSetting[]>([]);
  const [, setApiStatus] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<EffectManagerSortBy>('updatedAt');
  const [sortDirection, setSortDirection] = useState<EffectManagerSortDirection>(
    defaultEffectManagerSortDirection('updatedAt'),
  );
  const [currentPath, setCurrentPath] = useState('');
  const [editingSetting, setEditingSetting] = useState<SavedEffectSetting | null>(null);
  const [pendingDelete, setPendingDelete] = useState<SavedEffectSetting | null>(null);
  const [pendingOverwritePayload, setPendingOverwritePayload] = useState<Record<string, unknown> | null>(null);
  const [pendingOverwriteName, setPendingOverwriteName] = useState('');
  const apiClientRef = useRef<HoustonApi | null>(null);

  const getApiClient = useCallback(async (): Promise<HoustonApi | null> => {
    if (apiClientRef.current) {
      return apiClientRef.current;
    }
    const api = await connectHoustonApi();
    apiClientRef.current = api;
    return api;
  }, []);

  const refreshSettings = useCallback(async () => {
    const api = await getApiClient();
    if (!api) {
      setApiStatus('Effect settings are unavailable because the backend API is offline.');
      setSettings([]);
      return;
    }

    const response = await api.listEffectSettings();
    if (!response.ok) {
      setApiStatus(`Effect settings load failed: ${response.error ?? 'Unknown error'}`);
      setSettings([]);
      return;
    }

    const nextSettings = normaliseEffectSettings(response.effectSettings);
    setSettings(nextSettings);
    setApiStatus(nextSettings.length > 0 ? `${nextSettings.length} saved settings synced` : 'No saved effect settings yet');
  }, [getApiClient]);

  useEffect(() => {
    refreshSettings().catch((error) => {
      setApiStatus(`Effect settings load failed: ${error instanceof Error ? error.message : String(error)}`);
    });
  }, [refreshSettings]);

  const managerItems = useMemo(() => (
    settings.map((setting) => ({
      ...setting,
      subtitle: buildEffectSettingSubtitle(setting.context),
      badge: effectBadge(setting),
      accentClass: 'from-slate-600 to-slate-700',
    }))
  ), [settings]);

  const browserState = buildManagerEntries(managerItems, currentPath, searchQuery);
  const sortedFiles = [...browserState.files].sort((left, right) => {
    let comparison = 0;

    if (sortBy === 'name') {
      comparison = left.name.localeCompare(right.name);
    } else if (sortBy === 'context') {
      comparison = left.subtitle.localeCompare(right.subtitle);
    } else {
      comparison = timestampForSort(left.updatedAt || left.createdAt) - timestampForSort(right.updatedAt || right.createdAt);
    }

    const directed = sortDirection === 'asc' ? comparison : -comparison;
    if (directed !== 0) {
      return directed;
    }

    return left.name.localeCompare(right.name);
  });
  const entries = [...browserState.directories, ...sortedFiles];
  const managerTileWidth = 'calc((100% - 2.333rem) / 3.333)';
  const breadcrumbs = buildManagerBreadcrumbs(currentPath);
  const handleEditConfirm = useCallback(async (
    values: { name: string },
    overwrite: boolean,
  ) => {
    if (!editingSetting) {
      return;
    }

    const api = await getApiClient();
    if (!api) {
      setApiStatus('Cannot update effect setting: backend unavailable');
      return;
    }

    const loadResponse = await api.loadEffectSetting(editingSetting.path);
    if (!loadResponse.ok || !loadResponse.effectSetting || typeof loadResponse.effectSetting !== 'object') {
      setApiStatus(`Cannot update effect setting: ${loadResponse.error ?? 'Unable to load current setting'}`);
      return;
    }

    const payload = {
      ...(loadResponse.effectSetting as Record<string, unknown>),
      path: editingSetting.path,
      name: values.name,
    };
    const saveResponse = await api.saveEffectSetting(payload, overwrite);
    if (!saveResponse.ok) {
      if (saveResponse.conflict) {
        setPendingOverwritePayload(payload);
        setPendingOverwriteName(values.name);
        return;
      }
      setApiStatus(`Update failed: ${saveResponse.error ?? 'Unknown error'}`);
      return;
    }

    setEditingSetting(null);
    setPendingOverwritePayload(null);
    setPendingOverwriteName('');
    await refreshSettings();
    setApiStatus('Effect setting updated');
  }, [editingSetting, getApiClient, refreshSettings]);

  const handleDeleteConfirm = useCallback(async () => {
    if (!pendingDelete) {
      return;
    }

    const api = await getApiClient();
    if (!api) {
      setApiStatus('Cannot delete effect setting: backend unavailable');
      return;
    }

    const response = await api.deleteEffectSetting(pendingDelete.path);
    if (!response.ok) {
      setApiStatus(`Delete failed: ${response.error ?? 'Unknown error'}`);
      return;
    }

    setPendingDelete(null);
    await refreshSettings();
  }, [getApiClient, pendingDelete, refreshSettings]);

  return (
    <div className={`flex h-full min-h-0 flex-col gap-4 ${embedded ? '' : 'p-3'}`} data-footswitch-manager-scope="manager">
      {entries.length === 0 ? (
        <div className="flex flex-1 items-center justify-center rounded-3xl border border-dashed bg-black/20" style={{ borderColor: 'var(--app-border)' }}>
          <div className="text-center">
            <SlidersHorizontal className="mx-auto mb-4 h-14 w-14" style={{ color: 'rgba(255,255,255,0.25)' }} />
            <h3 className="mb-2 text-2xl font-bold" style={{ color: 'var(--app-text-secondary)' }}>
              {searchQuery ? 'No Matching Saved Settings' : 'No Saved Effect Settings'}
            </h3>
            <p className="text-sm" style={{ color: 'var(--app-text-muted)' }}>
              {searchQuery ? 'Try a different search term.' : 'Save a pedal or amp setting from the Virtual Stack Editor to manage it here.'}
            </p>
          </div>
        </div>
      ) : (
        <div className="flex flex-1 min-h-0">
          <SwipeScrollViewport direction="horizontal" className="h-full min-w-0">
            <div className="flex h-full items-stretch gap-4 pr-1">
            {entries.map((entry) => (
              entry.kind === 'directory' ? (
                <button
                  key={entry.id}
                  type="button"
                  onClick={() => setCurrentPath(entry.relativePath)}
                  data-footswitch-tile="true"
                  data-footswitch-primary-action="true"
                  className="h-full shrink-0 rounded-3xl border p-6 text-left transition-all hover:brightness-110"
                  style={{
                    width: managerTileWidth,
                    borderColor: 'var(--app-border)',
                    backgroundColor: 'var(--app-surface-panel)',
                  }}
                >
                  <div className="mb-6 flex h-14 w-14 items-center justify-center rounded-2xl" style={{ backgroundColor: 'rgba(var(--app-highlight-rgb), 0.12)', color: 'var(--app-highlight)' }}>
                    <Folder className="h-7 w-7" />
                  </div>
                  <div className="text-xl font-bold" style={{ color: 'var(--app-text-primary)' }}>{entry.name}</div>
                  <div className="mt-1 text-sm" style={{ color: 'var(--app-text-muted)' }}>{entry.badge} items</div>
                </button>
              ) : (
                <div
                  key={entry.id}
                  data-footswitch-tile="true"
                  className="flex h-full shrink-0 flex-col overflow-hidden rounded-3xl border transition-all hover:brightness-110"
                  style={{
                    width: managerTileWidth,
                    borderColor: 'var(--app-border)',
                    backgroundColor: 'var(--app-surface-panel)',
                  }}
                >
                  <div className="h-28 bg-gradient-to-br from-slate-600 to-slate-700" />
                  <div className="flex flex-1 flex-col p-5">
                    <div className="text-xl font-bold" style={{ color: 'var(--app-text-primary)' }}>{entry.name}</div>
                    <div className="mt-1 text-sm" style={{ color: 'var(--app-text-muted)' }}>{entry.subtitle}</div>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <div className="rounded-full border px-3 py-1 text-xs font-semibold" style={{ borderColor: 'rgba(var(--app-highlight-rgb), 0.28)', color: 'var(--app-highlight)' }}>
                        {entry.badge}
                      </div>
                    </div>
                    <div className="mt-3 text-xs font-medium tracking-[0.16em]" style={{ color: 'var(--app-text-muted)' }}>
                      {entry.relativePath}
                    </div>
                    <div className="mt-5 flex items-center gap-2">
                      <button
                        type="button"
                        data-no-swipe="true"
                        data-footswitch-primary-action="true"
                        onClick={() => setEditingSetting(entry)}
                        className="h-10 flex-1 rounded-2xl text-sm font-semibold transition-all"
                        style={{ backgroundColor: 'rgba(255,255,255,0.06)', color: 'var(--app-text-primary)' }}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        data-no-swipe="true"
                        onClick={() => setPendingDelete(entry)}
                        className="flex h-10 w-10 items-center justify-center rounded-2xl transition-all"
                        style={{ backgroundColor: 'rgba(239, 68, 68, 0.12)', color: '#fca5a5' }}
                        aria-label={`Delete ${entry.name}`}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                </div>
              )
            ))}
            </div>
          </SwipeScrollViewport>
        </div>
      )}

      <ManagerToolbar
        breadcrumbs={breadcrumbs}
        canGoUp={Boolean(currentPath)}
        onGoUp={() => setCurrentPath(parentManagerPath(currentPath))}
        onNavigateToPath={setCurrentPath}
        searchQuery={searchQuery}
        onSearchQueryChange={setSearchQuery}
        searchSuggestions={[]}
        sortBy={sortBy}
        sortDirection={sortDirection}
        sortDirectionLabel={effectManagerSortDirectionLabel(sortBy, sortDirection)}
        sortOptions={[
          { value: 'name', label: 'Sort: Name' },
          { value: 'context', label: 'Sort: Effect' },
          { value: 'updatedAt', label: 'Sort: Date Updated' },
        ]}
        onSortByChange={(value) => {
          const nextSortBy = value as EffectManagerSortBy;
          setSortBy(nextSortBy);
          setSortDirection(defaultEffectManagerSortDirection(nextSortBy));
        }}
        onToggleSortDirection={() => setSortDirection((current) => (current === 'asc' ? 'desc' : 'asc'))}
        searchPlaceholder="Search saved effect settings by name or folder..."
        showArchiveButton={false}
        showCreateButton={false}
      />

      <EffectSettingMetadataDialog
        open={Boolean(editingSetting)}
        title="Edit Saved Setting"
        subtitle="Update this saved setting's name."
        confirmLabel="Save Changes"
        initialName={editingSetting?.name}
        onClose={() => setEditingSetting(null)}
        onConfirm={(values) => {
          void handleEditConfirm(values, false);
        }}
      />

      <EffectSettingOverwriteDialog
        open={Boolean(pendingOverwritePayload)}
        name={pendingOverwriteName}
        onCancel={() => {
          setPendingOverwritePayload(null);
          setPendingOverwriteName('');
        }}
        onConfirm={() => {
          if (!pendingOverwritePayload || !editingSetting) {
            return;
          }
          void handleEditConfirm(
            {
              name: String(pendingOverwritePayload.name ?? editingSetting.name),
            },
            true,
          );
        }}
      />

      <AlertDialog open={Boolean(pendingDelete)}>
        <AlertDialogContent
          className="border"
          style={{
            borderColor: 'var(--app-border)',
            background: 'linear-gradient(180deg, var(--app-topbar) 0%, var(--app-surface) 100%)',
            color: 'var(--app-text-primary)',
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle style={{ color: 'var(--app-text-primary)' }}>
              Delete "{pendingDelete?.name ?? 'Setting'}"?
            </AlertDialogTitle>
            <AlertDialogDescription style={{ color: 'var(--app-text-muted)' }}>
              This only removes the saved setting file. It does not affect any presets that already use this effect.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel
              onClick={() => setPendingDelete(null)}
              className="border"
              style={{
                borderColor: 'var(--app-border)',
                backgroundColor: 'rgba(255, 255, 255, 0.05)',
                color: 'var(--app-text-secondary)',
              }}
            >
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                void handleDeleteConfirm();
              }}
              className="transition-all"
              style={{
                backgroundColor: '#ef4444',
                color: 'white',
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
