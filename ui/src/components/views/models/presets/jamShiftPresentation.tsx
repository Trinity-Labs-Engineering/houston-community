import {
  ArrowLeft,
  Grid2X2,
  Ban,
  CircleHelp,
  CircleDot,
  CircleStop,
  Layers,
  Volume2,
  Eraser,
  GitBranch,
  LogOut,
  Repeat,
  SkipBack,
  SkipForward,
  Play,
  Pause,
  Timer,
  VolumeX,
  type LucideIcon,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { TuningForkIcon } from '../../../icons/TuningForkIcon';
import { StompboxIcon } from '../../../icons/StompboxIcon';
import { INVERT_MENU_COLORS } from '../../../../lib/invertMenuColors';
import { FLAME_THEME_COLOR } from '../../../../lib/themeColorChoices';
import { UTILITY_QUICK_ACTION_COLORS } from '../navigation/quickActionPresentation';

export interface JamShiftPresentation {
  label: string;
  icon: ReactNode;
  accentColor?: string;
}

export const RECORDER_FOOTSWITCH_ASSIGNMENTS = [
  'Back',
  'Record',
  'Clear Track',
  'Play',
  'Tracks',
] as const;

function lucideIcon(Icon: LucideIcon): ReactNode {
  return <Icon aria-hidden="true" />;
}

export function jamShiftPresentation(assignment: string): JamShiftPresentation {
  const presetMatch = assignment.match(/^Select Preset ([1-5])$/);
  if (presetMatch) {
    return {
      label: `Preset ${presetMatch[1]}`,
      icon: (
        <span
          aria-hidden="true"
          className="flex h-[4.5rem] w-[4.5rem] items-center justify-center rounded-full border-[3px] border-current text-[2.5rem] font-black leading-none"
        >
          {presetMatch[1]}
        </span>
      ),
    };
  }

  if (/^Track [1-8] (On|Muted|Empty)$/.test(assignment)) {
    const on = assignment.endsWith('On');
    return { label: assignment, icon: lucideIcon(on ? Volume2 : VolumeX),
      accentColor: on ? '#24cf72' : assignment.endsWith('Muted') ? FLAME_THEME_COLOR : '#737373' };
  }
  switch (assignment) {
    case 'Sample Pads':
      return { label: assignment, icon: lucideIcon(Grid2X2), accentColor: '#F15025' };
    case 'Tracks':
      return { label: assignment, icon: lucideIcon(Layers), accentColor: '#2f86ff' };
    case 'Previous Song':
      return { label: 'Previous Song', icon: lucideIcon(SkipBack), accentColor: INVERT_MENU_COLORS['Previous Song'] };
    case 'Next Song':
      return { label: 'Next Song', icon: lucideIcon(SkipForward), accentColor: INVERT_MENU_COLORS['Next Song'] };
    case 'Toggle Recorder':
      return {
        label: 'Recorder',
        icon: lucideIcon(Repeat),
        accentColor: INVERT_MENU_COLORS['Toggle Recorder'],
      };
    case 'Toggle Stompbox Mode':
      return {
        label: 'Stompbox Mode',
        icon: <StompboxIcon aria-hidden="true" />,
        accentColor: FLAME_THEME_COLOR,
      };
    case 'Toggle Global Mute':
      return { label: 'Global Mute', icon: lucideIcon(VolumeX) };
    case 'Toggle Tuner':
    case 'Tuner':
      return {
        label: 'Tuner',
        icon: <TuningForkIcon aria-hidden="true" />,
        accentColor: INVERT_MENU_COLORS['Toggle Tuner'],
      };
    case 'Exit':
      return { label: 'Exit', icon: lucideIcon(LogOut), accentColor: INVERT_MENU_COLORS.Exit };
    case 'Exit Recorder':
      return {
        label: 'Exit Recorder',
        icon: lucideIcon(LogOut),
        accentColor: UTILITY_QUICK_ACTION_COLORS.recorder,
      };
    case '':
      return { label: '', icon: null };
    case 'Cancel':
    case 'Back':
      return {
        label: assignment,
        icon: lucideIcon(ArrowLeft),
        accentColor: UTILITY_QUICK_ACTION_COLORS.recorder,
      };
    case 'No Action':
      return { label: 'No Action', icon: lucideIcon(Ban) };
    case 'Unmapped':
      return { label: 'Unmapped', icon: lucideIcon(Ban) };
    case 'Looper Control':
      return {
        label: 'Looper',
        icon: lucideIcon(Repeat),
        accentColor: UTILITY_QUICK_ACTION_COLORS.recorder,
      };
    case 'Tap Tempo':
      return { label: 'Tap Tempo', icon: lucideIcon(Timer) };
    case 'Path A/B Toggle':
      return { label: 'Path A/B', icon: lucideIcon(GitBranch) };
    case 'Record / Overdub':
      return { label: 'Record / Overdub', icon: lucideIcon(CircleDot), accentColor: '#e63946' };
    case 'Record':
      return { label: 'Record', icon: lucideIcon(CircleDot), accentColor: '#e63946' };
    case 'Stop Recording':
      return { label: 'Stop Recording', icon: lucideIcon(CircleStop), accentColor: '#e63946' };
    case 'Previous Track':
      return { label: 'Previous Track', icon: lucideIcon(SkipBack), accentColor: '#2f86ff' };
    case 'Clear Track':
      return { label: 'Clear Track', icon: lucideIcon(Eraser), accentColor: '#ef3340' };
    case 'Play / Pause':
      return { label: 'Play / Pause', icon: lucideIcon(Play), accentColor: '#24cf72' };
    case 'Play':
      return { label: 'Play', icon: lucideIcon(Play), accentColor: '#24cf72' };
    case 'Pause':
      return { label: 'Pause', icon: lucideIcon(Pause), accentColor: '#24cf72' };
    case 'Next Track':
      return { label: 'Next Track', icon: lucideIcon(SkipForward), accentColor: '#2f86ff' };
    default:
      return { label: assignment, icon: lucideIcon(CircleHelp) };
  }
}
