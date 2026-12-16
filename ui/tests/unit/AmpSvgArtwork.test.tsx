import { act, render, screen, waitFor } from '@testing-library/react';
import { createRef } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { AmpSvgArtwork, type AmpSvgArtworkHandle } from '../../src/components/views/models/virtual-stack/AmpSvgArtwork';
import { getGTXAmpArtwork } from '../../src/components/views/models/virtual-stack/gtxAmpArtwork';
import { mockAmpSvgFetch } from './ampSvgFetch';

describe('AmpSvgArtwork', () => {
  beforeEach(mockAmpSvgFetch);

  it.each(['marshall-jcm800', 'peavey-5150-ii-lead', 'mesa-dual-rectifier-red', 'mesa-dc3-lead'])(
    'scopes repeated %s assemblies and rotates around the authored pivot', async (id) => {
      const artwork = getGTXAmpArtwork(id)!;
      const pivot = artwork.controls.find(control => control.slug === 'gain')!.pivot.join(' ');
      const ref = createRef<AmpSvgArtworkHandle>();
      render(<>
        <AmpSvgArtwork ref={ref} artwork={artwork} name="First amp" values={{ gain: 0 }} />
        <AmpSvgArtwork artwork={artwork} name="Second amp" values={{ gain: 1 }} />
      </>);
      const first = screen.getByRole('img', { name: 'First amp' });
      const second = screen.getByRole('img', { name: 'Second amp' });
      expect(first.querySelector('img')?.getAttribute('src')).toContain(`/${id}/${id}.svg`);
      await waitFor(() => expect(first.querySelector('[data-amp-rotor="gain"]')).toBeTruthy());
      const rotor = first.querySelector('[data-amp-rotor="gain"]')!;
      const secondRotor = second.querySelector('[data-amp-rotor="gain"]')!;
      expect(rotor.id).not.toBe(secondRotor.id);
      expect(rotor.getAttribute('transform')).toBe(`rotate(-135 ${pivot})`);
      expect(secondRotor.getAttribute('transform')).toBe(`rotate(135 ${pivot})`);
      act(() => ref.current?.setControlValue('gain', 0.5));
      expect(first.querySelector('[data-amp-rotor="gain"]')).toBe(rotor);
      expect(rotor.getAttribute('transform')).toBe(`rotate(0 ${pivot})`);
      expect(secondRotor.getAttribute('transform')).toBe(`rotate(135 ${pivot})`);
      expect(first.querySelector('img')).toBeNull();
    },
  );
});
