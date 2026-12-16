import { translate } from '../../../../../i18n';
import { useCallback, useMemo } from 'react';
import { CaptureBadge } from './models/capture/CaptureBadge';
import { FolderOpen, Plus } from 'lucide-react';
import { HomeOptionGrid, type HomeOption } from './models/manager/HomeOptionGrid';
import {
  MANAGER_HOME_ITEMS,
  MANAGER_HOME_PRESENTATION,
  type ManagerHomeItemId,
} from './models/manager/managerHomePresentation';
import { connectHoustonApi } from '../../lib/houstonApi';

interface PresetManagerHomeScreenProps {
  onOpenBankManager?: () => void;
  onOpenPresetManager: () => void;
  onOpenSongManager: () => void;
  onOpenSetlistManager: () => void;
  unreadCaptures?: number;
  onOpenCapture: () => void;
  onOpenPedalboard: () => void;
  onOpenNamLibrary: () => void;
  onCreatePreset: () => void;
  onCreateSong: () => void;
  onCreateSetlist: () => void;
}

export function PresetManagerHomeScreen({
  onOpenBankManager,
  onOpenPresetManager,
  onOpenSongManager,
  onOpenSetlistManager,
  unreadCaptures,
  onOpenCapture,
  onOpenPedalboard,
  onOpenNamLibrary,
  onCreatePreset,
  onCreateSong,
  onCreateSetlist,
}: PresetManagerHomeScreenProps) {
  const createPresetFromScratch = useCallback(async () => {
    const api = await connectHoustonApi();
    if (api) {
      const response = await api.applyMixerZero();
      if (!response.ok) {
        console.warn('New preset mixer reset failed', response.error ?? 'Unknown error');
      }
    }
    onCreatePreset();
  }, [onCreatePreset]);

  const options = useMemo<HomeOption<ManagerHomeItemId>[]>(() => {
    const create = { preset: createPresetFromScratch, song: onCreateSong, setlist: onCreateSetlist };
    const library = { preset: onOpenPresetManager, song: onOpenSongManager, setlist: onOpenSetlistManager };

    const itemNames = { preset: translate('Preset'), song: translate('Song'), setlist: translate('Setlist') };
    return MANAGER_HOME_ITEMS.map((id): HomeOption<ManagerHomeItemId> => ({
      id,
      ...MANAGER_HOME_PRESENTATION[id],
      primaryAccent: `color-mix(in srgb, ${MANAGER_HOME_PRESENTATION[id].primaryAccent} 65%, #b5aba5)`,
      badge: id === 'capture' ? <CaptureBadge count={unreadCaptures} /> : undefined,
      actions: id === 'preset' && onOpenBankManager ? [
        { id: 'preset-create', title: 'Create', label: 'Create Preset', icon: Plus, onSelect: create.preset },
        { id: 'bank-library', title: 'Banks', label: 'Open Bank Manager', icon: FolderOpen, onSelect: onOpenBankManager },
        { id: 'preset-library', title: 'Library', label: 'Open Preset Library', icon: FolderOpen, onSelect: library.preset },
      ] : id === 'pedalboard' || id === 'nam' || id === 'capture' ? undefined : [
        { id: `${id}-create`, title: 'Create', label: `Create ${itemNames[id]}`, icon: Plus, onSelect: create[id] },
        { id: `${id}-library`, title: 'Library', label: `Open ${itemNames[id]} Library`, icon: FolderOpen, onSelect: library[id] },
      ],
    }));
  }, [onOpenBankManager, unreadCaptures, createPresetFromScratch, onCreateSetlist, onCreateSong, onOpenPresetManager, onOpenSetlistManager, onOpenSongManager]);

  return <HomeOptionGrid label="Home" options={options} columns={3} solidTiles onOpen={id => {
    if (id === 'capture') onOpenCapture();
    if (id === 'nam') onOpenNamLibrary();
    if (id === 'pedalboard') onOpenPedalboard();
  }} />;
}
