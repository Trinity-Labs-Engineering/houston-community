# Project Documentation
This folder is responsible for:
- Mounting the active React / TypeScript UI used by the Chromium runtime
- Holding all top-level Houston UI views and their extracted shared model components
- Managing frontend preset, pedalboard, and virtual-stack state through the Houston WebSocket model API
- Reusing the existing Pytarix virtual pedal library data through `models/objects/base/lib/pytarix/models/pedals/lib`

# Run Instructions
Run commands from the repository root unless noted otherwise.

## Requirements
- Python 3.11+ for the stdlib backend.
- Node 20+ for the Vite UI. The current Vite / Tailwind stack will not build reliably on Node 16.

## Install UI Dependencies
```bash
npm --prefix ui ci
```

If optional native packages are missed by npm on macOS, rerun:
```bash
npm --prefix ui install --include=optional
```

## Start Backend
```bash
PYTHONDONTWRITEBYTECODE=1 python -m backend.server \
  --host 127.0.0.1 --port 8765 \
  --ws-host 127.0.0.1 --ws-port 8766 --ws-path /ws
```

Useful backend environment variables:
- `HOUSTON_DATA_DIR=/path/to/data` overrides the default `data/` root.
- `HOUSTON_ALLOW_EXTERNAL_PATHS=1` allows load/save/delete outside the data root. Leave this unset for normal safe path enforcement.
- `HOUSTON_FIRMWARE_DRY_RUN=1` routes firmware UART operations, including mixer commands, through the shared dry-run path.

Health check:
```bash
curl http://127.0.0.1:8765/health
```

Backend object-processing details are documented in `backend/DOCUMENTATION.md`.

## Start Frontend
In a second terminal:
```bash
npm --prefix ui run dev
```

If your default `node` is older than 20:
```bash
cd ui
npx -y node@20 ./node_modules/vite/bin/vite.js --host 127.0.0.1 --port 5173
```

The frontend reads the backend WebSocket endpoint from `VITE_HOUSTON_WS_URL` and defaults to `ws://127.0.0.1:8766/ws`.

Override example:
```bash
VITE_HOUSTON_WS_URL=ws://127.0.0.1:8766/ws npm --prefix ui run dev
```

Open the app at:
```text
http://127.0.0.1:5173
```

Chromium app-mode launch:
```bash
chromium --app=http://127.0.0.1:5173
```

## Build
```bash
npm --prefix ui run build
```

If your default `node` is older than 20 but npm can fetch temporary binaries, this verifies the build with Node 20:
```bash
cd ui
npx -y node@20 ./node_modules/vite/bin/vite.js build
```

## Preset Editor

### Touchscreen layout

Houston's primary hardware viewport is **1560 × 720**. Focus views use the
controls embedded in layered pedal and amp artwork. Pedal artwork fills the
available height and stays centred in the area beside the output meter. Expression
assignment starts hidden and is opened or closed with the same bottom-right
Expression button. Every assignment panel floats above page content and navbars
and moves using its 80px drag handle. One browser-local position is shared across
focus pages and restored on reopening; temporary viewport or keyboard clamping
keeps the handle reachable without changing that saved preference. Opening a
panel never resizes artwork. Min/Max grips share one horizontal live readout,
and saved EXP badges stay visible when selection moves elsewhere.

Each native focus page has a 96px bottom navbar, including variant selectors where
available. A single Out meter occupies a reserved right gutter above that footer;
there is no Pre rail or meter overlay across the navbar. Modelled amp controls keep
their zoom, while the surrounding artwork extends to the available viewport edges.
The fit includes measured authored label ink; readouts sit below that complete
control bank. Selection rings use the visible pot diameter and calibrated centre,
independently of the larger touch target. Focus geometry and rotor crops are
derived from the UI assets rather than transparent layer margins.
NAM fits its complete artwork without zooming in single and dual modes. Focus amp
artwork uses static SVG backgrounds at their displayed size and separate rotor
layers, retaining vector labels and the original high-resolution knob artwork.
Cab/IR focus pairs the cabinet image with a layered control surface from the UI
assets repository. Existing parameter ranges, live previews, reset gestures and
backend callbacks are retained.

EQ and Compressor use the shared focus header and a 96px bottom navbar for their
additional actions and expression toggle; focus titles have no subtitles.
Compressor uses the existing layered compressor pedal artwork. EQ frequency and
gain use the numpad with touch sign/decimal and Done/Cancel controls. EQ exposes frequency, gain and Q
assignments for each band; Compressor exposes all five parameters. Assignments
use the existing preset metadata and runtime mapping. EQ keeps assignment badges
on its graph points and follows expression input visually without sending extra
parameter writes.

Focus views navigate the current virtual loop in signal order: effects, modelled
head, NAM and cab, skipping absent stages and internal utility objects. Swipe
clear artwork/background or use the navbar arrows; gestures begun on controls
stay with those controls. EQ and compressor reserve body gestures for editing
and accept navigation swipes only in the central navbar. Navigation stops at the
first and last items.

The virtual loop library is one continuous strip grouped by category, with no
search field or All category. Folder tabs sit above the artwork, aligned with
the Pedals button; selecting a tab scrolls to its section and scrolling the
strip updates the active tab. Thin dashed Blazing Flame dividers separate the
sections, including a dedicated Gate category for Noise Gate. The shorter
drawer gives the loop more space while keeping the artwork visible at its
edges. The virtual loop navigation reads Back, DSP, loop title, Solo, Mixer, Bypass.

Preferences groups screen brightness and tuner controls with a direct MIDI map
and help link. Settings slide titles appear once in the navbar. Creato Display
Black remains the shared interface font. The five settings slides use 80px or
larger primary buttons, horizontal footswitch/LED selectors and enlarged colour
inputs. Screen brightness, LED brightness and expression smoothing share 64px
slider thumbs. Expression shows one selected port with a horizontal live reporter
and separate draggable minimum/maximum handles, with values above them. Smoothing
and curve controls sit underneath; there is no diagnostics disclosure. The
Palettes slide is removed and category colours always use their original defaults,
ignoring legacy palette overrides while preserving colours on individual items.
Short viewports scroll the panels without shrinking controls.
LED colour controls sit to the left of their selection/global controls, mirroring
the Footswitch slide. Their numbered selectors use solid colours with contrasting
labels. Global controls use Flame borders around white-on-charcoal interiors.
`tests/browser/settings.spec.ts` checks their layout and callbacks at 1560 × 720.
The MIDI receive map shows PC and CC in two independently scrolling columns,
with non-wrapping numeric ranges and a global input toolbar beneath the lists. The navbar explicitly
identifies MIDI clock; its page uses large tempo and transport controls, with
the tempo field remaining accessible above the on-screen keyboard. The send
editor separates message controls from Send/Delete with an always-visible Add
message action. Browser layout regressions use mocked APIs, including
`tests/browser/midi-touch-layout.spec.ts`, without connecting to pedal hardware.

The Full editor uses `PresetEditorSurface` to connect the prototype canvas,
virtual folders and drawer to `PresetEditor`'s existing Houston callbacks.
Preset loading/saving, physical routing, MIDI, mixer state, CTRL outputs and
both virtual stacks retain the existing backend contract. Virtual editing uses
the live `VirtualLoopEditor`, including NAM/IR selection, expression assignments
and parameter previews. Full-editor folders remain editable while bypassed or
before their physical loop is placed; editing access does not enable a relay.

Pre/mid/post folder placement is presentation only on the current PCB. It is
saved in `metadata.ui_state.virtual_loop_positions` (`1` and `2` map to
`A-pre`, `A-mid`, `A-post`, `B-pre`, `B-mid`, `B-post`, or `null` for the drawer).
Moving a folder across buses or returning it to the drawer preserves its stack
and bypass state and sends no routing command. V1 still follows physical L1;
V2 still follows physical L2. The physical loop placements determine routing
and availability. Legacy relay anchors remain visible and movable on the
canvas. No backend or firmware changes are required for this UI migration.

The separate `?mode=prototype` playground remains local; the normal Full editor
now opens the connected surface directly.

# Overview
The folders here contain all the UI code for this section of Houston:
1. `App.tsx` - Boots the UI module and hands control to the shared application shell
2. `assets/logomark-white.png` - Main branding asset used by the boot screen and runtime shell
3. `styles/globals.css` - Shared global styling entrypoint for the React UI
4. `lib/houstonApi.ts` - WebSocket API client for the Houston model backend, including tape/tuner service RPC calls, tuner hardware bypass commands, atomic CTRL relay updates, and unsupported fallbacks for unfinished runtime services
5. `lib/myPedalboardStorage.ts` - Loads persisted hardware loop assignments for the preset and pedalboard flows
6. `lib/dnd.ts` - Shared drag-and-drop helpers used across the editor screens
7. `lib/runtimeMemory.ts` - Runtime cleanup helpers used by heavier UI views
8. `lib/presetPedalCatalog.ts` - Builds the fallback virtual pedal catalogue from `pytarix/models/pedals/lib/*.json` without duplicating that source data into this folder
9. `lib/presetEditorState.ts` - Holds extracted preset-editor state helpers, serialisation / hydration logic, loop drawer loading, and preset-specific constants
10. `components/views/JamMode.tsx` - Main jam runtime page, now using shared preset-slot and library-selection components
11. `components/views/SongManager.tsx` - Song management page, now reusing shared browser, selector, and preset-slot UI
12. `components/views/SetlistManager.tsx` - Dedicated setlist library manager and editor, sharing the same manager and selection patterns as the other library views
13. `components/views/PresetManager.tsx` - Preset library manager view
14. `components/views/PedalboardEditor.tsx` - Hardware pedalboard editor, now delegating shared dialogs into the model layer
15. `components/views/PresetEditor.tsx` - Preset editor controller layer, now focused on API orchestration and high-level state rather than owning the full render tree
16. `components/views/VirtualLoopEditor.tsx` - Virtual stack controller layer, now focused on drawer state, API sync, and amp / pedal view switching
17. `components/views/MixerPage.tsx`, `components/views/MidiEditor.tsx`, and `plugins/tuner/frontend/TunerView.tsx` - Remaining top-level utility pages
18. `components/views/models/AppShell.tsx` - Main application shell and top-level view switcher
19. `components/StartupGate.tsx` - Startup / loading screen for the UI module
20. `components/views/models/navigation/TopNavigationBar.tsx` - Shared top navigation chrome extracted from the original generated views
21. `components/views/models/manager/managerBrowser.tsx` - Shared manager-navigation primitives used by preset, song, and setlist browsing flows
22. `components/views/models/library/LibrarySelectionDialog.tsx` - Shared paged picker dialog used for songs, presets, and related tap-based selection flows
23. `components/views/models/presets/PresetSlotBoard.tsx` - Shared preset-slot board used by Jam Mode, Song Manager, and Setlist runtime pages
24. `components/views/models/signal/AnimatedSignalConnector.tsx` - Shared signal connector used by the editors
25. `components/views/models/virtual-stack/AmpStackDrawer.tsx` - Head, NAM and IR asset selection; stage controls live in FocusMode and runtime coordination in VirtualLoopEditor
26. `components/views/FocusMode.tsx` - Current focused amp and pedal controls within the virtual loop editor
27. `components/views/models/virtual-stack/KnobControl.tsx`, `components/views/models/virtual-stack/pedalParameterUtils.ts`, and `components/views/models/virtual-stack/types.ts` - Shared virtual-stack controls, presentation helpers, parameter helpers, and data types
28. `components/views/models/pedalboard/PedalboardDialogs.tsx` - Extracted pedalboard editor dialogs for adding and customising hardware pedals
29. `components/views/models/preset-editor/PresetEditorSurface.tsx` - Connects the prototype signal canvas and virtual folders to the full editor; `PresetSignalCanvas.tsx` retains shared hardware-slot and routing controls
30. `components/views/models/preset-editor/LoopSlotDrawer.tsx` - Extracted loop-slot drawer and draggable hardware loop cards for the preset editor
31. `components/views/models/preset-editor/PresetEditorDialogs.tsx` - Extracted preset editor modal surfaces for exit-save prompting, preset settings, and pedal parameter editing
32. `components/views/models/ui/` - Shared small widget layer containing `ImageWithFallback.tsx` and the migrated Radix / Tailwind utility components that previously lived under the old flat `components/ui` structure

