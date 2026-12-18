// SPDX-License-Identifier: GPL-2.0-or-later
import { useCallback, useRef, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { ChevronDown, GitFork, Link2, RotateCcw, X } from 'lucide-react';
import type { CaptureJob } from '../../../../lib/capture';
import { useCaptureController } from '../../../../lib/useCaptureController';
import { useModifierPreviews } from '../../../../lib/useModifierPreviews';
import { parameterExpressionAssignments, type ParameterAssignmentChange } from '../../../../lib/presetExpressionAssignments';
import { CapturePot } from '../virtual-stack/CapturePot';
import { FocusVariantBar } from '../virtual-stack/FocusVariantBar';
import { FocusExpressionMenu } from '../virtual-stack/FocusExpressionMenu';
import { FocusExpressionToggle } from '../virtual-stack/FocusExpressionToggle';
import { ExpressionAssignmentPanel } from '../virtual-stack/ExpressionAssignmentPanel';
import '../virtual-stack/ampFocus.css';
import type { Pedal } from '../virtual-stack/types';
import { CaptureGallery } from '../capture/CaptureGallery';
import './dualCapture.css';

type Slot = 'a' | 'b';
export function withCapture(pedal: Pedal, slot: Slot, job: CaptureJob): Pedal {
  return { ...pedal, metadata: { ...pedal.metadata, runtime_gtx_prefix: 'ltvir_dual',
    source_id: 'mod-ltvir-dual', ltvir_version: 1, ['ltvir_id_' + slot]: job.id,
    ['ltvir_path_' + slot]: job.bankPath, ['ltvir_name_' + slot]: job.name } };
}

export function DualCapture({ pedal, loop, change, replace, locked, assign, preview, runtimeEnabled }: {
  pedal: Pedal; loop: 'loop1' | 'loop2';
  assign: ParameterAssignmentChange; runtimeEnabled: boolean;
  preview: (key: string, value: number, interaction: string, sequence: number) => void;
  change: (key: string, value: number) => void;
  replace: (next: Pedal) => Promise<void>; locked: boolean;
}) {
  const capture = useCaptureController();
  const [slot, browse] = useState<Slot>();
  const [page, showLink] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const tap = useRef(0);
  const state = capture?.state;
  const controls = { ...Object.fromEntries((pedal.parameterDefs ?? []).map(d =>
    [d.key, d.default_value ?? d.default ?? d.min])), ...pedal.parameters };
  const { link, route, manual } = controls;
  const supported = state?.dualLoops?.includes(loop);
  const find = (k: Slot) => state?.jobs.find(job => job.id === pedal.metadata?.['ltvir_id_' + k]
    && job.kind === 'ltvir' && job.downloaded && job.status === 'ready');
  const a = find('a'), b = find('b');
  const restriction = !a || !b ? 'Choose Two Captures' : a.linkRestriction || b.linkRestriction;
  const ratio = link === 1 || link === 3;
  const speed = link === 3 ? controls.bpm / (60 * controls.beats) : controls.rate_a * Number(a?.hz);
  const invalid = ratio && (speed > 4 * Number(a?.hz) || speed * controls.p > 4 * controls.q * Number(b?.hz));
  const heavy = [a, b].some(job => job?.linkRestriction === 'Independent Rotor Clocks');
  const warning = invalid ? 'Ratio Outside 0–4×' : heavy && a && b ? 'Independent Rotor Clocks · Check DSP Load' : restriction;
  const unavailable = busy || !supported;
  const [selected, select] = useState('rate_a');
  const [editing, edit] = useState(false);
  const [mode, setMode] = useState<'expression' | 'modifiers'>('expression');
  const previews = useRef(new Map<string, (value: number) => void>());
  const register = useCallback((key: string, fn: ((value: number) => void) | null) => {
    if (fn) previews.current.set(key, fn);
    else previews.current.delete(key);
  }, []);
  const pots = (pedal.parameterDefs ?? []).filter(d => d.pot_type !== 'Toggle'
    && !['reset', 'route', 'link'].includes(d.key)).map(d => ({
    key: d.key, label: d.display_name || d.label, gtxName: d.gtx_name || '', parameterName: d.key,
    min: d.min, max: d.max, step: d.step, potType: d.pot_type,
    defaultValue: d.default_value ?? d.default ?? d.min, value: controls[d.key],
  }));
  useModifierPreviews(pedal, loop, pots, (key, value) => previews.current.get(key)?.(value), runtimeEnabled);
  const assignments = parameterExpressionAssignments(pedal.metadata);
  const apply = async (next: Pedal) => {
    setBusy(true); setError('');
    try { await replace(next); browse(undefined); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could Not Load Capture'); }
    finally { setBusy(false); }
  };
  const visible: string[] = [];
  const pot = (key: string, label?: string, disabled = false) => {
    const control = pots.find(c => c.key === key);
    if (!control) return null;
    if (!disabled) visible.push(key);
    return <CapturePot key={key} control={{ ...control, label: label || control.label }}
      ariaLabel={label || control.label} disabled={disabled || unavailable}
      onSelectControl={() => select(key)} onChange={change} registerPreview={register}
      onPreview={runtimeEnabled ? preview : undefined} />;
  };
  const toggle = (key: string, label: string, disabled = false) =>
    <button role="switch" aria-checked={!!controls[key]} disabled={disabled || unavailable}
      onClick={() => change(key, controls[key] ? 0 : 1)}>{label}</button>;
  const slotRow = (k: Slot) => {
    const job = find(k), label = k.toUpperCase(), id = pedal.metadata?.['ltvir_id_' + k];
    const hold = !link && !!controls['manual_' + k];
    const title = !state || (busy && slot === k) ? 'Loading…' : job?.name || (id ? 'Missing Capture' : 'Choose Capture');
    const rate = Number(job?.hz);
    const hz = Number.isFinite(rate) ? rate.toFixed(3) + ' Hz' : '';
    return <section key={k} aria-label={'Capture ' + label}>
      <div className="dual-slot">
        <button className="dual-bank" disabled={locked || unavailable} aria-label={'Choose Capture ' + label}
          onClick={() => { browse(k); setError(''); void capture?.refresh(); }}>
          <b>{label}</b><span><span className="dual-title" title={title}>{title}</span><small>{job && (job.linkRestriction || [hz, 'Periodic'].filter(Boolean).join(' · '))}</small></span>
          <ChevronDown />
        </button>
        <div>{toggle('enabled_' + k, label + ' On', !job)}
          {toggle('manual_' + k, label + ' Manual', !job || !!link || !!manual)}</div>
      </div>
      {pot((hold ? 'phase_' : 'rate_') + k, label + (hold ? ' Position' : ' Rate'),
        !job || !!manual || (ratio && (k === 'b' || link === 3)))}
      {route !== 2 && pot('mix_' + k, undefined, !job)}
    </section>;
  };
  const linkedPreset = () => void apply({ ...pedal, parameters: {
    ...controls, route: 2, link: 2, ab: .25, ba: .25, manual: 0,
  } });
  const tapTempo = () => {
    const now = performance.now(), elapsed = now - tap.current;
    if (tap.current && elapsed >= 120 && elapsed <= 5000) change('bpm', Math.round(60000 / elapsed));
    tap.current = now;
  };
  const modes = ['Independent', 'Locked', 'Cross-Mod', 'Tempo'];
  const routes = ['A Then B', 'B Then A', 'Parallel'];
  const panel = <div className="capture-stage-face dual-face">
    <div className="dual-selector">
      {(page ? modes : routes).map((label, i) => <button key={label}
        disabled={unavailable || (page && i !== 0 && !!restriction)} aria-pressed={(page ? link : route) === i}
        onClick={() => change(page ? 'link' : 'route', i)}>{label}</button>)}
    </div>
    {page ? <>
      <div className="dual-rows">
        <section>
          {ratio ? <>{pot('p')}{pot('q')}{pot('offset')}</>
            : link === 2 ? <>{pot('ab')}{pot('ba')}{route === 2 && pot('bias_depth')}</>
              : <div className="dual-independent"><span>{a?.name || 'Capture A'}</span>
                  <span>{b?.name || 'Capture B'}</span></div>}
        </section>
        <section>
          {manual ? pot('phase_a', 'Position') : link === 3
            ? <>{pot('bpm')}{pot('beats')}<button disabled={unavailable} onClick={tapTempo}>Tap Tempo</button></>
            : <>{pot('rate_a', 'A Rate', !a || (!link && !!controls.manual_a))}
              {!ratio && pot('rate_b', 'B Rate', !b || (!link && !!controls.manual_b))}</>}
        </section>
      </div>
      <div className="dual-master">
        <span className="capture-bank-label">{ratio ? 'B : A' : 'Link'}</span>
        <strong>{ratio ? controls.p + ':' + controls.q : modes[link]}</strong>
        {toggle('manual', 'Manual', !!restriction && !manual)}
        <button disabled={unavailable} onClick={() => change('reset', (controls.reset + 1) % 1000001)}><RotateCcw />Reset</button>
      </div>
    </> : <>
      <div className="dual-rows">{slotRow('a')}{slotRow('b')}</div>
      <div className="dual-master">
        {route === 2 ? pot('bias', 'Bias', !a || !b || !controls.enabled_a || !controls.enabled_b)
          : <span className="capture-bank-label">Master</span>}
        {pot('mix', 'Mix')}
      </div>
    </>}
  </div>;
  const active = pots.find(c => c.key === (visible.includes(selected) ? selected : visible[0]));
  return <div className="amp-focus dual-capture" data-no-swipe="true" aria-busy={busy}
    onPointerUp={event => {
      // Like single LTVIR, handle touch releases even when Chromium drops the click after a drag.
      const button = (event.target as Element).closest('button');
      if (event.pointerType !== 'touch' || !event.isPrimary || !button || !event.currentTarget.contains(button)) return;
      const box = button.getBoundingClientRect();
      if (event.clientX >= box.left && event.clientX <= box.right &&
          event.clientY >= box.top && event.clientY <= box.bottom) button.click();
    }}
    onClickCapture={event => {
      if ((event.nativeEvent as PointerEvent).pointerType === 'touch' && event.currentTarget.contains(event.target as Node)) {
        event.stopPropagation();
      }
    }}>
    <div className="amp-focus-main">
      <div className="cab-control-viewport">{panel}</div>
      {editing && active && <FocusExpressionMenu mode={mode} id="dual-assignment" data-amp-expression
        data-expression-layout="vertical" aria-label={active.label + ' Expression Assignment'}>
        <ExpressionAssignmentPanel className="expression-assignment-inline" control={active} mode={mode}
          runtimeEnabled={runtimeEnabled} assignment={assignments[active.key] ?? null}
          onValuePreview={value => previews.current.get(active.key)?.(value)}
          onAssignmentChange={assignment => assign(active.key, assignment)} />
      </FocusExpressionMenu>}
    </div>
    <FocusVariantBar label="Dual Capture">
      <button className="amp-secondary-action" aria-pressed={!page} onClick={() => showLink(false)}><GitFork />Routing</button>
      <button className="amp-secondary-action" aria-pressed={page} onClick={() => showLink(true)}><Link2 />Link</button>
      <div className="focus-variant-name" role="status">{error || (!state || busy ? 'Loading…' : !supported
        ? 'Dual Player Unavailable' : warning || (page ? routes[route] : modes[link]))}</div>
      <button className="focus-variant-button" disabled={!!restriction || unavailable || locked}
        onClick={linkedPreset}>Linked Preset</button>
      <FocusExpressionToggle metadata={pedal.metadata} keys={pots.map(c => c.key)} onChange={assign}
        mode={mode} onModeChange={setMode} open={editing && !!active} disabled={unavailable || !active}
        controlsId="dual-assignment" onToggle={() => edit(!editing)} />
    </FocusVariantBar>
    {slot && capture && <Dialog.Root open onOpenChange={open => { if (!open && !busy) browse(undefined); }}>
      <Dialog.Portal><Dialog.Overlay className="capture-overlay" />
        <Dialog.Content className="capture-dialog capture-picker" aria-describedby={undefined}>
          <header><Dialog.Title>My Captures · {slot.toUpperCase()}</Dialog.Title>
            <Dialog.Close className="capture-button capture-icon" disabled={busy} aria-label="Close My Captures"><X /></Dialog.Close>
          </header>
          <CaptureGallery completedOnly state={state ?? null} onRefresh={capture.refresh} error={error || capture.error}
            onSelectModulation={job => {
              if (!job.bankPath || busy) return;
              if ((link || manual) && job.linkRestriction) { setError(job.linkRestriction + ' · Unlink First'); return; }
              void apply(withCapture(pedal, slot, job));
            }} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>}
  </div>;
}
