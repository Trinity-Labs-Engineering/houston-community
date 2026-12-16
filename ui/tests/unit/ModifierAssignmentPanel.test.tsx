import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { ExpressionAssignmentPanel } from '../../src/components/views/models/virtual-stack/ExpressionAssignmentPanel';
import { FocusExpressionToggle } from '../../src/components/views/models/virtual-stack/FocusExpressionToggle';
import { FocusExpressionMenu } from '../../src/components/views/models/virtual-stack/FocusExpressionMenu';
import { normaliseParameterExpressionAssignment, parameterExpressionAssignments, withParameterExpressionAssignment, type ParameterExpressionAssignment } from '../../src/lib/presetExpressionAssignments';
import { DEFAULT_MODIFIER_SETTINGS } from '../../src/lib/parameterModifiers';

function Harness() {
  const [assignment, setAssignment] = useState<ParameterExpressionAssignment | null>({ pedal: 1 });
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<'expression' | 'modifiers'>('expression');
  return <>
    <FocusExpressionToggle open={open} mode={mode} onModeChange={setMode} onToggle={() => setOpen(value => !value)} />
    {open ? <FocusExpressionMenu mode={mode}><ExpressionAssignmentPanel mode={mode} runtimeEnabled={false}
      control={{ label: 'Mix', min: 0, max: 100, step: 1, value: 40 }} assignment={assignment} onAssignmentChange={setAssignment} /></FocusExpressionMenu> : null}
    <output data-testid="assignment">{JSON.stringify(assignment)}</output>
  </>;
}
const saved = () => JSON.parse(screen.getByTestId('assignment').textContent!);

describe('Modifiers toolkit', () => {
  it('switches tabs in one movable panel, replaces expression, and retains an assignment after closing', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Toggle expression assignment' }));
    expect(screen.getByRole('button', { name: 'EXP1' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Toggle modifiers assignment' }));
    expect(screen.queryByRole('button', { name: 'EXP1' })).toBeNull();
    const handle = screen.getByRole('button', { name: 'Move modifiers menu' });
    fireEvent.keyDown(handle, { key: 'ArrowRight' });
    const position = document.querySelector<HTMLElement>('[data-focus-expression-menu]')!.style.left;
    fireEvent.click(screen.getByRole('button', { name: 'LFO', exact: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Triangle waveform' }));
    fireEvent.change(screen.getByRole('slider', { name: 'Rate' }), { target: { value: '2' } });
    fireEvent.keyDown(screen.getByRole('slider', { name: 'Minimum modifier value' }), { key: 'ArrowRight' });
    fireEvent.click(screen.getByRole('button', { name: 'Inverted' }));
    expect(saved()).toMatchObject({ source: 'modifier', kind: 'lfo', minimum: 1, maximum: 100, inverted: true, settings: { rate_hz: 2, waveform: 'triangle' } });
    fireEvent.click(screen.getByRole('button', { name: 'Toggle expression assignment' }));
    expect(screen.getByRole('button', { name: 'None', exact: true }).getAttribute('aria-pressed')).toBe('false');
    expect(document.querySelector<HTMLElement>('[data-focus-expression-menu]')!.style.left).toBe(position);
    fireEvent.click(screen.getByRole('button', { name: 'Toggle modifiers assignment' }));
    fireEvent.click(screen.getByRole('button', { name: 'Toggle modifiers assignment' }));
    expect(screen.queryByRole('button', { name: 'Move modifiers menu' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Toggle modifiers assignment' }));
    expect(screen.getByRole('button', { name: 'Triangle waveform' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    expect(saved().enabled).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Resume' }));
    expect(saved().enabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(saved()).toBeNull();
  });

  it.each([
    ['Envelope', 'envelope', 'Attack', 125, 'attack_ms'],
    ['Pitch tracker', 'pitch', 'Low Note', 100, 'low_hz'],
    ['Random', 'random', 'Smoothing', 200, 'smoothing_ms'],
  ])('assigns and configures %s', (label, kind, field, value, key) => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Toggle modifiers assignment' }));
    fireEvent.click(screen.getByRole('button', { name: label as string, exact: true }));
    fireEvent.change(screen.getByRole('slider', { name: field as string }), { target: { value: String(value) } });
    expect(saved()).toMatchObject({ source: 'modifier', kind, settings: { [key]: value } });
  });

  it('round-trips multiple assignments without altering unrelated metadata or bindings', () => {
    const source = normaliseParameterExpressionAssignment({ source: 'modifier', kind: 'lfo', settings: { rate_hz: 2 } });
    const metadata = withParameterExpressionAssignment({ artwork: 'pedal.svg', expression_assignments: { tone: { pedal: 2 } } }, 'mix', source);
    const restored = parameterExpressionAssignments(JSON.parse(JSON.stringify(metadata)));
    expect(restored).toMatchObject({ tone: { pedal: 2 }, mix: { source: 'modifier', settings: { ...DEFAULT_MODIFIER_SETTINGS, rate_hz: 2 } } });
    expect(withParameterExpressionAssignment(metadata, 'mix', null)).toEqual({ artwork: 'pedal.svg', expression_assignments: { tone: { pedal: 2, inverted: false } } });
  });

  it('bounds malformed settings and rejects unknown sources', () => {
    expect(normaliseParameterExpressionAssignment({ source: 'modifier', kind: 'pitch', settings: { rate_hz: Infinity, low_hz: 4000, high_hz: -1 } })).toMatchObject({ settings: { rate_hz: 1, low_hz: 1999, high_hz: 2000 } });
    expect(normaliseParameterExpressionAssignment({ source: 'modifier', kind: 'unknown' })).toBeNull();
  });
});
