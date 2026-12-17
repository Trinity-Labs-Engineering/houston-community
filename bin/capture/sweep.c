/* Sample-synchronous mono player/recorder for the Rev-E codec. */
#define _POSIX_C_SOURCE 200809L
#include <jack/jack.h>
#include <sndfile.h>
#include <math.h>
#include <signal.h>
#include <poll.h>
#include <stdatomic.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/prctl.h>
#include <time.h>
#include <unistd.h>

enum phase { ARMED, RECORDING, COMPLETE, INTERRUPTED };
static atomic_int phase = ARMED;
static jack_port_t *send_port, *return_port;
static float *sweep, *wet, *raw_input;
static size_t frames, cursor;
static int preview, compare, measure, clips;
static float *clip[2];
#define CLIP_FRAMES (6 * 48000)
static jack_nframes_t quantum;
static jack_port_t *model_port;
static atomic_int model_selected, selection_applied;
static _Atomic float model_trim = 1;
static float gear_monitor = 1, model_monitor = 1;
static jack_port_t *guitar_port, *monitor_port;
static _Atomic float drive = 1, trim = 1, peak;
static atomic_size_t played;
static atomic_int clipped;

static int set_levels(float send_db, float return_db)
{
    if (!isfinite(send_db) || !isfinite(return_db) || send_db < -24 || send_db > 0
        || return_db < -24 || return_db > 36) return 0;
    atomic_store(&drive, powf(10, send_db / 20));
    atomic_store(&trim, powf(10, return_db / 20));
    return 1;
}

static int process(jack_nframes_t nframes, void *unused)
{
    (void)unused;
    float *out = jack_port_get_buffer(send_port, nframes);
    memset(out, 0, sizeof(float) * nframes);
    float *monitor = preview ? jack_port_get_buffer(monitor_port, nframes) : NULL;
    if (monitor) memset(monitor, 0, sizeof(float) * nframes);
    if (measure && nframes != quantum) {
        atomic_store(&phase, INTERRUPTED);
        return 0;
    }
    if (atomic_load(&phase) != RECORDING) return 0;

    const float *in = jack_port_get_buffer(return_port, nframes);
    const float *source = preview ? jack_port_get_buffer(guitar_port, nframes) : sweep + cursor;
    size_t count = preview || frames - cursor > nframes ? nframes : frames - cursor;
    float send_gain = atomic_load(&drive), return_gain = atomic_load(&trim);
    int model = compare && atomic_load(&model_selected);
    if (clips) {
        in = clip[model];
        return_gain = 0.25f * (model ? atomic_load(&model_trim) : 1);
    } else if (model) {
        in = jack_port_get_buffer(model_port, nframes);
        return_gain = atomic_load(&model_trim) * model_monitor;
    } else if (compare) {
        return_gain *= gear_monitor;
    }
    float block_peak = 0;
    for (size_t i = 0; i < count; i++) {
        if (!clips) out[i] = source[i] * send_gain;
        float raw = clips ? in[(cursor + i) % CLIP_FRAMES] : in[i];
        if (raw_input) raw_input[cursor + i] = raw;
        float sample = raw * return_gain;
        if (!isfinite(sample) || fabsf(raw) >= 1.0f - 1.0f / 8388608.0f || fabsf(sample) >= 1)
            atomic_store(&clipped, 1);
        if (fabsf(sample) > block_peak) block_peak = fabsf(sample);
        if (preview) monitor[i] = fminf(1, fmaxf(-1, sample));
        else wet[cursor+i] = sample;
    }
    float previous = atomic_load(&peak);
    while (previous < block_peak && !atomic_compare_exchange_weak(&peak, &previous, block_peak)) {}
    if (clips) cursor = (cursor + count) % CLIP_FRAMES;
    if (compare) atomic_store(&selection_applied, model);
    if (preview) return 0;
    cursor += count;
    atomic_store(&played, cursor);
    if (cursor == frames) {
        int expected = RECORDING;
        atomic_compare_exchange_strong(&phase, &expected, COMPLETE);
    }
    return 0;
}

static int xrun(void *unused)
{
    (void)unused;
    /* A live audition can resume on the next buffer. Recorded sweeps
       still require every sample and must abort on a dropout. */
    if (preview) return 0;
    int expected = RECORDING;
    atomic_compare_exchange_strong(&phase, &expected, INTERRUPTED);
    return 0;
}

static void shutdown_callback(void *unused)
{
    (void)unused;
    atomic_store(&phase, INTERRUPTED);
}

static int load_sweep(const char *path)
{
    SF_INFO info = {0};
    SNDFILE *file = sf_open(path, SFM_READ, &info);
    if (!file) {
        fprintf(stderr, "Cannot open capture signal: %s\n", sf_strerror(NULL));
        return 0;
    }
    int ok = info.channels == 1 && info.samplerate == 48000
        && (measure ? (info.format & SF_FORMAT_TYPEMASK) == SF_FORMAT_WAV
                      && (info.format & SF_FORMAT_SUBMASK) == SF_FORMAT_FLOAT
                      && info.frames > 0 && info.frames <= 900 * 48000
                    : info.frames >= 190 * 48000 && info.frames <= 191 * 48000);
    if (ok) {
        frames = (size_t)info.frames;
        sweep = malloc(sizeof(float) * frames);
        wet = malloc(sizeof(float) * frames);
        ok = sweep && wet && sf_readf_float(file, sweep, info.frames) == info.frames;
        if (measure && ok) {
            for (size_t i = 0; i < frames; ++i)
                if (!isfinite(sweep[i]) || fabsf(sweep[i]) >= 1) { ok = 0; break; }
        }
        /* Fault in output pages before the RT thread gets them. */
        if (ok) memset(wet, 0, sizeof(float) * frames);
    }
    sf_close(file);
    if (!ok && measure) fprintf(stderr, "Invalid 48 kHz mono float measurement signal.\n");
    else if (!ok) fprintf(stderr, "Could not load a complete 48 kHz mono TONE3000 sweep.\n");
    return ok;
}

static int load_clip(const char *path, float **audio)
{
    SF_INFO info = {0};
    SNDFILE *file = sf_open(path, SFM_READ, &info);
    if (!file) return 0;
    int ok = info.channels == 1 && info.samplerate == 48000 && info.frames == CLIP_FRAMES;
    if (ok) {
        *audio = malloc(CLIP_FRAMES * sizeof(float));
        ok = *audio && sf_readf_float(file, *audio, CLIP_FRAMES) == CLIP_FRAMES;
        for (size_t i = 0; ok && i < CLIP_FRAMES; ++i) ok = isfinite((*audio)[i]);
    }
    sf_close(file);
    return ok;
}

static int write_audio(const char *path, const float *samples, int format)
{
    SF_INFO info = {.samplerate = 48000, .channels = 1, .format = SF_FORMAT_WAV | format};
    SNDFILE *file = sf_open(path, SFM_WRITE, &info);
    if (!file) {
        fprintf(stderr, "Could not open the recording file: %s\n", sf_strerror(NULL));
        return 0;
    }
    sf_count_t written = sf_writef_float(file, samples, (sf_count_t)frames);
    int close_error = sf_close(file);
    if (written != (sf_count_t)frames || close_error) {
        fprintf(stderr, "Could not save the complete capture WAV. Check free space.\n");
        return 0;
    }
    return 1;
}

static int save_take(const char *path)
{
    float peak = 0.0f;
    for (size_t i = 0; i < frames; i++) {
        float level = fabsf(wet[i]);
        if (!isfinite(level) || level >= 1.0f - 1.0f / 8388608.0f) {
            fprintf(stderr, "The capture return clipped. Lower the pedal output and try again.\n");
            return 0;
        }
        if (level > peak) peak = level;
    }
    if (peak == 0.0f) {
        fprintf(stderr, "No signal reached the capture return. Check the pedal connections.\n");
        return 0;
    }
    return write_audio(path, wet, measure ? SF_FORMAT_FLOAT : SF_FORMAT_PCM_24);
}

/* jack_port_connected() is only specified for a client's own ports. */
static int exclusive_dac(jack_client_t *client, jack_port_t *port, const char *expected)
{
    const char **peers = jack_port_get_all_connections(client, port);
    int valid = expected
        ? peers && peers[0] && strcmp(peers[0], expected) == 0 && !peers[1]
        : !peers || !peers[0];
    if (peers) jack_free(peers);
    return valid;
}

int main(int argc, char **argv)
{
    if (argc == 2 && strcmp(argv[1], "--version") == 0) {
        puts("houston-capture 2");
        return 0;
    }
    if (argc == 10 && strcmp(argv[1], "--clips") == 0) {
        if (!load_clip(argv[2], &clip[0]) || !load_clip(argv[3], &clip[1])) {
            fprintf(stderr, "Missing or invalid comparison recordings.\n");
            return 1;
        }
        clips = 1;
        ++argv;
        --argc;
    } else if (argc == 10 && strcmp(argv[1], "--measure") == 0) {
        measure = 1;
        ++argv;
        --argc;
    }
    if (argc != 9 && argc != 6) {
        fprintf(stderr, "Usage: houston-capture INPUT.wav OUTPUT.wav PRE_DAC POST_ADC POST_DAC PRE_ADC SEND_DB RETURN_DB\n");
        return 1;
    }
    /* The sweep must stop even if the backend is killed mid-recording. */
    if (prctl(PR_SET_PDEATHSIG, SIGTERM) || getppid() == 1) return 1;
    compare = clips || strcmp(argv[1], "--compare") == 0;
    preview = compare || strcmp(argv[1], "--preview") == 0;
    if (compare && !clips && getenv("HOUSTON_AB_SCALE")) {
        float scale = strtof(getenv("HOUSTON_AB_SCALE"), NULL);
        if (!isfinite(scale) || fabsf(scale) < 0.0625f || fabsf(scale) > 2) return 1;
        /* New banks remove the converter loop. Match the physical monitor
           to that polarity and attenuate only the louder side. */
        model_monitor = 1 / fmaxf(1, fabsf(scale));
        gear_monitor = scale * model_monitor;
    }
    if ((preview && argc != 9) || (argc == 9 && !set_levels(strtof(argv[7], NULL), strtof(argv[8], NULL)))) return 1;
    int level_check = measure && strcmp(argv[2], "--levels") == 0;
    int probe = !preview && strcmp(argv[2], "--probe") == 0;
    if (measure && (probe || preview)) return 1;
    if (!preview && !load_sweep(argv[1])) return 1;
    if (level_check) {
        /* Sample the full 0.15 Hz cycle with the worker's repeating noise
           and isolated full-level impulses. Jitter avoids locking to an LFO. */
        if (frames < 8 * 48000) return 1;
        frames = 8 * 48000;
        /* The repeating 251-frame tile has no non-DC energy below 191 Hz.
           Check resonant bass cabinets in its silent lead-in, before the
           clicks. Leave the timing and clock measurements unchanged. */
        if (getenv("HOUSTON_PROBE_RMS")) {
            const double slope = log(420.0 / 42.0) / 0.45;
            for (size_t i = 0; i < 21600; ++i) {
                double t = i / 48000.0;
                double fade = fmin(1, 50 * fmin(t, 0.45 - t));
                double cycles = 42 * expm1(slope * t) / slope;
                sweep[i] = (float)(0.055 * fade * sin(2 * acos(-1.0) * cycles));
            }
        }
        for (size_t i = 24000; i + 4096 < frames; i += 4319 + (i % 1013)) {
            memset(sweep + i, 0, 4096 * sizeof(float));
            sweep[i + 1024] = 0.25f;
        }
        probe = 1;
    } else if (probe) {
        /* Sweep v3 has timing impulses near 10 s followed by sustained
           tones and playing. A drive pedal can return a much higher peak
           on those tones than it does on the full-scale timing impulse. */
        const size_t start = 9 * 48000, length = 10 * 48000;
        memmove(sweep, sweep + start, length * sizeof(float));
        memset(sweep + length, 0, 12000 * sizeof(float));
        frames = length + 12000;
    }
    const char *adc = measure ? getenv("HOUSTON_DIAGNOSTIC_ADC") : NULL;
    const char *dac = measure ? getenv("HOUSTON_DIAGNOSTIC_DAC") : NULL;
    if (adc && dac) {
        raw_input = malloc(frames * sizeof(float));
        if (!raw_input) return 1;
        memset(raw_input, 0, frames * sizeof(float));
    }
    jack_status_t status;
    jack_client_t *client = jack_client_open("houston_sweep", JackNoStartServer, &status);
    if (!client) {
        fprintf(stderr, "Could not open the Houston JACK server.\n");
        return 1;
    }

    const char *error = NULL;
    jack_port_t *pre_dac = jack_port_by_name(client, argv[3]);
    jack_port_t *post_dac = jack_port_by_name(client, argv[5]);
    send_port = jack_port_register(client, "sweep", JACK_DEFAULT_AUDIO_TYPE, JackPortIsOutput, 0);
    return_port = jack_port_register(client, "return", JACK_DEFAULT_AUDIO_TYPE, JackPortIsInput, 0);
    if (compare && !clips)
        model_port = jack_port_register(client, "model", JACK_DEFAULT_AUDIO_TYPE, JackPortIsInput, 0);
    if (preview) {
        guitar_port = jack_port_register(client, "guitar", JACK_DEFAULT_AUDIO_TYPE, JackPortIsInput, 0);
        monitor_port = jack_port_register(client, "monitor", JACK_DEFAULT_AUDIO_TYPE, JackPortIsOutput, 0);
    }
    quantum = jack_get_buffer_size(client);
    if (jack_get_sample_rate(client) != 48000) {
        error = "Capture requires JACK to run at 48 kHz.";
        goto done;
    }
    if ((compare && !clips && !model_port) || !pre_dac || !post_dac || !send_port || !return_port
        || (preview && (!guitar_port || !monitor_port))
        || jack_set_process_callback(client, process, NULL) || jack_set_xrun_callback(client, xrun, NULL)) {
        error = "Could not prepare the capture JACK ports.";
        goto done;
    }
    jack_on_shutdown(client, shutdown_callback, NULL);
    if (jack_activate(client) || (compare && !clips && jack_connect(client, argv[2], jack_port_name(model_port)))
        || jack_connect(client, argv[4], jack_port_name(return_port))
        || jack_connect(client, jack_port_name(send_port), argv[3])
        || (preview && (jack_connect(client, argv[6], jack_port_name(guitar_port))
                     || jack_connect(client, jack_port_name(monitor_port), argv[5])))) {
        error = "Could not connect VL1 send and VL2 capture.";
        goto done;
    }
    struct timespec settle = {.tv_nsec = 250000000};
    nanosleep(&settle, NULL);
    int armed = ARMED;
    atomic_compare_exchange_strong(&phase, &armed, RECORDING);
    while (atomic_load(&phase) == RECORDING) {
        if (!exclusive_dac(client, pre_dac, jack_port_name(send_port)) || !exclusive_dac(client, post_dac, preview ? jack_port_name(monitor_port) : NULL)
            || jack_port_connected(return_port) != 1 || !jack_port_connected_to(return_port, argv[4])) {
            error = "JACK routing changed during the capture. Please retry.";
            break;
        }
        float level = atomic_exchange(&peak, 0);
        if (preview ? atomic_exchange(&clipped, 0) : atomic_load(&clipped)) level = 1;
        if (argc == 9) {
            if (measure) printf("%zu ", frames);
            printf("%zu %.6f\n", atomic_load(&played), level);
            fflush(stdout);
        }
        struct pollfd config = {.fd = STDIN_FILENO, .events = POLLIN};
        if (preview && poll(&config, 1, compare ? 100 : 250) > 0) {
            char line[64];
            float send_db, return_db;
            if (!fgets(line, sizeof(line), stdin)) {
                atomic_store(&phase, COMPLETE);
                break;
            }
            int model;
            if (compare && sscanf(line, "%d %f", &model, &return_db) == 2
                && (model == 0 || model == 1) && isfinite(return_db) && return_db >= -24 && return_db <= 12) {
                atomic_store(&model_trim, powf(10, return_db / 20));
                atomic_store(&model_selected, model);
                while (atomic_load(&selection_applied) != model && atomic_load(&phase) == RECORDING) {
                    struct timespec cycle = {.tv_nsec = 1000000};
                    nanosleep(&cycle, NULL);
                }
                printf("selected %d\n", model);
                fflush(stdout);
            } else if (!compare && sscanf(line, "%f %f", &send_db, &return_db) == 2)
                set_levels(send_db, return_db);
        }
        if (!preview) nanosleep(&settle, NULL);
    }
    if (!error && atomic_load(&phase) != COMPLETE)
        error = "Capture was interrupted by an audio dropout. Please retry.";
done:
    jack_client_close(client);
    if (!error && raw_input) {
        float gain = atomic_load(&drive);
        for (size_t i = 0; i < frames; ++i) sweep[i] *= gain;
        if (!write_audio(adc, raw_input, SF_FORMAT_FLOAT) ||
            !write_audio(dac, sweep, SF_FORMAT_FLOAT))
            error = "Could not export modulation diagnostics.";
    }
    free(raw_input);
    if (error) fprintf(stderr, "%s\n", error);
    if (!error && !preview && !probe && atomic_load(&clipped)) {
        fprintf(stderr, "Capture return clipped. Reduce the pedal output or return gain.\n");
        error = "clipped";
    }
    if (!error && probe) {
        float maximum = 0;
        double energy = 0;
        for (size_t i = 0; i < frames; i++) {
            maximum = fmaxf(maximum, fabsf(wet[i]));
            energy += (double)wet[i] * wet[i];
        }
        if (measure) printf("%zu ", frames);
        printf("%zu %.8f", frames, atomic_load(&clipped) ? 1.0f : maximum);
        if (level_check && getenv("HOUSTON_PROBE_RMS")) printf(" %.10f", sqrt(energy / frames));
        putchar('\n');
    }
    int ok = !error && (preview || probe || save_take(argv[2]));
    free(clip[0]);
    free(clip[1]);
    free(sweep);
    free(wet);
    return ok ? 0 : 1;
}
