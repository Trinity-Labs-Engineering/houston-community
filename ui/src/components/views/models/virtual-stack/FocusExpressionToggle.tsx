import { useMemo, useRef } from 'react';
import { ExpressionPedal } from '../manager/settingsHomePresentation';
import { isModifierAssignment } from '../../../../lib/parameterModifiers';
import { parameterExpressionAssignments, type ParameterAssignmentChange, type ParameterExpressionAssignment } from '../../../../lib/presetExpressionAssignments';
import './focusExpressionToggle.css';

type Mode = 'expression' | 'modifiers';

function toggleBypass({ bypassed, ...binding }: ParameterExpressionAssignment): ParameterExpressionAssignment {
  if (isModifierAssignment(binding)) binding.enabled = Boolean(bypassed);
  return bypassed ? binding : { ...binding, bypassed: true };
}

export function FocusExpressionToggle({ open, onToggle, disabled, controlsId, mode, onModeChange, metadata, keys, onChange }: {
  open: boolean;
  onToggle: () => void;
  disabled?: boolean;
  controlsId: string;
  mode: Mode;
  onModeChange: (mode: Mode) => void;
  metadata?: Record<string, unknown>;
  keys?: string[];
  onChange?: ParameterAssignmentChange;
}) {
  const lastTap = useRef<{ mode: Mode; time: number } | null>(null);
  const assignments = useMemo(() => parameterExpressionAssignments(metadata, { includeBypassed: true }), [metadata]);
  return <>{(['expression', 'modifiers'] as const).map(next => {
    const scoped = Object.entries(assignments).filter(([key, assignment]) =>
      (!keys || keys.includes(key)) && (next === 'modifiers') === isModifierAssignment(assignment));
    const active = scoped.filter(([, assignment]) => !assignment.bypassed && (!isModifierAssignment(assignment) || assignment.enabled));
    const bypassed = scoped.filter(([, assignment]) => assignment.bypassed);
    const targets = active.length ? active : bypassed;
    const expanded = open && mode === next;
    const press = () => {
      const now = performance.now();
      if (targets.length && lastTap.current?.mode === next && now - lastTap.current.time < 360) {
        lastTap.current = null;
        const [[key, first], ...others] = targets;
        onChange?.(key, toggleBypass(first), Object.fromEntries(others.map(([key, value]) => [key, toggleBypass(value)])));
        if (open) onToggle();
        return;
      }
      lastTap.current = targets.length ? { mode: next, time: now } : null;
      onModeChange(next);
      if (!open || mode === next) onToggle();
    };
    return <button key={next} type="button" className="focus-expression-toggle" data-no-swipe="true"
      data-focus-expression-toggle={next === 'expression' || undefined} data-focus-modifiers-toggle={next === 'modifiers' || undefined}
      data-active={active.length > 0} data-bypassed={!active.length && bypassed.length > 0}
      aria-label={`Toggle ${next} assignment`} aria-expanded={expanded}
      aria-pressed={expanded} aria-controls={controlsId} disabled={disabled} onClick={press}
      title={active.length ? 'Double-tap to bypass' : bypassed.length ? 'Double-tap to resume' : undefined}>
      {next === 'expression' ? <ExpressionPedal aria-hidden="true" /> :
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M1 12C5 12 4 4 8 4s4 16 8 16 4-8 7-8" /></svg>}
      {next === 'expression' ? 'EXP' : 'MOD'}
    </button>;
  })}</>;
}
