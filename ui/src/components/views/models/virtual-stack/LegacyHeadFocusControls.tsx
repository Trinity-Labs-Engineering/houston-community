import { useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { parameterExpressionAssignments, type ParameterAssignmentChange } from '../../../../lib/presetExpressionAssignments';
import { FocusExpressionToggle } from './FocusExpressionToggle';
import { FocusExpressionMenu } from './FocusExpressionMenu';
import { ExpressionAssignmentPanel } from './ExpressionAssignmentPanel';
import { FocusVariantBar } from './FocusVariantBar';
import './ampFocus.css';
import { useFootswitchNavigation, footswitchValueStep } from '../../../../lib/footswitchNavigation';
import { AmpStageControlDrawer } from './AmpStageControlDrawer';
import { buildRuntimeControls } from './ampStageControls';
import { normaliseStageConfig } from './ampStageConfig';
import { VirtualAmpStageContents } from './VirtualAmpStageContents';
import { gtxAmpSelectionFromTubeIndex } from './gtxAmpModels';
import type { Pedal } from './types';

/** Keep legacy valve controls and values; selecting a modern recipe changes sound. */
export function LegacyHeadFocusControls({ amp, busy, runtimeEnabled, onBack, onChoose, onParameterChange, onParameterPreview, onExpressionAssignmentChange }: {
  amp: Pedal; busy: boolean; runtimeEnabled: boolean; onBack: () => void; onChoose: () => void;
  onExpressionAssignmentChange?: ParameterAssignmentChange;
  onParameterChange: (key: string, value: number) => void;
  onParameterPreview?: (key: string, value: number, interactionId: string, sequence: number) => void;
}) {
  const config = normaliseStageConfig(amp.metadata);
  const controls = buildRuntimeControls(amp, 'head');
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState(false);
  const previews = useRef(new Map<string, (value: number) => void>());
  const [mode, setMode] = useState<'expression' | 'modifiers'>('expression');
  const assignments = parameterExpressionAssignments(amp.metadata);
  const pageCount = Math.max(1, Math.ceil(controls.length / 2));
  const visible = controls.slice(page * 2, page * 2 + 2);
  const selection = gtxAmpSelectionFromTubeIndex(config.head.tubeIndex);
  const nav = useFootswitchNavigation({ active: runtimeEnabled, selectionScope: `legacy-head-${amp.instanceId}-${page}`, items: [
    { id: 'legacy-back', row: 0, col: 0, label: 'Back', onSelect: onBack, selectEntersFineMode: false },
    { id: 'legacy-choose', row: 0, col: 1, label: 'Choose Amp', onSelect: onChoose, selectEntersFineMode: false },
    ...visible.map((control, index) => ({ id: `legacy-control-${control.key}`, row: 1, col: index, label: control.label, disabled: busy,
      selectEntersFineMode: true, onAdjust: (direction: number) => onParameterChange(control.parameterName,
        Math.max(control.min, Math.min(control.max, control.value + direction * footswitchValueStep(control.min, control.max, control.step)))),
    })),
    { id: 'legacy-previous', row: 2, col: 0, label: 'Previous Controls', disabled: page === 0, onSelect: () => setPage(page - 1), selectEntersFineMode: false },
    { id: 'legacy-next', row: 2, col: 1, label: 'Next Controls', disabled: page + 1 >= pageCount, onSelect: () => setPage(page + 1), selectEntersFineMode: false },
  ] });
  const selected = visible.find(control => nav.isSelected(`legacy-control-${control.key}`)) ?? visible[0];
  return <div className="amp-focus" data-legacy-head-focus>
    <div className="legacy-head-content">
      <div className="legacy-head-artwork">
        <VirtualAmpStageContents amp={amp} stage="head" present enabled={config.head.enabled} loopEnabled graphicOnly />
      </div>
      <AmpStageControlDrawer inline hidePagination controlSize={140} controls={visible} pageSize={2} pageIndex={page} pageCount={pageCount}
        footswitchPrefix="legacy-control" footswitchNav={nav} accentColor="#f97316" labelColor="#fff" markerColor="#111"
        emptyKeyPrefix="legacy-empty" enabled={config.head.enabled} isControlDisabled={() => busy}
        registerExpressionPreview={(key, handler) => {
          if (handler) previews.current.set(key, handler); else previews.current.delete(key);
        }}
        onPreviousPage={() => setPage(Math.max(0, page - 1))} onNextPage={() => setPage(Math.min(pageCount - 1, page + 1))}
        onControlChange={(control, value) => onParameterChange(control.parameterName || control.key, value)}
        onControlPreview={onParameterPreview ? (control, value, id, seq) => onParameterPreview(control.parameterName || control.key, value, id, seq) : undefined} />
    </div>
    {open && selected && <FocusExpressionMenu mode={mode} id="legacy-assignment">
      <ExpressionAssignmentPanel mode={mode} runtimeEnabled={runtimeEnabled} control={selected} assignment={assignments[selected.key] ?? null}
        onValuePreview={value => previews.current.get(selected.key)?.(value)}
        onAssignmentChange={value => onExpressionAssignmentChange?.(selected.key, value)} />
    </FocusExpressionMenu>}
    <FocusVariantBar label="Amp Controls">
      <button type="button" disabled={busy} {...nav.selectableProps('legacy-choose')} className="focus-variant-button" onClick={onChoose}>Choose Amp</button>
      <div className="focus-variant-name"><p>Amp</p><p>{selection ? `${selection.family.label} · ${selection.valve.label}` : `Legacy tube ${config.head.tubeIndex}`}</p></div>
      <button type="button" aria-label="Previous Controls" disabled={page === 0} {...nav.selectableProps('legacy-previous')} className="focus-variant-button" onClick={() => setPage(Math.max(0, page - 1))}><ChevronLeft /></button>
      <div className="focus-variant-name legacy-head-page"><p>Controls</p><p>{page + 1} / {pageCount}</p></div>
      <button type="button" aria-label="Next Controls" disabled={page + 1 >= pageCount} {...nav.selectableProps('legacy-next')} className="focus-variant-button" onClick={() => setPage(Math.min(pageCount - 1, page + 1))}><ChevronRight /></button>
      <FocusExpressionToggle controlsId="legacy-assignment" mode={mode} onModeChange={setMode} open={open}
        disabled={!selected || busy || !onExpressionAssignmentChange} metadata={amp.metadata} keys={controls.map(control => control.key)}
        onChange={onExpressionAssignmentChange} onToggle={() => setOpen(value => !value)} />
    </FocusVariantBar>
  </div>;
}
