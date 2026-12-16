import { useCallback, type HTMLAttributes, type ReactNode } from 'react';
import { potValueFormatter } from '../../../../lib/potValueDisplay';
import { FootswitchSelectionOverlay, type FootswitchNavigationState } from '../../../../lib/footswitchNavigation';
import { expressionAssignmentPedal, type ParameterExpressionAssignment } from '../../../../lib/presetExpressionAssignments';
import type { RuntimeControl } from './ampStageControls';
import { useBoundedVerticalControl } from './useBoundedVerticalControl';
import { useControlDoubleTap } from './useControlDoubleTap';
import './captureSurface.css';

type RegisterPreview = (key: string, callback: ((value: number) => void) | null) => void;

export function CapturePotFace({ label, valueText, fraction, sliderProps, indicator, controlKey, children }: {
  label: string; valueText?: string; fraction: number; sliderProps?: HTMLAttributes<HTMLDivElement>;
  indicator?: string; controlKey?: string; children?: ReactNode;
}) {
  return <div className="capture-tone-control" data-cab-control={controlKey}>
    <div {...sliderProps} role={sliderProps ? 'slider' : undefined} aria-orientation={sliderProps ? 'vertical' : undefined} aria-valuetext={valueText} data-no-swipe={sliderProps ? 'true' : undefined} className="capture-tone-pot">
      <span className="capture-pot-pointer" aria-hidden="true" data-cab-rotor={controlKey} data-nam-knob-indicator={indicator}
        style={{ transform: `rotate(${-135 + 270 * fraction}deg)` }} />
      {children}
    </div>
    <span>{label}</span>
    {valueText && <output aria-hidden="true">{valueText}</output>}
  </div>;
}

interface PotProps {
  control: RuntimeControl;
  stage?: 'nam' | 'ir';
  nav?: FootswitchNavigationState;
  disabled?: boolean;
  ariaLabel?: string;
  assignment?: ParameterExpressionAssignment;
  onSelectControl?: (control: RuntimeControl) => void;
  onChange: (key: string, value: number) => void;
  onPreview?: (key: string, value: number, interactionId: string, sequence: number) => void;
  registerPreview?: RegisterPreview;
}

export function CapturePot({ control, stage, nav, disabled, ariaLabel, assignment, onSelectControl, onChange, onPreview, registerPreview }: PotProps) {
  const register = useCallback((callback: ((value: number) => void) | null) => registerPreview?.(control.key, callback), [control.key, registerPreview]);
  const { renderedValue, pointerProps, keyboardProps, resetValue } = useBoundedVerticalControl({
    value: control.value, min: control.min, max: control.max, step: control.step,
    interactionPrefix: control.key,
    onCommit: (value) => onChange(control.key, value),
    onPreview: onPreview && ((value, interactionId, sequence) => onPreview(control.key, value, interactionId, sequence)),
    registerExternalPreview: register,
  });
  const gestures = useControlDoubleTap(pointerProps, () => resetValue(control.defaultValue), !disabled);
  const fraction = Math.max(0, Math.min(1, (renderedValue - control.min) / (control.max - control.min || 1)));
  const id = `${stage}-control-${control.key}`;
  const select = () => { if (!disabled) { nav?.selectId(id, true); onSelectControl?.(control); } };
  return <CapturePotFace label={control.label} valueText={potValueFormatter(control)(renderedValue)} fraction={fraction}
    controlKey={stage === 'ir' ? control.key : undefined}
    sliderProps={{ 'aria-label': ariaLabel ?? control.label, 'aria-valuemin': control.min, 'aria-valuemax': control.max,
      'aria-valuenow': renderedValue, 'aria-disabled': disabled || undefined, ...nav?.selectableProps(id),
      ...(disabled ? {
        tabIndex: -1, onPointerMove: gestures.onPointerCancel, onPointerUp: gestures.onPointerCancel,
        onPointerCancel: gestures.onPointerCancel, onLostPointerCapture: gestures.onLostPointerCapture,
      } : { ...keyboardProps, ...gestures }), onFocus: select, onPointerDownCapture: select }}>
    {nav && <FootswitchSelectionOverlay persistExpressionBadge selected={nav.isSelected(id)} fineMode={nav.fineMode}
      expressionPedal={nav.isSelected(id) && nav.expressionPedal !== null ? nav.expressionPedal : expressionAssignmentPedal(assignment)} radius="50%" />}
  </CapturePotFace>;
}
