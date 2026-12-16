import { isValidElement } from 'react';
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { FOOTSWITCH_ASSIGNMENT_OPTIONS } from '../../src/lib/footswitchConfig';
import { UTILITY_QUICK_ACTION_COLORS } from '../../src/components/views/models/navigation/quickActionPresentation';
import {
  RECORDER_FOOTSWITCH_ASSIGNMENTS,
  jamShiftPresentation,
} from '../../src/components/views/models/presets/jamShiftPresentation';

describe('Jam shift presentation', () => {
  it('provides an icon-led presentation for every configurable assignment', () => {
    FOOTSWITCH_ASSIGNMENT_OPTIONS.forEach((assignment) => {
      const presentation = jamShiftPresentation(assignment);
      expect(presentation.label.trim()).not.toBe('');
      expect(isValidElement(presentation.icon)).toBe(true);
    });
  });

  it('matches recorder and tuner utility quick-action colors and glyphs', () => {
    const recorder = jamShiftPresentation('Toggle Recorder');
    const tuner = jamShiftPresentation('Toggle Tuner');
    const { container, rerender } = render(<>{recorder.icon}</>);

    expect(recorder.label).toBe('Recorder');
    expect(recorder.accentColor).toBe(UTILITY_QUICK_ACTION_COLORS.recorder);
    expect(container.querySelector('.lucide-repeat')).not.toBeNull();
    expect(tuner.label).toBe('Tuner');
    expect(tuner.accentColor).toBe(UTILITY_QUICK_ACTION_COLORS.tuner);
    expect(isValidElement(tuner.icon)).toBe(true);
    rerender(<>{tuner.icon}</>);
    expect(container.querySelector('svg[viewBox="0 0 24 24"]')).not.toBeNull();
  });

  it('provides the fixed five-chip recorder control menu', () => {
    expect(RECORDER_FOOTSWITCH_ASSIGNMENTS).toEqual([
      'Back',
      'Record',
      'Clear Track',
      'Play',
      'Tracks',
    ]);
    RECORDER_FOOTSWITCH_ASSIGNMENTS.forEach((assignment) => {
      const presentation = jamShiftPresentation(assignment);
      expect(presentation.label).toBe(assignment);
      expect(isValidElement(presentation.icon)).toBe(true);
    });
  });

  it('provides distinct live recorder action presentations', () => {
    const stopRecording = jamShiftPresentation('Stop Recording');
    const clearTrack = jamShiftPresentation('Clear Track');
    const play = jamShiftPresentation('Play');
    const pause = jamShiftPresentation('Pause');

    expect(stopRecording.label).toBe('Stop Recording');
    expect(clearTrack.label).toBe('Clear Track');
    expect(clearTrack.accentColor).toBe('#ef3340');
    expect(play.label).toBe('Play');
    expect(pause.label).toBe('Pause');
    expect(isValidElement(stopRecording.icon)).toBe(true);
    expect(isValidElement(clearTrack.icon)).toBe(true);
    expect(isValidElement(play.icon)).toBe(true);
    expect(isValidElement(pause.icon)).toBe(true);
  });
});
