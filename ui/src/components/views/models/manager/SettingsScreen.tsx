import { keyboardLayouts, loadKeyboardLayout, saveKeyboardLayout, type KeyboardLayout } from '@artemis-os/on-screen-keyboard';
import { ChoiceStepper } from '../../../../ChoiceStepper';
import * as Select from '@radix-ui/react-select';
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Sun,
  Cable,
} from 'lucide-react';
import {
  stepTunerModel,
  tunerModelLabel,
  type TunerPreferences,
} from '../../../../lib/tunerPreferences';
import {
  connectHoustonApi,
  type HoustonApi,
} from '../../../../lib/houstonApi';
import {
  FOOTSWITCH_ASSIGNMENT_OPTIONS,
  defaultFootswitchConfig,
  footswitchAssignmentPaletteIndex,
  INVERT_MENU_EXIT_ASSIGNMENT,
  INVERT_MENU_EXIT_FOOTSWITCH_INDEX,
  type FootswitchConfig,
} from '../../../../lib/footswitchConfig';
import {
  LED_BRIGHTNESS_MAX,
  LED_BRIGHTNESS_MIN,
  defaultLedConfig,
  hexToRgb,
  ledColorHex,
  type LedConfig,
} from '../../../../lib/ledConfig';
import { Tone3000Account } from '../tone3000/Tone3000Account';
import { SystemSettings } from './SystemSettings';
import { SettingsSlider } from './SettingsSlider';
import './settingsSurfaces.css';
import { ExpressionControlSlide } from './ExpressionControlSlide';
import { deviceLedColor, useColorPaletteConfig } from '../../../../lib/colorPalettes';
import {
  FOOTSWITCH_UI_MODE_EVENT,
  type FootswitchUiModeDetail,
} from '../../../../lib/footswitchNavigation';
import { deviceService, deviceTitles } from '../HomeDeviceControls';
import { HomeOptionGrid } from './HomeOptionGrid';
import { SETTINGS_HOME_ITEMS, SETTINGS_HOME_PRESENTATION, type SettingsNavPanel } from './settingsHomePresentation';

interface SettingsScreenProps {
  updatesFrame?: React.RefObject<HTMLIFrameElement | null>;
  activePanel: SettingsNavPanel;
  onSelectPanel: (panel: SettingsNavPanel) => void;
  footswitchConfig?: FootswitchConfig;
  onFootswitchConfigChange?: (config: FootswitchConfig) => void;
  ledConfig?: LedConfig;
  onLedConfigChange?: (config: LedConfig) => void;
  footswitchLedHexes?: string[];
  tunerPreferences: TunerPreferences;
  onTunerPreferencesChange: (preferences: TunerPreferences) => void;
  onOpenMidiSettings: () => void;
}

const MIN_BRIGHTNESS_PERCENT = 10;
const BRIGHTNESS_POLL_INTERVAL_MS = 100;

const SETTINGS_TILE_COLORS = {
  preferences: '#86AAC5',
  footswitch: '#7FB3A3',
  expression: '#CE9A7B',
  tone3000: '#B2A0CC',
  updates: '#C9AF75',
  system: '#93ADA1',
};
const SETTINGS_OPTIONS = SETTINGS_HOME_ITEMS.map(id => ({
  id,
  ...SETTINGS_HOME_PRESENTATION[id],
  primaryAccent: SETTINGS_TILE_COLORS[id],
  wide: id === 'preferences' || id === 'expression',
}));
const FOOTSWITCH_ASSIGNMENT_OPTION_VALUES = FOOTSWITCH_ASSIGNMENT_OPTIONS as readonly string[];

type FootswitchAssignmentField = 'assignment' | 'invertAssignment';

interface SlideToggleCardProps {
  title: string;
  value: string;
  enabled: boolean;
  onClick: () => void;
  disabled?: boolean;
  ariaLabel?: string;
  global?: boolean;
}

function renderSlideToggleCard({ title, value, enabled, onClick, disabled = false, ariaLabel, global = false }: SlideToggleCardProps) {
  return (
    <button type="button" data-no-swipe="true" role="switch"
      aria-checked={enabled} aria-label={ariaLabel ?? title}
      onClick={onClick} disabled={disabled} className={`settings-toggle-row ${global ? 'global-settings-surface' : ''}`}>
      <span className="settings-toggle-copy"><span className="settings-toggle-title">{title}{global ? <small className="global-settings-label">Global</small> : null}</span><strong>{value}</strong></span>
      <span className="settings-toggle" data-enabled={enabled} aria-hidden="true"><span /></span>
    </button>
  );
}

function switchNumberColor(hex: string): string {
  const [r, g, b] = hexToRgb(hex).map((channel) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.19 ? '#1f1f1f' : '#ececec';
}

export function SettingsScreen({
  updatesFrame,
  activePanel,
  onSelectPanel,
  footswitchConfig = defaultFootswitchConfig(),
  onFootswitchConfigChange,
  ledConfig = defaultLedConfig(),
  onLedConfigChange,
  footswitchLedHexes = [],
  tunerPreferences,
  onTunerPreferencesChange,
  onOpenMidiSettings,
}: SettingsScreenProps) {
  const [keyboardLayout, setKeyboardLayout] = useState<KeyboardLayout>('automatic');
  const [keyboardLayoutBusy, setKeyboardLayoutBusy] = useState(false);
  const [keyboardLayoutError, setKeyboardLayoutError] = useState('');
  useEffect(() => { void loadKeyboardLayout().then(setKeyboardLayout); }, []);
  const changeKeyboardLayout = async (value: string) => {
    const next = value as KeyboardLayout;
    setKeyboardLayoutBusy(true);
    setKeyboardLayoutError('');
    try { await saveKeyboardLayout(next); setKeyboardLayout(next); }
    catch { setKeyboardLayoutError('Unable to save Keyboard Layout.'); }
    finally { setKeyboardLayoutBusy(false); }
  };
  const [brightnessPercent, setBrightnessPercent] = useState(100);
  const [brightnessStatus, setBrightnessStatus] = useState('');
  const [isBrightnessBusy, setIsBrightnessBusy] = useState(false);
  const [selectedFootswitch, setSelectedFootswitch] = useState(0);
  const colorPalettes = useColorPaletteConfig();
  const apiClientRef = useRef<HoustonApi | null>(null);
  const brightnessPercentRef = useRef(brightnessPercent);
  const brightnessRequestInFlightRef = useRef(false);
  const brightnessRequestQueuedRef = useRef(false);
  const lastAppliedBrightnessRef = useRef<number | null>(null);
  const [isBrightnessDragging, setIsBrightnessDragging] = useState(false);
  const getApiClient = useCallback(async (): Promise<HoustonApi | null> => {
    if (apiClientRef.current) {
      return apiClientRef.current;
    }

    const api = await connectHoustonApi();
    apiClientRef.current = api;
    return api;
  }, []);

  const loadBrightness = useCallback(async () => {
    const api = await getApiClient();
    if (!api) {
      setBrightnessStatus('Brightness controls unavailable (backend offline).');
      return;
    }

    const response = await api.getBrightness();
    if (!response.ok || typeof response.brightness !== 'number') {
      setBrightnessStatus(response.error ?? 'Unable to read current brightness.');
      return;
    }

    const nextBrightness = Math.max(MIN_BRIGHTNESS_PERCENT, Math.min(100, Math.round(response.brightness)));
    brightnessPercentRef.current = nextBrightness;
    lastAppliedBrightnessRef.current = nextBrightness;
    setBrightnessPercent(nextBrightness);
    setBrightnessStatus('');
  }, [getApiClient]);

  const applyPendingBrightness = useCallback(async () => {
    if (brightnessRequestInFlightRef.current) {
      brightnessRequestQueuedRef.current = true;
      return;
    }

    brightnessRequestInFlightRef.current = true;
    setIsBrightnessBusy(true);
    try {
      do {
        brightnessRequestQueuedRef.current = false;
        const nextBrightness = Math.max(
          MIN_BRIGHTNESS_PERCENT,
          Math.min(100, Math.round(brightnessPercentRef.current)),
        );
        if (lastAppliedBrightnessRef.current === nextBrightness) {
          continue;
        }

        const api = await getApiClient();
        if (!api) {
          setBrightnessStatus('Brightness controls unavailable (backend offline).');
          break;
        }

        const response = await api.setBrightness(nextBrightness);
        if (!response.ok) {
          setBrightnessStatus(response.error ?? 'Unable to update brightness.');
          break;
        } else {
          lastAppliedBrightnessRef.current = nextBrightness;
          setBrightnessStatus('');
        }
      } while (
        brightnessRequestQueuedRef.current
        || lastAppliedBrightnessRef.current !== brightnessPercentRef.current
      );
    } finally {
      brightnessRequestInFlightRef.current = false;
      setIsBrightnessBusy(false);
    }
  }, [getApiClient]);

  useEffect(() => {
    if (activePanel === 'preferences') void loadBrightness();
  }, [activePanel, loadBrightness]);

  useEffect(() => {
    if (activePanel !== 'preferences' || !isBrightnessDragging) {
      return undefined;
    }

    const interval = window.setInterval(() => {
      void applyPendingBrightness();
    }, BRIGHTNESS_POLL_INTERVAL_MS);

    return () => window.clearInterval(interval);
  }, [activePanel, applyPendingBrightness, isBrightnessDragging]);

  const activeFootswitch = footswitchConfig.switches[selectedFootswitch] ?? footswitchConfig.switches[0];
  const resolvedFootswitchLedHexes = useMemo(() => {
    const fallback = defaultLedConfig();
    return Array.from({ length: 5 }, (_, index) => {
      const providedHex = footswitchLedHexes[index]?.trim();
      if (providedHex && /^#[0-9a-fA-F]{6}$/.test(providedHex)) {
        return providedHex;
      }
      const switchConfig = ledConfig.switches[index] ?? fallback.switches[index];
      return ledColorHex(switchConfig.standardColor);
    });
  }, [footswitchLedHexes, ledConfig.switches]);
  const selectedFootswitchLedHex = resolvedFootswitchLedHexes[selectedFootswitch] ?? resolvedFootswitchLedHexes[0] ?? '#ff4000';
  const updateFootswitchAtIndex = (index: number, patch: { assignment?: string; invertAssignment?: string }) => {
    if (!onFootswitchConfigChange) {
      return;
    }
    onFootswitchConfigChange({
      ...footswitchConfig,
      switches: footswitchConfig.switches.map((config, configIndex) => (
        configIndex === index
          ? {
            ...config,
            assignment: typeof patch.assignment === 'string' ? patch.assignment : config.assignment,
            invertAssignment: typeof patch.invertAssignment === 'string' ? patch.invertAssignment : config.invertAssignment,
            holdAssignment: patch.invertAssignment ?? config.invertAssignment,
          }
          : config
      )),
    });
  };
  const stepFootswitchAssignment = (field: FootswitchAssignmentField, direction: -1 | 1) => {
    if (
      selectedFootswitch === INVERT_MENU_EXIT_FOOTSWITCH_INDEX
      && field === 'invertAssignment'
    ) {
      return;
    }
    const currentValue = activeFootswitch[field];
    const currentIndex = FOOTSWITCH_ASSIGNMENT_OPTION_VALUES.indexOf(currentValue);
    const safeIndex = currentIndex >= 0 ? currentIndex : 0;
    const nextIndex = (safeIndex + direction + FOOTSWITCH_ASSIGNMENT_OPTION_VALUES.length) % FOOTSWITCH_ASSIGNMENT_OPTION_VALUES.length;
    const nextValue = FOOTSWITCH_ASSIGNMENT_OPTION_VALUES[nextIndex] ?? FOOTSWITCH_ASSIGNMENT_OPTION_VALUES[0];
    updateFootswitchAtIndex(selectedFootswitch, { [field]: nextValue });
  };
  const updateLedConfig = (patch: Partial<Pick<LedConfig, 'behaviorMode' | 'brightness' | 'whiteBalance' | 'animationsEnabled'>>) => {
    onLedConfigChange?.({
      ...ledConfig,
      ...patch,
    });
  };
  useEffect(() => {
    if (activePanel !== 'footswitch' || typeof window === 'undefined') {
      return undefined;
    }

    const leds = Array.from({ length: 5 }, (_, index) => ({
      led: index + 1,
      rgb: index === selectedFootswitch
        ? hexToRgb(deviceLedColor(resolvedFootswitchLedHexes[index] ?? selectedFootswitchLedHex))
        : [0, 0, 0] as [number, number, number],
    }));
    const detail: FootswitchUiModeDetail = {
      active: true,
      labels: ['-', '-', '-', '-', 'Back'],
      leds,
    };
    window.dispatchEvent(new CustomEvent<FootswitchUiModeDetail>(FOOTSWITCH_UI_MODE_EVENT, { detail }));

    return () => {
      window.dispatchEvent(new CustomEvent<FootswitchUiModeDetail>(FOOTSWITCH_UI_MODE_EVENT, {
        detail: { active: false },
      }));
    };
  }, [activePanel, resolvedFootswitchLedHexes, selectedFootswitch, selectedFootswitchLedHex]);

  const renderPanel = (): ReactNode => {
    if (activePanel === 'home') return null;
    if (activePanel === 'system') return <SystemSettings />;

    if (activePanel === 'tone3000') {
      return <Tone3000Account />;
    }

    if (activePanel === 'expression') {
      return <ExpressionControlSlide />;
    }

    if (activePanel === 'footswitch') {
      return (
        <div
          aria-label={SETTINGS_HOME_PRESENTATION[activePanel].title}
          className="settings-surface settings-footswitch"
        >
          <div className="settings-footswitch-layout">
            <div className="settings-footswitch-options">
              <section className="settings-switch-bank" aria-label="Choose footswitch">
                <span className="settings-control-label">Edit Footswitch</span>
                <div className="settings-switch-choices">
                  {footswitchConfig.switches.map((_, index) => {
                    const color = resolvedFootswitchLedHexes[index] ?? '#ff4000';
                    const isSelectedSwitch = selectedFootswitch === index;
                    return (
                      <button
                        key={index + 1}
                        type="button"
                        data-no-swipe="true"
                        onClick={() => setSelectedFootswitch(index)}
                        className="settings-switch-choice flex h-full w-full items-center justify-center rounded-[0.95rem] border text-[1.05rem] font-black text-white transition-all hover:brightness-110"
                        style={{
                          borderColor: isSelectedSwitch ? '#ececec' : 'rgba(255,255,255,0.18)',
                          backgroundColor: color,
                          color: switchNumberColor(color),
                        }}
                        aria-pressed={isSelectedSwitch}
                        aria-label={`Edit Footswitch ${index + 1}`}
                      >
                        {index + 1}
                      </button>
                    );
                  })}
                </div>
              </section>
              <section className="settings-led-global global-settings-surface" aria-label="Global LED settings">
                <div className="settings-led-brightness">
                  <div className="settings-control-label settings-global-heading"><span>LED Brightness</span><strong>{Math.round((ledConfig.brightness / LED_BRIGHTNESS_MAX) * 100)}%</strong><small className="global-settings-label">Global</small></div>
                  <SettingsSlider data-no-swipe="true" aria-label="LED brightness"
                    value={[ledConfig.brightness]}
                    onValueChange={([nextValue]) => updateLedConfig({
                      brightness: Math.max(LED_BRIGHTNESS_MIN, Math.min(LED_BRIGHTNESS_MAX, Math.round(nextValue ?? ledConfig.brightness))),
                    })}
                    min={LED_BRIGHTNESS_MIN} max={LED_BRIGHTNESS_MAX} step={1} />
                </div>
                {renderSlideToggleCard({ title: 'LED Behavior', value: ledConfig.behaviorMode === 'all' ? 'All On' : 'Active Only',
                  enabled: ledConfig.behaviorMode === 'active',
                  onClick: () => updateLedConfig({ behaviorMode: ledConfig.behaviorMode === 'all' ? 'active' : 'all' }),
                })}
                {renderSlideToggleCard({ title: 'LED Animations', value: ledConfig.animationsEnabled ? 'On' : 'Off',
                  enabled: ledConfig.animationsEnabled,
                  onClick: () => updateLedConfig({ animationsEnabled: !ledConfig.animationsEnabled }),
                })}
              </section>
            </div>
              <div className="settings-assignment-list">
                {([
                  { label: 'Press', field: 'assignment' as const, value: activeFootswitch.assignment },
                  { label: 'Invert', field: 'invertAssignment' as const, value: activeFootswitch.invertAssignment },
                ] satisfies Array<{ label: string; field: FootswitchAssignmentField; value: string }>).map(({ label, field, value }) => {
                  const isLockedInvertMenuAction = (
                    selectedFootswitch === INVERT_MENU_EXIT_FOOTSWITCH_INDEX
                    && field === 'invertAssignment'
                  );
                  const displayValue = isLockedInvertMenuAction ? INVERT_MENU_EXIT_ASSIGNMENT : value;

                  return (
                    <div
                      key={field}
                      className="grid min-h-0 grid-cols-[100px_minmax(0,1fr)_100px] overflow-hidden rounded-[1.35rem] border border-white/10 bg-black/24"
                    >
                    <button
                      type="button"
                      data-no-swipe="true"
                      onClick={() => stepFootswitchAssignment(field, -1)}
                      disabled={isLockedInvertMenuAction}
                      className="flex h-full items-center justify-center border-r border-white/10 bg-black/18 text-white/78 transition-all hover:bg-white/10 hover:text-white disabled:cursor-not-allowed disabled:opacity-35"
                      aria-label={`Previous ${label.toLowerCase()} function`}
                    >
                      <ChevronLeft className="h-10 w-10" aria-hidden="true" />
                    </button>
                    <Select.Root value={displayValue} onValueChange={nextValue => updateFootswitchAtIndex(selectedFootswitch, { [field]: nextValue })}>
                    <Select.Trigger disabled={isLockedInvertMenuAction} aria-label={`Choose ${label.toLowerCase()} function`} data-no-swipe="true" className="flex min-w-0 flex-col items-center justify-center px-7 text-center outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#F15025]">
                      <div className="settings-control-label">
                        {label}
                      </div>
                      <div className="settings-function-value mt-2 flex min-w-0 items-center justify-center gap-3 text-[1.85rem] font-black leading-none text-white">
                        {field !== 'assignment' ? (
                          <span
                            className="h-6 w-6 shrink-0 rounded-full border border-white/35 shadow-lg"
                            style={{ backgroundColor: colorPalettes.footswitch[footswitchAssignmentPaletteIndex(displayValue)] }}
                            aria-hidden="true"
                          />
                        ) : null}
                        <span className="truncate">
                          {displayValue}
                        </span>
                      </div>
                    <Select.Icon className="mt-3"><ChevronDown className="h-6 w-6" aria-hidden="true" /></Select.Icon></Select.Trigger>

                      <Select.Portal>
                        {/* Extend toward the selector by one 80px row while keeping the display edge inset. */}
                        <Select.Content position="popper" side="bottom" align="start" sideOffset={-72} collisionPadding={16}
                          className="z-[400] max-h-[var(--radix-select-content-available-height)] w-[max(320px,var(--radix-select-trigger-width))] max-w-[calc(100vw-32px)] overflow-hidden rounded-xl border border-white/25 bg-[#252525] text-white shadow-2xl">
                          <Select.Viewport className="max-h-[var(--radix-select-content-available-height)] overflow-y-auto overscroll-contain p-2 touch-pan-y" style={{ WebkitOverflowScrolling: 'touch' }}>
                            {FOOTSWITCH_ASSIGNMENT_OPTION_VALUES.map(option => (
                              <Select.Item key={option} value={option} className="relative flex min-h-20 cursor-pointer select-none items-center rounded-lg py-3 pl-4 pr-12 text-[1.75rem] font-medium outline-none data-[highlighted]:bg-[#F15025]/25 data-[state=checked]:bg-white/10">
                                <Select.ItemText>{option}</Select.ItemText>
                                <Select.ItemIndicator className="absolute right-4 text-[#ffb08f]"><Check className="h-6 w-6" /></Select.ItemIndicator>
                              </Select.Item>
                            ))}
                          </Select.Viewport>
                        </Select.Content>
                      </Select.Portal>
                    </Select.Root>
                    <button
                      type="button"
                      data-no-swipe="true"
                      onClick={() => stepFootswitchAssignment(field, 1)}
                      disabled={isLockedInvertMenuAction}
                      className="flex h-full items-center justify-center border-l border-white/10 bg-black/18 text-white/78 transition-all hover:bg-white/10 hover:text-white disabled:cursor-not-allowed disabled:opacity-35"
                      aria-label={`Next ${label.toLowerCase()} function`}
                    >
                      <ChevronRight className="h-10 w-10" aria-hidden="true" />
                    </button>
                    </div>
                  );
                })}
              </div>
          </div>
        </div>
      );
    }


    return (
      <div
        aria-label="Preferences"
        className="settings-surface settings-preferences"
      >
        <section className="settings-brightness-row global-settings-surface" aria-label="Global display settings">
          <div className="settings-preference-label"><Sun aria-hidden="true" /><span>Screen Brightness<small className="global-settings-label settings-global-label-block">Global</small></span></div>
          <SettingsSlider
            data-no-swipe="true"
            aria-label="Screen Brightness"
            aria-busy={isBrightnessBusy}
            value={[brightnessPercent]}
            onPointerDown={() => setIsBrightnessDragging(true)}
            onPointerCancel={() => {
              setIsBrightnessDragging(false);
              void applyPendingBrightness();
            }}
            onValueChange={([nextValue]) => {
              const nextBrightness = Math.max(MIN_BRIGHTNESS_PERCENT, Math.min(100, Math.round(nextValue ?? brightnessPercentRef.current)));
              brightnessPercentRef.current = nextBrightness;
              setBrightnessPercent(nextBrightness);
            }}
            onValueCommit={([nextValue]) => {
              const nextBrightness = Math.max(MIN_BRIGHTNESS_PERCENT, Math.min(100, Math.round(nextValue ?? brightnessPercentRef.current)));
              brightnessPercentRef.current = nextBrightness;
              setBrightnessPercent(nextBrightness);
              setIsBrightnessDragging(false);
              void applyPendingBrightness();
            }}
            min={MIN_BRIGHTNESS_PERCENT}
            max={100}
            step={1}
          />
          <span className="settings-brightness-value" aria-hidden="true">{brightnessPercent}%</span>
        </section>
        {brightnessStatus ? <p className="settings-status" role="status">{brightnessStatus}</p> : null}
        <div className="settings-preferences-grid">
          <div className="settings-preference-controls">
          <section className="settings-tuner-panel global-settings-surface" aria-label="Global tuner preferences">
            <button
              type="button"
              data-no-swipe="true"
              className="settings-preference-row settings-tuner-mode"
              role="switch"
              aria-label="Full screen tuner"
              aria-checked={tunerPreferences.mode === 'fullscreen'}
              onClick={() => onTunerPreferencesChange({ ...tunerPreferences, mode: tunerPreferences.mode === 'fullscreen' ? 'classic' : 'fullscreen' })}
            >
              <span className="settings-preference-label">Tuner Mode<small className="global-settings-label">Global</small></span>
              <span className="settings-preference-value">{tunerPreferences.mode === 'fullscreen' ? 'Full Screen' : 'Classic'}</span>
              <span className="settings-toggle" data-enabled={tunerPreferences.mode === 'fullscreen'} aria-hidden="true"><span /></span>
            </button>
            <div className="settings-tuner-model">
              <span className="settings-preference-label">Tuner Model</span>
              <div className="settings-model-stepper">
                <button type="button" data-no-swipe="true" onClick={() => onTunerPreferencesChange({ ...tunerPreferences, model: stepTunerModel(tunerPreferences.model, -1) })} aria-label="Previous Tuner Model"><ChevronLeft aria-hidden="true" /></button>
                <span className="settings-preference-value">{tunerModelLabel(tunerPreferences.model)}</span>
                <button type="button" data-no-swipe="true" onClick={() => onTunerPreferencesChange({ ...tunerPreferences, model: stepTunerModel(tunerPreferences.model, 1) })} aria-label="Next Tuner Model"><ChevronRight aria-hidden="true" /></button>
              </div>
            </div>
          </section>
          <section className="settings-keyboard-panel global-settings-surface" aria-label="Global keyboard preferences">
            <span className="settings-preference-label">Keyboard Layout<small className="global-settings-label">Global</small></span>
            <ChoiceStepper label="Keyboard Layout" options={keyboardLayouts} value={keyboardLayout} disabled={keyboardLayoutBusy} onChange={value => { void changeKeyboardLayout(value); }} />
            {keyboardLayoutError && <p role="status" className="settings-status">{keyboardLayoutError}</p>}
          </section>
          </div>
          <button type="button" data-no-swipe="true" onClick={onOpenMidiSettings} className="settings-midi-link" aria-label="Open MIDI map and help">
            <Cable aria-hidden="true" className="settings-midi-icon" />
            <span className="settings-midi-copy"><strong>MIDI Map &amp; Help</strong><span>Input settings, message mapping and guides</span></span>
            <ChevronRight aria-hidden="true" />
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="settings-screen h-full min-h-0">
      {activePanel === 'home' ? (
        <HomeOptionGrid
          label="Settings"
          options={SETTINGS_OPTIONS}
          solidTiles
          splitDestinationCards
          onOpen={onSelectPanel}
        />
      ) : activePanel === 'updates' || activePanel === 'usb' ? (
        <iframe ref={activePanel === 'updates' ? updatesFrame : undefined} key={activePanel} className="block h-full w-full border-0" title={deviceTitles[activePanel]}
          src={deviceService + '/?device=' + activePanel} />
      ) : (
        <div className="settings-panel" data-settings-panel={activePanel}>
          {renderPanel()}
        </div>
      )}
    </div>
  );
}
