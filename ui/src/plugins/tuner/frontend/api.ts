import { connectHoustonApi } from '@project/lib/houstonApi';

export interface TunerServiceInfo {
  apiUrl: string;
  health?: Record<string, unknown>;
  routing?: Record<string, unknown>;
  routingError?: string;
}

const TUNER_SMOOTHING_WINDOW_MS = 80; // Change to adjust tuner smoothing
// Coalesce a React remount in the same turn without delaying audible release.
const FOREGROUND_TUNER_RELEASE_GRACE_MS = 0;

export interface TunerStringTarget {
  id: string;
  label: string;
  note_name: string;
  frequency_hz: number;
  cents_off: number;
  nearest: boolean;
  in_tune: boolean;
}

export interface TunerState {
  service: {
    ready: boolean;
    shutdown: boolean;
    shutdown_requested?: boolean;
    shutdown_reason?: string;
    last_event?: string;
    last_warning?: string;
    uptime_seconds?: number;
  };
  jack: {
    client_name: string;
    sample_rate: number;
    buffer_size: number;
    cpu_load_percent: number;
    xrun_count: number;
    ports: Record<string, string>;
  };
  tuner: {
    detected: boolean;
    tracking_confident: boolean;
    bypass_output_enabled?: boolean;
    output_mode?: string;
    output_gain?: number;
    frequency_hz: number;
    note_name: string;
    note_label: string;
    octave: number | null;
    midi_note: number | null;
    target_frequency_hz: number;
    cents: number;
    direction: string;
    in_tune: boolean;
    clarity: number;
    selected_cmndf: number;
    period_frames: number;
    period_seconds: number;
    peak_level: number;
    rms_level: number;
    status: string;
    a4_frequency: number;
    threshold: number;
    search_range_hz: {
      min: number;
      max: number;
    };
    tuning_window_cents: number;
    analysis_window_ms: number;
    analysis_hop_ms: number;
    best_local_window_ms: number;
    smoothing_window_ms?: number;
    string_targets: TunerStringTarget[];
  };
}

export interface TunerActionEnvelope<Result = Record<string, unknown>> {
  ok: boolean;
  action?: string;
  result?: Result;
  state?: TunerState;
  error?: string;
}

let tunerServiceInfoPromise: Promise<TunerServiceInfo> | null = null;
let cachedTunerServiceInfo: TunerServiceInfo | null = null;
const configuredTunerApiUrls = new Set<string>();
let activeForegroundTunerCount = 0;
let preferredForegroundBypassEnabled = false;
let hardwareBypassRequest: Promise<Record<string, unknown>> | null = null;
let hardwareBypassRequestTarget: boolean | null = null;
let foregroundReleaseTimer: ReturnType<typeof setTimeout> | null = null;
let foregroundReleaseResolve: ((value: TunerActionEnvelope | null) => void) | null = null;
let tunerSessionEpoch = 0;
let tunerLifecycleQueue: Promise<unknown> = Promise.resolve();

function serialiseTunerLifecycle<T>(action: () => Promise<T>): Promise<T> {
  const request = tunerLifecycleQueue.then(action, action);
  tunerLifecycleQueue = request.catch(() => undefined);
  return request;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function readConfiguredSmoothingWindowMs(value: unknown): number | null {
  if (!isRecord(value) || !isRecord(value.tuner) || typeof value.tuner.smoothing_window_ms !== 'number') {
    return null;
  }

  return value.tuner.smoothing_window_ms;
}

function withHardwareBypassState(state: TunerState, enabled: boolean): TunerState {
  return {
    ...state,
    tuner: {
      ...state.tuner,
      bypass_output_enabled: enabled,
      output_mode: enabled ? 'hardware-unmuted' : 'hardware-muted',
      output_gain: enabled ? 1 : 0,
    },
  };
}

function activeHardwareBypassEnabled(): boolean {
  return activeForegroundTunerCount > 0 && preferredForegroundBypassEnabled;
}

function cancelForegroundRelease(): void {
  if (foregroundReleaseTimer !== null) {
    window.clearTimeout(foregroundReleaseTimer);
    foregroundReleaseTimer = null;
  }
  if (foregroundReleaseResolve) {
    foregroundReleaseResolve(null);
    foregroundReleaseResolve = null;
  }
}

function withHardwareBypassEnvelope(
  response: TunerActionEnvelope,
  enabled: boolean,
  firmwareResponse?: Record<string, unknown>,
  hardwareBypassEnabled = enabled,
): TunerActionEnvelope {
  const baseResult = isRecord(response.result) ? response.result : {};
  return {
    ...response,
    action: 'hardware-bypass.set',
    result: {
      ...baseResult,
      firmware: firmwareResponse?.firmware,
      hardwareBypassEnabled,
      tunerBypassEnabled: enabled,
    },
    state: response.state ? withHardwareBypassState(response.state, enabled) : response.state,
  };
}

async function requestTunerHardwareBypass(enabled: boolean): Promise<Record<string, unknown>> {
  if (hardwareBypassRequest && hardwareBypassRequestTarget === enabled) {
    return hardwareBypassRequest;
  }

  const epoch = tunerSessionEpoch;
  const request = serialiseTunerLifecycle(async () => {
    if (epoch !== tunerSessionEpoch) return {};
    const api = await connectHoustonApi();
    if (!api) {
      throw new Error('The Houston backend is unavailable, so the tuner bypass command could not be sent.');
    }
    const response = await api.setTunerHardwareBypass(enabled);
    if (!response.ok) {
      throw new Error(response.error ?? `Failed to set tuner hardware bypass to '${enabled}'.`);
    }

    return response as unknown as Record<string, unknown>;
  });

  hardwareBypassRequest = request;
  hardwareBypassRequestTarget = enabled;
  try {
    return await request;
  } finally {
    if (hardwareBypassRequest === request) {
      hardwareBypassRequest = null;
      hardwareBypassRequestTarget = null;
    }
  }
}

async function requestTunerServiceInfo(forceRefresh = false): Promise<TunerServiceInfo> {
  if (!forceRefresh && tunerServiceInfoPromise) {
    return tunerServiceInfoPromise;
  }

  const epoch = tunerSessionEpoch;
  const requestPromise = serialiseTunerLifecycle(async () => {
    if (epoch !== tunerSessionEpoch) throw new Error('Tuner session closed during startup.');
    const api = await connectHoustonApi();
    if (!api) {
      throw new Error('The Houston backend is unavailable, so the tuner service could not be started.');
    }

    const response = await api.ensureTunerService(activeForegroundTunerCount > 0
      ? preferredForegroundBypassEnabled : undefined);
    if (!response.ok || !isRecord(response.tuner) || typeof response.tuner.apiUrl !== 'string') {
      throw new Error(response.error ?? 'The tuner service did not return a usable API URL.');
    }

    const info = {
      apiUrl: response.tuner.apiUrl,
      health: isRecord(response.tuner.health) ? response.tuner.health : undefined,
      routing: isRecord(response.tuner.routing) ? response.tuner.routing : undefined,
      routingError: typeof response.tuner.routingError === 'string' ? response.tuner.routingError : undefined,
    };

    await configureTunerTracking(info);
    if (epoch !== tunerSessionEpoch) throw new Error('Tuner session closed during startup.');
    cachedTunerServiceInfo = info;
    return info;
  });
  tunerServiceInfoPromise = requestPromise;

  try {
    return await requestPromise;
  } catch (error) {
    if (tunerServiceInfoPromise === requestPromise) {
      tunerServiceInfoPromise = null;
    }
    throw error;
  }
}

async function configureTunerTracking(info: TunerServiceInfo): Promise<void> {
  if (configuredTunerApiUrls.has(info.apiUrl)) {
    return;
  }

  try {
    const response = await fetch(`${info.apiUrl}/api`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        action: 'tracking.set',
        params: {
          smoothing_window_ms: TUNER_SMOOTHING_WINDOW_MS,
        },
      }),
    });

    const payload = (await response.json()) as TunerActionEnvelope;
    if (!response.ok || payload.ok === false) {
      throw new Error(payload.error ?? `Tuner tracking bootstrap failed with ${response.status}.`);
    }

    configuredTunerApiUrls.add(info.apiUrl);

    const stateResponse = await fetch(`${info.apiUrl}/state`, {
      method: 'GET',
      headers: {
        'Content-Type': 'application/json',
      },
    });
    const statePayload = (await stateResponse.json()) as unknown;
    const smoothingWindowMs = readConfiguredSmoothingWindowMs(statePayload);
    if (stateResponse.ok && smoothingWindowMs !== null && smoothingWindowMs !== TUNER_SMOOTHING_WINDOW_MS) {
      console.warn('Tuner smoothing window mismatch after bootstrap', {
        expected: TUNER_SMOOTHING_WINDOW_MS,
        actual: smoothingWindowMs,
      });
    }
  } catch (error) {
    console.warn('Failed to apply tuner smoothing window bootstrap', error);
  }
}

async function requestJson<T>(path: string, init?: RequestInit, retry = true): Promise<T> {
  const epoch = tunerSessionEpoch;
  try {
    const info = await requestTunerServiceInfo(false);
    const response = await fetch(`${info.apiUrl}${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...(init?.headers ?? {}),
      },
    });

    const payload = (await response.json()) as T;
    if (!response.ok) {
      const message =
        Boolean(payload) &&
        typeof payload === 'object' &&
        'error' in (payload as Record<string, unknown>) &&
        typeof (payload as Record<string, unknown>).error === 'string'
          ? String((payload as Record<string, unknown>).error)
          : `Tuner service request failed with ${response.status}.`;
      throw new Error(message);
    }
    return payload;
  } catch (error) {
    if (!retry || epoch !== tunerSessionEpoch || activeForegroundTunerCount === 0) {
      throw error;
    }

    await requestTunerServiceInfo(true);
    return requestJson<T>(path, init, false);
  }
}

export async function ensureTunerServiceInfo(): Promise<TunerServiceInfo> {
  return requestTunerServiceInfo(false);
}

export async function fetchTunerState(): Promise<TunerState> {
  const state = await requestJson<TunerState>('/state', { method: 'GET' });
  return withHardwareBypassState(state, activeHardwareBypassEnabled());
}

/** Telemetry must never start a tuner session or change the player's route. */
export async function fetchCachedTunerState(): Promise<TunerState> {
  const info = cachedTunerServiceInfo;
  const epoch = tunerSessionEpoch;
  if (!info) throw new Error('The tuner is inactive.');
  const response = await fetch(`${info.apiUrl}/state`);
  if (!response.ok || epoch !== tunerSessionEpoch) {
    throw new Error('The tuner is unavailable.');
  }
  return withHardwareBypassState(await response.json() as TunerState, activeHardwareBypassEnabled());
}

export async function setTunerBypassEnabled(enabled: boolean): Promise<TunerActionEnvelope> {
  const firmwareResponse = await requestTunerHardwareBypass(enabled);
  return withHardwareBypassEnvelope({ ok: true }, enabled, firmwareResponse);
}

export async function releaseTunerToNormalAudio(): Promise<TunerActionEnvelope> {
  const firmwareResponse = await requestTunerHardwareBypass(true);
  return {
    ok: true,
    action: 'hardware-bypass.release',
    result: {
      firmware: firmwareResponse.firmware,
      hardwareBypassEnabled: true,
      tunerBypassEnabled: false,
    },
  };
}

/** Release tuner routing; retain the input-only analyser for the next visit. */
export async function stopTunerService(): Promise<void> {
  tunerSessionEpoch += 1;
  tunerServiceInfoPromise = null;
  cachedTunerServiceInfo = null;
  configuredTunerApiUrls.clear();
  await serialiseTunerLifecycle(async () => {
    const api = await connectHoustonApi();
    if (!api) {
      throw new Error('The Houston backend is unavailable, so the tuner service could not be stopped.');
    }
    const response = await api.stopTunerService(true);
    if (!response.ok) {
      throw new Error(response.error ?? 'The tuner service could not be stopped.');
    }
  });
}

export async function acquireForegroundTunerBypass(): Promise<TunerActionEnvelope | null> {
  cancelForegroundRelease();
  activeForegroundTunerCount += 1;
  if (activeForegroundTunerCount > 1) {
    return null;
  }

  // The backend saves the original preset before applying capture + mute in
  // one route transaction. A separate mute request could arrive after a
  // failed/superseded open and silence the newly selected preset.
  await ensureTunerServiceInfo();
  return { ok: true };
}

export function releaseForegroundTunerBypass(): Promise<TunerActionEnvelope | null> {
  activeForegroundTunerCount = Math.max(0, activeForegroundTunerCount - 1);
  if (activeForegroundTunerCount > 0) {
    return Promise.resolve(null);
  }

  preferredForegroundBypassEnabled = false;
  cancelForegroundRelease();
  return new Promise((resolve, reject) => {
    foregroundReleaseResolve = resolve;
    foregroundReleaseTimer = window.setTimeout(() => {
      foregroundReleaseTimer = null;
      foregroundReleaseResolve = null;
      if (activeForegroundTunerCount > 0) {
        resolve(null);
        return;
      }
      // The backend restores topology and releases tuner mute together. An
      // independent unmute here could expose the capture route, or overwrite
      // the intentional mute of a preset selected while the tuner was open.
      stopTunerService()
        .then(() => resolve({ ok: true, action: 'hardware-bypass.release' }))
        .catch(reject);
    }, FOREGROUND_TUNER_RELEASE_GRACE_MS);
  });
}

export async function ensureBackgroundTunerBypassDisabled(): Promise<TunerActionEnvelope | null> {
  if (activeForegroundTunerCount > 0) {
    return null;
  }

  preferredForegroundBypassEnabled = false;
  cancelForegroundRelease();
  return releaseTunerToNormalAudio();
}

export function getCachedTunerServiceInfo(): TunerServiceInfo | null {
  return cachedTunerServiceInfo;
}

export function setPreferredForegroundTunerBypass(enabled: boolean): void {
  preferredForegroundBypassEnabled = enabled;
}

export function getPreferredForegroundTunerBypass(): boolean {
  return preferredForegroundBypassEnabled;
}

export async function runTunerAction<Result = Record<string, unknown>>(
  action: string,
  params: Record<string, unknown> = {},
): Promise<TunerActionEnvelope<Result>> {
  return requestJson<TunerActionEnvelope<Result>>('/api', {
    method: 'POST',
    body: JSON.stringify({ action, params }),
  });
}
