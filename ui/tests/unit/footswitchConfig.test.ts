import { describe, expect, it } from 'vitest';
import {
  FOOTSWITCH_ASSIGNMENT_OPTIONS,
  INVERT_MENU_EXIT_ASSIGNMENT,
  INVERT_MENU_EXIT_FOOTSWITCH_INDEX,
  footswitchAssignmentPaletteIndex,
  sanitiseFootswitchConfig,
} from '../../src/lib/footswitchConfig';
import { defaultColorPaletteConfig } from '../../src/lib/colorPalettes';

describe('footswitch function colours', () => {
  it('assigns every selectable function a stable palette entry', () => {
    const palette = defaultColorPaletteConfig().footswitch;

    expect(FOOTSWITCH_ASSIGNMENT_OPTIONS).toHaveLength(palette.length);
    FOOTSWITCH_ASSIGNMENT_OPTIONS.forEach((assignment, index) => {
      expect(footswitchAssignmentPaletteIndex(assignment)).toBe(index);
      expect(palette[footswitchAssignmentPaletteIndex(assignment)]).toMatch(/^#[0-9A-F]{6}$/);
    });
  });

  it('always reserves FS 5 in the invert menu for exit', () => {
    const config = sanitiseFootswitchConfig({
      switches: Array.from({ length: 5 }, () => ({
        invertAssignment: 'No Action',
        holdAssignment: 'Tap Tempo',
      })),
    });

    expect(config.switches[INVERT_MENU_EXIT_FOOTSWITCH_INDEX]?.invertAssignment)
      .toBe(INVERT_MENU_EXIT_ASSIGNMENT);
    expect(config.switches[INVERT_MENU_EXIT_FOOTSWITCH_INDEX]?.holdAssignment)
      .toBe(INVERT_MENU_EXIT_ASSIGNMENT);
  });

  it('migrates custom holds to the invert function with a fixed one second hold', () => {
    const config = sanitiseFootswitchConfig({
      holdDurationSeconds: 7,
      switches: [{ invertAssignment: 'Next Song', holdAssignment: 'Tap Tempo' }],
    });
    expect(config.holdDurationSeconds).toBe(1);
    for (const entry of config.switches) expect(entry.holdAssignment).toBe(entry.invertAssignment);
  });

  it('removes the retired release-trigger preference from stored configurations', () => {
    const config = sanitiseFootswitchConfig({ activateOnRelease: true });

    expect(config).not.toHaveProperty('activateOnRelease');
  });
});
