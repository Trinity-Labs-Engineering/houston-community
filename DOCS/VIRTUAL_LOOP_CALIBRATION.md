# Virtual Loop Calibration

Each Guitarix instance has a fixed calibration EQ on its mono input, ahead of the input gate, amps and movable effects. Both instances read the same profile and have independent filter state. The profile belongs to the device and applies across presets. A missing, empty or all-zero profile gives sample-identical passthrough. A flat profile is the factory setting.

## Measure the Difference

1. Send repeatable white noise at a level comfortably below clipping. Record the physical output with the virtual loop bypassed, then with only VL-1 inserted. Keep the source, wiring, mixer gains and sample rate the same. Bypass Input Gate and all creative processing, including amp, NAM, cab and IR stages.
2. Compare averaged FFT power spectra over equal, steady portions of both recordings, with the same window and FFT size. The target correction in dB is the bypass spectrum minus the inserted spectrum. Check the existing loop level trim separately from the frequency-dependent difference.
3. Repeat with VL-2. Use the common, repeatable difference for a shared profile. Fit broad deviations with shelves and local deviations with bells. Avoid fitting individual noisy bins or the measurement noise floor.

## Set the Profile

Create `/data/artemis/calibration/virtual-loop-eq.conf` on the device. On each non-comment line, enter the shape, frequency in Hz, gain in dB and Q, separated by spaces. Shapes are `bell`, `low-shelf` and `high-shelf`. Use up to 16 bands, 20–20,000 Hz, −24 to +24 dB and Q from 0.1 to 18. Higher bell Q narrows the band. Shelf Q controls steepness. Frequencies are limited to 49% of the actual sample rate.

The following profile gives a flat response.

```text
# shape       Hz     dB   Q
low-shelf     100     0   0.707
bell         1000     0   1
high-shelf   6000     0   0.707
```

Save the complete file, then restart both Guitarix processes or reboot Artemis. Each process reads it once at startup. An invalid row rejects the whole profile and reports its line number in the Guitarix log. For a bench test or individually measured lanes, set `ARTEMIS_LOOP_CALIBRATION_FILE` in the environment of the relevant Guitarix process before starting it.

Repeat the bypass and inserted measurements with the correction active. To restore the factory response, remove the profile or set every gain to zero and restart Guitarix.
