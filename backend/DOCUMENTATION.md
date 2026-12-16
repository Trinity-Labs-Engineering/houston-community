# Houston 0.9 Backend Documentation

This package is the local HTTP + WebSocket JSON API used by the Chromium frontend. It replaces the old in-process frontend host coupling with a small stdlib server that reads and writes the active HoustonObject model layer directly.

## Running

From the repository root:

```bash
PYTHONDONTWRITEBYTECODE=1 python -m backend.server \
  --host 127.0.0.1 --port 8765 \
  --ws-host 127.0.0.1 --ws-port 8766 --ws-path /ws
```

The server binds to `127.0.0.1` by default and exposes:

- `GET /health`
- `OPTIONS *`
- `POST /rpc`
- `ws://127.0.0.1:8766/ws`

The default data root is `data/`. Override it with:

```bash
HOUSTON_DATA_DIR=/path/to/data python -m backend.server
```

Writes and deletes must stay inside the data root unless this is explicitly enabled:

```bash
HOUSTON_ALLOW_EXTERNAL_PATHS=1 python -m backend.server
```

## RPC Envelope

Requests to `/rpc` use:

```json
{
  "id": "optional-client-id",
  "method": "object.load",
  "params": {
    "type": "Preset",
    "path": "clean.json"
  }
}
```

Successful responses use:

```json
{
  "ok": true,
  "id": "optional-client-id",
  "result": {}
}
```

Expected API failures use:

```json
{
  "ok": false,
  "id": "optional-client-id",
  "error": "Object file does not exist: ..."
}
```

The WebSocket endpoint uses the same request/response envelope and method names as HTTP `POST /rpc`.

## Registered Models

Model type resolution is handled by `backend.registry`. The API currently registers:

- `Preset`
- `Song`
- `Setlist`
- `IOV`
- `Loops`
- `Mixer`
- `Footswitch`
- `VirtualConfig`
- `VirtualPedal`
- `VirtualAmp`
- generic `HoustonObject`

Default folders are:

- `data/presets`
- `data/songs`
- `data/setlists`
- base object folders under `data/objects/<type>`

## HoustonObject Processing

The backend treats current model classes as the source of truth. Object RPCs follow this processing path:

1. Resolve `params.type` through `backend.registry.get_registration()`.
2. Resolve `params.path` or `params.directory` relative to the data root when the path is not absolute.
3. Reject path escape attempts before reads, writes, deletes, scans, or state writes.
4. Load JSON as a dictionary for existing objects, or copy `params.payload` for new saves.
5. Ensure the payload has the registered model type when the caller did not provide one.
6. Instantiate the model via `ModelClass.from_dict(payload)` when available.
7. Return model output through `to_dict()`, or a model's `to_library_dict()` presentation hook when it needs a hydrated manager view.
8. Save through `HoustonObject.save()`, which writes JSON atomically via a temporary file and `os.replace()`.

This means frontend code should not send or expect legacy payload wrappers. Presets, songs, setlists, and base objects are persisted as model `to_dict()` output.

Setlists use compact schema 3 storage. Their ordered `data` values are stable
song-document file references. MIDI-map coordinates are routing assignments,
not setlist identities, so adding, removing, or reordering songs cannot change
which songs a saved setlist contains. Expanded song summaries are generated
only for API/library responses and are never duplicated on disk:

Manager saves use `object.collection.sync` for Song and Setlist libraries.
Every entry is validated before document writes, including duplicate paths/IDs
and unresolved setlist references. Edited `currentSetlistSongs` owns membership
and order, including an empty list, even when stale compact fields are present
in the same payload. Starting preset slots belong to individual setlist entries;
changing one does not alter the source song or another occurrence. Song renames
update all setlist file references before old song files are removed. Each file
write is atomic; a library sync is not a multi-file transaction.

```json
{
  "name": "Main Set",
  "id": "setlist-main",
  "created_at": "2026-07-21T22:22:21.810Z",
  "creation_time": "22:22_21-07-2026",
  "last_save_time": "22:22_21-07-2026",
  "type": "Setlist",
  "path": "/data/artemis/houston/data/setlists/main-set.json",
  "relative_path": "main-set.json",
  "color": "#E63946",
  "schema_version": "3.0",
  "tag": "",
  "data": [
    "/data/artemis/houston/data/songs/first-song.json",
    "/data/artemis/houston/data/songs/second-song.json"
  ]
}
```

Schema-2 setlists are automatically migrated to schema 3 before any song
library mutation. If a legacy MIDI address can no longer be resolved, the song
mutation is rejected rather than risking replacement of the saved setlist's
contents.

## Object RPCs

Supported object methods:

- `object.list`
- `object.create`
- `object.load`
- `object.save`
- `object.delete`
- `object.copy`
- `object.purge`
- `object.merge`
- `object.packets`
- `system.health`

`object.list` walks the registered default directory, loads every `*.json` file as that model type, and returns an `errors` array for files that cannot be loaded.

`object.merge` uses the model dependency merge implementation. It returns the original object plus a `merged` payload.

`object.packets` generates packet bytes through the model layer and returns hex strings only:

```json
{
  "packets": ["..."],
  "packetCount": 1
}
```

Structured firmware route apply is exposed as `runtime.firmwareRoute.apply`.
Every normal runtime update resolves to a complete, concrete three-byte route:
valid `route_iov`, logical `route_slots` in `1..647`, and control-only
`route_misc` using mask `0xF3` (global mute, Bus B phase, L6/L7 state, and the
L1/L2 physical-member bypass bits). Rev-e adds `virtualRoute: {v1, v2}` with
positions `0` Off, `1..3` Bus A Pre/Mid/Post, and `4..6` Bus B Pre/Mid/Post.
Presets persist these as `virtual_route`, independently of physical L1/L2.
An empty preset has both positions Off. Houston retains assigned positions
while bypassed; its logical IOV bits 3 and 1 record bypass intent. On the wire
both retired IOV bits are always set, and disabled loops are sent as Off through
`VIRTUAL_ROUTE_SET` or `VIRTUAL_ROUTE_PREPARE`. Unmuted changes prepare the
physical route, prepare the virtual route, then commit using the latest guard.
Firmware echoes are checked before recording success. `runtime.firmwareRoute.capabilities`
reports support and an update warning; independent routes require capability
bits 9 and 8 plus updated ACP host tools. Legacy paired presets require explicit
Pre/Mid/Post placement before activation on rev-e. Legacy physical-only presets
clear both independent sites. Muted updates retain mute across physical and
virtual SET commands; failed prepares never fall back to an unguarded route.
Active route readback includes the independent virtual sites.
Houston persists desired state before sending it and only marks it known after
the ACP echo matches. `runtime.firmwareRoute.status` exposes that state and
`runtime.firmwareRoute.restore` reapplies it after a reset or reconnect. The
legacy slot-zero no-change sentinel is never sent by normal runtime APIs.
Tuner hardware bypass and mixer mute/phase changes update the same complete
desired route rather than issuing a partial misc-only command.
Opening the tuner snapshots the complete confirmed route and temporarily places
V1 and V2 at their respective Pre sites on rev-e, retaining physical routing.
Legacy firmware uses bypassed L1/L2 capture anchors first on each bus.
This feeds clean input even from an empty preset. Input/output choices
and resident stacks are retained. `plugins.tuner.ensure` accepts `bypassEnabled`
to apply capture and tuner mute in one transaction after saving the preset.
`plugins.tuner.stop` restores the original topology and preset mute, retaining
current phase controls, unless a newer audio scene or route has superseded the
tuner generation. Restoration completes before native process shutdown.
The UI passes `keepAlive: true` on release to retain the input-only analyser for
fast subsequent visits; normal backend shutdown still owns its cleanup. Tuner
JACK taps never rewrite the live Guitarix/recorder inputs. Background level
meters only read an existing tuner session and cannot start one or change mute.
Preset-editor insertion changes use guarded scene activation, including empty
pass-through virtual stacks. Bypass retains each configured site through the
route coordinator; input/output and physical changes preserve those sites.

Performance preset changes use `runtime.presetScene.activate`, not separate
route and virtual-stack calls. JACK, ALSA, I²S, codec power, both Guitarix
processes, RPC ports, and both Guitarix JACK chains remain resident and active.
For virtual scenes Houston moves to the destination topology once under global
mute, loads both scenes concurrently, prepares their virtual mixer gains,
confirms or restores the resident graph, and then removes mute without moving
the relays again. This guard also covers virtual scene changes whose hardware
route is identical: independent Guitarix lane ramps do not protect the entire
scene and its output controls as one transaction. Route retention remains
available for analogue-only destinations that do not publish new DSP state.
Analogue destinations are applied immediately and their
inaudible resident stacks are synchronized afterwards. Relay state alone
determines whether either processed lane enters the physical board; analogue
presets do not deactivate JACK callbacks. Guitarix retains a bounded cache of
compiled NAM models so returning to a model avoids parsing and compilation.

`runtime.songScenes.prepare` prewarms the active song's amp NAM A/B models,
standalone NAM/SNAM pedal models, and enabled IR files on each lane. Duplicate
resources share a prepared entry; disabled editor selections do not consume the
pool. Pedal NAM assets participate in content aliasing and source invalidation,
like amp NAM and IR assets. Prepared NAM selector tables cover both amp and
pedal slots, so a guarded recall can send their selections in one scene batch.

Guitarix exposes `prepare_nam_models` (generation plus slot/path/size triples,
with slots `A`, `B`, `NAM`, or `SNAM`) and `prepare_ir_configs` (generation plus
Mono J-Conv settings objects). The legacy `prepare_mnam_models` RPC remains
available for amp-only callers. Each standalone NAM instance has eight parked
model entries; mNAM has eight parked A/B entries. The mono convolver has eight
parked configurations, keyed by the complete IR settings, sample rate and JACK
buffer size. Song resources are pinned against unrelated selections until the
next preparation. The currently selected resource is held separately.

IR preparation constructs stopped convolution engines without replacing the
live IR. A recall retires the old audio pointer through a callback barrier,
selects the prepared engine and starts its workers; inactive cached engines do
not process audio. This avoids file decoding and FFT partition construction on
repeated IR switches. Worker startup and audio readiness still happen during
activation. Memory use is bounded by entry count, not bytes, so long IRs and
large NAM models can still consume substantial memory.

`poolPreparation.mnamPreparation` includes all NAM slots (the existing field
name is retained for compatibility). `poolPreparation.irPreparation` reports
IR requests, active/cache hits, new loads, capacity and readiness per lane.
`rapidSwitchReady` requires both resource classes to be prepared. Unsupported
RPCs, missing files, and exhausted caches leave ordinary scene loading available
but must not advertise a fully prepared switch. `timings.irPrepareMs` reports IR
preparation separately from NAM preparation and selector priming.

`runtime.presetScene.deactivate` bypasses both virtual relays, while
`runtime.audioSession.status` reports callback activity, per-lane JACK status,
retained-graph state, generation, phase timing, relay intent, and the latest
error. Any activation failure keeps or restores both relay bypasses and
attempts to leave both Guitarix JACK lanes active on the restored graph.

Houston's audio initializer uses the CS4282P duplex PCM device and maps JACK
channel 1 to V1 and channel 2 to V2, matching Rev-E's independent codec routing. It
enables ADC1/2 and sets the codec's IN1/IN2 capture and OUT1/OUT2 playback
controls to `100%` (`0 dB`) before JACK starts, providing a transparent codec
baseline before preset and virtual-stack processing. At runtime, VL1 Input
controls codec IN1 and VL2 Input controls codec IN2 through ALSA; the virtual-loop
Master controls remain in Guitarix.

## State RPCs

Frontend state that is not yet represented by a richer first-class model is stored through explicit state RPCs:

- `state.save`
- `state.load`
- `state.delete`

Supported state keys:

- `pedalboardState`
- `boardLibrary`
- `jamState`
- `appTheme`
- `sessionSnapshot`
- `navigationState`
- `midiInState`
- `firmwareRouteState`

Each state document is a generic HoustonObject container under `data/objects/`:

```json
{
  "name": "Pedalboard State",
  "type": "Generic",
  "state_key": "pedalboardState",
  "schema_version": "0.9-state-v1",
  "payload": {}
}
```

Response include both a generic `payload` field and the UI-facing field for that state key, for example `pedalboardState`, `boards`, `jam`, `appTheme`, `snapshot`, or `navigationState`.

## MIDI Receive Mapping

Houston stores the generated MIDI receive map at `data/midi/map.md` under the
active data root. The file is intentionally channel-less and comment-free:

```text
1: Preset 1
61,0: Load Song: First Song
```

Program Change rows use `program: Label`. Control Change rows use
`controller,value: Label`. The receive channel remains user state in
`data/objects/midi-in-state.json`.

`backend.midi_map` generates the file from the user's presets, songs, and
setlists in creation order. Presets occupy CC controllers `1..60`, songs occupy
CC controllers `61..121`, and up to 128 setlists occupy controller `122`.
Each controller advances through values `0..127` before the next controller is
used. PC `0` toggles the tuner, PC `1..5` select Jam preset
slots, PC `6..10` emit FS1..FS5 press events, PC `11..15` emit FS1..FS5 release
events. Device actions occupy PC `16..40`. Legacy wireless rows remain inert. PC `123..127` reserve navigation/save
utility controls. CC `123..127` are unused by the generated Houston map.

At runtime, persisted fixed and custom `data/midi/map.md` rows are
authoritative. Loading the map reconciles its generated preset, song, and
setlist rows with the allocation above and migrates legacy device-action rows
from CC 123/124/127 to PC 16..40, while retaining other persisted addresses.
The runtime enriches recognised labels with action metadata.

Both the `Receive` and normal `Thru` UI modes request decoded firmware MIDI
events, because raw byte-monitor output cannot be matched to map rows. `Thru`
therefore remains an enabled mapped-input mode; it is not a raw monitor mode.

CC `0,n` is treated as a MIDI expression source and uses
the same expression/control mapping path as the hardware expression pedals. CC
`1..60,n` loads a preset as the active Jam preset without replacing any Jam slot;
PC `22..26` copies that active preset into Jam slots 1..5. CC `122,n` loads
setlists into Jam through the same song-chain flow used by the setlist manager.
PC `27..40` toggles Preset Editor and virtual editor bypass targets through the
normal firmware/runtime paths.

The backend refreshes generated mappings when preset/song/setlist objects are
saved or deleted and when board or MIDI state is saved. Clients can read the
persisted map and its enriched mapping metadata with:

```json
{ "method": "midi.map.get", "params": {} }
```

## Catalog RPCs

`catalog.virtualPedals` reads the active Pytarix pedal library through the model layer and returns the current virtual pedal catalog. The frontend also has a local catalog fallback for offline UI rendering.

## Runtime Control RPCs

The 0.9 backend now exposes a small set of device-local runtime controls for the manager carousel:

- `wifi.list`
- `wifi.connect`
- `display.brightness.get`
- `display.brightness.set`
- `runtime.led.brightness.get`
- `runtime.led.brightness.set`
- `runtime.firmwareRoute.apply`
- `runtime.firmwareRoute.status`
- `runtime.firmwareRoute.restore`
- `runtime.ctrlOutputs.set`
- `runtime.ctrlOutputs.get`
- `runtime.tunerHardwareBypass.set`
- `runtime.mixer.control`

`wifi.list` and `wifi.connect` use `nmcli` on the host system, with the same escaped-field parsing and connection-profile retry behavior used in the 0.8 branch.

`display.brightness.get` and `display.brightness.set` read and write the first `/sys/class/backlight/*` device. Brightness writes are clamped to a minimum of 10% to avoid blanking the display through the UI.

`runtime.led.brightness.get` and `runtime.led.brightness.set` expose the
device-wide firmware LED PWM limit. Requested values are stored atomically in
`HOUSTON_DATA_DIR/state/device/led-brightness.json`, which Launchpad reapplies
during boot and firmware recovery, even if the immediate firmware write fails.
When no state exists, the getter reports
full brightness with `persisted: false` so Houston can migrate its legacy
browser-local setting without overwriting it.

`runtime.ctrlOutputs.set` accepts the complete `ctrl1Closed`/`ctrl2Closed`
relay state and applies both outputs atomically through ACP `CTRL_SET`;
`runtime.ctrlOutputs.get` reads them through `CTRL_GET`. Closed is the UI's
on state. Presets store the booleans in `metadata.ui_state.control_outputs`,
and missing legacy state defaults to both normally-open relays being open.

`runtime.tunerHardwareBypass.set` accepts `bypassEnabled` and maps it to the
firmware global mute route bit: `true` clears global mute, while `false` sets
global mute. Native ACP helpers resolve the firmware checkout from
`HOUSTON_ARTEMIS_FW_ROOT` or the repo sibling directory. UART settings come from
`HOUSTON_SERIAL_PORT`, `HOUSTON_ARTEMIS_UART`, then `/dev/ttyAMA0`, using
460800 baud by default.

Raw firmware text is diagnostic-only. `runtime.firmwareCommands.send` requires
`unsafeRouteMutation: true`; it marks the route state unknown and suppresses
automatic recovery until `runtime.firmwareRoute.restore` is invoked.
Firmware sends append command history to
`data/logs/uart-command-history.jsonl` by default. Override with
`HOUSTON_UART_HISTORY_LOG`, or point `HOUSTON_UART_LOG_DIR` at another log
directory.

`runtime.mixer.control` accepts an `action` and mixer-specific payload. Virtual
Loop strip levels are applied to the runtime Guitarix amp-head controls through
the Pytarix RPC stack. Bus A/B levels and mute/solo commands use the firmware
`MIXER_SET` ACP bridge. Global mute, Bus B phase, and Virtual Loop mute/solo
state are represented through the deterministic full-route coordinator so the
preset editor and firmware recovery cache see the same bypass-relay state.
Firmware dry-run behavior is controlled by the shared
`HOUSTON_FIRMWARE_DRY_RUN` UART setting.

### Bounded continuous controls and status

Continuous touch previews are id-less WebSocket notifications, so they never
allocate a pending browser promise:

- `runtime.mixer.level.preview`: `stripId`, `level`, `interactionId`, `sequence`
- `runtime.virtualPedal.parameter.preview`: `virtualLoop`/`stackId`, `pedalId`,
  `parameter`, `value`, `interactionId`, `sequence`

The existing `runtime.mixer.control` and
`runtime.virtualPedal.parameter.set` requests remain authoritative commits.
Each control key has one active preview and at most one latest replacement;
the commit fences that queue. Houston pushes terminal, non-superseded outcomes
to connected WebSocket clients as `runtime.control.status` with `lane`, `key`,
`interactionId`, `sequence`, `state`, and `authoritative`. Calling the same
method returns the cached queue/status-delivery snapshot. Structural recovery
still returns full state; parameter callers may request `responseMode: "delta"`.

Guitarix `set` is a JSON-RPC notification and has no engine acknowledgement.
Consequently a successful queue outcome is reported as `state: "dispatched"`
with `deliveryConfirmed: false`, never as applied. `authoritative: true` means
Houston committed its local model; it does not claim that Guitarix applied the
value. `applied` is reserved for a future acknowledged transport, while a
transport exception is reported as `failed`.

Authoritative outcomes include `queueDelayMs`, `dispatchMs`, `totalMs`, and a
completion `monotonicSeconds`. Firmware mixer commits are the exception to the
unacknowledged rule: the ACP client validates the matching UART response, so
those outcomes additionally report `uartAcknowledged`,
`uartAcknowledgementMs`, and `uartAcknowledgedMonotonicSeconds`, and set
`deliveryConfirmed: true`. They remain `state: "dispatched"`; Houston does not
rename a transport acknowledgement to an audio-engine application event.

### Performance telemetry

`runtime.performance.status` returns the cached JACK/XRUN, scheduler, codec-IRQ,
thermal, Guitarix callback, browser, WebSocket dispatch, and control-queue
metrics. `audioProfile` records the configured ALSA playback/capture devices;
`system.jackRuntime` records the devices parsed from the live managed jackd
command line, and health fails on drift. `audioRecovery` reports the bounded
managed-Guitarix restart worker state, attempt count, last error, and process
identity evidence. Codec IRQ collection is read-only (`policy: "audit-only"`,
`mutation: "none"`). On PREEMPT_RT it reports cumulative IRQ-thread runqueue
wait from `/proc/.../schedstat` as scheduler-latency evidence; interrupt counts
are activity evidence, not latency. On a stock hard-IRQ kernel latency is
explicitly unavailable rather than synthesised. The status path does not issue
synchronous Guitarix reads. Browser telemetry uses the
notification-only `runtime.performance.browser.sample` at no more than 1 Hz:

The response also includes `namModels`, joining metadata cached when each
active NAM was structurally loaded with the matching VL1/VL2 callback-cost
snapshot. Entries report the declared/effective model sample rate,
`resamplingRequired`, architecture and size where present, plus
`measuredCost` and an `unsafe` deadline flag. Unknown or truncated metadata,
sample-rate conversion, an unsafe individual model, and an unsafe combined
Dual-NAM cost add advisory `health.warnings`; Houston never changes the model,
quality, or fixed audio profile in response. This join remains cache-only and
does not enumerate files or query Guitarix on the status path.

```json
{
  "schemaVersion": 1,
  "browserTimeOriginMs": 1700000000000,
  "browserNowMs": 12345,
  "intervalMs": 1000,
  "longTasks": { "count": 0, "totalMs": 0, "maxMs": 0 },
  "reactCommits": { "count": 0, "totalMs": 0, "maxMs": 0 },
  "frameGaps": { "observedFrames": 60, "count": 0, "totalMs": 0, "maxMs": 0 },
  "interactions": {
    "started": 1,
    "committed": 1,
    "cancelled": 0,
    "nextPaintCount": 2,
    "nextPaintTotalMs": 30,
    "nextPaintMaxMs": 18,
    "nextPaintP95Ms": 18,
    "startToNextPaint": { "count": 1, "totalMs": 12, "maxMs": 12, "p95Ms": 12 },
    "endToNextPaint": { "count": 1, "totalMs": 18, "maxMs": 18, "p95Ms": 18 }
  },
  "rpc": {
    "requestsSent": 1,
    "notificationsSent": 20,
    "inFlightCurrent": 0,
    "inFlightMax": 1,
    "timeouts": 0,
    "errors": 0
  }
}
```

The backend adds its own `receivedMonotonicSeconds`, retains only 32 windows,
and rejects malformed, unbounded, or too-frequent samples. Diagnostic
interaction markers accept only `start`, `end`, or `cancel`; pointer motion is
never sent as telemetry. Marker names, IDs, field counts, nesting, collection
lengths, keys, and strings are bounded before entering the diagnostic ring.

## Unsupported Runtime Features

Runtime-heavy services are intentionally incremental in this stage. Tape and tuner supervision are wired through the 0.9 backend using the native helper binaries and JACK graph routing; LV2 host supervision, archives, and broader system actions still return clear unsupported responses until later integration slices implement them.

## Verification

Backend:

```bash
PYTHONDONTWRITEBYTECODE=1 python -m unittest discover -s tests -p 'test_*.py' -v
```

Frontend:

```bash
npm --prefix ui test
npm --prefix ui run test:browser
npm --prefix ui run build
```

On the target appliance, capture the strict cached telemetry stream from the
running backend (the default duration is 30 minutes):

```bash
python3 bin/performance_audit.py --release-gates \
  --scenario dual-nam-mixer-sweep \
  --required-nam-compute-profile a2-lite \
  --output data/logs/dual-nam-mixer-sweep.jsonl
```

Release mode fails closed when Dual-NAM callback/XRUN, scheduler, codec IRQ,
fault, thermal, control-latency, or browser interaction evidence is missing.
For the current CM5 release target, `--required-nam-compute-profile a2-lite`
also requires two active, A2-fast-compatible Lite models in every sample. The
trace result includes a compact `summary` with the configured and live JACK
profiles (including evidence sources), per-client callback tails, the shared
XRUN authority and delta, selected NAM compute profiles, audio-thread CPU/run
queue/migration deltas, CPU frequency/temperature bounds, and browser FPS/long
tasks. This keeps the next diagnosis in the JSONL even when a passing run has
no failure strings. If the native JACK log is unavailable, release mode accepts
the two Guitarix XRUN notification counters only when both are complete and
coherent, and counts the shared notification stream once.
Use `--developer-mode` only for host diagnostics; it is not release evidence.

If the local Node version is older than 20:

```bash
cd ui
npx -y node@20 ./node_modules/vite/bin/vite.js build
```

The preset editor warning triangle controls input-buffer bypass for both inputs.
Its saved value is `metadata.ui_state.input_buffers_disabled`; older presets
without this field preserve the current buffer state. New presets enable buffers.
`runtime.presetSettings.set` takes `presetSettings: {inputBuffersDisabled: bool}`;
`runtime.presetSettings.get` reads the actual firmware command shadow. The older
`runtime.inputBuffers.get/set` endpoints remain compatibility aliases.

These operations use typed ACP `PRESET_SETTINGS_SET/GET` (`0x1A/0x1B`, capability
`0x0400`, firmware 2.1+). The masked settings message currently controls D1 OUT4;
true bypasses both buffers, false enables them. Unsupported firmware reports an
update-required error. There is no raw-text fallback during a protected route
transition. Relay readback is a command shadow, not an electrical measurement.

`runtime.presetScene.activate` accepts the same optional `presetSettings` object.
Editor, session restore, Jam/setlist and prepared-song recall pass it through the
output-preparation phase before route commit. Settings failures abort activation.
Prepared-scene equivalence includes these settings, and live buffer changes
invalidate the applied-scene shortcut. The firmware preserves an existing route
guard and electronic mute, or performs its own protected relay change for a live
toggle. Buffer changes leave the downstream mute relay unchanged, preserving
startup isolation and the route firmware's pop-suppression policy. The UI
confirms disabling and offers immediate re-enabling.


### Device LED defaults and preset colour migration

Houston and Launchpad ship the same `led-calibration-defaults.json`: white
balance R46/G32/B32, with colour mixes red 255/0/0, orange 241/48/0,
green 0/196/1, blue 14/165/233 and magenta 95/0/84. An image-provided
`/usr/share/artemis/led-calibration-defaults.json` takes precedence over the
bundled file; saved device calibration overrides the defaults. Raw ACP commands
retain their raw RGB semantics. Groovebox currently does not issue LED commands.

On startup Houston migrates the retired preset identity colour `#826AED` to
magenta `#FF00FF` in preset documents and embedded preset slots. Original files
are retained beneath `state/migrations/preset-magenta-v1/backups`. Loading old
presets, song slots and UI caches also normalises this colour. Song, setlist and
pedal identity colours are not migrated.

With LED behaviour set to all and animations enabled, the active preset breathes
white over 1.6 seconds, with a minimum level of 64/255. The existing UART queue
sends only changed LEDs, pauses during preset switching, and gives temporary LED
displays and inverted footswitch mode precedence over the pulse.
