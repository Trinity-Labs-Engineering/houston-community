import {
  createLucideIcon,
  AudioWaveform,
  Library,
  ListMusic,
  Music2,
  Plus,
  type LucideIcon,
} from 'lucide-react';

const Stompbox = createLucideIcon('Stompbox', [
  ['rect', { x: 5, y: 2, width: 14, height: 20, rx: 2.5, key: 'enclosure' }],
  ['path', { d: 'M5 12h14M8.5 6h.01m7 0h.01M12 9h.01M3 9h2m14 0h2', key: 'controls' }],
  ['circle', { cx: 12, cy: 17, r: 2.2, key: 'switch' }],
]);

export const MANAGER_HOME_ITEMS = ['preset', 'song', 'setlist', 'pedalboard', 'nam', 'capture'] as const;

export type ManagerHomeItemId = typeof MANAGER_HOME_ITEMS[number];

interface ManagerHomePresentation {
  title: string;
  icon: LucideIcon;
  primaryAccent: string;
  secondaryAccent: string;
}

export const MANAGER_HOME_PRESENTATION: Record<ManagerHomeItemId, ManagerHomePresentation> = {
  preset: {
    title: 'Presets',
    icon: Plus,
    primaryAccent: '#F15025',
    secondaryAccent: '#E63946',
  },
  song: {
    title: 'Songs',
    icon: Music2,
    primaryAccent: '#00C46E',
    secondaryAccent: '#0EA5E9',
  },
  setlist: {
    title: 'Setlists',
    icon: ListMusic,
    primaryAccent: '#826AED',
    secondaryAccent: '#0EA5E9',
  },
  pedalboard: {
    title: 'My Pedalboard',
    icon: Stompbox,
    primaryAccent: '#EAB308',
    secondaryAccent: '#F59E0B',
  },
  capture: {
    title: 'Capture',
    icon: AudioWaveform,
    primaryAccent: '#F09470',
    secondaryAccent: '#E0744F',
  },
  nam: {
    title: 'Tone Library',
    icon: Library,
    primaryAccent: '#5AC9CF',
    secondaryAccent: '#0EA5E9',
  },
};
