import type { ParameterAssignmentChange } from '../../../../lib/presetExpressionAssignments';
import { useModifierPreviews } from '../../../../lib/useModifierPreviews';
import { potValueFormatter } from '../../../../lib/potValueDisplay';
import { type ReactNode, useCallback, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { FootswitchHintOverlay, FootswitchSelectionOverlay, useFootswitchNavigation, footswitchValueStep, valueFromExpression, type FootswitchNavItem, type FootswitchNavigationState } from '../../../../lib/footswitchNavigation';
import { NamAmpArtwork, namGainPosition } from './NamAmpArtwork';
import { namAmpFolders, namFolderUpdates, selectedNamFolder, type NamSlot } from './namAmpFolders';
import { normaliseStageConfig } from './ampStageConfig';
import { buildRuntimeControls, type RuntimeControl } from './ampStageControls';
import { useBoundedVerticalControl } from './useBoundedVerticalControl';
import { useControlDoubleTap } from './useControlDoubleTap';
import { captureToneBands } from './CaptureToneControls';
import { CapturePot, CapturePotFace } from './CapturePot';
import { FocusVariantBar } from './FocusVariantBar';
import { FocusExpressionToggle } from './FocusExpressionToggle';
import { FocusExpressionMenu } from './FocusExpressionMenu';
import { ExpressionAssignmentPanel } from './ExpressionAssignmentPanel';
import { expressionAssignmentPedal, parameterExpressionAssignments, parameterExpressionRange, type ParameterExpressionAssignment } from '../../../../lib/presetExpressionAssignments';
import './ampFocus.css';
import type { AmpAssetFile, Pedal } from './types';

const formatGain = (control: RuntimeControl | undefined, value: number) => control ? potValueFormatter(control)(value) : '--';
type RegisterPreview = (key: string, handler: ((value: number) => void) | null) => void;

function useGain(control: RuntimeControl | undefined, onChange: (key: string, value: number) => void,
  onPreview: ((key: string, value: number, interactionId: string, sequence: number) => void) | undefined, registerPreview: RegisterPreview) {
  const register = useCallback((handler: ((value: number) => void) | null) => {
    if (control) registerPreview(control.key, handler);
  }, [control?.key, registerPreview]);
  return useBoundedVerticalControl({ value: control?.value ?? 0, min: control?.min ?? -1, max: control?.max ?? 1,
    step: control?.step ?? 0.1, interactionPrefix: `nam-${control?.key ?? 'unavailable'}`,
    onCommit: value => { if (control) onChange(control.key, value); },
    onPreview: onPreview && control ? (value, id, sequence) => onPreview(control.key, value, id, sequence) : undefined,
    registerExternalPreview: register });
}

function NamAmpPanel({ input, output, inputGain, outputGain, artworkId, origin, name, busy, nav, slotLabel, assignments, onSelectControl, sharedControl, children }: {
  children: ReactNode; sharedControl?: ReactNode;
  input?: RuntimeControl; output?: RuntimeControl; artworkId?: string; origin?: AmpAssetFile['tone3000']; name: string; busy: boolean;
  nav: FootswitchNavigationState; slotLabel: string;
  assignments: Record<string, ParameterExpressionAssignment>;
  onSelectControl: (control: RuntimeControl) => void;
  inputGain: ReturnType<typeof useGain>; outputGain: ReturnType<typeof useGain>;
}) {
  const inputGestures = useControlDoubleTap(inputGain.pointerProps, () => inputGain.resetValue(0), !busy && Boolean(input));
  const outputGestures = useControlDoubleTap(outputGain.pointerProps, () => outputGain.resetValue(0), !busy && Boolean(output));
  const gains = [
    { control: input, gain: inputGain, gestures: inputGestures, label: 'Input' },
    { control: output, gain: outputGain, gestures: outputGestures, label: 'Output' },
  ];
  const sliderProps = (index: number) => {
    const { control, gain, gestures, label } = gains[index];
    const disabled = busy || !control;
    return { role: 'slider' as const, 'aria-label': `${slotLabel}${label} knob`, 'aria-orientation': 'vertical' as const,
      'aria-valuemin': control?.min ?? 0, 'aria-valuemax': control?.max ?? 0,
      'aria-valuenow': gain.renderedValue, 'aria-valuetext': formatGain(control, gain.renderedValue), 'aria-disabled': disabled || undefined,
      'data-no-swipe': 'true', ...nav.selectableProps(`nam-control-${control?.key}`),
      ...(disabled ? {
        tabIndex: -1,
        onPointerMove: gestures.onPointerCancel,
        onPointerUp: gestures.onPointerCancel,
        onPointerCancel: gestures.onPointerCancel,
        onLostPointerCapture: gestures.onLostPointerCapture,
      } : { ...gain.keyboardProps, ...gestures }),
      onFocus: () => { if (!disabled) { nav.selectId(`nam-control-${control.key}`); onSelectControl(control); } },
      onPointerDownCapture: () => { if (!disabled) { nav.selectId(`nam-control-${control.key}`); onSelectControl(control); } },
    };
  };
  const gainPot = (index: number) => {
    const { control, gain, label } = gains[index];
    const id = `nam-control-${control?.key}`;
    return <CapturePotFace label={label} indicator={label.toLowerCase()} sliderProps={sliderProps(index)}
      fraction={namGainPosition(control, gain.renderedValue)} valueText={formatGain(control, gain.renderedValue)}>
      <FootswitchSelectionOverlay persistExpressionBadge selected={nav.isSelected(id)} fineMode={nav.fineMode}
        expressionPedal={nav.isSelected(id) && nav.expressionPedal !== null
          ? nav.expressionPedal : expressionAssignmentPedal(assignments[control?.key ?? ''])} radius="50%" />
    </CapturePotFace>;
  };
  return <div className="nam-native-panel" data-nam-amp-panel>
    <NamAmpArtwork name={name} artworkId={artworkId} origin={origin} slotLabel={slotLabel}
      gains={<>{gainPot(0)}{gainPot(1)}</>} tones={children} sharedControl={sharedControl} />
  </div>;
}

export function NamFocusControls({ amp, singleNam = false, loopId, namFiles, busy, runtimeEnabled, dropSlot = 'fileB', onSlotChange, registerDropTarget, dropTargetActive, onBack, onChoose, onStageChange, onParameterChange, onParameterPreview, onExpressionAssignmentChange }: {
  loopId?: 'loop1' | 'loop2';
  singleNam?: boolean;
  dropSlot?: NamSlot; onSlotChange?: (slot: NamSlot) => void;
  registerDropTarget?: (node: HTMLDivElement | null) => void; dropTargetActive?: boolean;
  amp: Pedal; namFiles: AmpAssetFile[]; busy: boolean; runtimeEnabled: boolean; onBack: () => void;
  onChoose: (slot?: NamSlot) => void; onStageChange: (updates: Record<string, unknown>) => void;
  onParameterChange: (key: string, value: number) => void;
  onParameterPreview?: (key: string, value: number, interactionId: string, sequence: number) => void;
  onExpressionAssignmentChange?: ParameterAssignmentChange;
}) {
  const config = normaliseStageConfig(amp.metadata).nam;
  const dualActive = config.dualMode && !singleNam;
  const loadedSlot = !config.fileA && config.fileB ? 'fileB' : 'fileA';
  const secondSlot = loadedSlot === 'fileA' ? 'fileB' : 'fileA';
  const slots: NamSlot[] = dualActive ? ['fileA', 'fileB'] : [loadedSlot];
  const folders = useMemo(() => namAmpFolders(namFiles), [namFiles]);
  const variants = slots.map(slot => {
    const folder = folders.find(folder => folder.files.some(file => file.path === config[slot]));
    const files = folder?.files.filter(file => file.loadable !== false) ?? [];
    const index = files.findIndex(file => file.path === config[slot]);
    const savedFolder = selectedNamFolder(config, slot);
    const origin = files[index]?.tone3000 ?? savedFolder?.tone3000;
    const tones = captureToneBands(amp, slot === 'fileA' ? 'mnam_tone_a_' : 'mnam_tone_b_');
    return { slot, folder, files, index, origin, tones, selection: folder ?? savedFolder };
  });
  const controls = [...buildRuntimeControls(amp, 'nam'), ...variants.flatMap(variant => variant.tones)];
  const [assignmentKey, setAssignmentKey] = useState<string | null>(null);
  const [assignmentMode, setAssignmentMode] = useState<'expression' | 'modifiers'>('expression');
  const assignmentControl = controls.find((control) => control.key === assignmentKey);
  const assignments = useMemo(() => parameterExpressionAssignments(amp.metadata), [amp.metadata]);
  const expressionValue = (control: RuntimeControl, value: number) => {
    const assignment = assignments[control.key];
    const range = parameterExpressionRange(assignment, control.min, control.max);
    const inverted = assignment && 'inverted' in assignment && assignment.inverted;
    return valueFromExpression(inverted ? 127 - value : value, range.minimum, range.maximum, control.step);
  };
  const selectAssignmentControl = (control: RuntimeControl) => { if (assignmentKey) setAssignmentKey(control.key); };

  const input = controls.find(control => control.gtxName === 'mnam.input');
  const inputB = controls.find(control => control.gtxName === 'mnam.inputb');
  const output = controls.find(control => control.gtxName === 'mnam.output');
  const panelControls = variants.map(variant => ({
    ...variant,
    inputControl: variant.slot === 'fileA' ? input : inputB,
    shared: dualActive ? controls.find(control => control.gtxName === (
      variant.slot === 'fileA' ? 'mnam.mix' : 'mnam.cdelay'
    )) : undefined,
  }));
  // Both output pots share one footswitch target.
  const rows = panelControls.map(({ inputControl, tones, shared }, index) =>
    [inputControl, index === 0 ? output : undefined, ...tones, shared]);
  const visible = rows.flat().filter((control): control is RuntimeControl => Boolean(control));
  const previews = useRef(new Map<string, (value: number) => void>());
  const registerPreview = useCallback<RegisterPreview>((key, handler) => { if (handler) previews.current.set(key, handler); else previews.current.delete(key); }, []);
  useModifierPreviews(amp, loopId, controls, (key, value) => previews.current.get(key)?.(value), runtimeEnabled);
  // Both output knobs share one gesture state because NAM has a single output gain.
  const inputGain = useGain(input, onParameterChange, onParameterPreview, registerPreview);
  const inputBGain = useGain(inputB, onParameterChange, onParameterPreview, registerPreview);
  const outputGain = useGain(output, onParameterChange, onParameterPreview, registerPreview);
  const variantItems: FootswitchNavItem[] = variants.flatMap(({ slot, folder, files, index }, col) => [-1, 1].map(direction => ({
    id: `nam-${slot}-${direction}`, row: 0, col: col * 3 + 1 + (direction === 1 ? 1 : 0),
    label: `${direction === -1 ? 'Previous' : 'Next'} NAM ${slot === 'fileA' ? 'A' : 'B'} Variant`,
    disabled: busy || index < 0 || !files[index + direction], selectEntersFineMode: false,
    onSelect: () => { if (!busy && folder && index >= 0 && files[index + direction]) { onSlotChange?.(slot); onStageChange(namFolderUpdates(folder, files[index + direction], slot)); } },
  })));
  const actions: FootswitchNavItem[] = [
    { id: 'nam-back', label: 'Back', onSelect: onBack, row: 0, col: 0 },
    ...slots.map((slot, index) => ({ id: `nam-choose-${slot}`, label: `Choose NAM ${slot === 'fileA' ? 'A' : 'B'}`, onSelect: () => onChoose(slot), row: 0, col: 3 + index * 3 })),
    ...(singleNam ? [] : !dualActive ? [{ id: 'nam-add', label: 'Add NAM Amp', onSelect: () => onChoose(secondSlot), row: 0, col: 4 }] : [
      { id: 'nam-single', label: 'Use Single NAM', onSelect: () => onStageChange({ dualMode: false }), row: 0, col: 7 },
    ]),
  ];
  const nav = useFootswitchNavigation({ active: runtimeEnabled && !assignmentControl, selectionScope: `nam-${amp.instanceId}-${config.dualMode}`, preserveFineModeOnSelectionScopeChange: true,
    items: [...actions.map(item => ({ ...item, disabled: busy, selectEntersFineMode: false })), ...variantItems,
      ...rows.flatMap((controls, row) => controls.flatMap((control, col) => control ? [{ id: `nam-control-${control.key}`, row: row + 1, col,
        label: control === input ? 'Input' : control === output ? 'Output' : control.label,
        disabled: busy || (control === panelControls[row].shared && !config.enabled), selectEntersFineMode: true,
        onIncrement: () => onParameterChange(control.key, Math.min(control.max, control.value + footswitchValueStep(control.min, control.max, control.step))),
        onDecrement: () => onParameterChange(control.key, Math.max(control.min, control.value - footswitchValueStep(control.min, control.max, control.step))),
        onExpressionPreview: (value: number) => previews.current.get(control.key)?.(expressionValue(control, value)),
        onExpressionAudiblePreview: (value, _event, interaction) => onParameterPreview?.(control.key, expressionValue(control, value), interaction.interactionId, interaction.sequence),
        onExpressionCommit: (value: number) => onParameterChange(control.key, expressionValue(control, value)),
        assignedExpressionPedal: expressionAssignmentPedal(assignments[control.key]),
        onExpressionPedalChange: onExpressionAssignmentChange ? (pedal) => {
          const previous = assignments[control.key];
          onExpressionAssignmentChange(control.key, pedal === null ? null : {
            ...(previous && 'pedal' in previous ? previous : {}), pedal,
          });
        } : undefined,
      } satisfies FootswitchNavItem] : []))] });
  const actionButton = (id: string, content: ReactNode, className: string, pressed?: boolean) => {
    const action = actions.find(item => item.id === id)!;
    return <button key={id} type="button" aria-label={action.label} aria-pressed={pressed} title={action.label} disabled={busy}
      {...nav.selectableProps(id)} onClick={action.onSelect} className={`${className} disabled:opacity-35 ${nav.isSelected(id) ? 'ring-2 ring-orange-400' : ''}`}>{content}</button>;
  };
  const selectedControl = visible.find((control) => nav.isSelected(`nam-control-${control.key}`)) ?? visible[0];
  return <div className="amp-focus" aria-busy={busy} data-nam-focus>
    <div className="nam-focus-body">
      {assignmentControl && onExpressionAssignmentChange ? <FocusExpressionMenu mode={assignmentMode} id="nam-expression-row" data-amp-expression data-expression-layout="vertical" aria-label={`${assignmentControl.label} Expression Assignment`}>
        <ExpressionAssignmentPanel mode={assignmentMode} className="expression-assignment-inline" control={assignmentControl} runtimeEnabled={runtimeEnabled} assignment={assignments[assignmentControl.key] ?? null}
          onValuePreview={value => previews.current.get(assignmentControl.key)?.(value)}
          onAssignmentChange={(assignment) => onExpressionAssignmentChange(assignmentControl.key, assignment)} />
      </FocusExpressionMenu> : null}
      <div className="nam-focus-main" data-nam-amps>
        <div className="nam-focus-rack" data-single={!dualActive || undefined}
          style={{ filter: config.enabled ? undefined : 'grayscale(0.38) blur(0.7px)', opacity: config.enabled ? 1 : 0.5, transition: 'filter 180ms ease, opacity 180ms ease' }}>
          {panelControls.map(({ slot, selection, origin, tones, inputControl, shared }) => <div
            key={slot} ref={slot === dropSlot ? registerDropTarget : undefined}
            className={`nam-focus-model ${slot === dropSlot && dropTargetActive ? 'rounded-xl ring-2 ring-orange-400' : ''}`}>
            <NamAmpPanel
              input={inputControl} inputGain={slot === 'fileB' ? inputBGain : inputGain}
              output={output} outputGain={outputGain} origin={origin} artworkId={selection?.artworkId}
              name={origin?.title || selection?.name || `NAM ${slot === 'fileA' ? 'A' : 'B'} Amp`}
              slotLabel={dualActive ? `NAM ${slot === 'fileA' ? 'A' : 'B'} ` : ''}
              busy={busy} nav={nav} assignments={assignments} onSelectControl={selectAssignmentControl}
              sharedControl={shared && <CapturePot stage="nam" control={shared} nav={nav}
                disabled={busy || !config.enabled} assignment={assignments[shared.key]} onSelectControl={selectAssignmentControl}
                onChange={onParameterChange} onPreview={onParameterPreview} registerPreview={registerPreview} />}>
              {tones.map(control => <CapturePot key={control.key} stage="nam" control={control} nav={nav} disabled={busy}
                ariaLabel={dualActive ? `NAM ${slot === 'fileA' ? 'A' : 'B'} ${control.label}` : control.label}
                assignment={assignments[control.key]} onSelectControl={selectAssignmentControl} registerPreview={registerPreview}
                onChange={onParameterChange} onPreview={onParameterPreview} />)}
            </NamAmpPanel>
          </div>)}
        </div>
      </div>
    </div>
    <FocusVariantBar label="NAM Variants"><div className="focus-variant-group" data-nam-variants>
      {variants.map(({ slot, files, index }) => {
        const name = files[index]?.name || config[slot]?.split('/').pop() || 'No file selected';
        const arrow = (direction: number) => {
          const item = variantItems.find(item => item.id === `nam-${slot}-${direction}`)!;
          return <button type="button" aria-label={item.label} disabled={item.disabled} {...nav.selectableProps(item.id)}
            className="focus-variant-button" onClick={item.onSelect}>{direction < 0 ? <ChevronLeft /> : <ChevronRight />}</button>;
        };
        return <div key={slot} className="focus-variant-group" aria-label={`NAM ${slot === 'fileA' ? 'A' : 'B'} variants`}>
          {arrow(-1)}
          <button type="button" className="focus-variant-name" aria-label={`Choose NAM ${slot === 'fileA' ? 'A' : 'B'}`}
            disabled={busy} {...nav.selectableProps(`nam-choose-${slot}`)} onClick={() => onChoose(slot)}>
            <p>{config.dualMode ? `NAM ${slot === 'fileA' ? 'A' : 'B'} · Variant` : 'Variant'} {index >= 0 && `${index + 1}/${files.length}`}</p>
            <p title={name}>{name}</p>
          </button>
          {arrow(1)}
        </div>;
      })}
     </div>
      {!singleNam && !dualActive && <div ref={dropSlot === secondSlot ? registerDropTarget : undefined}
        data-nam-add-target data-drop-active={dropSlot === secondSlot && dropTargetActive || undefined}>
        {actionButton('nam-add', <><Plus aria-hidden="true" /> Add Amp</>, 'focus-variant-button nam-add-model')}
      </div>}
      {dualActive && actionButton('nam-single', 'Single NAM', 'nam-single-button')}
      {selectedControl && onExpressionAssignmentChange ? <FocusExpressionToggle metadata={amp.metadata} keys={visible.map(control => control.key)} onChange={onExpressionAssignmentChange}
            mode={assignmentMode} onModeChange={setAssignmentMode} open={Boolean(assignmentControl)} disabled={busy} controlsId="nam-expression-row"
        onToggle={() => setAssignmentKey(assignmentControl ? null : selectedControl.key)} /> : null}
    </FocusVariantBar>
    <FootswitchHintOverlay fineMode={nav.fineMode} expressionPedal={nav.expressionPedal} labels={nav.labels} visible={nav.labelsVisible && !assignmentControl} />
  </div>;
}
