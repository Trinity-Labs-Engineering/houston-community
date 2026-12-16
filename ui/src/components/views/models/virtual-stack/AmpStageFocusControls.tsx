import { ToneBlock } from '../tone3000/ToneBlock';
import type { ParameterAssignmentChange } from '../../../../lib/presetExpressionAssignments';
import { useModifierPreviews } from '../../../../lib/useModifierPreviews';
import { LegacyHeadFocusControls } from './LegacyHeadFocusControls';
import { getGTXAmpModel } from './gtxAmpModels';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { cabCollections, cabCollectionUpdates, selectedCabCollection } from './cabCollections';
import { NamFocusControls } from './NamFocusControls';
import { cabArtwork, CAB_PLACEHOLDER_ARTWORK, cabSelectionDisplayName } from './gtxCabModels';
import { useCallback, useMemo, useRef, useState } from 'react';
import { FootswitchHintOverlay, useFootswitchNavigation, footswitchValueStep, valueFromExpression, type FootswitchNavItem } from '../../../../lib/footswitchNavigation';
import { normalisePotValue } from './pedalParameterUtils';
import { buildRuntimeControls, type RuntimeControl } from './ampStageControls';
import { captureToneBands } from './CaptureToneControls';
import { CapturePot } from './CapturePot';
import { FocusVariantBar } from './FocusVariantBar';
import { FocusExpressionToggle } from './FocusExpressionToggle';
import { FocusExpressionMenu } from './FocusExpressionMenu';
import { ExpressionAssignmentPanel } from './ExpressionAssignmentPanel';
import { expressionAssignmentPedal, parameterExpressionAssignments, parameterExpressionRange } from '../../../../lib/presetExpressionAssignments';
import './ampFocus.css';
import { HeadFocusControls } from './HeadFocusControls';
import { normaliseStageConfig, virtualAmpStagePresent, type AmpStageId } from './ampStageConfig';
import type { AmpAssetFile, Pedal } from './types';

export function AmpStageFocusControls({ amp, singleNam, loopId, stage, runtimeEnabled, busy, namFiles = [], irFiles = [], namSlot, onNamSlotChange, registerNamDropTarget, namDropTargetActive, onBack, onChoose, onStageChange,
  onParameterChange, onParameterPreview, onExpressionAssignmentChange,
}: {
  singleNam?: boolean;
  loopId?: 'loop1' | 'loop2';
  registerNamDropTarget?: (node: HTMLDivElement | null) => void; namDropTargetActive?: boolean;
  namSlot?: 'fileA' | 'fileB'; onNamSlotChange?: (slot: 'fileA' | 'fileB') => void;
  namFiles?: AmpAssetFile[]; irFiles?: AmpAssetFile[]; amp: Pedal | null; stage: AmpStageId; runtimeEnabled: boolean; busy: boolean;
  onBack: () => void; onChoose: (slot?: 'fileA' | 'fileB') => void;
  onStageChange: (updates: Record<string, unknown>) => void;
  onParameterChange: (key: string, value: number) => void;
  onParameterPreview?: (key: string, value: number, interactionId: string, sequence: number) => void;
  onExpressionAssignmentChange?: ParameterAssignmentChange;
}) {
  const config = normaliseStageConfig(amp?.metadata);
  if (!amp || !virtualAmpStagePresent(stage, config)) return <div className="flex h-full flex-col items-center justify-center gap-5">
    <p>No {stage === 'head' ? 'Amp' : stage.toUpperCase()} selected</p>
    <button type="button" onClick={() => onChoose()} className="rounded-xl border p-4">Open AmpStack Drawer</button>
  </div>;
  if (stage === 'head' && !getGTXAmpModel(config.head.modelId)) return <LegacyHeadFocusControls onExpressionAssignmentChange={onExpressionAssignmentChange} amp={amp} busy={busy} runtimeEnabled={runtimeEnabled}
    onBack={onBack} onChoose={() => onChoose()} onParameterChange={onParameterChange} onParameterPreview={runtimeEnabled ? onParameterPreview : undefined} />;
  if (stage === 'head') return <HeadFocusControls loopId={loopId} amp={amp} stageConfig={config} changingModel={busy}
    footswitchActive={runtimeEnabled} onBack={onBack} onChoose={() => onChoose()} onParameterChange={onParameterChange}
    onParameterPreview={runtimeEnabled ? onParameterPreview : undefined} onExpressionAssignmentChange={onExpressionAssignmentChange} />;
  if (stage === 'nam') return <NamFocusControls singleNam={singleNam} loopId={loopId} amp={amp} namFiles={namFiles} dropSlot={namSlot} onSlotChange={onNamSlotChange} registerDropTarget={registerNamDropTarget} dropTargetActive={namDropTargetActive} busy={busy} runtimeEnabled={runtimeEnabled}
    onBack={onBack} onChoose={onChoose} onStageChange={onStageChange} onParameterChange={onParameterChange}
    onParameterPreview={runtimeEnabled ? onParameterPreview : undefined} onExpressionAssignmentChange={onExpressionAssignmentChange} />;
  return <CabFocusControls loopId={loopId} key={amp.instanceId} amp={amp} irFiles={irFiles} onStageChange={onStageChange} busy={busy} runtimeEnabled={runtimeEnabled}
    onBack={onBack} onChoose={onChoose} onParameterChange={onParameterChange}
    onParameterPreview={runtimeEnabled ? onParameterPreview : undefined} onExpressionAssignmentChange={onExpressionAssignmentChange} />;
}

function CabFocusControls({ amp, loopId, irFiles, onStageChange, busy, runtimeEnabled, onBack, onChoose, onParameterChange, onParameterPreview, onExpressionAssignmentChange }: {
  loopId?: 'loop1' | 'loop2';
  amp: Pedal; irFiles: AmpAssetFile[]; busy: boolean; runtimeEnabled: boolean;
  onStageChange: (updates: Record<string, unknown>) => void;
  onBack: () => void; onChoose: (slot?: 'fileA' | 'fileB') => void;
  onParameterChange: (key: string, value: number) => void;
  onParameterPreview?: (key: string, value: number, interactionId: string, sequence: number) => void;
  onExpressionAssignmentChange?: ParameterAssignmentChange;
}) {
  const stage = 'ir';
  const pageSize = 3;
  const config = normaliseStageConfig(amp.metadata);
  const collections = useMemo(() => cabCollections(irFiles), [irFiles]);
  const collection = !config.ir.modelId
    ? collections.find(entry => entry.files.some(file => file.path === config.ir.cabFile)) : undefined;
  const savedCollection = selectedCabCollection(config.ir);
  const selection = collection ?? savedCollection;
  const variants = collection?.files.filter(file => file.loadable !== false) ?? [];
  const variantIndex = variants.findIndex(file => file.path === config.ir.cabFile);
  const origin = variants[variantIndex]?.tone3000 ?? savedCollection?.tone3000;
  const cabinetStyle = {
    filter: config.ir.enabled ? undefined : 'grayscale(0.38) blur(0.7px)',
    opacity: config.ir.enabled ? 1 : .5,
  };
  const variantItems: FootswitchNavItem[] = [-1, 1].map(direction => ({
    id: `ir-variant-${direction}`, row: 0, col: direction === -1 ? 2 : 3,
    label: `${direction === -1 ? 'Previous' : 'Next'} Cab Variant`,
    disabled: busy || variantIndex < 0 || !variants[variantIndex + direction], selectEntersFineMode: false,
    onSelect: () => {
      const file = variants[variantIndex + direction];
      if (!busy && collection && variantIndex >= 0 && file) onStageChange(cabCollectionUpdates(collection, file, config.ir.enabled));
    },
  }));
  const controls = useMemo(() => buildRuntimeControls(amp, stage), [amp, stage]);
  const tones = config.ir.modelId ? [] : captureToneBands(amp, 'ir_tone_');
  const allControls = [...controls, ...tones];
  const [page, setPage] = useState(0);
  const [assignmentKey, setAssignmentKey] = useState<string | null>(null);
  const [assignmentMode, setAssignmentMode] = useState<'expression' | 'modifiers'>('expression');
  const assignmentControl = allControls.find((control) => control.key === assignmentKey);
  const assignments = useMemo(() => parameterExpressionAssignments(amp.metadata), [amp.metadata]);
  const [initialId, setInitialId] = useState<string | null>(null);
  const pageCount = Math.max(1, Math.ceil(controls.length / pageSize));
  const pageIndex = Math.min(page, pageCount - 1);
  const visible = controls.slice(pageIndex * pageSize, (pageIndex + 1) * pageSize);
  const displayedControls = [...visible, ...tones];
  const previews = useRef(new Map<string, (value: number) => void>());
  const registerPreview = useCallback((key: string, callback: ((value: number) => void) | null) => {
    if (callback) previews.current.set(key, callback); else previews.current.delete(key);
  }, []);
  useModifierPreviews(amp, loopId, displayedControls, (key, value) => previews.current.get(key)?.(value), runtimeEnabled);
  const goPage = (next: number, index?: number) => {
    setPage(Math.max(0, Math.min(pageCount - 1, next)));
    setInitialId(index === undefined ? null : `${stage}-control-${controls[index]?.key}`);
  };
  const changeBy = (control: RuntimeControl, direction: number) => onParameterChange(control.key, normalisePotValue(
    control.value + direction * footswitchValueStep(control.min, control.max, control.step), control.min, control.max, control.potType, control.step));
  const expressionValue = (control: RuntimeControl, value: number) => {
    const assignment = assignments[control.key];
    const range = parameterExpressionRange(assignment, control.min, control.max);
    const inverted = assignment && 'inverted' in assignment && assignment.inverted;
    return normalisePotValue(valueFromExpression(inverted ? 127 - value : value, range.minimum, range.maximum, control.step), control.min, control.max, control.potType, control.step);
  };
  const items: FootswitchNavItem[] = [
    { id: `${stage}-back`, row: 0, col: 0, label: 'Back', onSelect: onBack, selectEntersFineMode: false },
    ...(stage === 'ir' ? [{ id: 'ir-choose', row: 0, col: 1, label: 'Choose Cab', disabled: busy, onSelect: () => onChoose(), selectEntersFineMode: false }] : []),
    ...(!config.ir.modelId ? variantItems : []),
    ...displayedControls.map((control, index) => ({
      id: `${stage}-control-${control.key}`, label: control.label,
      row: index < visible.length ? 1 : 2, col: index < visible.length ? index : index - visible.length,
      disabled: busy || !config.ir.enabled, selectEntersFineMode: true, incrementLabel: 'Value +', decrementLabel: 'Value -',
      onIncrement: () => changeBy(control, 1), onDecrement: () => changeBy(control, -1),
      onFineLeft: index === 0 && pageIndex > 0 ? () => goPage(pageIndex - 1, pageIndex * pageSize - 1) : undefined,
      onFineRight: index === visible.length - 1 && pageIndex < pageCount - 1 ? () => goPage(pageIndex + 1, (pageIndex + 1) * pageSize) : undefined,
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
    } satisfies FootswitchNavItem)),
  ];
  const nav = useFootswitchNavigation({ active: runtimeEnabled && !assignmentControl, items, initialSelectedId: initialId, preserveFineModeOnSelectionScopeChange: true,
    selectionScope: `amp-${amp.instanceId}-${stage}-${pageIndex}`,
    onNavigate: (direction, current) => {
      if (!current?.id.startsWith(`${stage}-control-`)) return false;
      const index = visible.findIndex(control => current.id === `${stage}-control-${control.key}`);
      if (direction === 'right' && index === visible.length - 1 && pageIndex < pageCount - 1) { goPage(pageIndex + 1, (pageIndex + 1) * pageSize); return true; }
      if (direction === 'left' && index === 0 && pageIndex > 0) { goPage(pageIndex - 1, pageIndex * pageSize - 1); return true; }
      return false;
    },
  });
  const selectedControl = allControls.find((control) => nav.isSelected(`${stage}-control-${control.key}`)) ?? visible[0] ?? tones[0];
  return <div className="amp-focus" aria-busy={busy} data-cab-focus>
    <div className="amp-focus-main">
      <div className="cab-control-viewport">
        <div className="capture-stage-face" data-skin={config.ir.modelId ? 'cab' : 'ir'} data-cab-control-surface>
          <div className="cab-face-image">
            {origin ? (
              <div className="cab-focus-cabinet relative" style={cabinetStyle}>
                <ToneBlock origin={origin} kind="ir" />
              </div>
            ) : (
              <img src={cabArtwork(config.ir.modelId || selection?.artworkId || config.ir.artworkId)}
                alt={selection?.name || cabSelectionDisplayName(config.ir) || 'Cabinet'} draggable={false}
                onError={(event) => { event.currentTarget.onerror = null; event.currentTarget.src = CAB_PLACEHOLDER_ARTWORK; }}
                className="cab-focus-cabinet" style={cabinetStyle} />
            )}
          </div>
          <div className="capture-control-banks">
            {(config.ir.modelId ? [visible] : [visible, tones]).map((row, index) => <div key={index} className="capture-pot-row" role="group"
              aria-label={index === 0 ? 'Cabinet controls' : 'Tone stack'}>
              <span className="capture-bank-label" aria-hidden="true">{index === 0 ? 'Cabinet' : 'Tone stack'}</span>
              {row.map(control => <CapturePot key={control.key} stage="ir" control={control} nav={nav}
                ariaLabel={index === 0 ? control.label : `Tone Stack ${control.label}`}
                disabled={busy || !config.ir.enabled} assignment={assignments[control.key]}
                onSelectControl={control => { if (assignmentKey) setAssignmentKey(control.key); }}
                onChange={onParameterChange} onPreview={onParameterPreview} registerPreview={registerPreview} />)}
            </div>)}
          </div>
        </div>
      </div>
      {assignmentControl && onExpressionAssignmentChange ? (
        <FocusExpressionMenu mode={assignmentMode} id="cab-expression-row" data-amp-expression data-expression-layout="vertical" aria-label={`${assignmentControl.label} Expression Assignment`}>
          <ExpressionAssignmentPanel mode={assignmentMode} className="expression-assignment-inline" control={assignmentControl} runtimeEnabled={runtimeEnabled}
            assignment={assignments[assignmentControl.key] ?? null}
            onValuePreview={value => previews.current.get(assignmentControl.key)?.(value)}
            onAssignmentChange={(assignment) => onExpressionAssignmentChange(assignmentControl.key, assignment)} />
        </FocusExpressionMenu>
      ) : null}
    </div>
    <FocusVariantBar label="Cab Variants">
      {!config.ir.modelId ? (
        <div className="focus-variant-group" data-cab-variants>
          {variantItems.map((item, index) => <div key={item.id} className="contents">
            {index === 1 ? <button type="button" className="focus-variant-name" aria-live="polite" aria-label="Choose Cab" disabled={busy} {...nav.selectableProps('ir-choose')} onClick={() => onChoose()}>
              <p>Variant{variantIndex >= 0 ? ` ${variantIndex + 1} / ${variants.length}` : ''}</p>
              <p title={variants[variantIndex]?.name || config.ir.cabFile}>{variants[variantIndex]?.name || config.ir.cabFile?.split('/').pop() || 'No file selected'}</p>
            </button> : null}
            <button type="button" aria-label={item.label} disabled={item.disabled} {...nav.selectableProps(item.id)}
              onFocus={() => { if (!item.disabled) nav.selectId(item.id); }} onClick={item.onSelect} className="focus-variant-button">
              {index === 0 ? <ChevronLeft /> : <ChevronRight />}
            </button>
          </div>)}
        </div>
      ) : <button type="button" className="focus-variant-name" aria-label="Choose Cab" disabled={busy} {...nav.selectableProps('ir-choose')} onClick={() => onChoose()}><p>Cabinet</p><p>{cabSelectionDisplayName(config.ir)}</p></button>}
      {pageCount > 1 ? <div className="focus-variant-group cab-control-pages" aria-label="Cab controls pages">
        <button type="button" aria-label="Previous Controls" disabled={pageIndex === 0} className="focus-variant-button" onClick={() => goPage(pageIndex - 1)}><ChevronLeft /></button>
        <div className="focus-variant-name"><p>Controls</p><p>{pageIndex + 1} / {pageCount}</p></div>
        <button type="button" aria-label="Next Controls" disabled={pageIndex >= pageCount - 1} className="focus-variant-button" onClick={() => goPage(pageIndex + 1)}><ChevronRight /></button>
      </div> : null}
      {selectedControl && onExpressionAssignmentChange ? <FocusExpressionToggle metadata={amp.metadata} keys={allControls.map(control => control.key)} onChange={onExpressionAssignmentChange}
            mode={assignmentMode} onModeChange={setAssignmentMode} open={Boolean(assignmentControl)} disabled={busy} controlsId="cab-expression-row"
        onToggle={() => setAssignmentKey(assignmentControl ? null : selectedControl.key)} /> : null}
    </FocusVariantBar>
    <FootswitchHintOverlay fineMode={nav.fineMode} expressionPedal={nav.expressionPedal} labels={nav.labels} visible={nav.labelsVisible && !assignmentControl} />
  </div>;
}
