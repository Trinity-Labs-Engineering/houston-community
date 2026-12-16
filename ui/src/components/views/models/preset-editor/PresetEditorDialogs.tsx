import { AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle, AlertDialogDescription, AlertDialogFooter, AlertDialogAction, AlertDialogCancel } from '../ui/alert-dialog';
import { X } from 'lucide-react';
import { motion } from 'motion/react';
import { type BusId } from '../../../../lib/presetEditorState';
import { useColorPaletteConfig } from '../../../../lib/colorPalettes';
import { FLAME_THEME_COLOR } from '../../../../lib/themeColorChoices';
import type { Pedal } from '../virtual-stack/types';
import { HardwarePedalTile } from '../pedals/HardwarePedalTile';
import { PaletteSettingsDialog } from '../ui/PaletteSettingsDialog';

interface PresetSettingsDialogProps {
  open: boolean;
  presetName: string;
  presetTag: string;
  presetColor: string;
  tagSuggestions?: string[];
  onClose: () => void;
  onDone?: () => void;
  onPresetNameChange: (value: string) => void;
  onPresetTagChange: (value: string) => void;
  onPresetColorChange: (value: string) => void;
}

export function PresetSettingsDialog({
  open,
  presetName,
  presetTag,
  presetColor,
  tagSuggestions: _tagSuggestions = [],
  onClose,
  onDone,
  onPresetNameChange,
  onPresetTagChange,
  onPresetColorChange,
}: PresetSettingsDialogProps) {
  const colorPalettes = useColorPaletteConfig();

  return (
    <PaletteSettingsDialog
      open={open}
      itemLabel="Preset"
      name={presetName}
      tag={presetTag}
      color={presetColor}
      colors={colorPalettes.preset}
      nameMaxLength={18}
      onClose={onClose}
      onDone={onDone ?? onClose}
      onNameChange={onPresetNameChange}
      onTagChange={onPresetTagChange}
      onColorChange={onPresetColorChange}
    />
  );
}

interface PedalParametersDialogProps {
  open: boolean;
  editingLocation: { bus: BusId; index: number } | null;
  pedal: Pedal | null;
  onClose: () => void;
  onParameterChange: (paramName: string, value: number) => void;
}

export function PedalParametersDialog({
  open,
  editingLocation,
  pedal,
  onClose,
  onParameterChange,
}: PedalParametersDialogProps) {
  if (!open || !editingLocation || !pedal) {
    return null;
  }

  return (
    <div
      className="fixed inset-0 bg-black/75 backdrop-blur-sm z-50 flex items-center justify-center p-6"
      onClick={onClose}
    >
      <motion.div
        initial={{ scale: 0.96, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        className="w-full max-w-xl max-h-[80vh] overflow-hidden rounded-2xl border backdrop-blur-xl shadow-2xl"
        style={{
          borderColor: 'var(--preset-editor-drawer-border, var(--app-topbar-border))',
          backgroundColor: 'var(--preset-editor-drawer-background, var(--app-topbar-soft))',
        }}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between p-5 border-b border-white/10">
          <div>
            <h2 className="text-lg font-bold text-white">{pedal.name}</h2>
            <p className="text-m text-white/50 tracking-wide">
              {editingLocation.bus}{editingLocation.index + 1} Potentiometers
            </p>
          </div>
          <button
            onClick={onClose}
            className="w-9 h-9 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 flex items-center justify-center"
          >
            <X className="w-4 h-4 text-white/70" />
          </button>
        </div>

        <div className="p-6 space-y-5 overflow-y-auto max-h-[calc(80vh-90px)]">
          {Object.entries(pedal.parameters ?? {}).map(([paramName, paramValue]) => (
            <div key={paramName}>
              <div className="flex items-center justify-between mb-2">
                <span className="text-mm font-semibold text-white/80 tracking-wide">{paramName}</span>
                <span className="text-m" style={{ color: 'var(--app-highlight)' }}>{Math.round((paramValue ?? 0) * 100)}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.01}
                value={paramValue}
                onChange={(event) => onParameterChange(paramName, Number(event.target.value))}
                className="w-full h-2 rounded-full appearance-none cursor-pointer
                  [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:h-4
                  [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:shadow-lg
                  [&::-moz-range-thumb]:w-4 [&::-moz-range-thumb]:h-4 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0"
                style={{
                  backgroundColor: 'rgba(255, 255, 255, 0.1)',
                  accentColor: 'var(--app-highlight)',
                }}
              />
            </div>
          ))}
        </div>
      </motion.div>
    </div>
  );
}

export function ParallelLoopWarningDialog({ open, compatiblePedals, onClose, onOpenPedalboard }: {
  open: boolean;
  compatiblePedals: readonly { loopId: string; pedal: Pedal }[];
  onClose: () => void;
  onOpenPedalboard: () => void;
}) {
  const hasCompatiblePedals = compatiblePedals.length > 0;
  return (
    <AlertDialog open={open} onOpenChange={(nextOpen) => { if (!nextOpen) onClose(); }}>
      <AlertDialogContent className="gap-3 p-4 sm:max-w-3xl sm:p-5" style={{ borderColor: 'var(--app-border)', backgroundColor: 'var(--app-surface)', color: 'var(--app-text-primary)' }}>
        <AlertDialogHeader className="sm:text-center">
          <AlertDialogTitle className="text-balance text-[clamp(1.6rem,4.6vw,2.45rem)] font-bold leading-tight">
            Bus B Requires a Parallel-Capable Loop{hasCompatiblePedals ? ': Try These Instead' : ''}
          </AlertDialogTitle>
          {!hasCompatiblePedals && (
            <AlertDialogDescription className="text-lg leading-snug" style={{ color: 'var(--app-text-secondary)' }}>
              Assign a pedal to L1, L2, or L3 in My Pedalboard.
            </AlertDialogDescription>
          )}
        </AlertDialogHeader>
        {hasCompatiblePedals && (
          <ul aria-label="Pedals compatible with Bus B" className="flex flex-wrap justify-center gap-3">
            {compatiblePedals.map(({ loopId, pedal }) => (
              <li key={loopId} className="grid w-[clamp(4rem,19vw,8.5rem)] justify-items-center gap-1">
                <HardwarePedalTile name={pedal.name} category={pedal.type} colorClass={pedal.color}
                  ledOn={pedal.active !== false} className="aspect-square !h-auto !w-full" />
                <span className="text-sm font-semibold" style={{ color: 'var(--app-text-secondary)' }}>{loopId}</span>
              </li>
            ))}
          </ul>
        )}
        <AlertDialogFooter className="flex-row flex-wrap justify-end">
          <AlertDialogAction
            className="min-h-14 whitespace-normal border bg-transparent px-5 py-2 text-xl leading-tight hover:bg-white/10 sm:min-h-18 sm:px-8 sm:text-2xl"
            style={{ borderColor: 'var(--app-border)', color: 'var(--app-text-primary)' }}
            onClick={() => { onClose(); onOpenPedalboard(); }}
          >
            Go to My Pedalboard
          </AlertDialogAction>
          <AlertDialogCancel
            className="min-h-14 min-w-32 border-transparent px-5 py-2 text-xl leading-tight hover:brightness-110 focus-visible:ring-2 focus-visible:ring-[#F15025] sm:min-h-18 sm:min-w-40 sm:px-8 sm:text-2xl"
            style={{ backgroundColor: FLAME_THEME_COLOR, color: '#FFFFFF' }}
            onClick={onClose}
          >
            Got It
          </AlertDialogCancel>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
