import { installFocusMeterFixture } from './focus-runtime-fixture';
import { AmpStageFocusControls } from '../../src/components/views/models/virtual-stack/AmpStageFocusControls';
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../../src/index.css';
import { getGTXAmpArtwork } from '../../src/components/views/models/virtual-stack/gtxAmpArtwork';
import { HeadFocusControls } from '../../src/components/views/models/virtual-stack/HeadFocusControls';
import { FocusMode } from '../../src/components/views/FocusMode';
import { GTX_AMP_MODELS, getGTXAmpModel } from '../../src/components/views/models/virtual-stack/gtxAmpModels';
import type { Pedal } from '../../src/components/views/models/virtual-stack/types';
import { withParameterExpressionAssignment } from '../../src/lib/presetExpressionAssignments';

installFocusMeterFixture();

const previewCalls: Array<{ key: string; value: number; interactionId: string; sequence: number }> = [];
window.__houstonApiState = { apiPromise: Promise.resolve({
  subscribeFootswitchEvents: () => () => {}, subscribeExpressionEvents: () => () => {}, subscribeMidiEvents: () => () => {},
} as any) };
window.WebSocket = class { constructor() { throw new Error('Amp fixture never connects to hardware'); } } as any;

function AmpHarness() {
  const params = new URLSearchParams(location.search);
  const isCab = params.get('stage') === 'cab';
  const isNam = params.get('stage') === 'nam';
  const modelId = params.get('model') || GTX_AMP_MODELS[0].id;
  const [parameters, setParameters] = useState<Record<string, number>>({});
  const [metadata, setMetadata] = useState<Record<string, unknown>>({});
  const [commits, setCommits] = useState<{ key: string; value: number }[]>([]);
  const model = getGTXAmpModel(modelId)!;
  const amp: Pedal = { id: 'amp', instanceId: 'amp-1', name: 'Virtual Amp', type: 'amp', color: '', shape: 'rectangle', parameters, metadata: { ...metadata, amp_stage_config: { head: { enabled: true, tubeIndex: 18, modelId }, nam: { enabled: isNam, dualMode: params.has('dual'), fileA: isNam ? '/fixture/capture.nam' : '', fileB: isNam && params.has('dual') ? '/fixture/capture-b.nam' : '', folderA: { id: 'fixture-a', name: 'NAM amp', path: '/fixture/capture.nam', artworkId: params.get('artwork') || 'nam' }, folderB: { id: 'fixture-b', name: 'NAM amp B', path: '/fixture/capture-b.nam', artworkId: params.get('artwork') || 'nam' } }, ir: { enabled: true, modelId: '4x12' } } } };
  (window as any).__ampHarness = { previews: previewCalls, commits, parameters, metadata, model, artwork: getGTXAmpArtwork(modelId) };
  return <main style={{ width: '100vw', height: '100vh', background: '#12141a', color: 'white' }}>
    <FocusMode title={isCab ? '4x12' : isNam ? 'NAM Amp' : model.name} channel="right" metersEnabled={params.has('meters')} onBack={() => undefined}>
      {isCab || isNam ? <AmpStageFocusControls amp={amp} stage={isCab ? 'ir' : 'nam'} busy={false} runtimeEnabled
        onBack={() => undefined} onChoose={() => undefined} onStageChange={() => undefined}
        onExpressionAssignmentChange={(...change) => setMetadata(current => withParameterExpressionAssignment(current, ...change))}
        onParameterPreview={(key, value, interactionId, sequence) => previewCalls.push({ key, value, interactionId, sequence })}
        onParameterChange={(key, value) => { setParameters(current => ({ ...current, [key]: value })); setCommits(current => [...current, { key, value }]); }} /> : <HeadFocusControls amp={amp}
        stageConfig={{ head: { enabled: true, tubeIndex: 18, modelId, controls: Object.fromEntries(model.controls.map(control => [control.id, control.default])) }, nam: { enabled: false, dualMode: false }, ir: { enabled: false } }}
        footswitchActive={false} onBack={() => undefined}
        onExpressionAssignmentChange={(...change) => setMetadata(current => withParameterExpressionAssignment(current, ...change))}
        onParameterPreview={(key, value, interactionId, sequence) => previewCalls.push({ key, value, interactionId, sequence })}
        onParameterChange={(key, value) => { setParameters(current => ({ ...current, [key]: value })); setCommits(current => [...current, { key, value }]); }} />}
    </FocusMode>
    <output data-testid="amp-commits" hidden>{JSON.stringify(commits)}</output>
  </main>;
}
createRoot(document.getElementById('root')!).render(<AmpHarness />);
