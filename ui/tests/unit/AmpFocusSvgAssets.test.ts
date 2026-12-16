import { describe, expect, it } from 'vitest';
import { Buffer } from 'node:buffer';
import marshallBackground from '../../src/assets/artemis-ui-assets/amp-detail/marshall-superlead/background.svg?raw';
import marshallRotor from '../../src/assets/artemis-ui-assets/amp-detail/marshall-superlead/volume.svg?raw';
import fenderBackground from '../../src/assets/artemis-ui-assets/amp-detail/fender-twin-reverb/background.svg?raw';
import fenderRotor from '../../src/assets/artemis-ui-assets/amp-detail/fender-twin-reverb/volume.svg?raw';
import namBackground from '../../src/assets/artemis-ui-assets/amp-detail/nam/background.svg?raw';
import namRotor from '../../src/assets/artemis-ui-assets/amp-detail/nam/input-gain.svg?raw';

const parse = (svg: string) => new DOMParser().parseFromString(svg, 'image/svg+xml');

describe('focused amplifier SVG layers', () => {
  it.each([
    ['Marshall', marshallBackground, marshallRotor],
    ['Fender', fenderBackground, fenderRotor],
  ])('retains vector printing and original-resolution %s pot artwork', (_name, background, rotor) => {
    const fixed = parse(background);
    expect(fixed.querySelectorAll('text').length).toBeGreaterThan(0);
    for (const document of [fixed, parse(rotor)]) {
      const images = [...document.querySelectorAll('image')].filter(image => image.id.includes('-pot-'));
      expect(images.length).toBeGreaterThan(0);
      for (const image of images) {
        const uri = image.getAttribute('href')!;
        expect(uri.startsWith('data:image/png;base64,')).toBe(true);
        const bytes = Buffer.from(uri.split(',')[1], 'base64');
        expect(bytes.readUInt32BE(16)).toBe(1000);
        expect(bytes.readUInt32BE(20)).toBe(1000);
      }
    }
    expect(parse(rotor).querySelector('[id*="cabinet-source"]')).toBeNull();
    const bounds = parse(rotor).documentElement.getAttribute('viewBox')!.split(' ').map(Number);
    expect(bounds[2]).toBeLessThan(100);
    expect(bounds[3]).toBeLessThan(100);
  });

  it('keeps NAM entirely vector and separates its static panel from the moving grip', () => {
    const background = parse(namBackground);
    const rotor = parse(namRotor);
    expect(background.querySelectorAll('image')).toHaveLength(0);
    expect(rotor.querySelectorAll('image')).toHaveLength(0);
    expect(background.querySelectorAll('text').length).toBeGreaterThan(0);
    expect(rotor.querySelectorAll('path').length).toBeGreaterThan(1);
    expect(background.getElementById('nam-input-gain-rotor')).toBeNull();
    expect(rotor.getElementById('nam-input-gain-rotor')).toBeTruthy();
  });
});
