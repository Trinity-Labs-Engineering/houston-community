# Modulation Capture

Assign a repeating pedal to L1–L5 in My Pedalboard. Open Capture, add the
loop and tap Capture… → Modulation Capture. The recommendation uses the
assigned pedal type. Select the method manually for a multi-effect unit.
Turn the effect on and keep the rate and volume steady. Start with Detail.

Calibrate & Record measures the raw return, adjusts the send up to the limit in Check Levels,
calibrates loop latency with the physical loops bypassed and measures the
LFO. Every profile records two passes plus validation audio.
Times at 2 Hz include the rate pilot. Allow extra time for gain and latency
calibration and fitting. Audio is mono 48 kHz float32 and fitting is float64.
If the return gets weaker than expected as the send rises, calibration can
run another eight-second check at a lower level. This leaves room for
pedals that compress before the input meter shows clipping. A short 42–420 Hz
sweep in the level check also measures bass resonances that the repeating
noise can miss.

| Profile | Maximum Phases | Maximum Taps | Recording |
| --- | ---: | ---: | ---: |
| Quick | 256 | 512 | 0:43 |
| Detail | 1024 | 1536 | 1:45 |
| Dense | 4096 | 1024 | 3:43 |
| Denser | 4096 | 2048 | 6:37 |
| Long | 4096 | 4096 | 12:27 |

The fitter selects a response length and phase count
from the measured data. A larger grid can help with rapid changes within
a cycle. Distortion, unsynchronised oscillators and drifting clocks can
reduce accuracy. Use NAM Capture for drive pedals.

For rotary speakers, use Detail and hold the speed steady through the
recording. If the normal measurement cannot find a single rate, Detail
checks for separate periodic movement in the bass and treble. When both
are clear, it measures them together with irregularly timed clicks.
The new bank uses two independent clocks and a shared set of filters in
the existing mono player. Rate scales both speeds together. The displayed
frequency is the low rotor, and the two measured speeds are in
`scores.json` under `artemis.rates_hz`. The capture represents the sound
at the selected speed. It does not model the motor ramp between speeds or
the stereo spread of a two-output cabinet.

For new captures, Houston checks phase smoothing and a short correction
filter against separate portions of validation noise. It keeps the original
fit when the evidence is weak. It also measures loop level and polarity
with the pedal bypassed. Consistent timing bursts let Houston remove the
measurement gain from playback and level-match the live comparison.
The saved A/B clips share their original recording level. Earlier banks
keep their existing sound.

In My Captures, Compare A/B plays the recorded guitar and its prediction.
Input 1 or Input 2 switches to a live comparison through the original loops.
Capture Details opens when fitting finishes. Open Details again to see Guitar ESR
and Noise ESR for the held-out recordings. These are error-to-signal energy
ratios from 0 to 1, calculated as `10^(dB/10)` and capped at 1. Lower is better.

In the virtual loop editor or Bank mode, open the pedal drawer, choose
My Captures and tap Add to Chain beside the saved name. Each loop can use
one independent bank. Rate is relative to the measured frequency. Tap Tempo
sets one cycle per tap interval. Tap Manual on the pedal to switch
from Rate to Position. Position selects a point in the cycle from 0 to 100%.
Tap Manual again to resume at the saved rate. Mix works in both modes.

## Development Installation

Build Guitarix with `--ltvir` using its documentation/ltvir.md. Use the same
LTVIR revision for the Python worker and renderer. Set LTVIR to the checkout
and run the following in Houston. This uses a separate Python environment.
The device needs libsndfile, libfftw3-double3 and libjson-c at runtime.

```sh
root="${HOUSTON_LTVIR_ROOT:-$HOME/ltvir}"
python3 -m venv "$root/.venv"
"$root/.venv/bin/python" -m pip install --only-binary=:all: numpy scipy soundfile pyyaml
site=$("$root/.venv/bin/python" -c 'import sysconfig; print(sysconfig.get_path("purelib"))')
mkdir -p "$site/vir" "$root/data/audition" bin/build
cp -R "$LTVIR/tools/src/vir/." "$site/vir/"
cp "$LTVIR/data/audition/dry-guitar.wav" "$root/data/audition/"
test -x "$root/bin/vir-render"
cc -std=c11 -O2 -Wall -Wextra bin/capture/sweep.c -ljack -lsndfile -lm -o bin/build/houston-capture
(cd ui && npm run build)
```

Point both Artemis Guitarix services at the resulting binary using
`ARTEMIS_GUITARIX_EXECUTABLE` in the audio environment. Back up the previous setting.
Use Return to Launchpad before changing services. Restart only the two
Guitarix instances, then reopen Houston. To roll back, restore the previous
binary setting and repeat that handoff.

Banks are installed atomically in `LTVIR/<uuid>.vir` under the Houston data
root, with the original and model clips, scores and capture.json. Back up
the whole folder. The local gallery reindexes it on startup independently
of TONE3000 credentials. Removing a bank breaks references to it in presets.

## Measurement Diagnostics

Set `HOUSTON_LTVIR_DIAGNOSTICS` in the Houston process environment to an
existing absolute directory on the same volume as the bank library. Choose
a private directory outside the library. Houston requires an extra 384 MiB
free per recording and leaves a directory named for the capture ID, including
on failure. A completed run includes the unity sends, trimmed returns, actual
DAC and pre-trim ADC samples, session, gain log, worker timings and peak RSS,
scores and clips. Copy the installed `<id>.vir` separately for bank replay.
Check file hashes after offloading, then remove the reviewed diagnostic
directories manually. Unset the variable to resume temporary storage.

For a controlled comparison, `HOUSTON_LTVIR_STOCK=1` uses the original
calibration and fitter for new takes. Unset it to re-enable refinement.
Rebuild the capture helper and install all three `modulation_*.py` files in `bin/capture`
together. Apply environment changes on the next launch of Houston.
