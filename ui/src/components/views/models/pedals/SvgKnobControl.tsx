import { potValueFormatter } from '../../../../lib/potValueDisplay';
import { useControlDoubleTap } from '../virtual-stack/useControlDoubleTap';
import { useEffect } from 'react';
import knobUrl from '../../../../assets/pots/knob.svg';
import { useBoundedVerticalControl } from '../virtual-stack/useBoundedVerticalControl';
import { controlPosition } from '../../../../lib/controlScale';

export interface VirtualPedalKnobPosition {
  x: number;
  y: number;
  size: number;
}

// Positions are normalised from the supplied 814.5 x 1086 pedal mockups.
export const VIRTUAL_PEDAL_KNOB_LAYOUTS: Record<number, VirtualPedalKnobPosition[]> = {
  1: [{ x: 0.499486, y: 0.298160, size: 0.475767 }],
  2: [
    { x: 0.312737, y: 0.276252, size: 0.374540 },
    { x: 0.686963, y: 0.276252, size: 0.374540 },
  ],
  3: [
    { x: 0.322864, y: 0.237158, size: 0.302761 },
    { x: 0.676722, y: 0.237158, size: 0.302761 },
    { x: 0.499269, y: 0.428420, size: 0.302761 },
  ],
  4: [
    { x: 0.299239, y: 0.236837, size: 0.268712 },
    { x: 0.700002, y: 0.236837, size: 0.268712 },
    { x: 0.299239, y: 0.466437, size: 0.268712 },
    { x: 0.700002, y: 0.466437, size: 0.268712 },
  ],
  5: [
    { x: 0.242888, y: 0.243003, size: 0.245706 },
    { x: 0.499968, y: 0.243003, size: 0.245706 },
    { x: 0.756916, y: 0.243003, size: 0.245706 },
    { x: 0.371494, y: 0.479304, size: 0.245706 },
    { x: 0.628442, y: 0.479304, size: 0.245706 },
  ],
  6: [
    { x: 0.245621, y: 0.235761, size: 0.242945 },
    { x: 0.499915, y: 0.235761, size: 0.242945 },
    { x: 0.754080, y: 0.235761, size: 0.242945 },
    { x: 0.245621, y: 0.473217, size: 0.242945 },
    { x: 0.499915, y: 0.473217, size: 0.242945 },
    { x: 0.754080, y: 0.473217, size: 0.242945 },
  ],
};

export function SvgKnobControl({
  value,
  defaultValue,
  min,
  max,
  step,
  logarithmic = false,
  label,
  valueFormatter,
  onChange,
  onPreview,
  registerExternalPreview,
  onTap,
  switchStep,
  labelColor = 'black',
  labelWidth = '140%',
  labelFontSize = 'clamp(0.65rem, 2.1vh, 1.25rem)',
  labelLetterSpacing = '0.08em',
  labelMarginTop = '2%',
  renderArtwork = true,
  showLabel = true,
  onRenderedValueChange,
  orientation = 'vertical',
}: {
  value: number;
  defaultValue?: number;
  min: number;
  max: number;
  step?: number;
  logarithmic?: boolean;
  label: string;
  valueFormatter?: (value: number) => string;
  onChange: (value: number) => void;
  onPreview?: (value: number, interactionId: string, sequence: number) => void;
  registerExternalPreview?: (handler: ((value: number) => void) | null) => void;
  onTap?: () => void;
  switchStep?: number;
  labelColor?: string;
  labelWidth?: string;
  labelFontSize?: string;
  labelLetterSpacing?: string;
  labelMarginTop?: string;
  renderArtwork?: boolean;
  showLabel?: boolean;
  onRenderedValueChange?: (value: number, isDragging: boolean) => void;
  orientation?: 'horizontal' | 'vertical';
}) {
  const { isDragging, renderedValue, pointerProps, keyboardProps, resetValue } = useBoundedVerticalControl({
    value,
    min,
    max,
    step,
    logarithmic,
    orientation,
    interactionPrefix: 'virtual-pedal-svg-knob',
    onCommit: onChange,
    onPreview,
    registerExternalPreview,
  });
  const gestures = useControlDoubleTap(pointerProps, () => resetValue(defaultValue ?? (min + max) / 2), !onTap);
  const normalised = controlPosition(renderedValue, min, max, logarithmic);
  const rotationStep = Math.round(normalised * 127) / 127;
  const rotation = -135 + (rotationStep * 270);

  useEffect(() => {
    onRenderedValueChange?.(renderedValue, isDragging);
  }, [isDragging, onRenderedValueChange, renderedValue]);

  if (switchStep) {
    const low = Math.min(min, max);
    const high = Math.max(min, max);
    const position = (valueFormatter ?? potValueFormatter({ label, min, max }))(renderedValue);
    return <button type="button" className="pedal-art-switch" data-no-swipe="true"
      aria-label={`${label}, ${position}`} {...keyboardProps}
      onClick={() => resetValue(renderedValue >= high ? low : renderedValue + switchStep)}>
      {renderArtwork && <>{label}<br />{position}</>}
    </button>;
  }

  return (
    <div data-no-swipe="true" className={`relative flex w-full flex-col items-center ${renderArtwork ? '' : 'h-full'}`}>
      <div
        role="slider"
        aria-label={label}
        aria-orientation={orientation}
        aria-valuemin={Math.min(min, max)}
        aria-valuemax={Math.max(min, max)}
        aria-valuenow={renderedValue}
        aria-valuetext={(valueFormatter ?? potValueFormatter({ label, min, max }))(renderedValue)}
        className={`relative w-full touch-none select-none ${orientation === 'horizontal' ? 'cursor-ew-resize' : 'cursor-ns-resize'} ${renderArtwork ? 'aspect-square' : 'h-full rounded-full bg-white/[0.001]'} ${isDragging ? 'drop-shadow-[0_0_18px_rgba(255,255,255,0.7)]' : ''}`}
        onClick={onTap}
        {...keyboardProps}
        {...gestures}
      >
        {renderArtwork ? (
          <img
            src={knobUrl}
            alt=""
            draggable={false}
            className="pointer-events-none h-full w-full select-none"
            style={{
              transform: `rotate(${rotation}deg)`,
              transition: isDragging ? 'none' : 'transform 100ms ease-out',
            }}
          />
        ) : null}
      </div>
      {renderArtwork && showLabel ? (
        <div
          className="absolute left-1/2 top-full -translate-x-1/2 truncate text-center font-black leading-none"
          style={{
            color: labelColor,
            width: labelWidth,
            fontSize: labelFontSize,
            letterSpacing: labelLetterSpacing,
            marginTop: labelMarginTop,
          }}
        >
          {label}
        </div>
      ) : null}
    </div>
  );
}
