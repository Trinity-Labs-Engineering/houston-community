import { describe, expect, it } from 'vitest';
import {
  hexToSliderPosition,
  sliderPositionToHex,
} from '../../src/components/views/models/ui/ChromaticColorSlider';

describe('ChromaticColorSlider colour space', () => {
  it('uses the first two thirds for a continuous HSL hue cycle', () => {
    const redPosition = hexToSliderPosition('#FF0000');
    const greenPosition = hexToSliderPosition('#00FF00');
    const bluePosition = hexToSliderPosition('#0000FF');

    expect(redPosition).toBeCloseTo(0, 5);
    expect(greenPosition).toBeCloseTo(2 / 9, 5);
    expect(bluePosition).toBeCloseTo(4 / 9, 5);

    const cyanPosition = 1 / 3;
    expect(hexToSliderPosition(sliderPositionToHex(cyanPosition))).toBeCloseTo(cyanPosition, 2);
  });

  it('uses the final third for a continuous white-to-black ramp', () => {
    expect(sliderPositionToHex(2 / 3)).toBe('#FFFFFF');
    expect(sliderPositionToHex(1)).toBe('#000000');
    expect(hexToSliderPosition('#FFFFFF')).toBeCloseTo(2 / 3, 5);
    expect(hexToSliderPosition('#000000')).toBeCloseTo(1, 5);
    expect(hexToSliderPosition('#808080')).toBeCloseTo(5 / 6, 2);
  });

  it('keeps all slider output in canonical persisted hex form', () => {
    for (let step = 0; step <= 30; step += 1) {
      expect(sliderPositionToHex(step / 30)).toMatch(/^#[0-9A-F]{6}$/);
    }
  });
});
