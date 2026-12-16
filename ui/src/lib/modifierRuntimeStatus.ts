import { connectHoustonApi, type HoustonApiResponse } from './houstonApi';

export type ModifierRuntimeStatus = NonNullable<HoustonApiResponse['modifiers']>;
type Listener = (status: ModifierRuntimeStatus | null) => void;
const listeners = new Set<Listener>();
let timer: ReturnType<typeof setTimeout> | undefined;
let inFlight = false;
let generation = 0;

function publish(status: ModifierRuntimeStatus | null) {
  for (const listener of listeners) listener(status);
}

async function poll() {
  clearTimeout(timer);
  if (inFlight || !listeners.size || document.hidden) return;
  inFlight = true;
  const requestGeneration = generation;
  let interval = 500;
  try {
    const api = await connectHoustonApi();
    const response = await api?.getRuntimeModifierStatus?.();
    const status = response?.ok ? response.modifiers ?? null : null;
    if (status?.active) interval = 50;
    if (generation === requestGeneration && !document.hidden) publish(status);
  } catch {
    if (generation === requestGeneration) publish(null);
  } finally {
    inFlight = false;
    // Leave the backend a full interval between requests even when it is slow.
    if (listeners.size && !document.hidden) timer = setTimeout(poll, interval);
  }
}

function visibilityChanged() {
  generation += 1;
  clearTimeout(timer);
  if (document.hidden) publish(null);
  else void poll();
}

/** One read-only feed shared by all visible controls, capped at 20 Hz. */
export function subscribeModifierRuntimeStatus(listener: Listener): () => void {
  listeners.add(listener);
  if (listeners.size === 1) {
    generation += 1;
    document.addEventListener('visibilitychange', visibilityChanged);
    void poll();
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      generation += 1;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', visibilityChanged);
    }
  };
}
