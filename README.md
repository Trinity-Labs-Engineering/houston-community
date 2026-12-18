The Houston version for each Artemis image is listed in the Artemis OS release notes.

[Contributing](CONTRIBUTING.md) · [Software licence and exceptions](COPYING/COMMUNITY.md)

# NOTE - This repository is now configured to run primarily on the Raspberry Pi Compute Module 5, with Raspberry Pi OS #

# Welcome to Houston!
The code in this repository is the UI stack (including cross app integration) for Trinity Labs Artemis Loop Switcher And Digital Effects Processer.

## Power button Home menu

While Houston is running, briefly press and release the physical power button
to open Home. Press it again, tap any footswitch, tap Close, or press Escape to
return to the current screen. A footswitch dismissal consumes the gesture so
it cannot also activate a preset or a hold action. Home offers My Pedalboard,
songs, setlists, presets, tuner, settings, Launchpad, restart, and shutdown.
The Control Centre layout stays dark and uses Houston's existing action colors.
The header includes a screen-brightness slider (10–100%) that reads the current
display setting whenever Home opens. The larger power controls offer Return to
Launchpad, Restart, and Shut down.
While Home is open, all five LEDs gently fade together without changing the
saved LED brightness. Closing Home restores the current screen's LED pattern;
with LED animations disabled, Home uses a steady white cue instead.
Power actions require confirmation; opening
or dismissing Home does not change the active sound or discard edits.

Holding the physical button for three seconds still shuts down Artemis,
independently of Houston. This requires the updated Artemis OS
`artemis_power_button` service as well as Houston: short releases are delivered
over the Linux abstract Unix socket `artemis-houston-home`, then pushed to the UI
as `system.home.event` over the existing WebSocket. Short presses do nothing
when Houston is not running. The listener is closed during backend shutdown.
 
# Licence

Houston’s licence notice grants GPL version 2 or later for original Houston code and identifies file-specific terms. You can give away or sell copies. When you distribute a covered program, recipients have the rights the GPL grants, including access to the corresponding source when you distribute a binary. These conditions apply to free downloads and software sold on a pedal. Separate components, including the plugin submodules, carry their own notices. [Houston licence notice](DOCS/COPYING) · [Dependency and design credits](COPYING/README.md)

Guitarix provides the digital effects stack we adapted for Artemis. Thank you to Hermann Meyer (brummer10), James Warden, Andreas Degert, Pete Shorthose, Julius O. Smith, Albert Graef, Yann Orlary and the other Guitarix contributors. Guitarix publishes ways to support its maintainers directly. [Upstream Guitarix project](https://github.com/brummer10/guitarix) · [Guitarix funding](https://github.com/brummer10/guitarix/blob/master/.github/FUNDING.yml)

If anyone wants to contact us here at Trinity Labs regarding this code, please email:

    nathan@trinity-labs.co.uk

I can't promise I'll be available 24/7, but I'm usually (excluding Friday, Saturday, Sunday) at our office / working from home during the day (10am to 4pm GMT = ). I am more than happy to answer any questions regarding Houston during this time.

# Houston Contributors
    TRINITY LABS
Nathan Mabey  - (Me) Primary Contributor
Harry Brenton - Technical Oversight, Early Planning, Testing and Development
Joel Sharp    - Design Oversight, UX Design, Testing and Development

# Becoming A Contributor
If you want to help Trinity Labs make Houston better before we launch the Artemis, we would welcome ideas and suggestions, and we would accept code contributions, especially from those with skills in the following areas:

    - React .tsx, deployed by Python / QML (breaking up / reducing the size of the larger files in the project folder, while maintaining functionality)
    - Allowing secure remote access from a browser to Houston, such that the browser UI is identical to Houston

# Use Of AI Policy
All code committed to this repository must:

1. Work on our target platform (Artemis)
2. Be thoroughly checked (in form and functionality) by a human being
3. Any code critical to the performance of the backend for the application MUST be written by a human being

That being said, the use of AI to produce frontend changes (or a new frontend entirely for your own use) is permitted, but if said changes are to be committed here then they must abide by rules 1, 2, and 3.

This is because we used Figma Make to produce the earliest version of our React UI, since none of our team had any experience with React when we began this project.

# Branches
- main (YOUR CURRENT BRANCH) - includes support for the Artemis Feature Set
- vonly - includes only support for the Virtual Stack TODO
- 
- port - Main, but in a portrait form factor TODO
- vport - vonly, but portrait TODO

# Requirements
Since Houston requires Guitarix, you must run this in some form of compatible Linux environment if you want to use the -r option (-u should not be OS locked, but -r will not work under MacOS, or Windows)

Houston's virtual-pedal artwork is supplied by the `artemis-ui-assets`
submodule at `ui/src/assets/artemis-ui-assets`. Clone Houston recursively, or
initialise it before building an existing checkout:

```sh
git submodule update --init --recursive
```

The UI uses flattened assembly previews for library and signal-chain surfaces,
then imports the selected pedal as inline SVG in focus mode so it can rotate the
documented knob rotor groups, translate fader thumbs, and scope SVG IDs safely.
Pitch Shift uses the Pitch Shifter assembly. Imported NAM amp and IR cab
collections appear as named models. Collections explicitly attributed to
TONE3000 use its amp/cab assemblies; USB and other imports use the generic NAM
amp and IR cab assemblies. Selecting a model opens
Focus Mode; previous/next variant controls select its individual files in
natural name order. Unavailable files are skipped. The selected cab collection
and file are saved in `amp_stage_config.ir.collection`/`cabFile`, so reopening
or restoring a preset keeps its identity and variant. Variant changes preserve
cab controls, bypass state and the adjacent amp stage.

Pitch Shift, Dual Pitch, Harmoniser, Dual Harmoniser and Virtual Capo have a
Guitar/Bass toggle in the Focus Mode footer. Bass permits a longer adaptive
window for low notes, with extra delay. The
selection is saved per pedal. Older presets without a selection load in Guitar
mode and gain the toggle automatically. This requires the matching Guitarix
build with the `bass_mode` parameters.

The existing pitch effects start with a 30 ms window and can extend to 40 ms
after repeated poor matches on a sustained chord. A new attack clears that
request; uncertain tracking never selects the 100 ms bass maximum by itself.
The shared chord matching improvements apply to all four effects.

Existing presets can still load Virtual Capo. For new pedals, choose Pitch Shift
in **Pitch**. Virtual Capo’s single Transpose knob shifts every string
together by −12 to +12 semitones, with fully wet output and no key tracking.
It uses a 60 ms base window to favour stable chord sustain, with a nominal
mean delay of 31 ms versus 16 ms at the other effects' base setting. Wet delay
varies during shifting; Bass can extend it further. Its transpose setting,
instrument choice and expression assignments are saved in the preset.

Model artwork follows `assetSource` and does not change `importOrigin`.
Standalone NAM pedals retain their provenance-based skins and store
`nam_source` and `nam_import_origin` in pedal metadata.

Connect a TONE3000 account in **Settings → TONE3000**. Scan the QR code on
a phone or enter the displayed code at the activation address. Houston uses the Trinity
application automatically. After upgrading from the former Trinity application,
connect once more. Local models and captures stay on the device. A stored
custom client ID keeps its session and takes priority over a valid
`TONE3000_PUBLISHABLE_KEY` environment setting. Houston
keeps session tokens under `$XDG_CONFIG_HOME/houston` (default `~/.config/houston`).

In the virtual loop editor, open **TONE3000** from the amp or cab library,
or choose the TONE3000 pedal in the Neural category. Pick a tone and model,
then use **Audition** to hear it in the current loop. **Stop** restores the
previous chain and **Add to chain** keeps the selection. Houston downloads
the selected model into its local NAM or IR library for Guitarix playback.
Use **Home → NAM Library** to select downloads and group them into collections.

Houston's `./main.sh init` builds the native JACK capture helper during installation.
Open **Home → Capture** to record pedals assigned to L1–L5 in My Pedalboard.
Place them in signal order between the VL1 sweep send and VL2 return on mono
Bus A. Open **Preview & levels**, choose guitar input 1 or 2, and tap
**Audition chain** to hear the pedals through both MIX outputs. The send and
return trims carry over to the sweep. Aim for return peaks near −8 dBFS as
described in the [TONE3000 sweep guide](https://www.tone3000.com/guides/capture-your-gear-with-nam-sweep-method).
Close preview, choose a model name and a TONE3000 pedal pack, then tap **Play sweep**.
The progress dialog shows recorded time and return level. **Cancel sweep**
discards the unfinished take and restores the previous audio route.
Houston holds the audio route during the 3:10 recording and restores it before
uploading the take. You can leave Capture while the model trains.

For NAM and Modulation Capture, Houston temporarily uses a 256-frame JACK
buffer for level calibration and recording. It restores the previous buffer
before fitting or uploading, including on cancellation or failure. Preview,
comparison and the saved performance buffer setting are unchanged.

The bell on **Capture** counts newly completed models. Open **My captures**
to download a NAM to the pedal library. In the virtual loop editor, open a pedal slot and choose
**My captures → Add to chain** to load the trained pedal into that slot. Training requires a partner-enabled application key and a
signed-in account. [TONE3000 Capture API](https://www.tone3000.com/api/capture/docs)

### Offline Modulation Capture

Select **Home → Capture → Modulation Capture** for a repeating mono effect.
Use **Fast** for a short check, **Detail** for general use or two rotary speeds,
and **Extended** for longer tails. Keep the effect enabled, its controls fixed
and tempo changes off until the recording ends. Houston releases the audio
route before it fits and checks the bank.

- **Standard** runs the short probe and saves a playable LTVIR capture.
- **Enhanced** adds 157 seconds of measurements. The Pi estimates a shared
  response correction or tracks a moving reflection and its feedback. It
  checks the new bank on separate bass, guitar and noise passages. If the
  comparison fails it keeps the original fit. An unrepeatable measurement
  can still fail. Detail can retry a two-speed rotary within the live tap limit.
- **Refined** records the same extra audio and saves a playable Standard
  bank with its measurement WAVs, session and hashes in `refinement/`.
  Copy the complete bank for desktop training before deleting it. Houston
  does not upload the audio or train a neural network.

The runtime under `~/ltvir` needs its Python environment, `bin/vir-render`
and `data/audition/dry-guitar.wav`. The two longer modes also require the
private `paired.json` and `paired.wav` alongside that guitar. The worker
checks both files before taking the audio route. Keep the pack off Git.
Open **My Captures** for the A/B comparison and selected result. The bank's
`scores.json` records the decisions. Music errors are ESR in dB and the
`*_residual_dbfs` entries are RMS at calibrated playback gain.

Launchpad can publish NAMs and IRs into the existing
`Imports/NAM` and `Imports/IR` staging folders, with an adjacent
`<filename>.provenance.json` containing `{"version":1,"source":"t3k","origin":"webkiosk"}`.
Source is `t3k` or `other`; origin is `webkiosk` or `usb`. Optional
`collectionId`, `collectionName`, and `sourceArchive` retain download grouping.
Publish the sidecar before its asset, or publish a completed hidden workspace
by renaming the directory. Houston ignores hidden workspaces, retains the
existing NAM classification/destination prompt and IR import flow, and stores
source/origin on the corresponding collections in each library's v1
`manifest.json`. Sidecars are removed after manifest persistence. Missing or
invalid metadata imports normally with generic source attribution. Catalog entries expose
this as `assetSource`/`importOrigin`; their existing `source: "file"` storage field
is unchanged. Staging and installed library file/manifest transactions share a POSIX
`flock` on `.manifest.lock` with Launchpad's file manager so catalog refreshes
cannot discard provenance during a rename or move.
`HOUSTON_AMP_IMPORTS_DIR`, `LAUNCHPAD_USER_IMPORTS_DIR`, and the
existing user-files root settings continue to select the staging location.

Loose NAM/IR files receive named Houston collections during catalog loading,
regardless of whether they arrive through USB, direct library copies, or an
unlabelled download. The importer matches case-insensitive filename words,
normalises separators, dotted acronyms and duplicate suffixes, and keeps amp
and pedal roles separate. A shared model name can match across import sessions;
a short shared name needs arrival times within two minutes. Maker names or
arrival time alone never join unrelated files. Source creation/change times
are captured before copying from Imports; direct library files use their
creation/change time when first discovered.

Assignments and inference metadata are saved in each library's v1
`manifest.json`. Existing named archive/plugin collections retain precedence
and provenance. Old `Existing NAMs`/`Existing IRs` and generic individual-download
buckets are migrated; unmatched files get their own named collections. Refreshes,
renames and later matching additions preserve collection IDs. Grouping only
changes the manifest, so existing preset file paths remain valid.

Update the artwork independently with:

```sh
git submodule update --remote ui/src/assets/artemis-ui-assets
```

See [the artwork setup guide](DOCS/ARTWORK.md) for fresh-clone, existing-checkout, verification, and
revision-update instructions when Houston is nested inside the Artemis repo.

As of the 12th of March, 2026, this Repository is configured to run on a Raspberry Pi 5 using an Audio Interface with dependancies installed, but I develop on Arch by using -u, since the parts that use guitarix are pretty much done.

# Mac Run Commands
TODO - Ensure mac compatibility

# Windows Run Commands
./main.cmd -i - installs dependancies
./main.cmd -b - builds the ui
./main.cmd -u - builds, then runs the app (ui only)

NOTE: This was tested through running it in the terminal inside vscodium. Running in a pure powershell instance seems to lead to instability

# Linux Run Commands
./main.sh -i - installs dependancies
./main.sh -b - builds the ui
./main.sh -r - runs the app (full stack)
./main.sh -u - builds, then runs the app (ui only)
./start_houston - quick launcher for Houston
./start_guitarix - quick launcher for Guitarix
./bin/install_desktop_launchers.sh - installs Houston and Guitarix icons onto the current user's desktop/app menu

Houston opens its loading UI while the audio loader initializes UART, the codec,
JACK, Guitarix, saved stacks, and routing. Controls mount only after the audio
loader and backend initialization report readiness. The acknowledged firmware
boot mute remains held until a preset is activated; the UI identifies that mute
explicitly. UI-only and prototype development sessions bypass the launcher gate.
`HOUSTON_SKIP_AUDIO_STACK=1` also permits development with an explicit
“readiness unverified” notice.

Startup profiling is always enabled. `$HOUSTON_DATA_DIR/logs/houston/startup.log`
contains launcher timestamps and audio stage JSON records; `backend.log` beside
it contains backend import, context, migration, route recovery, resident audio,
and service startup records. JSON spans contain UTC timestamps, PID,
process-relative monotonic `elapsedMs`, and `durationMs`. A `started` span
without a matching `finished`/`failed` record identifies an interrupted wait.
Browser console `[startup]` records cover UI entry, backend/engine readiness,
WebSocket connection, and App mounting. These are instrumentation points;
measure cold and warm starts on the device before drawing latency conclusions.
Override the launch log with `HOUSTON_STARTUP_LOG`.

Guitarix instances wait concurrently (10 seconds each by default), as do the two
meters (6 seconds each). The launcher caps the whole audio initialization at
`HOUSTON_AUDIO_TIMEOUT_SECONDS` (60 seconds, plus a 2-second forced-stop grace).
Backend startup retains `HOUSTON_BACKEND_TIMEOUT_SECONDS` (12 seconds).
Individual launcher TCP probes are bounded to 1 second. Browser startup-status
requests time out after 2 seconds and retry; WebSocket connection attempts time
out after 3 seconds. RPC operations retain their 30-second budget for longer
preset and hardware work.

Meters start after the backend and attach only passive JACK taps, so unavailable
meters cannot delay engine readiness or rebuild the active audio graph. MIDI
librarian and preset/model editor code load on demand. NAM import scanning starts
five seconds after App mount. There is no automatic startup update checker in
this checkout; network checks should remain outside the audio readiness path.

MIDI receive mappings are generated per user at `data/midi/map.md`. Program
Change rows use `n: Label`; Control Change rows use `n,m: Label`. See
`backend/DOCUMENTATION.md` for the generated control ranges, `midi.map.get`
RPC, and refresh behavior.

Production images run JACK through `artemis-jack.service` using the shared
`/etc/artemis/audio.env` profile: 48 kHz, 32 frames, two periods, and FIFO 80
by default. Controlled image builds may select the supported boot-time
fallbacks 64/2, 128/2, 128/3, or 256/2; live resizing remains prohibited.
VL1 and VL2 run as separate `artemis-guitarix@vl1.service` and
`artemis-guitarix@vl2.service` units whose main/control threads start under
`SCHED_OTHER`; libjack may promote only their audio callbacks below JACK.
Each instance receives private, writable config/cache/state directories under
`/run/artemis-guitarix-vl1` or `/run/artemis-guitarix-vl2`; no Guitarix
scratchpad or startup state is shared through the kiosk profile or persistent
home. If systemd restarts either engine, Houston debounces its PID/start-time
identity, then restores the dual JACK graph and both authoritative stacks from
a bounded background recovery worker. The kiosk requires JACK but only wants
the recoverable Guitarix units, so an engine restart does not tear down the UI.
Houston validates these services but never starts or resizes JACK, and never
wraps the whole Guitarix process in FIFO scheduling. Developer
autostart remains available only with `HOUSTON_ALLOW_JACK_AUTOSTART=1`; the
fallback records the exact jackd PID and Linux start time so shutdown never
targets an unrelated JACK process.
The kiosk itself starts under `SCHED_OTHER`; its RT ceiling remains 79 so
libjack can promote the tuner and recorder8 callback threads without ever
outranking JACK.

Houston launches the recorder8 standalone on demand and taps its stereo JACK
inputs either before or after the Guitarix chains. Guitarix remains connected
directly to playback while recorder8 contributes loop-only output as a parallel
mixer source. Exiting the recorder detaches its capture taps but retains active
loop outputs, so preset graph changes and live playing cannot interrupt the
loop or add recorder8 to the live signal's serial callback path. Houston sessions are
exported beneath `/data/artemis/user-files/Recordings` by default; override
that location with `HOUSTON_RECORDINGS_DIR` for development. The standalone
binary can be selected with `HOUSTON_RECORDER8_BINARY` and must include the
Houston OSC/state additions described in recorder8's `docs/MIDI.md`.
The repository-level `./plugin.sh recorder` cross-builds that standalone and
stages the validated ARM64 executable at
`plugins/recorder8/bin/recorder8`, which is Houston's default packaged binary.
Before JACK opens the CS4282P duplex device, startup enables ADC1/2 and the
input high-pass filter to remove DC offsets before metering and effects, and sets
IN1/IN2 and OUT1/OUT2 to a `100%` (`0dB`) baseline. At runtime, the mixer's
VL-1/VL-2 Input faders control the IN1/IN2 ALSA capture controls respectively,
while the VL Master faders continue to control Guitarix.
`bin/launch/jack_graph.py` then maintains two independent Guitarix chains:
Rev-E capture/playback channel 1 is VL1 and channel 2 is VL2. Configured and live
ALSA playback/capture devices, period,
and sample-rate overrides apply only to explicitly developer-managed sessions.

In the preset editor, drag a circled **+** from the left (pre) or right (post)
edge of VL1 or VL2 onto the other virtual block. The cable snaps to its input.
Open the receiving block and adjust **Input blend** to mix its normal input
with the sum of the connected taps. The default is 50%. Tap a connected **−**
to remove that cable. Bypassing either block suspends its split cables, and
re-enabling both restores them at the saved blend.

Jam sound slots show their activation mode icon beside Copy: down for Press,
up for Release, and both arrows for Momentary. Tapping it opens footswitch options
in the main song viewport: **Activate on Press** (the immediate default),
**Activate on Release** (holding runs the displayed hold action without
switching), and **Momentary** (switch on press, restore the previous selection
on release). The menu shows the configured hold action and duration. Tap its
flame-colored X or the same mode icon to return to the song view.
Touch selection still switches immediately. Modes belong to song slots,
survive song/setlist recall, and do not
change the referenced preset. Copying a preset into another slot keeps that
slot's mode; moving a slot or copying a song layout carries its mode with it.

All slot modes reuse the confirmed firmware route when its full I/O, loop,
mute and phase configuration is unchanged. Guitarix handles the scene ramp
without a firmware route prepare/commit, so these switches do not cycle the
audio relays. Changed bus gain/mute targets are applied separately; identical
targets are skipped using acknowledged state on the current UART connection.
Route changes, uncertain state, pending guards and UART reconnections retain
the guarded firmware transition. Scene timing logs report `routeUnchanged`
and `guitarix-ramp-route-unchanged` for the route reuse path.

Preset editor saves and exports include all three canonical route fields.
Older embedded presets resolve missing fields from their saved bus layout and
I/O settings, using the same resolver as dependency-based saves. Startup repairs
incomplete stored routes with original documents backed up under
`data/state/migrations/preset-routes-v1/backups`.

Prepared NAM selectors work in both muted and unmuted scene transactions.
Matching-route switches keep the one-batch selector path while Guitarix retains
its software ramps; cache invalidation on reconnect or asset changes still
forces selector discovery before reuse.

## Live XRUN test

On the device, with the normal two Guitarix instances running:

```sh
cd src/houston
python3 bin/xrun_test.py
```

The test queries read-only `jack_performance_status` diagnostics on VL1
(localhost:7000) and VL2 (localhost:7001), using Houston's
`HOUSTON_GUITARIX_PORT_A` / `HOUSTON_GUITARIX_PORT_B` environment overrides
(and `HOUSTON_GUITARIX_RPC_PORT` as the primary fallback). It does not start,
restart, or reconfigure Guitarix. Every second it prints each instance's new
XRUNs, run total, and device counter. Existing XRUNs at the first successful
sample are excluded from the run total. A decreasing XRUN or callback counter
is treated as a reset; subsequent counts are added to the run total.

Stop with Ctrl+C or SIGTERM to print and append a duration and per-instance
summary. Timestamped JSONL logs default to `data/logs/xrun-test-*.jsonl`;
use `--output /path/to/run.jsonl` to choose a new file, and `--interval 2`
to poll less often. Samples are flushed to disk as they arrive. SIGKILL or
power loss cannot produce a final summary; the recorded elapsed times and
counts remain in the log. Unavailable samples are explicitly recorded, so
zero observed XRUNs during an outage does not imply a clean run. Counts from
before the first sample or an unobserved restart cannot be recovered. The
per-instance counts may describe the same JACK server XRUN; do not add them
together as independent audio failures.


## Virtual Loop Input

The fixed Input Gate uses the simple Guitarix gate ahead of the five movable effect slots. In the Virtual Loop editor, drag its threshold pot vertically and double-tap the footswitch beneath it to toggle bypass. In Virtual-Only, tap the DSP gauge to open Virtual Load. Each loop has a threshold knob and a single-tap bypass button there. Each preset saves the two loops independently. The calibration EQ is device-wide and ships flat. [Virtual Loop Calibration](DOCS/VIRTUAL_LOOP_CALIBRATION.md)

## Artemis EQ

The virtual-loop drawer offers Artemis EQ in place of the two 11-band EQs.
A new instance has no active bands and is transparent. Add a band with the button
or double-click the graph, drag it horizontally for frequency and vertically for
gain. Select a point for numeric entry and use **Band Shape** to choose a filter.
Low Cut and High Cut roll off at 12 dB/octave. **4x Low Cut** and **4x High Cut**
roll off at 48 dB/octave. Both slopes have a Butterworth response at Q ≈ 0.707.
**Notch** nulls the selected frequency. Increase Q to narrow the rejected band.
The logarithmic Q slider controls the selected point. Double-click it to reset Q
to 1. Cuts and notches move horizontally and retain the saved gain for a later
bell or shelf. Double-click a bell or shelf to reset its gain. Flatten resets
bell and shelf gains and disables cuts and notches.
Delete/Backspace removes a focused point, arrow
keys adjust it, and Shift makes finer adjustments. Up to 16 bands fit in the
fixed DSP slots. The whole EQ can be bypassed, soloed, saved, and recalled.

Both UI and backend hydration migrate the two old 11-band models to Artemis EQ.
The conversion preserves frequency/gain intent, instance identity and bypass
state; it clamps old gains/Q values to the new limits. It is not an exact sonic
conversion from the old filterbank. Original definitions, parameters and
expression assignments remain in `metadata.artemis_eq_migration` for recovery.
Gain expression assignments are mapped; other legacy assignments are retained
in that backup. Small/custom EQs and amp-owned EQ parameters are unchanged.
The retired graphic EQ remains in the runtime reset list so a long-running
Guitarix process cannot leave it audible behind the new pedal.
Existing Artemis presets retain their sound and gain the expanded shape limits
on hydration, so cuts also work in saved configurations.

The spectrum uses the selected Guitarix loop's final output, including effects
after the EQ. `plugins.spectrum.guitarix` returns the resident endpoint without
starting a JUCE analyser, touching the preset socket, or changing JACK routing.
Deploy the updated Guitarix and Houston builds together. Waveforms contains the
shared curve and spectrum components; its standalone analyser is still available
for the mixer and standalone kiosk.

Validation:

```sh
python3 -m unittest tests.test_artemis_eq tests.test_spectrum_bridge tests.test_amp_models
cd ui && npm test -- --run tests/unit/EqSpectrumEditor.test.tsx tests/unit/ArtemisEqMath.test.ts tests/unit/SpectrumPage.test.tsx
# From guitarix/trunk:
python3 -m unittest discover -s tests -p 'test_*eq*.py'
```

## Compressor choices

Compression includes the existing **Compressor**, plus **Studio Compressor**
(clean feed-forward dynamics), **FET 76** (fast feedback compression with
adjustable colour), and **Opto Leveler** (smooth, programme-dependent recovery
and colour). FET 76 and Opto Leveler are behavioural character models, not
calibrated component replicas of an 1176 or LA-2A. Colour and Mix run from 0–100%;
FET ratios display 4:1, 8:1, 12:1 and 20:1. Attack is in microseconds on FET 76
and milliseconds on Studio. Opto Recovery scales its two release branches.

Each model has a dedicated panel with all controls visible, saved native
parameters and the usual expression/modifier assignments. The new models do not
use the legacy Compressor's transfer-curve meter. Deploy Guitarix and Houston
together. Prepared compressor switches reuse the resident engine, track input
while bypassed and add no new scene waits or JACK routing operations.

In the Artemis checkout, see the [research, DSP design and validation notes](../guitarix/trunk/src/faust/FAUST_COMPRESSORS.md).
The tests for these compressors pass; target-device listening,
XRUN and before/after switch-latency measurements remain release checks.


## Modulation

Harmonic Tremolo adds opposing bass/treble modulation with a crossover control.
Tremolo now has a useful optical depth response; chorus has a wider sweep and
more wet-voice level. Both flangers have slower, logarithmically spaced rates,
cubic delay interpolation and smoothed controls. Phase 90 retains its JFET
circuit model and now puts 1 Hz at the knob midpoint. The other modulation
controls gain intentional native defaults and smoothing where needed.

MIDI sync includes slow cycles up to 16 beats. Saved native parameter values,
expression bounds and the existing resident switching protocol are retained.
Deploy Houston and Guitarix together. See the
[research, model details and measured validation](../guitarix/trunk/src/faust/FAUST_MODULATION.md),
including the remaining hardware listening/XRUN/switch-timing checks.

## Delay time and slapback

Delay, Digital Delay, Duck Delay, Echo and Reverse Delay now expose a **Time
(ms)** knob spanning **10–2,500 ms**, with a 500 ms default. Logarithmic travel
makes short slapback settings easier to select; increasing the knob increases
the delay time. Open Expression for manual BPM, tap tempo and clock subdivisions.
For example, 750 BPM gives 80 ms; a 120 BPM clock at the 16th-note subdivision
gives 125 ms.

The native range increases from 24–360 to 24–6,000 BPM. Presets, expression
bounds and runtime messages retain their existing BPM units and parameter IDs.
Old millisecond presets are converted once on load. Existing modulation limits
are unchanged. Deploy Houston and Guitarix together; the older engine caps
these delay parameters at 360 BPM.

Audio timing, preset/clock behaviour, scene transactions and touchscreen controls
are covered by automated tests. See the [implementation and validation notes](../guitarix/trunk/src/faust/FAUST_DELAYS.md).
Hardware listening, XRUN and switch-latency checks remain to be performed.

## Dual Modulation Capture

In a virtual loop with a compatible Guitarix engine, open **My Captures → Dual Capture**, choose A and use the B selector on the pedal to add the second recording. This takes one slot. Choose the order on Routing or tap Parallel to blend with Bias. Mix at 100% preserves the balance in each recording. The Link page offers independent rates, a B-to-A ratio, reciprocal modulation and tap tempo for compatible periodic captures. Multiple rotors, echoes and reconstructed cycles retain independent playback.

Local development requires the matching Dual LTVIR assembly and focus layers in artemis-ui-assets (community commit d9996b2) and a rack exposing both ltvir_dual.prepare and ltvir_dual.commit. The release pins are unchanged pending device review. Run the dual-modulation and modulation-capture browser specs together at 1560 × 720 and the Python test_dual_modulation suite with the existing prepared-scene tests.
