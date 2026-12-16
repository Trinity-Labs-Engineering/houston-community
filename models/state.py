'''state.py - HoustonObject spec for complete runtime state snapshots.

Planned subclass: `State(HoustonObject)` with `type="State"`.

Purpose:
    Persist the full user-session state that is needed to resume Houston after a
    crash/restart, including both UI context and hardware-facing desired state.

Expected domain fields (beyond HoustonObject core):
    - `current_page`: current UI page/view token.
    - `loaded_objects`: references to active object paths (preset/song/setlist/etc).
    - `active_paths`: convenience path pointers for currently selected entities.
    - `firmware_desired_state`: compact 3-byte-route-oriented state cache.
    - `firmware_current_state`: latest known state read back from firmware.
    - `firmware_diff_queue`: pending outbound updates derived from desired/current diff.
    - `firmware_history`: bounded log of send/receive packet events.
    - `ui_state`: additional transient-but-restorable UI details.

Dependency expectations:
    `data` should reference currently relevant loaded model files where useful for
    reconstruction, but should avoid excessive graph depth to keep checkpoints fast.

Save/load behavior target:
    - Save to rotating checkpoint slots (three-slot ring buffer).
    - Load should recover the most recent valid checkpoint.
    - Corrupt checkpoints should be skipped rather than hard-failing boot.

Firmware behavior target:
    `firm_data` may contain packets required to restore an intended hardware state
    when resuming from checkpoint.
'''
