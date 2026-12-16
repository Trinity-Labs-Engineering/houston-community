import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import {
  StereoWaveform,
  waveformPath,
} from '../../src/plugins/recorder8/frontend/StereoWaveform';

describe('Recorder8 stereo waveform', () => {
  it('builds a dense closed envelope from independent signed peaks', () => {
    const path = waveformPath([
      [-0.25, 0.5],
      [-0.9, 0.2],
      [-0.1, 0.75],
    ]);

    expect(path.startsWith('M0.000,27.000')).toBe(true);
    expect(path.endsWith('Z')).toBe(true);
    expect(path).not.toContain('NaN');
  });

  it('renders separate left/right channels and a shared playhead', () => {
    const { getByLabelText, container } = render(
      <StereoWaveform
        left={[[-0.6, 0.8], [-0.2, 0.4]]}
        right={[[-0.2, 0.3], [-0.9, 0.7]]}
        playhead={0.5}
      />,
    );

    expect(getByLabelText('Left channel waveform')).not.toBeNull();
    expect(getByLabelText('Right channel waveform')).not.toBeNull();
    expect(container.querySelectorAll('line[x1="50"]')).toHaveLength(2);
  });

  it('uses the attenuated envelope height for each channel\'s visual shape and colour gradient', () => {
    const { container } = render(
      <StereoWaveform
        left={[[-0.6, 0.8]]}
        right={[[-0.6, 0.8]]}
        leftGain={0.5}
        rightGain={0.25}
        playhead={0}
      />,
    );

    const fills = Array.from(container.querySelectorAll<SVGPathElement>('.artemis-waveform-fill'));
    expect(fills[0].getAttribute('d')).toContain('M0.000,31.600');
    expect(fills[1].getAttribute('d')).toContain('M0.000,40.800');
  });

  it('lenses every current envelope density across the full display width', () => {
    const shortPath = waveformPath([[-0.2, 0.3], [-0.5, 0.8]]);
    const compactedPath = waveformPath(Array.from({ length: 256 }, (_, index) => [-index / 512, index / 512]));

    expect(shortPath).toContain('L100.000,13.200');
    expect(compactedPath).toContain('L100.000,27.090');
  });
});
