# Curated Guitarix amp models

The built-in amp drawer offers 16 heads. A seventeenth assembly, AC15, is
available for saved presets. Selecting or bypassing a head preserves the
separate NAM and cabinet stages.

`models/objects/base/lib/pytarix/models/amp_models.json` is the shared backend/UI
catalog. It defines the stable model IDs, visible controls, named selectors,
fixed parameters, and piecewise linear macro curves. The original recipes follow
the **reva** PDF in the asset repository. Each recipe records which parts of the
reference amplifier it approximates.

| Model ID | Tone stack | Preamp / power | Faceplate controls |
| --- | --- | --- | --- |
| ampeg-reverbrocket | rev_rocket | 12AX7 / SuperSonic | Gain, Bass, Treble |
| ampeg-vl501 | Ampeg | 12AX7 / PlexiEL34 | Gain, Bass, Mid, Treble, Presence, Master |
| epiphone-valve-junior | bypassed | 12AX7 / Epiphone | Volume |
| fender-princeton-aa1164 | Princeton | integrated 12AX7 + push-pull 6V6 | Volume, Bass, Treble |
| fender-twin-reverb | Twin Reverb | 12AX7 / SuperSonic | Volume, Bass, Mid, Treble |
| fender-bassman-5f6a | Bassman | 12AX7 / SuperSonic | Volume, Bass, Mid, Treble, Presence |
| marshall-jtm45 | JTM-45 | 12AX7 / PlexiEL34 | Volume, Bass, Mid, Treble, Presence |
| marshall-jcm800 | JCM-800 | JCM800Pre / PlexiEL34 | Gain, Bass, Mid, Treble, Presence, Master |
| marshall-jcm900 | JCM-800 | JCM800Pre / PlexiEL34 | Gain, Bass, Mid, Treble, Presence, Master |
| marshall-superlead | JCM-800 | 12AX7 / PlexiEL34 | Volume, Bass, Mid, Treble, Presence |
| orange-dark-terror | bypassed; Shape EQ | 12AX7 / OrangeDarkTerror | Gain, Shape, Master |
| sovtek-mig100 | MIG 100 H | JCM800Pre / SuperSonic | Gain, Bass, Mid, Treble, Presence, Master |
| vox-ac15 | AC-15 | 12AX7 / OrangeDarkTerror | Gain, Bass, Treble, Master |
| vox-ac30 | AC-30 | 12AX7 / OrangeDarkTerror | Gain, Bass, Treble, Master |
| peavey-5150-ii-lead | Integrated | Meridian Lead · Tamgamp 5150 II lead / SuperSonic 6L6 | Gain, Bass, Mid, Treble |
| mesa-dual-rectifier-red | Integrated | Rectified Red · Tamgamp Dual Rectifier red / SuperSonic 6L6 | Gain, Bass, Mid, Treble |
| mesa-dc3-lead | Integrated | Caliber Lead · Tamgamp DC-3 lead / OrangeDarkTerror EL84 | Gain, Bass, Mid, Treble |

All models also expose an independent Level slider. The catalog records each
voice's approximation limits, including the MIG100 artwork/MIG100H target and
the related JCM800 preamp substitutes for JCM900 and Sovtek.

## Routing and controls

The local standalone Guitarix source was checked at commit
`2394e4bf77b0f7aba3e6a8af18fba6428ab2cfa2`. Runtime parameter inventories resolve
selector names rather than assuming enum numbers. Missing required modules,
selectors, or parameters fail before applying a model.

Generic recipes use the main tube followed by the selected tone stack and
power-stage module. Dedicated JCM800Pre recipes disable the generic tube and
use one external tone stack. Princeton uses the single integrated push-pull
model followed by its tone stack, with no second power stage. Explicit `.pp`
and position settings put rack stages after the fixed main tube and keep
ordinary effects before the amp.

The three metal heads use the original Tamgamp preamp and tone-stack
circuits. Their native Guitarix modules are `meridian`, `rectified` and
`caliber`. Gain spans the upstream 1–100% range and reaches the auditioned
60% setting at noon. Each tone knob spans its circuit's full travel. Guitarix
adds a push-pull power stage with neutral input drive. The packaged circuit
sources, attribution and license texts are under
`/usr/share/doc/artemis-guitarix/metal-heads/`.

Gain changes preamp drive. Master changes `poweramp.Pregain`. Linked Volume
changes both preamp and power input where separate stages exist; Princeton
Volume changes the integrated input. Hidden Mid stays fixed. Presence uses a
smoothed high-shelf EQ after the power stage; Orange Shape uses a continuous
multiband EQ before the power stage. Both are tonal approximations, not models
of the original control circuits. Bass Boost, built-in reverb, extra distortion,
and Amp Impulse remain off in recipe baselines.

Level ranges from −24 to +6 dB, defaulting to 0 dB. Separate-power recipes use
`poweramp.Gain`. Princeton adds its clean gain to Houston's existing shared
`gain` module after the integrated amp/EQ and before NAM/IR. The existing lane
trim and visible Gain-pedal contributions are retained. Master and Volume
use the drive compensation described below. Level remains an independent trim.

## Drive and output staging (recipe v4, 10 November 2026)

Gain, linked Volume, and Master now map their entire travel onto the previous
noon-to-maximum range: `oldPosition = 0.5 + 0.5 * newPosition`. New noon therefore
uses the old 7.5/10 setting; maximum drive and the circuits themselves are
unchanged. Tone/Presence curves, control defaults, model IDs, and the visible
Level range (−24 to +6 dB, noon = 0 dB) are unchanged.

Each model has measured `outputCompensation` data. The original single-knob
drive curves interpolate five points. The metal heads add measurement points
near minimum gain, where their levels change most rapidly. Models with separate
Gain and Master interpolate a 5×5 table. This
static trim is applied after the amp/EQ through the already present `gain.gain`
module, before NAM/IR. It adds to the lane calibration, visible Gain pedal, and
Princeton's existing Level contribution. Other models retain their existing
`poweramp.Gain` Level curves. No extra audio module, limiter, compressor, or
signal-level detector is introduced.

The calibration target is unity RMS at noon and a gradual −3 to +3 dB change
across the full drive range (for separate Gain/Master, based on their mean
normalized position). This is a fixture-specific target, not a guarantee of
constant perceived loudness for every guitar, tone setting, or playing level.
The v3 curves measured up to +30.44 dB relative to bypass when cranked. Physical
rig listening and switching qualification remain release checks; the v4
measurements use an isolated instance of the installed Guitarix engine.

Calibration evidence is in `tests/fixtures/amp_gain_v4_baseline.json` and
`tests/fixtures/metal_amp_gain_baseline.json`. The
48 kHz fixture uses nine integer-frequency tones, weights proportional to
`1/sqrt(frequency)`, phase seed 20261110, and 0.08485 FS input RMS. Measurements
capture a complete second after settling, with no cab or NAM. Bypass includes
the same +6.75 dB lane trim, so it cancels from the comparison. Catalog trim is
`6 * (mean(controlPositions) - 0.5) - measuredRelativeDb`, rounded to 0.01 dB.

The metal-head fixture contains 22 gain settings per head from the packaged
Cortex-A76 binary. A second sweep of the nodes and their midpoints measured
all three heads within 0.01 dB of bypass at noon. The largest midpoint
deviation from the target was 1.87 dB on Caliber Lead at 4.45% knob travel,
where the upstream gain normalization changes steps.

To reproduce, install `numpy` and `JACK-Client` in a test virtual environment,
then run a separate JACK server and Guitarix process in two terminals:

```sh
jackd --no-realtime --name houston_amp_cal -d dummy -r 48000 -p 1024
mkdir -p /tmp/houston-amp-calibration/config
XDG_CONFIG_HOME=/tmp/houston-amp-calibration/config guitarix -N -J -K -s houston_amp_cal -n amp_calibration -p 7099
```

From the Houston root, using that environment's Python:

```sh
python tests/manual/calibrate_amp_gain.py --server houston_amp_cal --port 7099 --engine-name amp_calibration --baseline --output /tmp/amp-v3.json
python tests/manual/calibrate_amp_gain.py --server houston_amp_cal --port 7099 --engine-name amp_calibration --verify --output /tmp/amp-v4.json
python tests/manual/calibrate_amp_gain.py --server houston_amp_cal --port 7099 --engine-name amp_calibration --uncompensated --model peavey-5150-ii-lead --model mesa-dual-rectifier-red --model mesa-dc3-lead --output /tmp/metal-baseline.json
```

Stop only those test processes when finished. The script rejects the production
lane RPC ports and the default JACK server. `--quick` measures endpoints, noon,
and (with `--verify`) points between calibration nodes. `--rms` changes the input
level for sensitivity checks. Captures with XRUNs or invalid samples fail.

Live previews include the other audible macro values when calculating trim.
Cancellation restores both drive and output; commits retain the independent
Level setting. Scene loads discard preview state and publish compensation in
their existing output-gain write, preserving model-selection RPC counts and
topology writes. Bypassing/removing the head removes its compensation.

Versions 1–3 validate against their archived recipes and migrate to v4 when
loaded. Saved normalized knob positions are retained and intentionally adopt
the new staging, including saved Level offsets. Existing presets with large
manual attenuation may therefore benefit from resetting Level to 0 dB. Files
are not bulk-rewritten; unsupported versions and altered recipes still fail.

V4 verification (`tests/fixtures/amp_gain_v4_verification.json`) covers all 14
catalog models, including the retired AC15: every noon reading is within 0.01 dB
of bypass, and full-drive output is +3 dB within 0.05 dB. The 168 sweep samples
include points between calibration nodes; maximum deviation from the intended
curve is 0.91 dB. A capture interrupted during concurrent UI build/tests was
discarded; remaining models were captured without that load. The production
Guitarix/JACK processes were not restarted or reconfigured.

A half-amplitude sensitivity check illustrates the nonlinear limitation:
Classic Drive measures +4.65 dB at noon and +8.99 dB fully driven relative to
that quieter bypass; Small Box measures +0.28/+8.38 dB and American 60's Clean
+0.05/+3.22 dB. Compensation substantially reduces the old volume jumps, but
does not remove input-level dependence or replace listening on the target rig.

120 focused backend tests and 102 UI tests pass, as does the production UI
build. The broader control-plane suite passes 84/86 tests; the catalog prefix
count and missing `eq-baxandall` failures reproduce with the unchanged backend
and v3 catalog. Coverage includes v1–v3 migration, preview/cancel/commit,
interleaved Gain/Master previews, Level and visible Gain-pedal contributions,
bypass/removal, transport failure recovery, and unchanged model-selection scene
RPC counts and topology writes.

Guitarix exposes one instance of each rack module per lane. Houston rejects a
model selection, effect enable, or preset containing an enabled standalone
effect that conflicts with the model's internal modules. Edits to a bypassed
conflicting effect remain saved without changing the amp's live DSP.

## Persistence and interaction

The existing `runtime.virtualAmp.stage.set` request selects `head.modelId`.
`head.controls` stores normalized values; `head.modelVersion` and `head.recipe`
record the versioned recipe. Unsupported versions or conflicting saved recipes
fail rather than silently choosing another voice. Old tube-only presets remain
readable and are not changed just by opening the page.

Controls use the existing parameter and preview APIs with transport names
`amp_model.<modelId>.<controlId>`. Canonical parameter keys replace punctuation
with underscores. A single macro can write multiple DSP targets. Model-scoped
expression assignments cannot accidentally target a different model after a
switch. Pointer and expression previews are bounded, and release commits the
value to the preset. Macro edits do not trigger a full stack rebuild.

Model changes use Guitarix's existing acknowledged scene transaction. The page
disables model controls until acknowledgement, restores the previous state on
failure, and displays the returned error. Preset reload, bypass, module ownership
changes, and partial transport failures are covered by backend regression tests.

## Original model-library validation

Automated coverage checks catalog/artwork agreement, all named signal paths,
linked controls, persistence, missing-mode rejection, effect conflicts, bypass,
expression control, and the preserved page flow. Browser tests exercise every
panel at 800×480 and check pointer gestures.

A live Guitarix executable and audio hardware were not available for the
original implementation. Listening calibration, click/dropout measurements, CPU load, and
maximum-rig audio tests from the plan remain release validation work. The
catalog explicitly records this calibration status.

The implementation validation run passed 82 focused UI tests, 140 backend tests
(15 amp models, 12 expression contracts, 29 prepared-scene RPC tests, 84 control-plane tests), three
browser tests, and the production UI build. The broader test suites are not
clean: UI failures include stale navigation assertions and missing dialog
mocks; remaining backend failures include an audio-session catalog-count
expectation and a standalone NAM selector-index expectation. Those backend failures and the unrelated
legacy pedal-detail UI failure were reproduced against unchanged code. They are
not hidden by the focused amp checks.

## Cabinet gain and voicing investigation (10 November 2026)

The stock cabinet path has two independent level problems. The selectable IRs
span **21.12 dB** on the same input, from Princeton at −13.15 dB to 1×15 at
+7.97 dB relative to bypass. Including retired models, A2 reaches +11.53 dB.
The native `cab.Level` control applies `L * 10^(-0.1 * L)`, with L limited to
0.5–5. Relative to its default L=1, that gives only about −5 to +6 dB of trim;
it peaks at L≈4.34 and then falls. It cannot compensate the measured spread.

Measurements use the installed Guitarix 0.47.1 on a separate dummy JACK server
at 48 kHz, with head/NAM/effects off, neutral cabinet Bass/Treble, and the same
lane gain in the bypass reference. The stimulus is one second of periodic pink
noise from 60 Hz to 12 kHz, 0.05 FS RMS, phase seed 20261110. One complete second
is captured after settling; XRUNs and invalid captures are rejected. The raw
levels, band energies, Level sweeps, and executable hash are recorded in
[`cab_gain_v2_baseline.json`](../tests/fixtures/cab_gain_v2_baseline.json).
An independent repeat with the repository measurement script reproduced all 17
default levels and their Level sweeps within 0.001 dB.

![Measured cabinet levels and normalized voicing](assets/cab-gain-investigation.svg)

### Staging change

Cabinet catalog v2 assigns each of the 17 model identities an `outputTrimDb`
equal to the negative measured RMS offset, rounded to 0.01 dB. Houston holds
the legacy native `cab.Level` at 1 and sends `outputTrimDb + cab_level_db` to the
new `cab.output` parameter. The user Level control spans −24 to +24 dB in 0.5 dB
steps, with 0 dB at noon and on reset. Calibration is independent of the user's
trim. Selecting a different cab resets its controls; bypass retains them.

Guitarix applies `cab.output` after the embedded IR and existing tone filters,
with a one-block amplitude ramp for interactive changes. Its default is 0 dB,
so native Guitarix presets without the new parameter retain their old sound.
Houston's amp gain, NAM input, lane gain, and mixer remain independent. No IR
samples, filters, Bass/Treble curves, or stereo cabinet processor are changed.
This is static reference-signal calibration, not automatic loudness control:
different guitar spectra and tone settings can still change perceived level.

Houston presets adopt calibration on load. Legacy `cab_level` values migrate
to the new `cab_level_db` key using `20*log10(L) - 2*(L-1)`, rounded to 0.5 dB.
Thus the old default becomes 0 dB; old 0.5/2/5 values become −5/+4/+6 dB.
Parameter-only and metadata-only saves both migrate, including bypassed cabs;
new saves do not migrate a second time. Existing manual compensation elsewhere
in a rig is retained and may need resetting after adoption.

**Deploy the Guitarix and Houston changes together.** Older engines lack
`cab.output`; Houston rejects the cabinet change before writing it, rather
than attempting calibration through the amp/NAM input path.

### Tonal findings — no retune applied

The cab-only measurements show model-specific coloration consistent with the
boxiness reports. After removing each model's overall level offset:

- 2×12 emphasizes 120–500 Hz by roughly 2–3 dB, while 4–8 kHz is about 13 dB
  below its broadband reference. Its low-mid-heavy, dark balance is intrinsic
  to this stock IR at neutral controls.
- Princeton has a 120–250 Hz peak about 5.7 dB above its broadband reference,
  followed by a 500 Hz–1 kHz trough about 11.2 dB below it. That pronounced
  peak/dip can sound hollow or boxy; raising overall level cannot remove it.
- 1×15 has a 120–250 Hz emphasis of about 4.1 dB and very little 4–8 kHz energy
  (about −19.7 dB relative to its broadband reference).

Other models differ substantially; there is no single shared midrange fault
demonstrated here. The cabinet tone stage only provides shelves at 300 Hz and
2.4 kHz. A listening comparison at matched level is still needed to choose a
tonal change. The staging fix intentionally leaves these measured shapes intact.

Imported IRs start **50% wet at 0 dB**. Houston sends the stored mix and gain
before enabling a file, including when a prepared song scene reuses the
convolver. Guitarix measures the frequency response of the mono kernel after
resampling and attenuates peaks above unity. Quiet IRs keep their recorded
level. Guitarix stores the correction in the prepared kernel and applies the
Gain knob afterward.

In a live 48 kHz test with a 220 Hz sine, a WAV containing sixteen consecutive
half-scale samples previously added 13.0 dB at 50% mix and 18.0 dB fully wet.
The corrected output measured −0.09 and −0.08 dB relative to bypass. A
single-sample impulse at 0.125 amplitude still measured −18.06 dB fully wet.
Delay in a recording can also change the blend through phase cancellation.
A unity impulse delayed by 1 ms measured −2.66 dB RMS at half mix and unity
fully wet on pink noise. [Imported IR phase measurements](../tests/fixtures/imported_ir_mix_probe.json)

### Reproduction and validation

Use the isolated JACK/Guitarix setup above, then from the Houston root:

```sh
python tests/manual/calibrate_cab_gain.py --server houston_amp_cal --port 7099 --engine-name amp_calibration --baseline --output /tmp/cab-v1.json
# After building the updated Guitarix, omit --baseline to verify the new path:
python tests/manual/calibrate_cab_gain.py --server houston_amp_cal --port 7099 --engine-name amp_calibration --engine-binary /path/to/new/guitarix --output /tmp/cab-v2.json
```

The script records all model defaults, level sweeps, band energies and full
response arrays. Verification requires `cab.output` and checks default unity
and each dB setting within 0.05 dB on this fixture. It refuses production lane
ports and the default JACK server.

The backend checks cover calibration bounds, model changes, migration,
preview/cancel/commit, bypass, replay, and old-engine rollback. Native C++ tests
compile the actual cabinet callback and parameter registration with its real
tone DSP, using stand-ins for convolution/resampling. They check legacy-neutral
output, the full trim range, one-block ramps, unchanged tone transfer, and the
scene suspension path at 1/64/1,024-sample blocks.

Validation passed 103 backend tests, 59 UI tests, three native cabinet tests,
and the production UI build. The additional `CabVariants` suite has one artwork
expectation failure (IR artwork versus TONE3000 artwork), reproduced unchanged
at Houston commit `d55f7ce` in an isolated checkout; its other two tests pass.

A complete Guitarix build is not available in this environment: configuration
stops at the missing `sndfile` development package. Consequently the new
integrated engine path has **not** been audio-captured or listened to yet;
the calibrated level prediction is within 0.005 dB of the measured baseline.
Rebuild, run the verification command, and audition on the target rig before
release. The production JACK/Guitarix processes were not restarted or
reconfigured during this investigation.
