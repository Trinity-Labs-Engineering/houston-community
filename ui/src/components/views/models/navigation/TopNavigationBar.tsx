/**
 * Overview: This file defines part of the components/TopBar.tsx module used by the app UI/runtime.
 */

import type { JamTempoControl } from '../../JamMode';import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowUpDown, ChevronLeft, ChevronRight, Home, ListFilter, Search, SlidersHorizontal, Settings, Music, Repeat, Play, Plus, Pencil, Trash2, X } from 'lucide-react';
import { findPluginById } from '../../../../lib/pluginRegistry';
import { FLAME_THEME_COLOR } from '../../../../lib/themeColorChoices';
import type { ViewMode } from '../AppShell';
import { MANAGER_HOME_PRESENTATION } from '../manager/managerHomePresentation';
import { UpdateNavigation, UpdatesButton, HomeWifiButton, SettingsDeviceControls, type DevicePage } from '../HomeDeviceControls';
import { NavbarStatusSurface } from './NavbarStatusSurface';
import { UTILITY_QUICK_ACTION_COLORS, NAVBAR_ACTION_COLORS, navbarActionColor, navbarActionStyle } from './quickActionPresentation';
import { MidiConnectorIcon } from '../preset-editor/MidiConnectorIcon';
import { MetronomeIcon } from '../../../icons/MetronomeIcon';
import { TuningForkIcon } from '../../../icons/TuningForkIcon';
import { MidiClockIndicator } from '../midi/MidiClockIndicator';
import { SaveChangesDialog, SaveChangesNameField } from '../ui/SaveChangesDialog';

// Type contract: describes structured data used by this module.
interface TopNavigationBarProps {
  currentView: ViewMode;
  jamTempoControl?: JamTempoControl | null;
  jamHelpOpen?: boolean;
  onJamHelpToggle?: () => void;
  openQuickControl?: TopNavigationQuickControlTarget | null;
  onQuickControlChange?: (target: TopNavigationQuickControlTarget | null) => void;
  isManageModeActive?: boolean;
  onManageModeChange?: (active: boolean) => void;
  onViewChange: (view: ViewMode) => void;
  /** Restores the caller that opened My Pedalboard, when one is available. */
  onPedalboardBack?: () => void;
  onHomeOpen?: () => void;
  onPluginBack?: () => void;
  hideAudioShortcuts?: boolean;
  onTunerOpen?: () => void;
  isTunerOpen: boolean;
  tunerFullScreenMode?: boolean;
  tunerModel?: string;
  onTunerModelStep?: (direction: -1 | 1) => void;
  onTunerFullScreenBack?: () => void;
  isRecorderOpen?: boolean;
  recorderAvailable?: boolean;
  onMixerToggle: () => void;
  isMixerOpen: boolean;
  showSetlistBackButton?: boolean;
  onSetlistBack?: () => void;
  showSongManagerBackButton?: boolean;
  onSongManagerBack?: () => void;
  showPresetManagerBackButton?: boolean;
  onPresetManagerBack?: () => void;
  showMidiBackButton?: boolean;
  onMidiBack?: () => void;
  onMidiClockOpen?: () => void;
  showManagerHomeBackButton?: boolean;
  managerHomeBackLabel?: string;
  onManagerHomeBack?: () => void;
  managerCenterLabel?: string;
  updatesFrame?: React.RefObject<HTMLIFrameElement | null>;
  onOpenSettingsDevice?: (page: DevicePage) => void;
  onOpenWifi?: () => void;
  wifiOpen?: boolean;
  onJamRecorderOpen?: () => void;
  onOpenPlugin?: (pluginId: string) => void;
  activeManagePage?: 'preset' | 'song' | 'setlist';
  isSettingsModeActive?: boolean;
  homePowerRef?: (node: HTMLDivElement | null) => void;
  isHomeNavigationActive?: boolean;
  pedalboardNumbers?: readonly (1 | 2 | 3 | 4 | 5)[];
  activePedalboardNumber?: 1 | 2 | 3 | 4 | 5;
  pedalboardNames?: Partial<Record<1 | 2 | 3 | 4 | 5, string>>;
  onPedalboardNumberChange?: (number: 1 | 2 | 3 | 4 | 5) => void;
  onPedalboardRename?: (number: 1 | 2 | 3 | 4 | 5, name: string) => void;
  onPedalboardAdd?: () => void;
  onMidiDevicesOpen?: () => void;
  onPedalboardRemoveRequest?: () => void;
  onSettingsModeOpen?: () => void;
  jamNavbarPrimaryText?: string;
  isJamStandalonePresetActive?: boolean;
  isJamSetlistActive?: boolean;
  canEditJamSetlistName?: boolean;
  jamExitPromptTarget?: 'home' | 'settings' | 'nam-mode' | null;
  jamExitSongName?: string;
  jamExitPromptError?: string;
  isJamSongSaving?: boolean;
  onJamExitSongNameChange?: (value: string) => void;
  onJamExitCancel?: () => void;
  onJamExitDiscard?: () => void;
  onJamExitSave?: () => void;
}

export type TopNavigationQuickControlTarget = 'recorder8' | 'tuner';
interface QuickControlPanelLayout {
  left: number;
  top: number;
  width: number;
}

interface SetlistNavbarState {
  isEditorActive: boolean;
  title: string;
  canPlayFirstSong: boolean;
}

interface ManagerNavbarControlsState {
  id: string;
  searchQuery: string;
  onSearchQueryChange: (value: string) => void;
  sortBy: string;
  sortDirection: 'asc' | 'desc';
  sortDirectionLabel: string;
  sortOptions: Array<{ value: string; label: string }>;
  onSortByChange: (value: string) => void;
  onToggleSortDirection: () => void;
  onCreate: () => void;
  createLabel: string;
  searchPlaceholder: string;
}

const RECORDER_PLUGIN = findPluginById('recorder8');
const TUNER_PLUGIN = findPluginById('tuner');
const RIGHT_NAV_GLYPH_COLOR = FLAME_THEME_COLOR;

function animateNavGlyph(
  element: Element | null,
  keyframes: Keyframe[],
  duration: number,
): void {
  if (
    !element
    || typeof element.animate !== 'function'
    || (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  ) {
    return;
  }

  element.getAnimations?.().forEach((animation) => animation.cancel());
  element.animate(keyframes, {
    duration,
    easing: 'ease-in-out',
  });
}

function animateMixerFaders(element: SVGSVGElement | null): void {
  if (
    !element
    || (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  ) {
    return;
  }

  const faderThumbs = Array.from(element.querySelectorAll('line')).slice(-3);
  const travel = [-3, 3, -2];
  faderThumbs.forEach((thumb, index) => {
    if (typeof thumb.animate !== 'function') {
      return;
    }
    thumb.getAnimations?.().forEach((animation) => animation.cancel());
    thumb.animate(
      [
        { transform: 'translateX(0)' },
        { transform: `translateX(${travel[index]}px)`, offset: 0.32 },
        { transform: `translateX(${-travel[index]}px)`, offset: 0.68 },
        { transform: 'translateX(0)' },
      ],
      {
        duration: 360,
        delay: index * 45,
        easing: 'ease-in-out',
      },
    );
  });
}

function normaliseSetlistNavbarState(source: unknown): SetlistNavbarState {
  if (!source || typeof source !== 'object') {
    return {
      isEditorActive: false,
      title: 'New Setlist',
      canPlayFirstSong: false,
    };
  }

  const raw = source as Partial<SetlistNavbarState>;
  return {
    isEditorActive: Boolean(raw.isEditorActive),
    title: typeof raw.title === 'string' ? raw.title : 'New Setlist',
    canPlayFirstSong: Boolean(raw.canPlayFirstSong),
  };
}

/**
 * Handle TopBar behavior for this module.
 */
export const TopNavigationBar = memo(function TopNavigationBar({
  currentView,
  openQuickControl = null,
  onQuickControlChange,
  isManageModeActive = false,
  onManageModeChange,
  onViewChange,
  onPedalboardBack,
  onHomeOpen,
  onPluginBack,
  hideAudioShortcuts = false,
  onTunerOpen,
  isTunerOpen,
  tunerFullScreenMode = false,
  tunerModel = 'Classic',
  onTunerModelStep,
  onTunerFullScreenBack,
  isRecorderOpen = false,
  recorderAvailable = false,
  onMixerToggle,
  isMixerOpen,
  showSetlistBackButton,
  onSetlistBack,
  showSongManagerBackButton,
  onSongManagerBack,
  showPresetManagerBackButton,
  onPresetManagerBack,
  showMidiBackButton = false,
  onMidiBack,
  onMidiClockOpen,
  showManagerHomeBackButton = false,
  managerHomeBackLabel = 'Back to manager home',
  onManagerHomeBack,
  managerCenterLabel = '',
  updatesFrame,
  onOpenSettingsDevice,
  onOpenWifi,
  wifiOpen = false,
  onJamRecorderOpen,
  onOpenPlugin,
  activeManagePage = 'preset',
  isSettingsModeActive = false,
  homePowerRef,
  isHomeNavigationActive = false,
  pedalboardNumbers = [1],
  activePedalboardNumber = 1,
  pedalboardNames = {},
  onPedalboardNumberChange,
  onPedalboardRename,
  onPedalboardAdd,
  onMidiDevicesOpen,
  onPedalboardRemoveRequest,
  onSettingsModeOpen,
  jamHelpOpen = false,
  jamTempoControl,
  onJamHelpToggle,
  jamNavbarPrimaryText,
  isJamStandalonePresetActive = false,
  isJamSetlistActive = false,
  canEditJamSetlistName = false,
  jamExitPromptTarget = null,
  jamExitSongName = '',
  jamExitPromptError = '',
  isJamSongSaving = false,
  onJamExitSongNameChange,
  onJamExitCancel,
  onJamExitDiscard,
  onJamExitSave,
}: TopNavigationBarProps) {
  const JamPageIcon = isJamStandalonePresetActive
    ? MidiConnectorIcon
    : isJamSetlistActive ? MANAGER_HOME_PRESENTATION.setlist.icon : Music;
  const canEditJamTitle = canEditJamSetlistName && !isJamStandalonePresetActive;
  const isSettingsMode = currentView === 'settings' || isSettingsModeActive;

  const recorderButtonRef = useRef<HTMLDivElement | null>(null);
  const mixerButtonRef = useRef<HTMLDivElement | null>(null);
  const tunerButtonRef = useRef<HTMLDivElement | null>(null);
  const homeIconRef = useRef<SVGSVGElement | null>(null);
  const settingsIconRef = useRef<SVGSVGElement | null>(null);
  const jamIconRef = useRef<SVGSVGElement | null>(null);
  const recorderIconRef = useRef<SVGSVGElement | null>(null);
  const mixerIconRef = useRef<SVGSVGElement | null>(null);
  const tunerIconRef = useRef<SVGSVGElement | null>(null);
  const quickControlTapTimerRef = useRef<{ timerId: number; target: TopNavigationQuickControlTarget } | null>(null);
  const [quickControlPanelLayout, setQuickControlPanelLayout] = useState<QuickControlPanelLayout | null>(null);
  const [setlistNavbarState, setSetlistNavbarState] = useState<SetlistNavbarState>({
    isEditorActive: false,
    title: 'New Setlist',
    canPlayFirstSong: false,
  });
  const [isEditingSetlistTitle, setIsEditingSetlistTitle] = useState(false);
  const [boardMenuOpen, setBoardMenuOpen] = useState(false);
  const [isEditingPedalboardTitle, setIsEditingPedalboardTitle] = useState(false);
  const activePedalboardTitle = pedalboardNames[activePedalboardNumber]?.trim()
    || `My Pedalboard ${activePedalboardNumber}`;
  const [pedalboardTitleDraft, setPedalboardTitleDraft] = useState(activePedalboardTitle);
  const [managerNavbarControls, setManagerNavbarControls] = useState<ManagerNavbarControlsState | null>(null);
  const RecorderWidgetControls = RECORDER_PLUGIN?.WidgetControls ?? null;
  const TunerWidgetControls = TUNER_PLUGIN?.WidgetControls ?? null;

  const clearQuickControlTapTimer = useCallback(() => {
    if (quickControlTapTimerRef.current !== null) {
      window.clearTimeout(quickControlTapTimerRef.current.timerId);
      quickControlTapTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      clearQuickControlTapTimer();
    };
  }, [clearQuickControlTapTimer]);

  useEffect(() => {
    if (!openQuickControl) {
      setQuickControlPanelLayout(null);
      return undefined;
    }

    const updateQuickControlPanelLayout = () => {
      const recorderElement = recorderButtonRef.current;
      const mixerElement = mixerButtonRef.current;
      const tunerElement = tunerButtonRef.current;
      if (!mixerElement || !tunerElement) {
        return;
      }

      const recorderRect = recorderElement?.getBoundingClientRect() ?? null;
      const mixerRect = mixerElement.getBoundingClientRect();
      const tunerRect = tunerElement.getBoundingClientRect();
      const left = openQuickControl === 'recorder8'
        ? (recorderRect?.left ?? Math.max(12, mixerRect.left - mixerRect.width - 8))
        : mixerRect.left;
      const right = openQuickControl === 'recorder8'
        ? mixerRect.right
        : tunerRect.right;
      setQuickControlPanelLayout({
        left,
        top: tunerRect.bottom + 12,
        width: Math.max(right - left, tunerRect.width * 2),
      });
    };

    updateQuickControlPanelLayout();
    window.addEventListener('resize', updateQuickControlPanelLayout);
    window.addEventListener('scroll', updateQuickControlPanelLayout, true);

    return () => {
      window.removeEventListener('resize', updateQuickControlPanelLayout);
      window.removeEventListener('scroll', updateQuickControlPanelLayout, true);
    };
  }, [openQuickControl]);

  useEffect(() => {
    const applyNavbarState = (value: unknown) => {
      setSetlistNavbarState(normaliseSetlistNavbarState(value));
    };

    applyNavbarState((window as any).__setlistNavbarState);

    const handleSetlistNavbarStateChange = (event: Event) => {
      applyNavbarState((event as CustomEvent).detail);
    };

    window.addEventListener('setlist-navbar-state-change', handleSetlistNavbarStateChange as EventListener);
    return () => {
      window.removeEventListener('setlist-navbar-state-change', handleSetlistNavbarStateChange as EventListener);
    };
  }, []);

  useEffect(() => {
    const handleManagerNavbarControlsChange = (event: Event) => {
      setManagerNavbarControls((event as CustomEvent<ManagerNavbarControlsState | null>).detail);
    };

    setManagerNavbarControls((window as any).__managerNavbarControls ?? null);
    window.addEventListener('manager-navbar-controls-change', handleManagerNavbarControlsChange as EventListener);
    return () => {
      window.removeEventListener('manager-navbar-controls-change', handleManagerNavbarControlsChange as EventListener);
    };
  }, []);

  const closeQuickControls = useCallback(() => {
    clearQuickControlTapTimer();
    onQuickControlChange?.(null);
  }, [clearQuickControlTapTimer, onQuickControlChange]);

  const handleSetlistNavbarPlayFirstSong = useCallback(() => {
    const handler = (window as any).__setlistNavbarPlayFirstSongHandler;
    if (typeof handler === 'function') {
      handler();
    }
  }, []);

  const handleSetlistNavbarAddSong = useCallback(() => {
    const handler = (window as any).__setlistNavbarAddSongHandler;
    if (typeof handler === 'function') {
      handler();
    }
  }, []);

  const setSetlistNavbarTitle = useCallback((value: string) => {
    setSetlistNavbarState((current) => ({ ...current, title: value }));
    const handler = (window as any).__setlistNavbarSetTitleHandler;
    if (typeof handler === 'function') {
      handler(value);
    }
  }, []);

  const handleQuickControlButtonClick = useCallback((
    target: TopNavigationQuickControlTarget,
    widgetAvailable: boolean,
    onOpenPage?: () => void,
  ) => {
    if (!widgetAvailable) {
      onOpenPage?.();
      return;
    }

    const pendingTap = quickControlTapTimerRef.current;
    if (pendingTap && pendingTap.target === target) {
      clearQuickControlTapTimer();
      onQuickControlChange?.(null);
      onOpenPage?.();
      return;
    }

    clearQuickControlTapTimer();
    const shouldClose = openQuickControl === target;
    quickControlTapTimerRef.current = {
      target,
      timerId: window.setTimeout(() => {
        quickControlTapTimerRef.current = null;
        onQuickControlChange?.(shouldClose ? null : target);
      }, 220),
    };
  }, [clearQuickControlTapTimer, onQuickControlChange, openQuickControl]);

  const handleRecorderButtonClick = useCallback(() => {
    handleQuickControlButtonClick('recorder8', Boolean(RecorderWidgetControls), onJamRecorderOpen);
  }, [RecorderWidgetControls, handleQuickControlButtonClick, onJamRecorderOpen]);

  const handleTunerButtonClick = useCallback(() => {
    if (tunerFullScreenMode) {
      onQuickControlChange?.(null);
      onTunerOpen?.();
      return;
    }
    handleQuickControlButtonClick('tuner', Boolean(TunerWidgetControls), onTunerOpen);
  }, [TunerWidgetControls, handleQuickControlButtonClick, onQuickControlChange, onTunerOpen, tunerFullScreenMode]);

  const handleRecorderOpenFromWidget = useCallback(() => {
    onJamRecorderOpen?.();
  }, [onJamRecorderOpen]);

  const handleTunerOpenFromWidget = useCallback(() => {
    onTunerOpen?.();
  }, [onTunerOpen]);

  const handleRecorderWidgetOpen = useCallback(() => {
    handleRecorderOpenFromWidget();
  }, [handleRecorderOpenFromWidget]);

  const handleTunerWidgetOpen = useCallback(() => {
    handleTunerOpenFromWidget();
  }, [handleTunerOpenFromWidget]);

  const recorderButtonActive = isRecorderOpen || openQuickControl === 'recorder8';
  const tunerButtonActive = isTunerOpen || openQuickControl === 'tuner';

  const orangeActiveSegmentStyle = {
    backgroundColor: RIGHT_NAV_GLYPH_COLOR,
    color: 'var(--app-surface)',
  };
  const inactiveSegmentStyle = {
    backgroundColor: 'transparent',
    color: '#FFFFFF',
  };
  const rightNavActionStyle = navbarActionStyle;
  const recorderQuickControls = !isSettingsMode && !isManageModeActive && openQuickControl === 'recorder8' && currentView !== 'jam'
    ? {
        title: 'Recorder Controls',
        WidgetControls: RecorderWidgetControls,
        onOpenPlugin: handleRecorderWidgetOpen,
      }
    : null;
  const showTunerPopup =
    !isSettingsMode &&
    openQuickControl === 'tuner' &&
    currentView !== 'jam' &&
    Boolean(TunerWidgetControls);
  const highlightedButtons = new Set<string>();
  const pushHighlightedButton = (id: string, active: boolean) => {
    if (active && highlightedButtons.size < 2) {
      highlightedButtons.add(id);
    }
  };

  if (isSettingsMode) {
    pushHighlightedButton('settings', true);
  } else if (isManageModeActive) {
    pushHighlightedButton('manage', true);
    pushHighlightedButton(activeManagePage, true);
  } else {
    pushHighlightedButton('jam', currentView === 'jam');
    pushHighlightedButton('settings', currentView === 'settings');
    pushHighlightedButton('mixer', isMixerOpen);
    pushHighlightedButton('record', recorderButtonActive);
    pushHighlightedButton('tuner', tunerButtonActive);
  }

  const leftNavButtonStyle = (id: string) => (highlightedButtons.has(id) ? orangeActiveSegmentStyle : inactiveSegmentStyle);

  const handleBackClick = useCallback(() => {
    if (currentView === 'plugin') {
      if (onPluginBack) {
        onPluginBack();
      } else {
        onViewChange('presets');
      }
      return;
    }

    // Priority order: Setlist > Song Manager > Preset Manager
    if (showSetlistBackButton && onSetlistBack) {
      if ((window as any).__setlistBackHandler) {
        (window as any).__setlistBackHandler();
      }
      setTimeout(() => {
        onSetlistBack();
      }, 0);
      return;
    }

    if (showSongManagerBackButton && onSongManagerBack) {
      if ((window as any).__songManagerBackHandler) {
        (window as any).__songManagerBackHandler();
      }
      setTimeout(() => {
        onSongManagerBack();
      }, 0);
      return;
    }

    if (showPresetManagerBackButton && onPresetManagerBack) {
      if ((window as any).__presetManagerBackHandler) {
        (window as any).__presetManagerBackHandler();
      }
      setTimeout(() => {
        onPresetManagerBack();
      }, 0);
      return;
    }

    if (showMidiBackButton && onMidiBack) {
      onMidiBack();
      return;
    }

    if (currentView === 'pedalboard' && onPedalboardBack) {
      onPedalboardBack();
      return;
    }

    if (currentView !== 'presets') {
      onViewChange('presets');
    }
  }, [
    currentView,
    onJamRecorderOpen,
    onPresetManagerBack,
    onPluginBack,
      onSetlistBack,
    onSongManagerBack,
    onViewChange,
    showMidiBackButton,
    onMidiBack,
    onPedalboardBack,
    showPresetManagerBackButton,
    showSetlistBackButton,
    showSongManagerBackButton,
  ]);

  const showPageBackButton = !showManagerHomeBackButton && (
    currentView === 'pedalboard' || currentView === 'plugin' || currentView === 'midi'
  );
  const centerPedalboardHeader = currentView === 'pedalboard' && !isSettingsMode;
  const showSetlistEditorNav = currentView === 'setlist' && setlistNavbarState.isEditorActive && !showSetlistBackButton;
  const setlistCenterTitle = setlistNavbarState.title.trim() || 'New Setlist';
  const jamHomeButtonStyle = isHomeNavigationActive && !isSettingsMode
    ? orangeActiveSegmentStyle
    : inactiveSegmentStyle;
  const jamLayoutCenterLabel = showSetlistEditorNav ? setlistCenterTitle : managerCenterLabel.trim();
  const jamCenterName = jamNavbarPrimaryText?.trim()
    || (isJamStandalonePresetActive ? 'Untitled Preset' : isJamSetlistActive ? 'Untitled Setlist' : 'New Song');
  const jamCenterPrimaryText = `${isJamStandalonePresetActive ? 'Preset' : isJamSetlistActive ? 'Setlist' : 'Song'}: ${jamCenterName}`;

  useEffect(() => {
    if (!showSetlistEditorNav) {
      setIsEditingSetlistTitle(false);
    }
  }, [showSetlistEditorNav]);

  useEffect(() => {
    setPedalboardTitleDraft(activePedalboardTitle);
    setIsEditingPedalboardTitle(false);
    setBoardMenuOpen(false);
  }, [activePedalboardNumber, activePedalboardTitle]);

  useEffect(() => { setBoardMenuOpen(false); }, [currentView]);
  useEffect(() => {
    if (!boardMenuOpen) return;
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape') setBoardMenuOpen(false); };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [boardMenuOpen]);

  const commitPedalboardTitle = useCallback(() => {
    const nextTitle = pedalboardTitleDraft.trim();
    if (nextTitle && nextTitle !== activePedalboardTitle) {
      onPedalboardRename?.(activePedalboardNumber, nextTitle);
    } else {
      setPedalboardTitleDraft(activePedalboardTitle);
    }
    setIsEditingPedalboardTitle(false);
    setBoardMenuOpen(false);
  }, [activePedalboardNumber, activePedalboardTitle, onPedalboardRename, pedalboardTitleDraft]);

  // Render the UI tree for the current state and props.
  return (
    <header data-houston-navbar
      className="relative h-20 backdrop-blur-xl border-b"
      style={{
        backgroundColor: 'var(--app-surface)',
        borderColor: 'var(--app-topbar-border)',
        color: 'var(--app-topbar-text)',
      }}
    >
      {currentView === 'tuner-fullscreen' ? (
        <nav className="flex h-full min-w-0 items-stretch pr-3" aria-label="Full screen tuner controls">
          <button
            type="button"
            data-page-back={Boolean(onTunerFullScreenBack) || undefined}
            onClick={onTunerFullScreenBack}
            aria-label="Exit full screen tuner"
            title="Back"
            className="flex h-full w-20 min-w-0 items-center justify-center border-r transition-colors hover:bg-white/5"
            style={{ ...inactiveSegmentStyle, borderColor: 'var(--app-topbar-border)' }}
          >
            <ArrowLeft className="h-8 w-8" />
          </button>
          <button
            type="button"
            onClick={() => onTunerModelStep?.(-1)}
            disabled={!onTunerModelStep}
            aria-label="Previous Tuner Model"
            title="Previous Tuner Model"
            className="flex h-full w-20 min-w-0 items-center justify-center border-r transition-colors hover:bg-white/5 disabled:opacity-35"
            style={{ ...inactiveSegmentStyle, borderColor: 'var(--app-topbar-border)' }}
          >
            <ChevronLeft className="h-8 w-8" />
          </button>
          <NavbarStatusSurface
            centerInNav
            className="min-w-0 h-full flex-1 flex flex-col items-center justify-center px-4 text-center"
            style={{ borderColor: 'var(--app-topbar-border)' }}
          >
            <span className="max-w-full truncate text-[0.68rem] font-black uppercase tracking-[0.18em] text-white/42">Tuner Model</span>
            <span className="max-w-full truncate text-[1.65rem] font-black uppercase leading-tight">{tunerModel}</span>
          </NavbarStatusSurface>
          <button
            type="button"
            onClick={() => onTunerModelStep?.(1)}
            disabled={!onTunerModelStep}
            aria-label="Next Tuner Model"
            title="Next Tuner Model"
            className="flex h-full w-20 min-w-0 items-center justify-center border-l border-r transition-colors hover:bg-white/5 disabled:opacity-35"
            style={{ ...inactiveSegmentStyle, borderColor: 'var(--app-topbar-border)' }}
          >
            <ChevronRight className="h-8 w-8" />
          </button>
        </nav>
      ) : (
        <nav
          className="flex h-full min-w-0 items-stretch pr-3"
        >
          {showManagerHomeBackButton ? (
            <button
              onClick={() => {
                onQuickControlChange?.(null);
                if (onManagerHomeBack) {
                  onManagerHomeBack();
                  return;
                }
                if (currentView === 'setlist') {
                  onViewChange('presets');
                  return;
                }
                onPresetManagerBack?.();
              }}
              data-page-back
              aria-label={managerHomeBackLabel}
              title={managerHomeBackLabel}
              className="h-full w-20 min-w-0 flex items-center justify-center transition-colors hover:bg-white/5 border-r"
              style={{
                ...inactiveSegmentStyle,
                borderColor: 'var(--app-topbar-border)',
              }}
            >
              <ArrowLeft className="h-8 w-8" />
            </button>
          ) : (
            <button
              onPointerDown={() => {
                if (!showPageBackButton && currentView !== 'jam') {
                  animateNavGlyph(
                    homeIconRef.current,
                    [
                      { transform: 'translateY(0)' },
                      { transform: 'translateY(-5px)', offset: 0.38 },
                      { transform: 'translateY(0)', offset: 0.7 },
                      { transform: 'translateY(-2px)', offset: 0.84 },
                      { transform: 'translateY(0)' },
                    ],
                    340,
                  );
                }
              }}
              onClick={() => {
                if (showPageBackButton) {
                  handleBackClick();
                  return;
                }
                onManageModeChange?.(false);
                onQuickControlChange?.(null);
                if (onHomeOpen) {
                  onHomeOpen();
                  return;
                }
                onViewChange('presets');
              }}
              data-page-back={showPageBackButton || currentView === 'jam' || undefined}
              aria-label={showPageBackButton || currentView === 'jam' ? 'Back' : 'Home'}
              title={showPageBackButton || currentView === 'jam' ? 'Back' : 'Home'}
              className="h-full w-20 min-w-0 flex items-center justify-center transition-colors hover:bg-white/5 border-r"
              style={{
                ...(showPageBackButton ? inactiveSegmentStyle : jamHomeButtonStyle),
                borderColor: 'var(--app-topbar-border)',
              }}
            >
              {showPageBackButton || currentView === 'jam' ? (
                <ArrowLeft className="h-8 w-8" />
              ) : (
                <Home ref={homeIconRef} className="h-8 w-8" style={{ transformOrigin: 'center' }} />
              )}
            </button>
          )}
          <button
            onPointerDown={() => {
              animateNavGlyph(
                settingsIconRef.current,
                [{ transform: 'rotate(0deg)' }, { transform: 'rotate(360deg)' }],
                420,
              );
            }}
            onClick={() => {
              onQuickControlChange?.(null);
              const setlistSettingsHandler = (window as any).__setlistOpenSettingsHandler;
              if (currentView === 'setlist' && typeof setlistSettingsHandler === 'function' && setlistSettingsHandler() !== false) {
                return;
              }
              if (onSettingsModeOpen) {
                onSettingsModeOpen();
                return;
              }
              onViewChange('settings');
            }}
            aria-label="Settings"
            title="Settings"
            className="h-full w-20 min-w-0 flex items-center justify-center transition-colors hover:bg-white/5 border-r"
            style={{
              ...leftNavButtonStyle('settings'),
              borderColor: 'var(--app-topbar-border)',
            }}
          >
            <Settings ref={settingsIconRef} className="h-8 w-8" style={{ transformOrigin: 'center' }} />
          </button>
          <button
            onPointerDown={() => {
              animateNavGlyph(
                jamIconRef.current,
                [{ transform: 'rotateY(0deg)' }, { transform: 'rotateY(360deg)' }],
                440,
              );
            }}
            onClick={() => {
              onQuickControlChange?.(null);
              onManageModeChange?.(false);
              onViewChange('jam');
            }}
            aria-label="Jam Page"
            title="Jam Page"
            className="h-full w-20 min-w-0 flex items-center justify-center transition-colors hover:bg-white/5 border-r"
            style={{
              ...leftNavButtonStyle('jam'),
              borderColor: 'var(--app-topbar-border)',
            }}
          >
            <JamPageIcon ref={jamIconRef} className="h-8 w-8" style={{ transformOrigin: 'center' }} />
          </button>
          {currentView === 'jam' && jamTempoControl ? (
            <button type="button" onClick={jamTempoControl.onEdit}
              aria-label={`Song BPM: ${jamTempoControl.bpm ?? 'unset'}`}
              className="navbar-tempo flex h-full w-20 shrink-0 flex-col items-center justify-center gap-1 text-lg font-bold leading-none tabular-nums hover:bg-white/5"
              style={{ ...inactiveSegmentStyle, borderColor: 'var(--app-topbar-border)' }}>
              <MetronomeIcon aria-hidden="true" className="h-8 w-8" />
              <span>{jamTempoControl.bpm ?? '–'}</span>
            </button>
          ) : null}
          {showSetlistEditorNav ? (
            <button
              onClick={handleSetlistNavbarPlayFirstSong}
              aria-label="Play First Song"
              title={setlistNavbarState.canPlayFirstSong ? 'Play First Song' : 'Add a Song to Play'}
              disabled={!setlistNavbarState.canPlayFirstSong}
              className="h-full w-20 min-w-0 flex items-center justify-center transition-colors hover:bg-white/5 border-r disabled:cursor-not-allowed"
              style={{
                borderColor: 'var(--app-topbar-border)',
                ...inactiveSegmentStyle,
                color: setlistNavbarState.canPlayFirstSong
                  ? '#FFFFFF'
                  : 'var(--app-text-muted)',
              }}
            >
              <Play className="h-8 w-8" />
            </button>
          ) : null}

          <NavbarStatusSurface
            centerInNav={currentView !== 'midi' && !managerNavbarControls}
            minimumTitleWidth={homePowerRef ? 60 : undefined}
            className="min-w-0 h-full flex-1 flex items-center justify-center px-4"
            style={{
              borderColor: 'var(--app-topbar-border)',
            }}
          >
            {currentView === 'midi' ? (
              <MidiClockIndicator onClick={onMidiClockOpen} />
            ) : managerNavbarControls ? (
              <div className="relative flex h-full w-full min-w-0 items-center">
                <Search className="pointer-events-none absolute left-6 h-6 w-6 text-white/45" aria-hidden="true" />
                <input
                  type="search"
                  value={managerNavbarControls.searchQuery}
                  onChange={(event) => managerNavbarControls.onSearchQueryChange(event.target.value)}
                  placeholder={managerNavbarControls.searchPlaceholder}
                  className="h-full w-full bg-transparent pl-16 pr-14 text-[1.55rem] placeholder:text-white/30 focus:outline-none"
                  style={{ color: 'var(--app-topbar-text)' }}
                  aria-label={managerNavbarControls.searchPlaceholder}
                />
                {managerNavbarControls.searchQuery ? (
                  <button
                    type="button"
                    onClick={() => managerNavbarControls.onSearchQueryChange('')}
                    className="absolute right-4 flex h-9 w-9 items-center justify-center rounded-full transition-colors hover:bg-white/10"
                    aria-label="Clear search"
                  >
                    <X className="h-5 w-5 text-white/55" />
                  </button>
                ) : null}
              </div>
            ) : showSetlistEditorNav ? (
              isEditingSetlistTitle ? (
                <input
                  type="text"
                  value={setlistNavbarState.title}
                  onChange={(event) => setSetlistNavbarTitle(event.target.value)}
                  onBlur={() => setIsEditingSetlistTitle(false)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      (event.currentTarget as HTMLInputElement).blur();
                    }
                    if (event.key === 'Escape') {
                      setIsEditingSetlistTitle(false);
                    }
                  }}
                  maxLength={32}
                  autoFocus
                  className="w-full rounded-xl px-4 py-2 text-center text-[1.90rem] font-medium [font-family:var(--font-display)] focus:outline-none"
                  style={{
                    backgroundColor: 'rgba(255, 255, 255, 0.08)',
                    border: '1px solid rgba(var(--app-highlight-rgb), 0.5)',
                    color: 'var(--app-topbar-text)',
                  }}
                />
              ) : (
                <button
                  type="button"
                  onClick={() => setIsEditingSetlistTitle(true)}
                  className="flex h-full w-full items-center justify-center truncate px-4 text-[1.90rem] font-medium [font-family:var(--font-display)] transition-colors hover:bg-white/5"
                  style={{ color: 'var(--app-topbar-text)' }}
                  title={setlistCenterTitle}
                >
                  {setlistCenterTitle}
                </button>
              )
            ) : centerPedalboardHeader ? (
              isEditingPedalboardTitle ? (
                <input
                  type="text"
                  value={pedalboardTitleDraft}
                  onChange={(event) => setPedalboardTitleDraft(event.target.value)}
                  onBlur={commitPedalboardTitle}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.currentTarget.blur();
                    } else if (event.key === 'Escape') {
                      setPedalboardTitleDraft(activePedalboardTitle);
                      setIsEditingPedalboardTitle(false);
                    }
                  }}
                  maxLength={32}
                  autoFocus
                  aria-label="Pedalboard name"
                  className="w-full rounded-xl px-4 py-2 text-center text-[1.90rem] font-medium [font-family:var(--font-display)] focus:outline-none"
                  style={{
                    backgroundColor: 'rgba(255, 255, 255, 0.08)',
                    border: '1px solid rgba(241, 80, 37, 0.65)',
                    color: 'var(--app-topbar-text)',
                  }}
                />
              ) : (
                <button
                  type="button"
                  onClick={() => setIsEditingPedalboardTitle(true)}
                  aria-label={`Rename ${activePedalboardTitle}`}
                  className="flex h-full w-full items-center justify-center gap-2 truncate px-4 text-[1.90rem] font-medium [font-family:var(--font-display)] transition-colors hover:bg-white/5"
                  title={`Rename ${activePedalboardTitle}`}
                >
                  <span className="truncate">{activePedalboardTitle}</span>
                  <Pencil className="h-5 w-5 shrink-0" style={{ color: FLAME_THEME_COLOR }} aria-hidden="true" />
                </button>
              )
            ) : jamLayoutCenterLabel ? (
              <span className="truncate text-[1.90rem] font-medium [font-family:var(--font-display)] whitespace-nowrap">{jamLayoutCenterLabel}</span>
            ) : currentView === 'jam' ? (
              <button
                type="button"
                aria-label={canEditJamTitle ? 'Edit Setlist Name' : undefined}
                disabled={!canEditJamTitle}
                onClick={() => {
                  const handler = (window as any).__jamOpenSetlistSettings;
                  if (typeof handler === 'function') {
                    handler();
                  }
                }}
                className="flex h-full w-full flex-col items-center justify-center px-4 text-center transition-colors hover:bg-white/5 disabled:cursor-default disabled:hover:bg-transparent"
                style={{ color: 'var(--app-topbar-text)' }}
                title={canEditJamTitle ? 'Edit Setlist Name' : jamCenterPrimaryText}
              >
                <span className="flex max-w-full min-w-0 items-center justify-center gap-2">
                  <span className="truncate text-[1.5rem] font-semibold leading-tight">{jamCenterPrimaryText}</span>
                  {canEditJamTitle ? (
                    <Pencil
                      className="h-5 w-5 shrink-0"
                      style={{ color: FLAME_THEME_COLOR }}
                      aria-hidden="true"
                    />
                  ) : null}
                </span>
                {canEditJamTitle ? (
                  <span className="truncate text-[0.95rem] font-medium leading-tight text-white/55">Edit Setlist Name</span>
                ) : null}
              </button>
            ) : null}
          </NavbarStatusSurface>

          {showSetlistEditorNav ? (
            <div className="min-w-0 h-full w-20">
              <button
                onClick={handleSetlistNavbarAddSong}
                aria-label="Add Song"
                title="Add Song"
                className="h-full min-w-0 flex items-center justify-center transition-colors hover:bg-white/5 border-r w-full"
                style={{
                  borderColor: 'var(--app-topbar-border)',
                  ...inactiveSegmentStyle,
                }}
              >
                <Plus className="h-8 w-8" />
              </button>
            </div>
          ) : null}

          {homePowerRef ? (
            <div className="flex h-full shrink-0 items-center [--navbar-size:85px] min-[800px]:[--navbar-size:90px] min-[900px]:[--navbar-size:100px]">
              {onOpenSettingsDevice && <UpdatesButton onClick={() => onOpenSettingsDevice('updates')} />}
              {onOpenWifi && <HomeWifiButton onOpen={onOpenWifi} open={wifiOpen} />}
              <div ref={homePowerRef} role="group" aria-label="Power" className="relative flex h-full shrink-0 items-center" />
            </div>
          ) : updatesFrame ? <UpdateNavigation frame={updatesFrame} /> : onOpenSettingsDevice ? <SettingsDeviceControls onSelect={onOpenSettingsDevice} onOpenWifi={onOpenWifi} wifiOpen={wifiOpen} /> : managerNavbarControls ? (
            <>
              <div className="flex h-full w-28 min-w-0 items-center justify-center">
                <button
                  type="button"
                  onClick={() => {
                    const currentIndex = managerNavbarControls.sortOptions.findIndex((option) => option.value === managerNavbarControls.sortBy);
                    const nextOption = managerNavbarControls.sortOptions[(currentIndex + 1) % managerNavbarControls.sortOptions.length];
                    if (nextOption) managerNavbarControls.onSortByChange(nextOption.value);
                  }}
                  className="navbar-action flex h-16 w-24 shrink-0 flex-col items-center justify-center rounded-xl transition-[filter,transform,box-shadow] hover:brightness-110 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
                  style={rightNavActionStyle(UTILITY_QUICK_ACTION_COLORS.recorder, false)}
                  aria-label="Change sort field"
                  title={`Sort by: ${managerNavbarControls.sortOptions.find((option) => option.value === managerNavbarControls.sortBy)?.label.replace('Sort: ', '') ?? managerNavbarControls.sortBy}`}
                >
                  <ListFilter className="h-6 w-6" aria-hidden="true" />
                  <span className="mt-0.5 max-w-[5rem] truncate text-[0.75rem] font-semibold leading-tight">
                    {managerNavbarControls.sortOptions.find((option) => option.value === managerNavbarControls.sortBy)?.label.replace('Sort: ', '')}
                  </span>
                </button>
              </div>
              <div className="flex h-full w-28 min-w-0 items-center justify-center">
                <button
                  type="button"
                  onClick={managerNavbarControls.onToggleSortDirection}
                  className="navbar-action flex h-16 w-24 shrink-0 flex-col items-center justify-center rounded-xl transition-[filter,transform,box-shadow] hover:brightness-110 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
                  style={rightNavActionStyle(NAVBAR_ACTION_COLORS[2], false)}
                  aria-label="Reverse sort order"
                  title={`Sort Order: ${managerNavbarControls.sortDirectionLabel}`}
                >
                  <ArrowUpDown className="h-6 w-6" aria-hidden="true" />
                  <span className="mt-0.5 max-w-[5rem] truncate text-[0.75rem] font-semibold leading-tight">{managerNavbarControls.sortDirectionLabel}</span>
                </button>
              </div>
              <div className="flex h-full w-20 min-w-0 items-center justify-center">
                <button
                  type="button"
                  onClick={managerNavbarControls.onCreate}
                  className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full transition-[filter,transform,box-shadow] hover:brightness-110 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
                  style={rightNavActionStyle(NAVBAR_ACTION_COLORS[3], false)}
                  aria-label={managerNavbarControls.createLabel}
                  title={managerNavbarControls.createLabel}
                >
                  <Plus className="h-8 w-8" aria-hidden="true" />
                </button>
              </div>
            </>
          ) : currentView === 'pedalboard' ? (
              <>
                <div className="flex h-full w-20 items-center justify-center">
                  <button type="button" onClick={onMidiDevicesOpen} aria-label="MIDI Devices" title="MIDI Devices and Librarian"
                    style={navbarActionStyle(navbarActionColor(0, 3))} className="navbar-action flex h-14 w-14 items-center justify-center transition-transform active:scale-95 hover:brightness-125">
                    <MidiConnectorIcon className="h-9 w-9" />
                  </button>
                </div>
                <div className="relative flex h-full w-20 items-center justify-center">
                  <button type="button" aria-label={`Pedalboard ${activePedalboardNumber}`} aria-expanded={boardMenuOpen}
                    onClick={() => setBoardMenuOpen(!boardMenuOpen)} data-pedalboard-tab={activePedalboardNumber} aria-pressed="true"
                    style={navbarActionStyle(navbarActionColor(1, 3), true)}
                    className="navbar-action flex h-14 w-14 items-center justify-center rounded-full bg-[#F15025] text-2xl font-bold">{activePedalboardNumber}</button>
                  {boardMenuOpen && <>
                    <button className="fixed inset-0 z-[60] cursor-default" aria-label="Close pedalboard selector" onClick={() => setBoardMenuOpen(false)} />
                    <div className="absolute right-0 top-full z-[61] flex max-h-[70vh] min-w-20 flex-col gap-2 overflow-auto rounded-b-2xl border border-white/20 bg-[#202020] p-3 shadow-2xl">
                      {pedalboardNumbers.map((number) => <button key={number} type="button" aria-label={`Select pedalboard ${number}`}
                        aria-pressed={number === activePedalboardNumber} data-pedalboard-tab={number}
                        onClick={() => { onPedalboardNumberChange?.(number); setBoardMenuOpen(false); }}
                        className={`h-14 w-14 shrink-0 rounded-full border-2 border-[#F15025] text-xl font-bold ${number === activePedalboardNumber ? 'bg-[#F15025]' : 'text-[#F15025]'}`}>{number}</button>)}
                      {pedalboardNumbers.length < 5 && <button type="button" aria-label="Add pedalboard" data-pedalboard-add="true"
                        onClick={() => { onPedalboardAdd?.(); setBoardMenuOpen(false); }} className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full border-2 border-[#F15025] text-[#F15025]"><Plus /></button>}
                    </div>
                  </>}
                </div>
                <div className="flex h-full w-20 min-w-0 items-center justify-center">
                  <button
                    type="button"
                    onClick={onPedalboardRemoveRequest}
                    disabled={pedalboardNumbers.length <= 1}
                    aria-label="Remove pedalboard"
                    title={pedalboardNumbers.length <= 1
                      ? 'At least one pedalboard is required'
                      : `Remove My Pedalboard ${activePedalboardNumber}`}
                    data-pedalboard-remove="true"
                    className="navbar-action flex h-14 w-14 shrink-0 items-center justify-center rounded-full border-2 transition-[background-color,color,filter,transform,box-shadow,opacity] hover:brightness-110 active:scale-95 disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:brightness-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
                    style={{
                      borderColor: FLAME_THEME_COLOR,
                      backgroundColor: 'transparent',
                      color: navbarActionColor(2, 3),
                      boxShadow: '0 4px 12px rgba(0, 0, 0, 0.24)',
                    }}
                  >
                    <Trash2 className="h-7 w-7" strokeWidth={2.5} aria-hidden="true" />
                  </button>
                </div>
              </>
          ) : isSettingsMode || isHomeNavigationActive || hideAudioShortcuts ? null : (
            <>
          {currentView === 'jam' && onJamHelpToggle && (
            <div className="flex h-full min-w-0 items-center justify-center" style={{ width: 100, flexShrink: 0 }}>
              <button type="button" data-jam-help-toggle="true" onClick={onJamHelpToggle}
                aria-label="Jam Help" title="Jam Help" aria-pressed={jamHelpOpen} aria-expanded={jamHelpOpen} aria-controls="jam-help"
                className="navbar-action relative flex h-14 w-14 shrink-0 items-center justify-center rounded-full transition-[filter,transform,box-shadow] hover:brightness-110 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
                style={rightNavActionStyle(NAVBAR_ACTION_COLORS[0], jamHelpOpen)}>
                <span aria-hidden="true" className="text-[3rem] font-black leading-none">?</span>
              </button>
            </div>
          )}
          <div ref={recorderButtonRef} className="relative flex h-full w-20 min-w-0 items-center justify-center">
            <button
              onPointerDown={() => {
                animateNavGlyph(
                  recorderIconRef.current,
                  [{ transform: 'rotate(0deg)' }, { transform: 'rotate(360deg)' }],
                  480,
                );
              }}
              onClick={handleRecorderButtonClick}
              aria-expanded={openQuickControl === 'recorder8'}
              aria-pressed={recorderButtonActive}
              data-jam-help="looper"
              aria-label="Looper"
              aria-disabled={!recorderAvailable || undefined}
              title={
                RecorderWidgetControls
                  ? 'Toggle Looper Controls.'
                  : 'Looper'
              }
              className="navbar-action relative flex h-14 w-14 shrink-0 items-center justify-center rounded-full transition-[filter,transform,box-shadow] hover:brightness-110 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
              style={{ ...rightNavActionStyle(UTILITY_QUICK_ACTION_COLORS.recorder, recorderButtonActive), opacity: recorderAvailable ? 1 : 0.4, filter: recorderAvailable ? undefined : 'grayscale(1)' }}
            >
              <Repeat
                ref={recorderIconRef}
                className="h-8 w-8"
                style={{ transformOrigin: 'center' }}
              />
            </button>
          </div>

          <div ref={tunerButtonRef} className="relative flex h-full w-20 min-w-0 items-center justify-center">
            <button
              onPointerDown={() => {
                animateNavGlyph(
                  tunerIconRef.current,
                  [
                    { transform: 'rotate(0deg)' },
                    { transform: 'rotate(-8deg)', offset: 0.2 },
                    { transform: 'rotate(7deg)', offset: 0.4 },
                    { transform: 'rotate(-5deg)', offset: 0.6 },
                    { transform: 'rotate(3deg)', offset: 0.8 },
                    { transform: 'rotate(0deg)' },
                  ],
                  360,
                );
              }}
              onClick={handleTunerButtonClick}
              aria-expanded={openQuickControl === 'tuner'}
              aria-pressed={tunerButtonActive}
              data-jam-help="tuner"
              aria-label="Tuner"
              title={
                TunerWidgetControls
                  ? 'Single tap for tuner quick controls. Double tap to open Tuner.'
                  : 'Tuner'
              }
              className="navbar-action relative flex h-14 w-14 shrink-0 items-center justify-center rounded-full transition-[filter,transform,box-shadow] hover:brightness-110 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
              style={rightNavActionStyle(UTILITY_QUICK_ACTION_COLORS.tuner, tunerButtonActive)}
            >
              <TuningForkIcon
                ref={tunerIconRef}
                className="h-8 w-8"
                style={{ transformOrigin: '50% 85%' }}
              />
            </button>
          </div>
          <div ref={mixerButtonRef} className="flex h-full w-20 min-w-0 items-center justify-center">
            <button
              onPointerDown={() => animateMixerFaders(mixerIconRef.current)}
              onClick={onMixerToggle}
              aria-pressed={isMixerOpen}
              data-jam-help="mixer"
              aria-label="Mixer"
              title="Mixer"
              className="navbar-action relative flex h-14 w-14 shrink-0 items-center justify-center rounded-full transition-[filter,transform,box-shadow] hover:brightness-110 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80"
              style={rightNavActionStyle(UTILITY_QUICK_ACTION_COLORS.mixer, isMixerOpen)}
            >
              <SlidersHorizontal ref={mixerIconRef} className="h-8 w-8" />
            </button>
          </div>

            </>
          )}

        </nav>
      )}

      {recorderQuickControls?.WidgetControls && quickControlPanelLayout ? (
        <div
          className="fixed z-50 flex min-h-0 flex-col overflow-hidden rounded-[1.5rem] p-3"
          style={{
            left: quickControlPanelLayout.left,
            top: quickControlPanelLayout.top,
            width: quickControlPanelLayout.width,
            bottom: 'var(--osk-safe-area, 0px)',
            background: 'linear-gradient(180deg, rgba(20,20,20,0.98) 0%, rgba(8,8,8,0.985) 100%)',
            boxShadow: '0 28px 60px rgba(0,0,0,0.42)',
          }}
        >
          <div className="mb-3 px-1">
            <div className="text-[0.65rem] font-semibold uppercase tracking-[0.24em]" style={{ color: 'var(--app-text-muted)' }}>
              {recorderQuickControls.title}
            </div>
          </div>

          <div className="min-h-0 flex-1">
            <recorderQuickControls.WidgetControls
              onOpenPlugin={onOpenPlugin ?? recorderQuickControls.onOpenPlugin}
              onRequestClose={closeQuickControls}
            />
          </div>
        </div>
      ) : null}

      {showTunerPopup ? (
        <div className="fixed inset-0 z-50" onClick={closeQuickControls}>
          <div
            className="absolute inset-0"
            style={{
              backdropFilter: 'blur(44px)',
              WebkitBackdropFilter: 'blur(44px)',
              background: 'rgba(0, 0, 0, 0.38)',
            }}
          />
          <div
            className="absolute inset-0 flex items-center justify-center px-4"
            style={{ paddingBottom: 'var(--osk-safe-area, 0px)' }}
          >
            <div className="flex h-full w-full max-w-5xl items-center justify-center">
              <div
                className="flex h-full w-full items-center justify-center"
                onClick={(event) => {
                  event.stopPropagation();
                }}
              >
                <TunerWidgetControls
                  onOpenPlugin={onOpenPlugin ?? handleTunerWidgetOpen}
                  onRequestClose={closeQuickControls}
                />
              </div>
            </div>
          </div>
        </div>
      ) : null}
      <SaveChangesDialog
        open={currentView === 'jam' && Boolean(jamExitPromptTarget)}
        itemName="This Song"
        busy={isJamSongSaving}
        canSave={Boolean(jamExitSongName.trim())}
        error={jamExitPromptError}
        onBack={() => onJamExitCancel?.()}
        onDontSave={() => onJamExitDiscard?.()}
        onSave={() => onJamExitSave?.()}
      >
        <SaveChangesNameField
          label="Song Name"
          value={jamExitSongName}
          onChange={(value) => onJamExitSongNameChange?.(value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && jamExitSongName.trim() && !isJamSongSaving) {
              event.stopPropagation();
              onJamExitSave?.();
            } else if (event.key === 'Escape' && !isJamSongSaving) {
              event.stopPropagation();
              onJamExitCancel?.();
            }
          }}
        />
      </SaveChangesDialog>
    </header>
  );
});

TopNavigationBar.displayName = 'TopNavigationBar';
