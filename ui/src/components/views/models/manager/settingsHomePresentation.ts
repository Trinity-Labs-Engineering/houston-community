import {
  createLucideIcon,
  Download,
  Cpu,
  Settings,
  Usb,
  type LucideIcon,
} from 'lucide-react';

export const ExpressionPedal = createLucideIcon('ExpressionPedal', [
  ['path', { d: 'M2 17h20v4H2z', key: 'base' }],
  ['path', { d: 'M3 14 20 6l2 3-17 8z', key: 'treadle' }],
  ['path', { d: 'm10 11 1.5 2.5m2-4.2 1.5 2.5m2-4.2 1.5 2.5', key: 'grip' }],
  ['path', { d: 'M15 13v4', key: 'pivot' }],
]);

const FootswitchesAndLeds = createLucideIcon('FootswitchesAndLeds', [
  ['rect', { x: 2, y: 4, width: 20, height: 16, rx: 3, key: 'enclosure' }],
  ['circle', { cx: 7.5, cy: 14, r: 2.3, key: 'left-switch' }],
  ['circle', { cx: 16.5, cy: 14, r: 2.3, key: 'right-switch' }],
  ['path', { d: 'M7.5 8h.01M16.5 8h.01', strokeWidth: 2.8, key: 'leds' }],
]);

const Tone3000Outline = createLucideIcon('Tone3000Outline', [
  ['path', { d: 'M1.5 7h6v2h-2v8h-2V9h-2z', strokeWidth: 0.9, key: 't' }],
  ['path', { d: 'M9 7h5l1 1v3l-1 1 1 1v3l-1 1H9v-2h4v-2h-3v-2h3V9H9z', strokeWidth: 0.9, key: 'three' }],
  ['path', { d: 'M17 7h2v4l2.5-4h2l-3 5 3 5h-2l-2.5-4v4h-2z', strokeWidth: 0.9, key: 'k' }],
]);

export const SETTINGS_HOME_ITEMS = [
  'preferences',
  'footswitch',
  'tone3000',
  'expression',
  'updates',
  'system',
] as const;

export type SettingsHomeItemId = typeof SETTINGS_HOME_ITEMS[number] | 'usb';

export type SettingsNavPanel = 'home' | SettingsHomeItemId;

interface SettingsHomePresentation {
  title: string;
  icon: LucideIcon;
  primaryAccent: string;
  secondaryAccent: string;
}

export const SETTINGS_HOME_PRESENTATION: Record<SettingsHomeItemId, SettingsHomePresentation> = {
  preferences: {
    title: 'Preferences',
    icon: Settings,
    primaryAccent: '#0EA5E9',
    secondaryAccent: '#826AED',
  },
  footswitch: {
    title: 'Footswitches and LEDs',
    icon: FootswitchesAndLeds,
    primaryAccent: '#14B8A6',
    secondaryAccent: '#F97316',
  },
  tone3000: {
    title: 'TONE3000',
    icon: Tone3000Outline,
    primaryAccent: '#B789F4',
    secondaryAccent: '#826AED',
  },
  expression: {
    title: 'Expression',
    icon: ExpressionPedal,
    primaryAccent: '#F97316',
    secondaryAccent: '#F59E0B',
  },
  updates: { title: 'Updates', icon: Download, primaryAccent: '#EAB308', secondaryAccent: '#F97316' },
  system: { title: 'System', icon: Cpu, primaryAccent: '#93ADA1', secondaryAccent: '#14B8A6' },
  usb: { title: 'USB Transfer', icon: Usb, primaryAccent: '#F472B6', secondaryAccent: '#826AED' },
};
