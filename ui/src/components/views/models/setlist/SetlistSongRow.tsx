import { ManagerWarning } from '../manager/ManagerWarning';
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { Check, GripVertical, X } from 'lucide-react';
import { presetSurfaceStyle } from '../../../../lib/colorPalettes';

export interface SetlistSongRowSong {
  id: string;
  name: string;
}

interface SetlistSongRowProps {
  song: SetlistSongRowSong;
  index: number;
  defaultPresetSlot: number;
  presetButtons: Array<{ slotId: number; color: string; disabled: boolean }>;
  onSongClick: (song: SetlistSongRowSong) => void;
  onPresetActionTap: (songId: string, slotId: number) => void;
  isMissing?: boolean;
  isDeleteArmed: boolean;
  onDeleteActionTap: (songId: string) => void;
  isDragging: boolean;
  isDropTarget: boolean;
  isTapSource: boolean;
  registerNode: (index: number, node: HTMLDivElement | null) => void;
  onDragPointerDown: (
    index: number,
    song: SetlistSongRowSong,
    event: ReactPointerEvent<HTMLButtonElement>,
  ) => void;
  onDragPointerMove: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  onDragPointerUp: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  onDragPointerCancel: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  onDragHandleClick: (index: number, event: React.MouseEvent<HTMLButtonElement>) => void;
  onDragHandleKeyDown: (index: number, event: ReactKeyboardEvent<HTMLButtonElement>) => void;
}

export function SetlistSongRow({
  song,
  index,
  defaultPresetSlot,
  presetButtons,
  onSongClick,
  onPresetActionTap,
  isMissing = false,
  isDeleteArmed,
  onDeleteActionTap,
  isDragging,
  isDropTarget,
  isTapSource,
  registerNode,
  onDragPointerDown,
  onDragPointerMove,
  onDragPointerUp,
  onDragPointerCancel,
  onDragHandleClick,
  onDragHandleKeyDown,
}: SetlistSongRowProps) {
  return (
    <div
      ref={(node) => registerNode(index, node)}
      data-setlist-song-missing={isMissing ? 'true' : undefined}
      className={`
        flex items-stretch rounded-xl bg-white/5 border border-white/10 hover:border-[#ff9500]/50 transition-all overflow-hidden
        ${isMissing ? 'border-red-500/70 bg-red-500/10 hover:border-red-400' : ''}
        ${isDragging ? 'opacity-50' : ''}
        ${isDropTarget && !isDragging ? 'border-[#ff9500] ring-2 ring-[#ff9500]/45' : ''}
      `}
    >
      <button
        type="button"
        data-no-swipe="true"
        aria-label={`Reorder ${song.name}`}
        aria-pressed={isTapSource}
        title="Drag to reorder; tap two handles or use Arrow/Home/End keys"
        className={`flex w-16 shrink-0 touch-none cursor-grab items-center justify-center border-r border-white/10 active:cursor-grabbing ${
          isTapSource ? 'bg-[#ff9500]/22 text-[#ffb347]' : ''
        }`}
        onPointerDown={(event) => onDragPointerDown(index, song, event)}
        onPointerMove={onDragPointerMove}
        onPointerUp={onDragPointerUp}
        onPointerCancel={onDragPointerCancel}
        onLostPointerCapture={onDragPointerCancel}
        onClick={(event) => onDragHandleClick(index, event)}
        onKeyDown={(event) => onDragHandleKeyDown(index, event)}
      >
        <GripVertical className="h-7 w-7 text-gray-500" />
      </button>

      <button
        type="button"
        data-setlist-song-title="true"
        onClick={(event) => {
          event.stopPropagation();
          onSongClick(song);
        }}
        aria-invalid={isMissing || undefined}
        title={isMissing ? `${song.name} is missing from the song library` : undefined}
        className="flex min-h-[4.75rem] min-w-0 flex-1 items-center px-4 py-4 text-left transition-opacity hover:opacity-80"
      >
        <div className="min-w-0">
          <div className={`text-2xl font-semibold break-words ${isMissing ? 'text-red-300' : ''}`}>{song.name}</div>
          {isMissing ? (
            <div className="mt-2"><ManagerWarning>Missing Song</ManagerWarning></div>
          ) : null}
        </div>
      </button>

      {presetButtons.map((presetButton) => {
        const isSelected = defaultPresetSlot === presetButton.slotId && !presetButton.disabled;
        const buttonOpacity = isSelected ? 1 : presetButton.disabled ? 0.16 : 0.42;
        return (
          <button
            key={`${song.id}-preset-${presetButton.slotId}`}
            type="button"
            data-no-swipe="true"
            onClick={(event) => {
              event.stopPropagation();
              onPresetActionTap(song.id, presetButton.slotId);
            }}
            disabled={presetButton.disabled}
            className={`
              flex self-stretch w-20 shrink-0 items-center justify-center rounded-none border-l border-white/10
              text-[1.35rem] font-semibold text-white transition-all
              ${presetButton.disabled ? 'cursor-not-allowed grayscale' : 'hover:brightness-110'}
            `}
            style={{ opacity: buttonOpacity, ...presetSurfaceStyle(presetButton.color) }}
            aria-label={`Set ${song.name} default preset to ${presetButton.slotId}`}
            title={`Default Preset ${presetButton.slotId}`}
          >
            {presetButton.slotId}
          </button>
        );
      })}

      <button
        type="button"
        data-no-swipe="true"
        data-setlist-confirm-action="true"
        onClick={(event) => {
          event.stopPropagation();
          onDeleteActionTap(song.id);
        }}
        className="flex self-stretch w-20 shrink-0 items-center justify-center rounded-none border-l border-white/10 transition-all hover:brightness-110"
        style={{ backgroundColor: isDeleteArmed ? 'rgba(239, 68, 68, 0.42)' : 'rgba(239, 68, 68, 0.18)' }}
        aria-label={isDeleteArmed ? `Confirm Remove ${song.name} from setlist` : `Remove ${song.name} from setlist`}
        title={isDeleteArmed ? `Confirm Remove ${song.name}` : `Remove ${song.name}`}
      >
        {isDeleteArmed ? <Check className="w-7 h-7" /> : <X className="w-7 h-7" />}
      </button>
    </div>
  );
}
