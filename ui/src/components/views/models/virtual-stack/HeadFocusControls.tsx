import { useModifierPreviews } from '../../../../lib/useModifierPreviews';
import { potValueFormatter } from '../../../../lib/potValueDisplay';
import { buildHeadControls, type AmpControl } from './ampStageControls';
import { AmpLayeredArtwork, type AmpLayeredArtworkHandle } from './AmpLayeredArtwork';
import { FocusExpressionToggle } from './FocusExpressionToggle';
import { FocusExpressionMenu } from './FocusExpressionMenu';
import './ampFocus.css';
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState, useLayoutEffect } from 'react';
import {
  FootswitchHintOverlay,
  FootswitchSelectionOverlay,
  useFootswitchNavigation,
  type FootswitchNavItem,
  type FootswitchNavigationState,
} from '../../../../lib/footswitchNavigation';
import {
  expressionAssignmentPedal,
  parameterExpressionAssignments,
  parameterExpressionRange,
  type ParameterAssignmentChange,
} from '../../../../lib/presetExpressionAssignments';
import { ExpressionAssignmentPanel } from './ExpressionAssignmentPanel';
import { getGTXAmpArtwork, type GTXAmpArtwork, type GTXAmpArtworkControl } from './gtxAmpArtwork';
import {
  getGTXAmpModel,
} from './gtxAmpModels';
import type { AmpStageConfig, Pedal } from './types';
import { useBoundedVerticalControl } from './useBoundedVerticalControl';
import { useControlDoubleTap } from './useControlDoubleTap';

interface HeadFocusControlsProps {
  loopId?: 'loop1' | 'loop2';
  amp: Pedal;
  stageConfig: AmpStageConfig;
  footswitchActive?: boolean;
  notice?: string;
  changingModel?: boolean;
  onBack: () => void;
  onChoose?: () => void;
  onParameterChange: (paramName: string, value: number) => void;
  onParameterPreview?: (paramName: string, value: number, interactionId: string, sequence: number) => void;
  onExpressionAssignmentChange?: ParameterAssignmentChange;
}

type RegisterPreview = (handler: ((value: number) => void) | null) => void;
const CONTROL_STEP = 0.01;
let levelInteractionSequence = 0;

function clamp(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function controlValueLabel(control: AmpControl, value: number): string {
  return potValueFormatter({ label: control.label, min: 0, max: 1 })(value);
}

type ControlBankBounds = { left: number; top: number; right: number; bottom: number };

function focusControlBank(artwork: GTXAmpArtwork): ControlBankBounds {
  const authored = artwork.controlBankBounds;
  const touchBounds = artwork.controls.map(control => {
    const center = control.hitCenter ?? control.pivot;
    const radius = (control.hitDiameter ?? control.size) * .675;
    return { left: center[0] - radius, right: center[0] + radius, top: center[1] - radius, bottom: center[1] + radius };
  });
  return {
    left: Math.min(authored?.left ?? Infinity, ...touchBounds.map(bounds => bounds.left)),
    right: Math.max(authored?.right ?? -Infinity, ...touchBounds.map(bounds => bounds.right)),
    top: Math.min(authored?.top ?? Infinity, ...touchBounds.map(bounds => bounds.top)),
    bottom: Math.max(authored?.bottom ?? -Infinity, ...touchBounds.map(bounds => bounds.bottom)),
  };
}

function AmpArtworkFrame({ artwork, bank, children }: { artwork: GTXAmpArtwork; bank: ControlBankBounds; children: ReactNode }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [frame, setFrame] = useState({ scale: 1, left: 0, top: 0 });
  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const updateFrame = () => {
      const { width, height } = container.getBoundingClientRect();
      if (width <= 0 || height <= 0) return;
      const sidePadding = 24;
      const topPadding = 24;
      // Readouts sit beneath all authored labels; the reset hint has its own
      // space above the footer. No transparent SVG layer bounds affect fit.
      const bottomSpace = 72;
      const availableHeight = Math.max(1, height - topPadding - bottomSpace);
      const bankWidth = Math.max(1, bank.right - bank.left);
      const bankHeight = Math.max(1, bank.bottom - bank.top);
      const scale = Math.min(2.5, Math.max(1, width - sidePadding * 2) / bankWidth, availableHeight / bankHeight);
      setFrame({
        scale,
        left: (width - bankWidth * scale) / 2 - bank.left * scale,
        top: topPadding + (availableHeight - bankHeight * scale) / 2 - bank.top * scale,
      });
    };
    updateFrame();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(updateFrame);
    observer?.observe(container);
    return () => observer?.disconnect();
  }, [artwork, bank]);
  return (
    <div ref={containerRef} className="amp-artwork-viewport" data-amp-control-crop>
      <div className="amp-artwork-canvas" data-amp-artwork-scale={frame.scale} style={{
        width: artwork.canvas.width * frame.scale, height: artwork.canvas.height * frame.scale,
        left: frame.left, top: frame.top,
      }}>
        {children}
      </div>
    </div>
  );
}

function AmpRotor({
  control,
  position,
  canvas,
  readoutY,
  selected,
  fineMode,
  expressionPedal,
  selectableProps,
  onSelect,
  onChange,
  onPreview,
  registerPreview,
  disabled,
  onRenderedValueChange,
}: {
  control: AmpControl;
  position: GTXAmpArtworkControl;
  canvas: GTXAmpArtwork['canvas'];
  readoutY: number;
  selected: boolean;
  fineMode: boolean;
  expressionPedal: FootswitchNavigationState['expressionPedal'];
  selectableProps: ReturnType<FootswitchNavigationState['selectableProps']>;
  onSelect: () => void;
  onChange: (value: number) => void;
  onPreview?: (value: number, interactionId: string, sequence: number) => void;
  registerPreview: RegisterPreview;
  disabled: boolean;
  onRenderedValueChange: (value: number) => void;
}) {
  const { renderedValue, pointerProps, keyboardProps, resetValue } = useBoundedVerticalControl({
    value: control.value,
    min: 0,
    max: 1,
    step: CONTROL_STEP,
    interactionPrefix: `amp-${control.parameterName}`,
    onCommit: onChange,
    onPreview,
    registerExternalPreview: registerPreview,
  });
  const gestures = useControlDoubleTap(pointerProps, () => resetValue(control.defaultValue), !disabled);

  useLayoutEffect(() => { onRenderedValueChange(renderedValue); }, [onRenderedValueChange, renderedValue]);
  const center = position.hitCenter ?? position.pivot;
  const diameter = position.hitDiameter ?? position.size;
  return (
    <div className="amp-native-control" data-amp-control={control.id} style={{
      left: `${center[0] / canvas.width * 100}%`, top: `${center[1] / canvas.height * 100}%`,
      width: `${diameter / canvas.width * 100}%`, aspectRatio: '1',
    }}>
      <div
        {...selectableProps}
        {...(disabled ? { tabIndex: -1 } : keyboardProps)}
        {...(disabled ? {
          onPointerMove: gestures.onPointerCancel,
          onPointerUp: gestures.onPointerCancel,
          onPointerCancel: gestures.onPointerCancel,
          onLostPointerCapture: gestures.onLostPointerCapture,
        } : gestures)}
        role="slider"
        aria-label={control.label}
        aria-orientation="vertical"
        aria-valuemin={0}
        aria-valuemax={1}
        aria-valuenow={renderedValue}
        aria-valuetext={controlValueLabel(control, renderedValue)}
        aria-disabled={disabled || undefined}
        data-no-swipe="true"
        onPointerDownCapture={disabled ? undefined : onSelect}
        onFocus={disabled ? undefined : onSelect}
        className="amp-native-slider"
      />
      <div className="amp-native-selection" data-amp-pot-outline={control.id} aria-hidden="true">
        <FootswitchSelectionOverlay persistExpressionBadge selected={selected} fineMode={fineMode}
          expressionPedal={expressionPedal} radius="999px" inset="0px" />
      </div>
      <output aria-hidden="true" className="amp-native-value"
        style={{ top: `calc(${50 + (readoutY - center[1]) / diameter * 100}% + 12px)` }}>
        {controlValueLabel(control, renderedValue)}
      </output>
    </div>
  );
}

function AmpLevel({
  control, onChange, onPreview, registerPreview, onSelect, disabled,
}: {
  control: AmpControl;
  onChange: (value: number) => void;
  onPreview?: (value: number, interactionId: string, sequence: number) => void;
  registerPreview: RegisterPreview;
  onSelect: () => void;
  disabled: boolean;
}) {
  const [value, setValue] = useState(control.value);
  const gestureRef = useRef<{
    start: number; latest: number; interactionId: string; sequence: number;
    lastPreviewAt: number; previewSent: boolean;
  } | null>(null);
  const previewTimerRef = useRef<number | null>(null);
  const callbacksRef = useRef({ onChange, onPreview });
  useEffect(() => { callbacksRef.current = { onChange, onPreview }; }, [onChange, onPreview]);
  useEffect(() => {
    if (!gestureRef.current) setValue(control.value);
  }, [control.value]);
  useEffect(() => {
    registerPreview((next) => { if (!gestureRef.current) setValue(clamp(next)); });
    return () => registerPreview(null);
  }, [registerPreview]);
  const dispatchPreview = useCallback(() => {
    previewTimerRef.current = null;
    const gesture = gestureRef.current;
    if (!gesture || !callbacksRef.current.onPreview) return;
    gesture.lastPreviewAt = window.performance.now();
    gesture.previewSent = true;
    gesture.sequence += 1;
    callbacksRef.current.onPreview(gesture.latest, gesture.interactionId, gesture.sequence);
  }, []);
  const finishGesture = useCallback((cancelled: boolean) => {
    if (previewTimerRef.current !== null) window.clearTimeout(previewTimerRef.current);
    previewTimerRef.current = null;
    const gesture = gestureRef.current;
    gestureRef.current = null;
    if (!gesture) return;
    const finalValue = cancelled ? gesture.start : gesture.latest;
    setValue(finalValue);
    if (finalValue !== gesture.start || (cancelled && gesture.previewSent)) callbacksRef.current.onChange(finalValue);
  }, []);
  useEffect(() => {
    if (disabled) finishGesture(true);
  }, [disabled, finishGesture]);
  useEffect(() => () => {
    if (previewTimerRef.current !== null) window.clearTimeout(previewTimerRef.current);
    const gesture = gestureRef.current;
    gestureRef.current = null;
    if (gesture?.previewSent) callbacksRef.current.onChange(gesture.start);
  }, []);
  return (
    <label className="amp-level-control">
      <span className="text-sm font-black uppercase tracking-widest">Level</span>
      <input
        type="range"
        disabled={disabled}
        min={0}
        max={1}
        step={CONTROL_STEP}
        value={value}
        aria-label="Level"
        aria-valuetext={controlValueLabel(control, value)}
        onFocus={onSelect}
        onPointerDown={(event) => {
          if (disabled || !event.isPrimary || gestureRef.current) return;
          onSelect();
          event.currentTarget.setPointerCapture(event.pointerId);
          levelInteractionSequence += 1;
          gestureRef.current = {
            start: value, latest: value, sequence: 0, lastPreviewAt: Number.NEGATIVE_INFINITY,
            previewSent: false, interactionId: `amp-level-${Date.now()}-${levelInteractionSequence}`,
          };
        }}
        onPointerUp={() => finishGesture(false)}
        onPointerCancel={() => finishGesture(true)}
        onLostPointerCapture={() => finishGesture(true)}
        onBlur={() => finishGesture(false)}
        onChange={(event) => {
          if (disabled) return;
          const next = Number(event.currentTarget.value);
          setValue(next);
          const gesture = gestureRef.current;
          if (!gesture) {
            onChange(next);
            return;
          }
          gesture.latest = next;
          if (!onPreview) return;
          const remaining = 50 - (window.performance.now() - gesture.lastPreviewAt);
          if (remaining <= 0) {
            if (previewTimerRef.current !== null) window.clearTimeout(previewTimerRef.current);
            dispatchPreview();
          } else if (previewTimerRef.current === null) {
            previewTimerRef.current = window.setTimeout(dispatchPreview, remaining);
          }
        }}
        className="amp-level-range"
      />
      <span aria-hidden="true" className="amp-level-value">{controlValueLabel(control, value)}</span>
    </label>
  );
}

export function HeadFocusControls({
  amp,
  loopId,
  stageConfig,
  footswitchActive = true,
  notice,
  changingModel = false,
  onBack,
  onChoose,
  onParameterChange,
  onParameterPreview,
  onExpressionAssignmentChange,
}: HeadFocusControlsProps) {
  const artworkRef = useRef<AmpLayeredArtworkHandle>(null);
  const model = getGTXAmpModel(stageConfig.head.modelId);
  const artwork = model ? getGTXAmpArtwork(model.id) : undefined;
  const controlBank = useMemo(() => artwork ? focusControlBank(artwork) : null, [artwork]);
  const [assignmentControlId, setAssignmentControlId] = useState<string | null>(null);
  const [assignmentMode, setAssignmentMode] = useState<'expression' | 'modifiers'>('expression');
  const expressionPreviewHandlersRef = useRef(new Map<string, (value: number) => void>());
  const controls = useMemo(() => buildHeadControls(amp, stageConfig), [amp, stageConfig]);
  const expressionAssignments = useMemo(() => parameterExpressionAssignments(amp.metadata), [amp.metadata]);
  useModifierPreviews(amp, loopId, controls.map(control => ({ key: control.id, parameter: control.parameterName, value: control.value })),
    (key, value) => expressionPreviewHandlersRef.current.get(key)?.(value), footswitchActive);
  const level = controls.find((control) => control.id === 'level');
  const pots = controls.filter((control) => control.id !== 'level');
  const controlColumnCount = Math.max(1, pots.length);
  const assignmentControl = controls.find((control) => control.id === assignmentControlId);
  const previewRegistrations = useMemo(() => Object.fromEntries(controls.map((control) => [
    control.id,
    (handler: ((value: number) => void) | null) => {
      if (handler) expressionPreviewHandlersRef.current.set(control.id, handler);
      else expressionPreviewHandlersRef.current.delete(control.id);
    },
  ])), [model?.id]);

  useEffect(() => {
    setAssignmentControlId(null);
  }, [model?.id]);

  const handleBack = onBack;
  const expressionValueForControl = useCallback((control: AmpControl, value: number) => {
    const assignment = expressionAssignments[control.parameterName];
    const range = parameterExpressionRange(assignment, 0, 1);
    const inverted = assignment && 'inverted' in assignment && assignment.inverted;
    // MIDI has 128 positions indexed 0..127. Match Houston's persisted
    // expression mapper, including both endpoints and its 0.001 macro step.
    const position = clamp((inverted ? 127 - value : value) / 127);
    const result = range.minimum + ((range.maximum - range.minimum) * position);
    return Math.max(range.minimum, Math.min(range.maximum,
      range.minimum + (Math.round((result - range.minimum) / 0.001) * 0.001)));
  }, [expressionAssignments]);
  const footswitchItems = useMemo<FootswitchNavItem[]>(() => [
    { id: 'gtx-back', row: 0, col: 0, label: 'Back', onSelect: handleBack, selectEntersFineMode: false },
    ...(onChoose ? [{ id: 'gtx-choose', row: 0, col: 1, label: 'Choose Amp', disabled: changingModel, onSelect: onChoose, selectEntersFineMode: false }] : []),
    ...controls.map((control, index) => ({
      id: `gtx-control-${control.id}`,
      row: control.id === 'level' ? 4 : 2 + Math.floor(index / controlColumnCount),
      col: control.id === 'level' ? 0 : index % controlColumnCount,
      label: control.label,
      disabled: changingModel,
      selectEntersFineMode: true,
      incrementLabel: 'Value +', decrementLabel: 'Value -',
      onIncrement: () => onParameterChange(control.parameterName, clamp(control.value + CONTROL_STEP)),
      onDecrement: () => onParameterChange(control.parameterName, clamp(control.value - CONTROL_STEP)),
      onExpressionPreview: (value: number) => expressionPreviewHandlersRef.current.get(control.id)?.(expressionValueForControl(control, value)),
      onExpressionAudiblePreview: (value, _event, interaction) => onParameterPreview?.(
        control.parameterName, expressionValueForControl(control, value), interaction.interactionId, interaction.sequence,
      ),
      onExpressionCommit: (value: number) => onParameterChange(control.parameterName, expressionValueForControl(control, value)),
      assignedExpressionPedal: expressionAssignmentPedal(expressionAssignments[control.parameterName]),
      onExpressionPedalChange: onExpressionAssignmentChange ? (pedal) => {
        const previous = expressionAssignments[control.parameterName];
        onExpressionAssignmentChange(control.parameterName, pedal === null ? null : {
          ...(previous && 'pedal' in previous ? previous : {}), pedal,
        });
      } : undefined,
    } satisfies FootswitchNavItem)),
  ], [changingModel, controlColumnCount, controls, expressionAssignments, expressionValueForControl, handleBack, onChoose, onParameterChange, onParameterPreview, onExpressionAssignmentChange]);
  const footswitchNav = useFootswitchNavigation({
    active: footswitchActive && !assignmentControl,
    items: footswitchItems,
    initialSelectedId: pots[0] ? `gtx-control-${pots[0].id}` : null,
    selectionScope: `amp-gtx-${model?.id ?? 'legacy'}`,
  });
  const selectedControl = controls.find((control) => footswitchNav.isSelected(`gtx-control-${control.id}`));
  const selectControl = useCallback((control: AmpControl) => {
    footswitchNav.selectId(`gtx-control-${control.id}`, true);
    footswitchNav.setExpressionPedal(expressionAssignmentPedal(expressionAssignments[control.parameterName]));
  }, [expressionAssignments, footswitchNav]);
  const selectionOverlay = (id: string, radius = '0') => (
    <FootswitchSelectionOverlay persistExpressionBadge selected={footswitchNav.isSelected(id)} fineMode={footswitchNav.fineMode}
      expressionPedal={footswitchNav.isSelected(id) && footswitchNav.expressionPedal !== null
        ? footswitchNav.expressionPedal : expressionAssignmentPedal(level ? expressionAssignments[level.parameterName] : null)} radius={radius} />
  );
  return (
    <div aria-busy={changingModel} className="amp-focus" data-amp-focus>
      {notice || changingModel ? (
        <div role="status" className="amp-focus-notice">{changingModel ? 'Loading amp model…' : notice}</div>
      ) : null}
      <div className="amp-focus-main amp-head-main">
        {assignmentControl && onExpressionAssignmentChange ? (
          <FocusExpressionMenu mode={assignmentMode} id="amp-expression-row" data-amp-expression data-expression-layout="vertical" aria-label={`${assignmentControl.label} Expression Assignment`}>
            <ExpressionAssignmentPanel mode={assignmentMode}
              className="expression-assignment-inline"
              runtimeEnabled={footswitchActive}
              control={{ ...assignmentControl, min: 0, max: 1, step: CONTROL_STEP }}
              assignment={expressionAssignments[assignmentControl.parameterName] ?? null}
              onValuePreview={value => expressionPreviewHandlersRef.current.get(assignmentControl.id)?.(value)}
              onAssignmentChange={(assignment) => onExpressionAssignmentChange(assignmentControl.parameterName, assignment)}
            />
          </FocusExpressionMenu>
        ) : null}
        <div className="amp-focus-artwork" style={{ filter: stageConfig.head.enabled ? undefined : 'grayscale(0.38) blur(0.7px)', opacity: stageConfig.head.enabled ? 1 : 0.5 }}>
          {model && artwork && controlBank ? (
            <AmpArtworkFrame artwork={artwork} bank={controlBank}>
              <AmpLayeredArtwork ref={artworkRef} artwork={artwork} name={model.name} values={Object.fromEntries(pots.map((control) => [control.id, control.value]))} />
              {pots.map((control) => {
                const position = artwork.controls.find((entry) => entry.slug === control.id);
                if (!position) return null;
                const id = `gtx-control-${control.id}`;
                const selected = footswitchNav.isSelected(id);
                return (
                  <AmpRotor
                    key={`${model.id}-${control.id}`}
                    control={control}
                    position={position}
                    canvas={artwork.canvas}
                    readoutY={controlBank.bottom}
                    disabled={changingModel}
                    selected={selected}
                    fineMode={footswitchNav.fineMode}
                    expressionPedal={selected && footswitchNav.expressionPedal !== null ? footswitchNav.expressionPedal : expressionAssignmentPedal(expressionAssignments[control.parameterName])}
                    selectableProps={footswitchNav.selectableProps(id)}
                    onSelect={() => { selectControl(control); if (assignmentControlId) setAssignmentControlId(control.id); }}
                    onChange={(value) => onParameterChange(control.parameterName, value)}
                    onPreview={onParameterPreview ? (value, interactionId, sequence) => onParameterPreview(control.parameterName, value, interactionId, sequence) : undefined}
                    registerPreview={previewRegistrations[control.id]}
                    onRenderedValueChange={(value) => artworkRef.current?.setControlValue(control.id, value)}
                  />
                );
              })}
            </AmpArtworkFrame>
          ) : <p className="amp-focus-empty">No curated amp controls available</p>}
        </div>
      </div>
      {model ? (
        <div className="amp-secondary-navigation" data-amp-secondary-navigation>
          {onChoose ? (
            <button type="button" disabled={changingModel} {...footswitchNav.selectableProps('gtx-choose')}
              className="amp-secondary-action" onClick={onChoose}>Choose Amp</button>
          ) : null}
          {level ? (
            <div {...footswitchNav.selectableProps('gtx-control-level')} className="amp-level-surface">
              <AmpLevel key={model.id} control={level} disabled={changingModel} onChange={(value) => onParameterChange(level.parameterName, value)} onPreview={onParameterPreview ? (value, interactionId, sequence) => onParameterPreview(level.parameterName, value, interactionId, sequence) : undefined} registerPreview={previewRegistrations.level} onSelect={() => { selectControl(level); if (assignmentControlId) setAssignmentControlId(level.id); }} />
              {selectionOverlay('gtx-control-level', '0')}
            </div>
          ) : null}
          {onExpressionAssignmentChange && controls.length > 0 ? (
            <FocusExpressionToggle metadata={amp.metadata} keys={controls.map(control => control.parameterName)} onChange={onExpressionAssignmentChange}
            mode={assignmentMode} onModeChange={setAssignmentMode} open={Boolean(assignmentControl)} disabled={changingModel} controlsId="amp-expression-row"
              onToggle={() => setAssignmentControlId(assignmentControl ? null : (selectedControl ?? pots[0] ?? level)!.id)} />
          ) : null}
        </div>
      ) : null}
      {model ? <p className="amp-focus-reset-hint">Double-tap a knob to reset it to its default value.</p> : null}
      <FootswitchHintOverlay fineMode={footswitchNav.fineMode} expressionPedal={footswitchNav.expressionPedal} labels={footswitchNav.labels} visible={footswitchNav.labelsVisible && !assignmentControl} />
    </div>
  );
}
