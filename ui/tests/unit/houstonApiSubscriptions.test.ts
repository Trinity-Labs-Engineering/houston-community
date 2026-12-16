import { afterEach, describe, expect, it, vi } from 'vitest';
import { waitFor } from '@testing-library/react';
import {
  connectHoustonApi,
  resetHoustonApiConnection,
} from '../../src/lib/houstonApi';
import { subscribeAppProgress } from '../../src/lib/appProgress';

class FakeWebSocket {
  static readonly OPEN = 1;
  static instances: FakeWebSocket[] = [];

  readonly sent: Array<Record<string, unknown>> = [];
  readyState = FakeWebSocket.OPEN;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;

  constructor(_url: string) {
    FakeWebSocket.instances.push(this);
    queueMicrotask(() => this.onopen?.());
  }

  send(raw: string) {
    const request = JSON.parse(raw) as Record<string, unknown>;
    this.sent.push(request);
    if (request.id === undefined) {
      return;
    }
    const method = String(request.method ?? '');
    const result = method === 'runtime.performance.status'
      ? { xruns: 0, profile: { frames: 64, periods: 2 } }
      : method === 'runtime.control.status'
        ? { pendingCount: 0 }
        : method === 'object.merge'
          ? {
              path: '/presets/test.json',
              object: { name: 'Test preset', path: '/presets/test.json' },
              merged: {
                mixer: { schema_version: '2', data: [[100, 100], 0] },
                mixerSettings: [{ strip_id: 'busa', level: 82 }],
                mixerChannels: [{ strip_id: 'busa', level: 82 }],
              },
            }
        : method === 'runtime.songScenes.prepare'
          ? {
              preparedSongScenes: {
                state: 'ready',
                songId: 'song-1',
                revision: '4-feedbeef',
                generation: 7,
                readySlots: [1, 3],
              },
            }
        : method === 'runtime.songScenes.activate'
          ? {
              preparedSongScenes: { state: 'ready', readySlots: [1, 3] },
              scene: { songId: 'song-1', revision: '4-feedbeef', generation: 7, slot: 3 },
              audioSession: { transition: 'resident-running' },
              superseded: false,
            }
        : method === 'runtime.expressionEvents.subscribe'
          ? { subscribed: true, positions: [{ pedal: 2, value: 0, sequence: 1 }] }
        : method === 'runtime.expressionCalibration' && (request.params as { action?: string } | undefined)?.action === 'cancel'
          ? { position: { pedal: 2, value: 116, sequence: 3 } }
          : { subscribed: method.endsWith('.subscribe') };
    queueMicrotask(() => this.emit({ ok: true, id: request.id, result }));
  }

  close() {
    this.readyState = 3;
    this.onclose?.();
  }

  emit(payload: Record<string, unknown>) {
    this.onmessage?.({ data: JSON.stringify(payload) });
  }
}

afterEach(() => {
  resetHoustonApiConnection();
  FakeWebSocket.instances = [];
  vi.unstubAllGlobals();
});

describe('Houston API runtime subscriptions', () => {
  it('persists background navigation without showing Saving progress', async () => {
    vi.stubGlobal('WebSocket', FakeWebSocket);
    const snapshots: Array<{ visible: boolean; label: string }> = [];
    const unsubscribe = subscribeAppProgress(({ visible, label }) => snapshots.push({ visible, label }));
    const api = await connectHoustonApi();

    await expect(api!.saveNavigationState(
      { currentView: 'presets' },
      { progressIntent: 'background' },
    )).resolves.toMatchObject({ ok: true });

    unsubscribe();
    expect(snapshots).toEqual([{ visible: false, label: '' }]);
  });

  it('forwards physical Home notifications without an RPC request or polling', async () => {
    vi.stubGlobal('WebSocket', FakeWebSocket);
    const listener = vi.fn();
    window.addEventListener('houston:home-button', listener);
    try {
      const api = await connectHoustonApi();
      await api!.getSystemActionStatus();
      const socket = FakeWebSocket.instances[0];
      const sentCount = socket.sent.length;
      socket.onmessage?.({ data: JSON.stringify({ ok: true, method: 'system.home.event', params: { action: 'home' } }) });
      expect(listener).toHaveBeenCalledOnce();
      expect(socket.sent).toHaveLength(sentCount);
    } finally {
      window.removeEventListener('houston:home-button', listener);
    }
  });

  it('forwards recorder startup without routing while preserving the default for controls', async () => {
    vi.stubGlobal('WebSocket', FakeWebSocket);
    const api = await connectHoustonApi();
    expect(api).not.toBeNull();
    await api!.ensureRecorder8Service({ configureRouting: false });
    await api!.ensureRecorder8Service();
    const requests = FakeWebSocket.instances.flatMap((socket) => socket.sent)
      .filter((request) => request.method === 'plugins.recorder8.ensure');
    expect(requests.map((request) => request.params)).toEqual([{ configureRouting: false }, {}]);
  });

  it('saves a setlist library as one collection operation', async () => {
    vi.stubGlobal('WebSocket', FakeWebSocket);
    const api = await connectHoustonApi();
    expect(api).not.toBeNull();
    const entries = [{ id: 'show', name: 'Show', relativePath: 'show.json', currentSetlistSongs: [] }];
    const saved = await api!.saveSetlistLibrary(entries);
    expect(saved.ok).toBe(true);
    const storageRequests = FakeWebSocket.instances.flatMap((socket) => socket.sent)
      .filter((request) => String(request.method).startsWith('object.'));
    expect(storageRequests).toEqual([expect.objectContaining({
      method: 'object.collection.sync', params: { type: 'Setlist', entries },
    })]);
  });

  it('preserves apply-ready mixer channels from merged presets', async () => {
    vi.stubGlobal('WebSocket', FakeWebSocket);
    const api = await connectHoustonApi();
    expect(api).not.toBeNull();
    if (!api) {
      return;
    }

    await expect(api.loadPreset('/presets/test.json')).resolves.toMatchObject({
      ok: true,
      preset: {
        mixerSettings: [{ strip_id: 'busa', level: 82 }],
        mixerChannels: [{ strip_id: 'busa', level: 82 }],
      },
    });
  });

  it('tears down the backend expression stream and exposes cached status', async () => {
    vi.stubGlobal('WebSocket', FakeWebSocket);
    const api = await connectHoustonApi();
    expect(api).not.toBeNull();
    if (!api) {
      return;
    }

    const expressionHandler = vi.fn();
    const unsubscribeExpression = api.subscribeExpressionEvents(expressionHandler);
    await waitFor(() => expect(FakeWebSocket.instances[0]?.sent).toContainEqual(expect.objectContaining({
      method: 'runtime.expressionEvents.subscribe',
    })));

    unsubscribeExpression();
    await waitFor(() => expect(FakeWebSocket.instances[0]?.sent).toContainEqual(expect.objectContaining({
      method: 'runtime.expressionEvents.unsubscribe',
    })));
    FakeWebSocket.instances[0].emit({
      ok: true,
      method: 'runtime.expressionEvents.event',
      params: { pedal: 1, value: 64 },
    });
    expect(expressionHandler).not.toHaveBeenCalled();

    const statusHandler = vi.fn();
    const unsubscribeStatus = api.subscribeControlStatus(statusHandler);
    FakeWebSocket.instances[0].emit({
      ok: true,
      method: 'runtime.control.status',
      params: { interactionId: 'mixer-1', sequence: 3, state: 'applied' },
    });
    expect(statusHandler).toHaveBeenCalledWith(expect.objectContaining({ state: 'applied' }));
    unsubscribeStatus();

    await expect(api.getControlStatus()).resolves.toMatchObject({
      ok: true,
      controlStatus: { pendingCount: 0 },
    });
    await expect(api.getPerformanceStatus()).resolves.toMatchObject({
      ok: true,
      performance: { xruns: 0, profile: { frames: 64, periods: 2 } },
    });
  });

  it('caches a stationary position on cancel without playing the calibration sweep', async () => {
    vi.stubGlobal('WebSocket', FakeWebSocket);
    const api = (await connectHoustonApi())!;
    const gesture = vi.fn();
    const stop = api.subscribeExpressionEvents(gesture);
    await api.expressionCalibration(2, 'begin');
    await api.expressionCalibration(2, 'cancel');
    const display = vi.fn();
    const stopDisplay = api.subscribeExpressionEvents(display, { replayLatest: true });
    expect(display).toHaveBeenCalledWith(expect.objectContaining({ pedal: 2, value: 116 }));
    expect(gesture).not.toHaveBeenCalled();
    stopDisplay();
    stop();
  });

  it('hydrates expression displays from the current pedal positions without triggering gestures', async () => {
    vi.stubGlobal('WebSocket', FakeWebSocket);
    const api = (await connectHoustonApi())!;
    const display = vi.fn();
    const gesture = vi.fn();
    const stopGestures = api.subscribeExpressionEvents(gesture);
    const stopDisplay = api.subscribeExpressionEvents(display, { replayLatest: true });
    await waitFor(() => expect(display).toHaveBeenCalledWith(expect.objectContaining({ pedal: 2, value: 0 })));
    expect(gesture).not.toHaveBeenCalled();

    FakeWebSocket.instances[0].emit({
      method: 'runtime.expressionEvents.event', params: { pedal: 2, value: 95, sequence: 2 },
    });
    expect(gesture).toHaveBeenCalledTimes(1);
    const nextDisplay = vi.fn();
    const stopNext = api.subscribeExpressionEvents(nextDisplay, { replayLatest: true });
    expect(nextDisplay).toHaveBeenCalledWith(expect.objectContaining({ pedal: 2, value: 95 }));
    stopNext();
    stopDisplay();
    stopGestures();
    await waitFor(() => expect(FakeWebSocket.instances[0].sent.at(-1)?.method).toBe('runtime.expressionEvents.unsubscribe'));
  });

  it('uses compact revisioned song-scene calls on the preset hot path', async () => {
    vi.stubGlobal('WebSocket', FakeWebSocket);
    const api = await connectHoustonApi();
    expect(api).not.toBeNull();
    if (!api) {
      return;
    }

    await expect(api.prepareSongScenes(
      'song-1',
      '4-feedbeef',
      ['/presets/one.json', null, '/presets/three.json', null, null],
      [2, 4, 5],
    )).resolves.toMatchObject({
      ok: true,
      preparedSongScenes: { state: 'ready', generation: 7, readySlots: [1, 3] },
    });
    await expect(api.activatePreparedSongScene('song-1', '4-feedbeef', 3)).resolves.toMatchObject({
      ok: true,
      scene: { songId: 'song-1', generation: 7, slot: 3 },
      audioSession: { transition: 'resident-running' },
      superseded: false,
    });

    expect(FakeWebSocket.instances[0]?.sent).toContainEqual(expect.objectContaining({
      method: 'runtime.songScenes.prepare',
      params: {
        songId: 'song-1',
        revision: '4-feedbeef',
        presetPaths: ['/presets/one.json', null, '/presets/three.json', null, null],
        deletedSlots: [2, 4, 5],
      },
    }));
    expect(FakeWebSocket.instances[0]?.sent).toContainEqual(expect.objectContaining({
      method: 'runtime.songScenes.activate',
      params: {
        songId: 'song-1',
        revision: '4-feedbeef',
        slot: 3,
        group: 'preset',
      },
    }));
  });
});

it('bounds a missing backend handshake independently of long RPC operations', async () => {
  vi.useFakeTimers();
  // A socket which never fires open/error/close models a blackholed connection.
  const close = vi.fn();
  vi.stubGlobal('WebSocket', class {
    static OPEN = 1;
    readyState = 0;
    close = close;
  });
  try {
    const api = await connectHoustonApi();
    const result = api!.getPerformanceStatus();
    await vi.advanceTimersByTimeAsync(3000);
    expect(await result).toMatchObject({ ok: false, error: expect.stringContaining('handshake timed out') });
    expect(close).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
  }
});
