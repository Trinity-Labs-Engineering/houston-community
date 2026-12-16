import { builtinCabPath, cabSelectionName } from '../virtual-stack/gtxCabModels';
import { useMemo, useState, type SetStateAction } from 'react';
import { ArrowLeft, Power, Undo2 } from 'lucide-react';
import { composeVirtualStack, splitVirtualStack } from '../../../../lib/ampUtilityPedal';
import { loadAppTheme } from '../../../../lib/appTheme';
import { VIRTUAL_PEDALS } from '../../../../lib/presetPedalCatalog';
import { PROTOTYPE_CABS, prototypeCab, prototypeStageConfig } from '../../../../lib/prototypeFolder';
import type { PrototypeLoop, PrototypeLoopId, PrototypePreset } from '../../../../lib/prototypePresetState';
import { VIRTUAL_LOOP_COLORS } from '../../../../lib/themeColorChoices';
import { withParameterExpressionAssignment } from '../../../../lib/presetExpressionAssignments';
import { VirtualLoopEditor, buildDefaultAmpInstance } from '../../VirtualLoopEditor';
import { EditorNavigationBar } from '../navigation/EditorNavigationBar';
import { getGTXAmpModel } from '../virtual-stack/gtxAmpModels';
import type { AmpStageConfig, Pedal } from '../virtual-stack/types';

/** Adapt older playground drafts without writing anything merely by opening the editor. */
export function prototypeEditorStack(loop: PrototypeLoop): Pedal[] {
  const { pedalStack, ampInStack, ampUtilityPedal, inputGate } = splitVirtualStack(loop.pedals);
  const cab = prototypeCab(loop);
  const defaults = buildDefaultAmpInstance(loop.id === 1 ? 'loop1' : 'loop2');
  const amp = ampInStack || cab ? {
    ...defaults, ...ampInStack,
    parameters: { ...defaults.parameters, ...cab?.parameters, ...ampInStack?.parameters },
    parameterDefs: ampInStack?.parameterDefs?.length ? ampInStack.parameterDefs : defaults.parameterDefs,
    metadata: { ...defaults.metadata, ...ampInStack?.metadata, amp_stage_config: {
      ...prototypeStageConfig(ampInStack, cab),
      ...(!ampInStack ? { head: { enabled: false, tubeIndex: 18 } } : {}),
    } },
  } : null;
  return composeVirtualStack(pedalStack, amp, ampUtilityPedal, inputGate).map((pedal, index) => ({
    ...pedal, instanceId: pedal.instanceId ?? `prototype-v${loop.id}-${pedal.id}-${index}`,
  }));
}

/** Keep the inline amp/cab previews in sync with the full editor's stack format. */
export function withPrototypeEditorStack(loop: PrototypeLoop, stack: Pedal[]): PrototypeLoop {
  const { pedalStack, ampInStack, ampUtilityPedal, inputGate } = splitVirtualStack(stack);
  const config = ampInStack?.metadata?.amp_stage_config as AmpStageConfig | undefined;
  const path = config?.ir?.modelId ? builtinCabPath(config.ir.modelId) : config?.ir?.cabFile || config?.ir?.micFile;
  const previousCab = prototypeCab(loop);
  const cab = path ? { path, modelId: config?.ir?.modelId, enabled: config?.ir?.enabled !== false, parameters: ampInStack?.parameters,
    name: (config?.ir?.modelId ? cabSelectionName(config.ir) : undefined) ?? PROTOTYPE_CABS.find((file) => file.path === path)?.name
      ?? (previousCab?.path === path ? previousCab.name : path.split('/').pop() || 'Cab'),
  } : null;
  const model = getGTXAmpModel(config?.head?.modelId);
  const amp = ampInStack ? { ...ampInStack, name: model?.name ?? 'Virtual Amp',
    metadata: { ...ampInStack.metadata, prototypeAmpModelId: model?.id ?? '' },
  } : null;
  return { ...loop, cab, pedals: composeVirtualStack(pedalStack, amp, ampUtilityPedal, inputGate) };
}

const localResponse = async () => ({ ok: true });

export function PrototypeVirtualStackEditor({ state, initialLoop, onChange, onClose, undoLabel, onUndo }: {
  state: PrototypePreset;
  initialLoop: PrototypeLoopId;
  onChange: (change: SetStateAction<PrototypePreset>, label?: string) => void;
  onClose: () => void;
  undoLabel?: string;
  onUndo: () => void;
}) {
  const [theme] = useState(loadAppTheme);
  const stacks = useMemo(() => state.loops.map(prototypeEditorStack), [state.loops]);
  const cabFiles = useMemo(() => [...PROTOTYPE_CABS, ...state.loops.flatMap((loop) => {
    const cab = prototypeCab(loop);
    return cab && !cab.modelId && !PROTOTYPE_CABS.some((file) => file.path === cab.path)
      ? [{ id: cab.path, kind: 'ir', name: cab.name, path: cab.path, source: 'prototype', loadable: true }] : [];
  })], [state.loops]);
  const editLoop = (id: PrototypeLoopId, change: (loop: PrototypeLoop) => PrototypeLoop, label = 'Virtual chain updated') => {
    onChange((current) => {
      const loops = current.loops.map((loop) => loop.id === id ? change(loop) : loop) as PrototypePreset['loops'];
      return loops.every((loop, index) => loop === current.loops[index]) ? current : { ...current, loops };
    }, label);
  };
  const editPedal = (id: PrototypeLoopId, instanceId: string, change: (pedal: Pedal) => Pedal, label: string) =>
    editLoop(id, (loop) => {
      const stack = prototypeEditorStack(loop);
      const next = stack.map((pedal) => pedal.instanceId === instanceId ? change(pedal) : pedal);
      return next.every((pedal, index) => pedal === stack[index]) ? loop : withPrototypeEditorStack(loop, next);
    }, label);
  const loopCallbacks = (id: PrototypeLoopId) => ({
    update: (stack: Pedal[]) => editLoop(id, (loop) => withPrototypeEditorStack(loop, stack)),
    enable: (enabled: boolean) => editLoop(id, (loop) => ({ ...loop, enabled }), 'Virtual loop bypass changed'),
    parameter: (instanceId: string, key: string, value: number) => editPedal(id, instanceId,
      (pedal) => pedal.parameters?.[key] === value ? pedal : ({ ...pedal, parameters: { ...pedal.parameters, [key]: value } }), 'Virtual control changed'),
    toggle: (instanceId: string, enabled: boolean) => editPedal(id, instanceId,
      (pedal) => ({ ...pedal, enabled }), 'Virtual pedal bypass changed'),
    expression: (instanceId: string, key: string, assignment: Parameters<typeof withParameterExpressionAssignment>[2], additional?: Parameters<typeof withParameterExpressionAssignment>[3]) =>
      editPedal(id, instanceId, (pedal) => ({ ...pedal,
        metadata: withParameterExpressionAssignment(pedal.metadata, key, assignment, additional),
      }), 'Expression assignment changed'),
  });
  const first = loopCallbacks(1);
  const second = loopCallbacks(2);
  return <div className="fixed inset-0" data-prototype-virtual-editor={initialLoop}>
    <VirtualLoopEditor runtimeEnabled={false} previewIrFiles={cabFiles}
      loopPositions={{ 1: state.loops[0].position, 2: state.loops[1].position }}
      pedalCapacity={Math.max(5, ...stacks.map((stack) => splitVirtualStack(stack).pedalStack.length + 1))}
      initialLoop={initialLoop === 1 ? 'loop1' : 'loop2'}
      virtualLoop1Stack={stacks[0]} virtualLoop2Stack={stacks[1]}
      virtualLoop1Enabled={state.loops[0].enabled} virtualLoop2Enabled={state.loops[1].enabled}
      onClose={onClose} theme={theme} virtualLibrary={VIRTUAL_PEDALS}
      onUpdateLoop1Stack={first.update} onUpdateLoop2Stack={second.update}
      onLoop1EnabledChange={first.enable} onLoop2EnabledChange={second.enable}
      onLoop1ParameterChange={first.parameter} onLoop2ParameterChange={second.parameter}
      onLoop1TogglePedalEnabled={first.toggle} onLoop2TogglePedalEnabled={second.toggle}
      onLoop1ExpressionAssignmentChange={first.expression} onLoop2ExpressionAssignmentChange={second.expression}
      onLoop1NamFileChange={localResponse} onLoop2NamFileChange={localResponse}
      onLoop1AmpStageChange={localResponse} onLoop2AmpStageChange={localResponse}
      onLoop1AmpStageStatusRefresh={localResponse} onLoop2AmpStageStatusRefresh={localResponse}
      renderNavigation={(context) => <EditorNavigationBar
        title={`Virtual Loop ${initialLoop}`}
        titleColor={VIRTUAL_LOOP_COLORS[initialLoop]}
        leftAccessory={context.virtualLoadIndicator}
        leftItems={[{ key: 'back', icon: ArrowLeft, label: 'Back', onClick: context.onBack,
          title: 'Back to Prototype Preset' }]}
        rightItems={[
          ...(context.effectsBypassNavigationItem ? [context.effectsBypassNavigationItem] : []),
          { key: 'undo', icon: Undo2, label: 'Undo', title: undoLabel ? `Undo: ${undoLabel}` : 'Nothing to Undo',
            onClick: onUndo, disabled: !undoLabel },
          { key: 'power', icon: Power, label: `Turn ${context.selectedLoopLabel} ${context.selectedLoopEnabled ? 'Off' : 'On'}`,
            onClick: context.onToggleLoopEnabled, virtualLoopEnabled: context.selectedLoopEnabled,
            quickActionColor: '#34d399', quickActionInvertWhenActive: true, active: context.selectedLoopEnabled },
        ]} />}
    />
  </div>;
}
