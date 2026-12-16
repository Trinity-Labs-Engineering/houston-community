import { useLayoutEffect, useRef } from 'react';
import type { Pedal } from '../components/views/models/virtual-stack/types';
import { isModifierAssignment } from './parameterModifiers';
import { normaliseParameterExpressionAssignment, parameterExpressionAssignments } from './presetExpressionAssignments';
import { subscribeModifierRuntimeStatus } from './modifierRuntimeStatus';

interface PreviewControl {
  /** Key used by this view's preview registrations. */
  key: string;
  /** Key stored in expression_assignments; defaults to key. */
  parameter?: string;
  value: number;
}

/** Feed applied engine values into existing visual-only previews, never commits. */
export function useModifierPreviews(
  pedal: Pedal | null,
  loopId: 'loop1' | 'loop2' | undefined,
  controls: PreviewControl[],
  preview: (key: string, value: number) => void,
  enabled = true,
) {
  const latest = useRef({ preview, controls });
  latest.current = { preview, controls };
  const assignments = parameterExpressionAssignments(pedal?.metadata);
  const targets = controls.flatMap(control => {
    const parameter = control.parameter ?? control.key;
    const assignment = assignments[parameter];
    return isModifierAssignment(assignment) && assignment.enabled
      ? [{ key: control.key, parameter, value: control.value, assignment }] : [];
  });
  // Parent readouts can rerender at frame rate. Only binding/base-value changes
  // should replace the subscription, otherwise the preview keeps resetting.
  const signature = JSON.stringify(targets);
  const instanceId = pedal?.instanceId ?? pedal?.id;
  // Restore before child passive effects replace their preview registrations.
  // Otherwise pausing while a parent rerenders can leave a knob at its last value.
  useLayoutEffect(() => {
    if (!enabled || !loopId || !instanceId) return;
    const bindings: typeof targets = JSON.parse(signature);
    if (!bindings.length) return;
    const stackId = loopId === 'loop1' ? 'primary' : 'secondary';
    const shown = new Set<string>();
    const restore = (key: string) => {
      if (!shown.delete(key)) return;
      const control = latest.current.controls.find(control => control.key === key);
      if (control) latest.current.preview(key, control.value);
    };
    const unsubscribe = subscribeModifierRuntimeStatus(status => {
      for (const binding of bindings) {
        const target = status?.targets?.find(target => target.stackId === stackId && target.instanceId === instanceId
          && target.parameter === binding.parameter);
        const assignment = normaliseParameterExpressionAssignment(target?.assignment);
        if (!target || typeof target.value !== 'number' || !Number.isFinite(target.value)
          || JSON.stringify(assignment) !== JSON.stringify(binding.assignment)) {
          restore(binding.key);
          continue;
        }
        // Re-deliver unchanged values too: a pointer gesture may have ignored
        // the preceding update, or a newly visible control may have registered.
        shown.add(binding.key);
        latest.current.preview(binding.key, target.value);
      }
    });
    return () => {
      unsubscribe();
      for (const key of shown) restore(key);
    };
  }, [enabled, instanceId, loopId, signature]);
}
