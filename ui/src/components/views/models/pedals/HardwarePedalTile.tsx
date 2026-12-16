import { normaliseHexColor } from '../../../../lib/colorPalettes';
import { PhysicalPedalBlock } from './PhysicalPedalBlock';

const TOKEN_TO_HEX: Record<string, string> = {
  'black': '#000000',
  'red-500': '#ef4444',
  'red-600': '#dc2626',
  'red-700': '#b91c1c',
  'red-800': '#991b1b',
  'orange-500': '#f97316',
  'orange-600': '#ea580c',
  'orange-700': '#c2410c',
  'amber-400': '#fbbf24',
  'amber-500': '#f59e0b',
  'amber-600': '#d97706',
  'amber-700': '#b45309',
  'yellow-400': '#facc15',
  'yellow-600': '#ca8a04',
  'yellow-700': '#a16207',
  'green-500': '#22c55e',
  'green-600': '#16a34a',
  'green-700': '#15803d',
  'emerald-500': '#10b981',
  'emerald-600': '#059669',
  'emerald-950': '#022c22',
  'lime-700': '#4d7c0f',
  'teal-600': '#0d9488',
  'teal-700': '#0f766e',
  'teal-900': '#134e4a',
  'cyan-500': '#06b6d4',
  'cyan-600': '#0891b2',
  'sky-500': '#0ea5e9',
  'blue-500': '#3b82f6',
  'blue-600': '#2563eb',
  'blue-700': '#1d4ed8',
  'blue-800': '#1e40af',
  'indigo-500': '#6366f1',
  'indigo-600': '#4f46e5',
  'indigo-700': '#4338ca',
  'indigo-800': '#3730a3',
  'purple-500': '#a855f7',
  'purple-600': '#9333ea',
  'purple-700': '#7e22ce',
  'purple-800': '#6b21a8',
  'violet-500': '#8b5cf6',
  'violet-600': '#7c3aed',
  'fuchsia-500': '#d946ef',
  'fuchsia-600': '#c026d3',
  'pink-600': '#db2777',
  'pink-700': '#be185d',
  'rose-600': '#e11d48',
  'rose-800': '#9f1239',
  'rose-950': '#4c0519',
  'slate-500': '#64748b',
  'slate-600': '#475569',
  'slate-700': '#334155',
  'stone-500': '#78716c',
  'stone-700': '#44403c',
  'stone-900': '#1c1917',
  'neutral-500': '#737373',
  'neutral-900': '#171717',
  'zinc-700': '#3f3f46',
  'zinc-800': '#27272a',
  'zinc-900': '#18181b',
  'zinc-950': '#09090b',
};

function resolveMonoColor(colorClass?: string): string {
  if (!colorClass) {
    return '#334155';
  }
  if (/^#[0-9a-f]{3}(?:[0-9a-f]{3})?$/i.test(colorClass.trim())) {
    return normaliseHexColor(colorClass, '#334155');
  }
  const fromMatch = colorClass.match(/from-([a-z]+(?:-\d{3})?)/);
  const toMatch = colorClass.match(/to-([a-z]+(?:-\d{3})?)/);
  const token = fromMatch?.[1] ?? toMatch?.[1];
  if (token && TOKEN_TO_HEX[token]) {
    return TOKEN_TO_HEX[token];
  }
  return normaliseHexColor(colorClass, '#334155');
}

export function HardwarePedalTile({ name, category, colorClass, ledOn = false, className }: {
  name: string; category?: string; colorClass?: string; ledOn?: boolean; className?: string;
}) {
  return <PhysicalPedalBlock name={name} category={category} colour={resolveMonoColor(colorClass)}
    ledOn={ledOn} className={className} />;
}
