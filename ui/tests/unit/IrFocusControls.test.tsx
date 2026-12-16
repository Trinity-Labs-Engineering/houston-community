import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AmpStageFocusControls } from '../../src/components/views/models/virtual-stack/AmpStageFocusControls';
import type {
  AmpAssetFile,
  AmpStageConfig,
  Pedal,
} from '../../src/components/views/models/virtual-stack/types';
import { installRafController } from './rafController';

vi.mock('../../src/lib/houstonApi', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../src/lib/houstonApi')>(),
  connectHoustonApi: vi.fn(async () => null),
}));

afterEach(() => {
  vi.unstubAllGlobals();
});

const amp: Pedal = {
  id: 'amp-virtual-amp',
  instanceId: 'amp-1',
  name: 'Virtual Amp',
  type: 'amp',
  color: 'from-slate-700 to-slate-900',
  shape: 'rectangle',
  parameters: {
    jconv_mono_mix: 0.5,
    jconv_mono_delay: 0.5,
  },
  parameterDefs: [
    {
      key: 'jconv_mono_mix',
      label: 'Mix',
      display_name: 'Mix',
      gtx_name: 'jconv_mono.mix',
      min: 0,
      max: 1,
      step: 0.01,
    },
    {
      key: 'jconv_mono_delay',
      label: 'Delay',
      display_name: 'Delay',
      gtx_name: 'jconv_mono.delay',
      min: 0,
      max: 1,
      step: 0.01,
    },
  ],
};

const stageConfig: AmpStageConfig = {
  head: { enabled: true, tubeIndex: 0 },
  nam: { enabled: true, dualMode: false, fileA: '', fileB: '' },
  ir: { enabled: true },
};

const irFiles: AmpAssetFile[] = [];

const selectableIrFiles: AmpAssetFile[] = [
  {
    id: 'cab-one',
    kind: 'ir',
    name: 'Cab One',
    path: '/data/artemis/houston/data/IR/cab-one.wav',
    source: 'file',
    loadable: true,
    collectionId: 'archive:cab-pack',
    collectionName: 'Cab Pack',
    sourceArchive: 'cab-pack.zip',
  },
];

function renderPage({
  onFileChange = vi.fn(),
  onParameterChange = vi.fn(),
  onParameterPreview = vi.fn(),
  pageFiles = irFiles,
}: {
  onFileChange?: ReturnType<typeof vi.fn>;
  onParameterChange?: ReturnType<typeof vi.fn>;
  onParameterPreview?: ReturnType<typeof vi.fn>;
  pageFiles?: AmpAssetFile[];
} = {}) {
  render(
    <>
      <div id="ir-test-navbar" />
      <AmpStageFocusControls
        amp={{ ...amp, metadata: { amp_stage_config: { ...stageConfig, ir: { enabled: true, cabFile: '/current.wav' } } } }}
        stage="ir" runtimeEnabled busy={false} onBack={() => undefined} onChoose={onFileChange} onStageChange={() => undefined}
        onParameterChange={onParameterChange} onParameterPreview={onParameterPreview}
      />
    </>,
  );
  return { onFileChange, onParameterChange, onParameterPreview };
}

describe('IR Focus Mode runtime controls', () => {
  it('streams the shared live preview rate during a pot gesture before committing', () => {
    const raf = installRafController();
    const { onParameterChange, onParameterPreview } = renderPage();
    const input = screen.getByRole('slider', { name: 'Mix' });

    fireEvent.pointerDown(input, {
      pointerId: 4,
      pointerType: 'touch',
      isPrimary: true,
      button: 0,
      clientY: 100,
    });
    fireEvent.pointerMove(input, {
      pointerId: 4,
      pointerType: 'touch',
      isPrimary: true,
      clientY: 60,
    });
    raf.flush();

    expect(onParameterPreview).toHaveBeenCalledTimes(1);
    expect(onParameterPreview).toHaveBeenCalledWith(
      'jconv_mono_mix',
      expect.any(Number),
      expect.stringMatching(/^cab-jconv_mono_mix-/),
      1,
    );
    const previewed = onParameterPreview.mock.calls[0]?.[1];
    expect(previewed).toBeGreaterThan(.5);
    expect(previewed).toBeLessThanOrEqual(1);
    expect(onParameterChange).not.toHaveBeenCalled();

    fireEvent.pointerUp(input, {
      pointerId: 4,
      pointerType: 'touch',
      isPrimary: true,
      clientY: 60,
    });
    expect(onParameterChange).toHaveBeenCalledWith('jconv_mono_mix', expect.any(Number));
    expect(onParameterChange.mock.calls[0]?.[1]).toBe(previewed);
  });
});
