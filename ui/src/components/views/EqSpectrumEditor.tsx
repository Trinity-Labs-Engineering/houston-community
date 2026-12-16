import type { ParameterAssignmentChange } from '../../lib/presetExpressionAssignments';
import { isArtemisEqPedal } from '../../lib/artemisEqPedal';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Eye, EyeOff, FolderOpen, Save, type LucideIcon } from 'lucide-react';

import { ArtemisEqControls } from './ArtemisEqControls';
import type { LoopId } from './VirtualLoopEditor';
import type { Pedal, PedalParameterDefinition } from './models/virtual-stack/types';
import {
  EffectSettingMetadataDialog,
  EffectSettingOverwriteDialog,
  EffectSettingSelectionDialog,
} from './models/effect-settings/EffectSettingDialogs';
import { SpectrumPage } from './SpectrumPage';
import { FocusNavigationBar } from './models/navigation/FocusNavigationBar';
import type { EditorNavigationBarItem } from './models/navigation/EditorNavigationBar';
import { FocusVariantBar } from './models/virtual-stack/FocusVariantBar';
import { FocusExpressionToggle } from './models/virtual-stack/FocusExpressionToggle';
import './models/eq/eqFocus.css';
import type { FocusChainNavigation } from './models/navigation/FocusChainNavigation';
import { connectHoustonApi } from '@project/lib/houstonApi';
import {
  buildEffectSettingContext,
  buildEffectSettingPayload,
  matchesEffectSettingContext,
  normaliseEffectSetting,
  normaliseEffectSettings,
  sortEffectSettings,
  type EffectSettingSortMode,
  type SavedEffectSetting,
} from '@project/lib/effectSettings';

const EQ_PLOT_TOP_INSET = 44;

interface EqSpectrumEditorProps {
  runtimeEnabled?: boolean;
  pedal: Pedal;
  loopId: LoopId;
  onBack: () => void;
  backLabel?: string;
  onToggleEnabled?: () => void;
  onParameterChange: (paramName: string, value: number) => void;
  onParameterPreview?: (
    paramName: string,
    value: number,
    interactionId: string,
    sequence: number,
  ) => void;
  onExpressionAssignmentChange?: ParameterAssignmentChange;
  onSoloChange?: (enabled: boolean) => void | Promise<void>;
  soloAction?: EditorNavigationBarItem;
  mixerAction?: EditorNavigationBarItem;
  chainNavigation?: FocusChainNavigation;
}

function roundedParameterValue(value: number, definition: PedalParameterDefinition): number {
  const low = Math.min(definition.min, definition.max), high = Math.max(definition.min, definition.max);
  const step = definition.step ?? 0;
  const bounded = Math.max(low, Math.min(high, value));
  return step > 0 ? Math.max(low, Math.min(high, low + Math.round((bounded - low) / step) * step)) : bounded;
}

function SoloSymbol({ className }: { className?: string }) {
  return <span data-navbar-letter className={`${className ?? ''} flex items-center justify-center text-[1.65rem] font-black leading-none pt-[0.12em]`}>S</span>;
}

export function isSpectrumEqPedal(pedal: Pedal): boolean {
  return isArtemisEqPedal(pedal);
}

export function EqSpectrumEditor({
  runtimeEnabled = true,
  pedal,
  loopId,
  onBack,
  backLabel,
  onToggleEnabled,
  onParameterChange,
  onParameterPreview,
  onExpressionAssignmentChange,
  onSoloChange,
  soloAction,
  mixerAction,
  chainNavigation,
}: EqSpectrumEditorProps) {
  const settingContext = useMemo(() => buildEffectSettingContext(pedal), [pedal]);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [expressionOpen, setExpressionOpen] = useState(false);
  const [assignmentMode, setAssignmentMode] = useState<'expression' | 'modifiers'>('expression');
  useEffect(() => { setExpressionOpen(false); }, [pedal.instanceId, pedal.id]);
  const [sampleRate, setSampleRate] = useState(48000);
  const [saveDialogOpen, setSaveDialogOpen] = useState(false);
  const [loadDialogOpen, setLoadDialogOpen] = useState(false);
  const [settingsLoading, setSettingsLoading] = useState(false);
  const [savedSettings, setSavedSettings] = useState<SavedEffectSetting[]>([]);
  const [searchValue, setSearchValue] = useState('');
  const [sortMode, setSortMode] = useState<EffectSettingSortMode>('recent');
  const [saveError, setSaveError] = useState('');
  const [statusMessage, setStatusMessage] = useState('');
  const [deleteArmedPath, setDeleteArmedPath] = useState<string | null>(null);
  const [pendingOverwritePayload, setPendingOverwritePayload] = useState<Record<string, unknown> | null>(null);
  const [pendingOverwriteName, setPendingOverwriteName] = useState('');
  const [soloActive, setSoloActive] = useState(false);
  const [soloChanging, setSoloChanging] = useState(false);
  const soloActiveRef = useRef(false);
  const onSoloChangeRef = useRef(onSoloChange);

  useEffect(() => {
    onSoloChangeRef.current = onSoloChange;
  }, [onSoloChange]);

  useEffect(() => () => {
    if (soloActiveRef.current) {
      soloActiveRef.current = false;
      void onSoloChangeRef.current?.(false);
    }
  }, []);

  useEffect(() => {
    setSaveDialogOpen(false);
    setLoadDialogOpen(false);
    setSavedSettings([]);
    setSearchValue('');
    setSaveError('');
    setDeleteArmedPath(null);
    setPendingOverwritePayload(null);
  }, [settingContext.effectId]);

  useEffect(() => {
    if (!statusMessage) return undefined;
    const timer = window.setTimeout(() => setStatusMessage(''), 3_500);
    return () => window.clearTimeout(timer);
  }, [statusMessage]);

  const refreshSavedSettings = useCallback(async () => {
    setSettingsLoading(true);
    try {
      const api = await connectHoustonApi();
      if (!api) throw new Error('Houston backend is unavailable.');
      const response = await api.listEffectSettingsFor(settingContext);
      if (!response.ok) throw new Error(response.error || 'Saved EQ configurations could not be loaded.');
      const settings = normaliseEffectSettings(response.effectSettings)
        .filter((setting) => matchesEffectSettingContext(setting, settingContext));
      setSavedSettings(settings);
      return settings;
    } catch (error) {
      setSavedSettings([]);
      setStatusMessage(error instanceof Error ? error.message : String(error));
      return [];
    } finally {
      setSettingsLoading(false);
    }
  }, [settingContext]);

  const persistSetting = useCallback(async (payload: Record<string, unknown>, overwrite: boolean) => {
    try {
      const api = await connectHoustonApi();
      if (!api) throw new Error('Houston backend is unavailable.');
      const response = await api.saveEffectSetting(payload, overwrite);
      if (!response.ok) {
        if (response.conflict && !overwrite) {
          setPendingOverwritePayload(payload);
          setPendingOverwriteName(String(payload.name || 'EQ configuration'));
          return;
        }
        throw new Error(response.error || 'EQ configuration could not be saved.');
      }
      setSaveDialogOpen(false);
      setPendingOverwritePayload(null);
      setPendingOverwriteName('');
      setSaveError('');
      setStatusMessage(`Saved “${String(payload.name || 'EQ configuration')}”`);
      await refreshSavedSettings();
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : String(error));
    }
  }, [refreshSavedSettings]);

  const handleLoadSetting = useCallback(async (selected: SavedEffectSetting) => {
    try {
      const api = await connectHoustonApi();
      if (!api) throw new Error('Houston backend is unavailable.');
      const response = await api.loadEffectSetting(selected.path);
      if (!response.ok) throw new Error(response.error || 'EQ configuration could not be loaded.');
      const loaded = normaliseEffectSetting(response.effectSetting) ?? selected;
      if (!matchesEffectSettingContext(loaded, settingContext)) {
        throw new Error('That configuration belongs to a different EQ model.');
      }
      const definitions = new Map((pedal.parameterDefs ?? []).map((definition) => [definition.key, definition]));
      // Retire removed bands first and enable new ones after their settings.
      const loadOrder = ([key, value]: [string, number]) => (
        definitions.get(key)?.gtx_name?.endsWith('_enabled') ? (value < 0.5 ? 0 : 2) : 1
      );
      Object.entries(loaded.pedal.parameters).sort((a, b) => loadOrder(a) - loadOrder(b)).forEach(([key, value]) => {
        const definition = definitions.get(key);
        if (!definition || !Number.isFinite(value)) return;
        onParameterChange(key, roundedParameterValue(value, definition));
      });
      setLoadDialogOpen(false);
      setStatusMessage(`Loaded “${loaded.name}”`);
    } catch (error) {
      setStatusMessage(error instanceof Error ? error.message : String(error));
    }
  }, [onParameterChange, pedal.parameterDefs, settingContext]);

  const handleDeleteSetting = useCallback(async (selected: SavedEffectSetting) => {
    if (deleteArmedPath !== selected.path) {
      setDeleteArmedPath(selected.path);
      setStatusMessage(`Tap Delete again to remove “${selected.name}”`);
      return;
    }
    try {
      const api = await connectHoustonApi();
      if (!api) throw new Error('Houston backend is unavailable.');
      const response = await api.deleteEffectSetting(selected.path);
      if (!response.ok) throw new Error(response.error || 'EQ configuration could not be deleted.');
      setDeleteArmedPath(null);
      setSavedSettings((settings) => settings.filter((setting) => setting.path !== selected.path));
      setStatusMessage(`Deleted “${selected.name}”`);
    } catch (error) {
      setStatusMessage(error instanceof Error ? error.message : String(error));
    }
  }, [deleteArmedPath]);

  const visibleSettings = useMemo(() => {
    const query = searchValue.trim().toLowerCase();
    const filtered = query
      ? savedSettings.filter((setting) => (
          setting.name.toLowerCase().includes(query)
          || setting.relativePath.toLowerCase().includes(query)
        ))
      : savedSettings;
    return sortEffectSettings(filtered, sortMode);
  }, [savedSettings, searchValue, sortMode]);

  const toggleSolo = useCallback(async () => {
    if (!onSoloChange || soloChanging) return;
    const next = !soloActiveRef.current;
    soloActiveRef.current = next;
    setSoloActive(next);
    setSoloChanging(true);
    try {
      await onSoloChange(next);
    } catch (error) {
      soloActiveRef.current = !next;
      setSoloActive(!next);
      setStatusMessage(error instanceof Error ? error.message : String(error));
    } finally {
      setSoloChanging(false);
    }
  }, [onSoloChange, soloChanging]);

  const navbarLeftActions = useMemo<EditorNavigationBarItem[]>(() => onSoloChange ? [
    {
      key: 'solo-eq-bus',
      label: soloActive
        ? `Stop Soloing ${loopId === 'loop1' ? 'VL-1' : 'VL-2'}`
        : `Solo ${loopId === 'loop1' ? 'VL-1' : 'VL-2'} While Editing EQ`,
      icon: SoloSymbol as LucideIcon,
      quickActionColor: '#F15025',
      active: soloActive,
      disabled: soloChanging,
      onClick: () => { void toggleSolo(); },
    },
  ] : [], [loopId, onSoloChange, soloActive, soloChanging, toggleSolo]);

  const navbarActions = useMemo(() => [
    {
      key: 'save-eq',
      disabled: !runtimeEnabled,
      label: 'Save EQ Configuration',
      icon: Save,
      accentColor: '#22c55e',
      onClick: () => {
        setSaveError('');
        setSaveDialogOpen(true);
      },
    },
    {
      key: 'load-eq',
      disabled: !runtimeEnabled,
      label: 'Load EQ Configuration',
      icon: FolderOpen,
      accentColor: '#38bdf8',
      onClick: () => {
        setLoadDialogOpen(true);
        void refreshSavedSettings();
      },
    },
    {
      key: 'toggle-eq-controls',
      label: controlsVisible ? 'Hide EQ Controls' : 'Show EQ Controls',
      icon: controlsVisible ? EyeOff : Eye,
      accentColor: '#f59e0b',
      active: !controlsVisible,
      onClick: () => setControlsVisible((visible) => !visible),
    },
  ], [controlsVisible, refreshSavedSettings, runtimeEnabled]);

  return (
    <>
      <SpectrumPage
        runtimeEnabled={runtimeEnabled}
        onBack={onBack}
        backLabel={backLabel}
        targetLoop={loopId}
        nativeGuitarix
        plotInsets={{ top: EQ_PLOT_TOP_INSET, bottom: (controlsVisible ? 132 : 0) + 44 }}
        onFrame={frame => setSampleRate(frame.sampleRate || 48000)}
        title={pedal.name}
        header={<FocusNavigationBar title={pedal.name} onBack={onBack}
          backLabel={backLabel ?? 'Back to Virtual Loop Editor'}
          soloAction={soloAction ?? navbarLeftActions[0]} mixerAction={mixerAction}
          enabled={pedal.enabled !== false} onToggleEnabled={onToggleEnabled}
          toggleLabel={`${pedal.enabled === false ? 'Enable' : 'Bypass'} ${pedal.name}`}
          chainNavigation={chainNavigation} />}
        footer={<div data-eq-footer><FocusVariantBar label="EQ Actions" className="eq-focus-footer">
          {navbarActions.map(action => {
            const Icon = action.icon;
            return <button key={action.key} type="button" className="eq-focus-footer-action"
              aria-label={action.label} aria-pressed={'active' in action ? action.active : undefined}
              disabled={'disabled' in action && action.disabled} onClick={action.onClick}>
              <Icon aria-hidden="true" /><span>{action.key === 'save-eq' ? 'Save' : action.key === 'load-eq' ? 'Load' : controlsVisible ? 'Hide Controls' : 'Show Controls'}</span>
            </button>;
          })}
          <FocusExpressionToggle metadata={pedal.metadata} onChange={onExpressionAssignmentChange}
            mode={assignmentMode} onModeChange={setAssignmentMode} open={expressionOpen} controlsId="eq-expression-assignment"
            disabled={!onExpressionAssignmentChange} onToggle={() => {
              setExpressionOpen(open => !open);
              if (!expressionOpen) setControlsVisible(true);
            }} />
        </FocusVariantBar></div>}
      >
        <div className="absolute inset-x-0 top-0" style={{ height: EQ_PLOT_TOP_INSET }} data-focus-dismiss-area />
        <ArtemisEqControls loopId={loopId} key={pedal.instanceId ?? pedal.id} runtimeEnabled={runtimeEnabled} pedal={pedal} sampleRate={sampleRate}
          controlsVisible={controlsVisible} expressionOpen={expressionOpen} assignmentMode={assignmentMode}
          onExpressionAssignmentChange={onExpressionAssignmentChange}
          onParameterChange={onParameterChange} onParameterPreview={onParameterPreview} />
        {statusMessage ? (
          <div role="status" className="pointer-events-none absolute bottom-5 right-5 z-30 max-w-md rounded-2xl border border-white/15 bg-black/80 px-4 py-3 text-sm font-semibold text-white/85 shadow-2xl backdrop-blur-md">
            {statusMessage}
          </div>
        ) : null}
      </SpectrumPage>

      <EffectSettingMetadataDialog
        open={saveDialogOpen}
        title="Save EQ Configuration"
        confirmLabel="Save Configuration"
        errorMessage={saveError}
        onClose={() => {
          setSaveDialogOpen(false);
          setSaveError('');
        }}
        onConfirm={(values) => {
          const payload = buildEffectSettingPayload(pedal, values);
          void persistSetting(payload, false);
        }}
      />

      <EffectSettingSelectionDialog
        open={loadDialogOpen}
        title="Load EQ Configuration"
        subtitle={`Only configurations saved for ${pedal.name} can be loaded here.`}
        settings={visibleSettings}
        searchValue={searchValue}
        onSearchChange={setSearchValue}
        sortMode={sortMode}
        onSortModeChange={setSortMode}
        onClose={() => setLoadDialogOpen(false)}
        onSelect={(setting) => { void handleLoadSetting(setting); }}
        onDelete={(setting) => { void handleDeleteSetting(setting); }}
        deleteArmedPath={deleteArmedPath}
        emptyTitle={settingsLoading ? 'Loading Configurations…' : 'No Saved Configurations'}
        emptySubtitle={settingsLoading ? 'Reading the effect library.' : 'Use Save to store this EQ configuration first.'}
      />

      <EffectSettingOverwriteDialog
        open={pendingOverwritePayload !== null}
        name={pendingOverwriteName}
        onCancel={() => {
          setPendingOverwritePayload(null);
          setPendingOverwriteName('');
        }}
        onConfirm={() => {
          if (pendingOverwritePayload) void persistSetting(pendingOverwritePayload, true);
        }}
      />
    </>
  );
}
