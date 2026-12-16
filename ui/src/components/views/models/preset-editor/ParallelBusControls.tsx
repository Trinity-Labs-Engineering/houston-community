import { CirclePlus, Trash2 } from 'lucide-react';
import { FootswitchSelectionOverlay, type ExpressionPedalId } from '../../../../lib/footswitchNavigation';
import { FLAME_THEME_COLOR } from '../../../../lib/themeColorChoices';
import type { PathBMode } from './PresetSignalCanvas';

interface Props {
  mode: PathBMode;
  onAdd?: () => void;
  onRemove?: () => void;
  onModeChange?: (mode: 'dry' | 'parallel') => void;
  disabled?: boolean;
  footswitchSelectedId?: string | null;
  footswitchFineMode?: boolean;
  footswitchExpressionPedal?: ExpressionPedalId | null;
}

/** Shared visual controls; each editor owns its own Bus B state and actions. */
export function ParallelBusControls({ mode, onAdd, onRemove, onModeChange, disabled = false,
  footswitchSelectedId, footswitchFineMode = false, footswitchExpressionPedal }: Props) {
  const selection = (id: string) => <FootswitchSelectionOverlay selected={footswitchSelectedId === id}
    fineMode={footswitchFineMode} expressionPedal={footswitchExpressionPedal} />;

  if (mode === 'choose') return onAdd ? <button type="button" onClick={onAdd} disabled={disabled}
    data-footswitch-nav-id="preset-add-parallel-bus"
    className="relative flex h-16 items-center gap-3 rounded-lg border border-white/15 bg-white/5 px-6 text-xl font-semibold text-white/80 transition-colors hover:border-white/30 hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70 disabled:opacity-40">
    <CirclePlus className="h-9 w-9" style={{ color: FLAME_THEME_COLOR }} aria-hidden="true" />
    Add Parallel Bus B
    {selection('preset-add-parallel-bus')}
  </button> : null;

  if (!onRemove || (mode !== 'dry' && mode !== 'parallel')) return null;
  return <>
    <div role="group" aria-label="Bus B mode" className="flex h-16 overflow-hidden rounded-lg border border-white/15 bg-black/30 p-1">
      {(['dry', 'parallel'] as const).map((choice) => <button key={choice} type="button" aria-pressed={mode === choice}
        disabled={!onModeChange || disabled} onClick={() => onModeChange?.(choice)}
        data-footswitch-nav-id={`preset-bus-b-${choice}`}
        className="relative min-w-24 rounded-md px-4 text-xl font-semibold transition-colors hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70 disabled:opacity-40"
        style={{ backgroundColor: mode === choice ? FLAME_THEME_COLOR : 'transparent', color: mode === choice ? '#FFFFFF' : 'rgba(255,255,255,0.8)' }}>
        {choice === 'dry' ? 'Dry' : 'Effects'}
        {selection(`preset-bus-b-${choice}`)}
      </button>)}
    </div>
    <button type="button" onClick={onRemove} disabled={disabled} aria-label="Remove Parallel Bus B" title="Remove Parallel Bus B"
      data-footswitch-nav-id="preset-remove-parallel-bus"
      className="relative flex h-16 w-16 shrink-0 items-center justify-center rounded-lg border border-white/15 bg-white/5 transition-colors hover:border-white/30 hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70 disabled:opacity-40">
      <Trash2 className="h-9 w-9 shrink-0" style={{ color: FLAME_THEME_COLOR }} aria-hidden="true" />
      {selection('preset-remove-parallel-bus')}
    </button>
  </>;
}
