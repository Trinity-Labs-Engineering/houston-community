import { describe, expect, it } from 'vitest';
import { presetFirmwareSettingsFromPayload } from '../../src/lib/presetEditorState';

describe('preset firmware settings', () => {
  it('omits missing legacy settings and preserves explicit enable/disable', () => {
    expect(presetFirmwareSettingsFromPayload({})).toEqual({});
    for (const disabled of [true, false]) {
      expect(presetFirmwareSettingsFromPayload({ metadata: { input_buffers_disabled: disabled } }))
        .toEqual({ inputBuffersDisabled: disabled });
      expect(presetFirmwareSettingsFromPayload({ metadata: {
        input_buffers_disabled: !disabled, ui_state: { input_buffers_disabled: disabled },
      } })).toEqual({ inputBuffersDisabled: disabled });
    }
  });
});
