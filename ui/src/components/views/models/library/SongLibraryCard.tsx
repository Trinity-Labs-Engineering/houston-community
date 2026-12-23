import { ManagerInfoGrid } from '../manager/ManagerInfoGrid';
import { ManagerInfoSwitcher } from '../manager/ManagerInfoSwitcher';
import type { CSSProperties, PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import {
  defaultPresetSlotForSong,
  type SongPreset,
} from '../song-editor/songModels';
import { EMPTY_COLOR, normaliseHexColor, colorSurfaceStyle } from '../../../../lib/colorPalettes';

interface SongLibraryCardSong {
  name: string;
  artist?: string;
  tag?: string;
  color?: string;
  presetCount: number;
  presets: SongPreset[];
  deletedSlots: Set<number>;
  defaultPresetSlot?: number;
  tempo?: number | null;
  tempoSource?: 'unset' | 'auto' | 'manual';
  timeSignatureNumerator?: number;
  timeSignatureDenominator?: number;
}

interface SongLibraryCardProps {
  song: SongLibraryCardSong;
  selected?: boolean;
  topRightAdornment?: ReactNode;
  onPrimaryAction?: () => void;
  markPrimaryAction?: boolean;
  onPrimaryPointerDown?: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  onPrimaryPointerMove?: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  onPrimaryPointerUp?: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  onPrimaryPointerCancel?: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  onPrimaryPointerLeave?: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  footer?: ReactNode;
  warning?: ReactNode;
  reserveWarningSpace?: boolean;
  warningKey?: string;
}

function selectedPresetForSong(song: SongLibraryCardSong): SongPreset | null {
  const preferredSlot = defaultPresetSlotForSong(song.deletedSlots, song.defaultPresetSlot);
  const preferredPreset = song.presets.find((preset) => preset.id === preferredSlot && !song.deletedSlots.has(preset.id));
  if (preferredPreset) {
    return preferredPreset;
  }

  return song.presets.find((preset) => !song.deletedSlots.has(preset.id)) ?? null;
}

function selectedPresetColorForSong(song: SongLibraryCardSong): string {
  return normaliseHexColor(song.color ?? selectedPresetForSong(song)?.color, EMPTY_COLOR);
}

function SongCardSection({
  button,
  className,
  style,
  onAction,
  markPrimaryAction = false,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
  onPointerLeave,
  children,
}: {
  button: boolean;
  className: string;
  style?: CSSProperties;
  onAction?: () => void;
  markPrimaryAction?: boolean;
  onPointerDown?: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  onPointerMove?: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  onPointerUp?: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  onPointerCancel?: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  onPointerLeave?: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  children: ReactNode;
}) {
  if (!button) {
    return <div className={className} style={style}>{children}</div>;
  }

  return (
    <button
      type="button"
      onClick={onAction}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onPointerLeave={onPointerLeave}
      data-footswitch-primary-action={markPrimaryAction ? 'true' : undefined}
      className={className}
      style={style}
    >
      {children}
    </button>
  );
}

export function SongLibraryCard({
  song,
  selected = false,
  topRightAdornment,
  onPrimaryAction,
  markPrimaryAction = false,
  onPrimaryPointerDown,
  onPrimaryPointerMove,
  onPrimaryPointerUp,
  onPrimaryPointerCancel,
  onPrimaryPointerLeave,
  footer,
  warning,
  reserveWarningSpace = false,
  warningKey,
}: SongLibraryCardProps) {
  const primaryText = song.tag?.trim() ? song.tag : (song.artist || 'Unknown artist');
  const accentClass = selectedPresetColorForSong(song);
  const isInteractive = Boolean(onPrimaryAction);

  return (
    <div
      className={`h-full rounded-3xl border bg-black/40 backdrop-blur-xl overflow-hidden transition-all flex flex-col ${
        selected
          ? 'border-[#ff9500] shadow-[0_0_0_1px_rgba(255,149,0,0.2)]'
          : 'border-white/10 hover:border-[#ff9500]/40'
      }`}
    >
      <SongCardSection
        button={isInteractive}
        onAction={onPrimaryAction}
        markPrimaryAction={markPrimaryAction}
        onPointerDown={onPrimaryPointerDown}
        onPointerMove={onPrimaryPointerMove}
        onPointerUp={onPrimaryPointerUp}
        onPointerCancel={onPrimaryPointerCancel}
        onPointerLeave={onPrimaryPointerLeave}
        className={`relative flex-[2_1_0] min-h-0 text-left flex flex-col items-stretch ${
          selected ? 'bg-[#ff9500]/10' : ''
        }`}
      >
        <div className="flex min-h-0 flex-1 items-center px-6 py-3"><h3 className="line-clamp-2 text-[2.625rem] font-semibold leading-tight text-white/90">{song.name}</h3></div>
        {topRightAdornment}
      </SongCardSection>

      {reserveWarningSpace ? <ManagerInfoSwitcher
        key={warningKey ?? ''}
        name={song.name}
        warning={warning}
        infoStyle={colorSurfaceStyle(accentClass)}
        onInfoClick={onPrimaryAction}
        onPointerDown={onPrimaryPointerDown}
        onPointerMove={onPrimaryPointerMove}
        onPointerUp={onPrimaryPointerUp}
        onPointerCancel={onPrimaryPointerCancel}
        onPointerLeave={onPrimaryPointerLeave}
        info={<ManagerInfoGrid cells={[
          { label: `Presets: ${song.presetCount}`, content: <span>{song.presetCount} / 5 Presets</span> },
          { label: `Tempo: ${song.tempoSource !== 'unset' && song.tempo != null ? `${song.tempo} BPM` : 'Not Set'}`, content: <span>{song.tempoSource !== 'unset' && song.tempo != null ? `${song.tempo} BPM` : 'BPM: —'}</span> },
          { label: `Time Signature: ${song.timeSignatureNumerator && song.timeSignatureDenominator ? `${song.timeSignatureNumerator} / ${song.timeSignatureDenominator}` : 'Not Set'}`, content: <span>{song.timeSignatureNumerator && song.timeSignatureDenominator ? `${song.timeSignatureNumerator} / ${song.timeSignatureDenominator}` : 'Time: —'}</span> },
          { label: song.tag?.trim() ? `Tag: ${song.tag}` : `Artist: ${song.artist || 'Unknown'}`, content: <span className="max-h-full overflow-y-auto break-words">{primaryText}</span> },
        ]} />}
      /> : <SongCardSection
          button={isInteractive}
          onAction={onPrimaryAction}
          markPrimaryAction={markPrimaryAction}
          onPointerDown={onPrimaryPointerDown}
          onPointerMove={onPrimaryPointerMove}
          onPointerUp={onPrimaryPointerUp}
          onPointerCancel={onPrimaryPointerCancel}
          onPointerLeave={onPrimaryPointerLeave}
          className="flex-1 border-t border-b border-white/15 px-4 text-[1.5rem] font-semibold text-white"
          style={colorSurfaceStyle(accentClass)}
        >
          <div className="flex h-full items-center justify-between gap-3"><div className="min-w-0 truncate">{primaryText}</div><div className="h-9 w-9 shrink-0 rounded-lg border border-white/15 text-[1.2rem] font-semibold leading-none flex items-center justify-center">{song.presetCount}</div></div>
        </SongCardSection>}

      {footer}
    </div>
  );
}
