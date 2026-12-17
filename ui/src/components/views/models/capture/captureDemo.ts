import type { CaptureJob, CaptureState } from '../../../../lib/capture';
import type { LoopDrawerItem } from '../../../../lib/presetEditorState';
import type { Tone, ToneAccount } from '../../../../lib/tone3000';
import type { CaptureServices } from './captureSession';

export const demoLibrary: LoopDrawerItem[] = [
  ['Blues Driver', '#315ba1', 'drive'], ['Fuzz Face', '#985043', 'fuzz'], ['Boost', '#488069', 'boost'],
].map(([name, color, type], i) => ({
  loopId: 'L' + (i + 1), pedal: { id: 'test-' + i, name, type, color, shape: 'rounded' },
}));

export function createCaptureDemo() {
  const now = Math.floor(Date.now() / 1000);
  const sample = { gear: 'pedal', loops: [1], unread: false, createdAt: now - 600 } as const;
  const scores = [{ max_value: 0.5, esr: 0.00339 }, { max_value: 1, esr: 0.000866 }];
  let state: CaptureState = { locked: false, unread: 0, jobs: [
    { ...sample, loops: [1], id: 'sample-ready', name: 'Blues Driver · Low gain', status: 'ready', packName: 'Midnight drives', toneId: 1, esrs: scores },
    { ...sample, loops: [2], id: 'sample-failed', name: 'Fuzz Face · Full tilt', status: 'failed', error: 'The return clipped. Lower the pedal output level and record again.' },
    { ...sample, loops: [3], id: 'sample-cancelled', name: 'Clean boost', status: 'cancelled' },
  ] };
  const listeners = new Set<() => void>();
  function publish(jobs: CaptureJob[]) {
    state = { jobs, locked: jobs.some(j => j.status === 'recording' || j.status === 'preparing'),
      unread: jobs.filter(j => j.unread).length };
    listeners.forEach(notify => notify());
    return state;
  }
  function update(id: string, patch: Partial<CaptureJob>) {
    return publish(state.jobs.map(j => j.id === id ? { ...j, ...patch } : j));
  }
  let seq = 0;
  let account: ToneAccount = { configured: true, connected: false };
  const packs: Tone[] = [{ id: 1, title: 'Midnight drives', gear: 'pedal', kind: 'nam', modelCount: 1,
    image: '', creator: 'houston-demo', creatorAvatar: '', description: '', license: '', downloads: 0, url: '' }];
  const services: CaptureServices = {
    tone3000: {
      auth: async action => {
        if (action === 'start') account = { configured: true, connected: false, pending: {
          userCode: 'DEMO-ONLY', verificationUri: 'Simulated sign-in', verificationUriComplete: '',
          expiresAt: Date.now() / 1000 + 60, interval: 2,
        } };
        if (action === 'poll') account = { configured: true, connected: true, user: { username: 'houston-demo', avatar: '' } };
        if (action === 'cancel' || action === 'logout') account = { configured: true, connected: false };
        return account;
      },
      search: async ({ gear, query }) => ({ tones: packs.filter(p => p.gear === gear && p.title.toLowerCase().includes(query.toLowerCase())), page: 1, totalPages: 1 }),
      models: async () => ({ models: [], page: 1, totalPages: 1 }),
      download: async () => { throw new Error('Choose a test capture from My captures.'); },
    },
    capture: {
      status: async () => state,
      start: async (name, loops, options) => publish([{ id: 'take-' + ++seq, name, loops, createdAt: Date.now() / 1000,
        gear: options && 'gear' in options ? options.gear : 'pedal', status: 'preparing', unread: false, needsDetails: true }, ...state.jobs]),
      train: async (id, name, pack) => {
        const job = state.jobs.find(j => j.id === id)!;
        const tone = 'toneId' in pack ? packs.find(p => p.id === pack.toneId)! :
          { ...packs[0], id: packs.length + 1, title: pack.packName, gear: job.gear ?? 'pedal', modelCount: 0 };
        if (!packs.includes(tone)) packs.push(tone);
        tone.modelCount++;
        return update(id, { name, toneId: tone.id, packName: tone.title, needsDetails: false, status: 'training', epochs: 0, maxEpochs: 200, statusText: 'Queued on TONE3000' });
      },
      retry: async id => update(id, { status: 'training', maxEpochs: 200, epochs: 0, error: undefined, trainingError: undefined }),
      rename: async (id, name) => update(id, { name }),
      remove: async id => publish(state.jobs.filter(job => job.id !== id)),
      cancel: async id => update(id, { status: 'cancelled', needsDetails: false }),
      seen: async ids => publish(state.jobs.map(j => ids.includes(j.id) ? { ...j, unread: false } : j)),
      preview: async () => ({ id: 'test-input' }),
      compare: async () => ({ id: 'test-compare' }),
      previewTick: async (_, levels) => ({ source: levels.compare, peakDb: Math.min(0, -9 + 2 * Math.sin(Date.now() / 330) + levels.sendDb + levels.returnDb) }),
      endPreview: async () => ({}),
      download: async id => {
        update(id, { downloaded: true });
        return { asset: { id, kind: 'nam', name: 'Test model', path: '' }, newlyInstalled: false };
      },
    },
  };
  function tick() {
    for (const j of state.jobs) {
      if (j.status === 'preparing') update(j.id, { status: 'recording', elapsed: 0 });
      else if (j.status === 'recording') {
        const elapsed = Math.min(190, (j.elapsed ?? 0) + 19);
        update(j.id, { elapsed, peakDb: -9 + Math.sin(elapsed) * 4, status: elapsed === 190 ? 'uploading' : 'recording' });
      } else if (j.status === 'uploading') update(j.id, { status: 'recorded' });
      else if (j.status === 'training') {
        const epochs = (j.epochs ?? 0) + 20;
        update(j.id, { epochs, status: epochs >= 200 ? 'ready' : 'training', esrs: scores,
          unread: epochs >= 200, statusText: epochs >= 200 ? 'Training complete' : 'Fitting the model' });
      }
    }
  }
  return { connect: async () => services, capture: services.capture, snapshot: () => state, tick,
    subscribe: (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; } };
}
