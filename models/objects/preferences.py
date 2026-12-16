'''preferences.py - HoustonObject spec for persistent user settings.

Planned subclass: `Preferences(HoustonObject)` with `type="Preferences"`.

Purpose:
    Store user-specific, non-song/non-preset configuration that should survive
    restarts and apply globally throughout the app.

Expected domain fields (beyond HoustonObject core):
    - `screen_brightness`: display brightness level and related display options.
    - `theme`: UI theme/accent preferences.
    - `footswitch_hold_time`: hold duration tuning for footswitch mappings.
    - `ui_behavior`: interaction preferences (animations, confirmations, etc).
    - `audio_preferences`: non-preset global audio defaults where applicable.
    - `plugin_preferences`: per-plugin user defaults.

Dependency expectations:
    Usually no deep object graph; `data` should be empty unless a preference
    intentionally references an external settings object.

Firmware behavior target:
    `firm_data` should generally be `None`, except for global preferences that
    intentionally trigger immediate hardware updates (for example brightness LEDs).
'''
