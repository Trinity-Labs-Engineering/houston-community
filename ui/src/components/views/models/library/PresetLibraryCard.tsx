import { Music } from 'lucide-react';
import type { ReactNode } from 'react';
import { presetSurfaceStyle } from '../../../../lib/colorPalettes';

interface PresetLibraryCardPreset {
  name: string;
  description?: string;
  tag?: string;
  color: string;
  pedals?: number;
}

export function PresetLibraryCard({ preset, detail }: { preset: PresetLibraryCardPreset; detail?: ReactNode }) {
  const subtitle = preset.tag?.trim() || preset.description?.trim() || 'Library preset';
  return (
    <div className="grid h-full grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,2fr)_minmax(0,1fr)] overflow-hidden rounded-3xl border border-white/10 bg-black/40 backdrop-blur-xl transition-all hover:border-[#F15025]/55 hover:bg-white/[0.035]">
      <div className="relative min-h-0 p-6 text-left flex items-center">
        <h3 className="line-clamp-2 text-[1.75rem] font-semibold leading-tight text-white/90">
          {preset.name}
        </h3>
      </div>
      <div
        className="min-h-0 border-t border-b border-white/15 px-4 text-[1.35rem] font-semibold text-white"
        style={presetSurfaceStyle(preset.color)}
      >
        <div className="flex h-full items-center justify-between gap-3">
          <div className="min-w-0 truncate">{subtitle}</div>
          {detail === undefined ? <div className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-white/15 px-2.5 text-[1rem] font-semibold">
            <Music className="h-3.5 w-3.5" />
            {preset.pedals ?? 0}
          </div> : detail}
        </div>
      </div>
    </div>
  );
}
