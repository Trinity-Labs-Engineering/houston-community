import type { HoustonApi } from './houstonApi';

// Only writes owned by Preset Editor participate. Library/storage requests
// must not delay a page handoff, and draining must never replay a command.
const AUDIO_WRITE = /^(syncVirtualStack(?:For)?|setVirtual.*|setMixer.*|setControlOutputs|setRuntimeExpressionAssignments|applyFirmwareRoute|activatePresetScene)$/;

export function trackEditorAudioWrites(api: HoustonApi) {
  const pending = new Set<Promise<unknown>>();
  let failed = false;
  const superseded = new Set<string>();
  const versions = new Map<string, number>();
  const methods = new Map<PropertyKey, unknown>();
  const tracked = new Proxy(api, {
    get(target, key) {
      const value = Reflect.get(target, key);
      if (typeof key !== 'string' || !AUDIO_WRITE.test(key) || typeof value !== 'function') return value;
      if (!methods.has(key)) methods.set(key, (...args: unknown[]) => {
        const version = (versions.get(key) ?? 0) + 1;
        versions.set(key, version);
        const result = value.apply(target, args);
        const completion = Promise.resolve(result);
        pending.add(completion);
        void completion.then((response) => {
          if (response && typeof response === 'object') {
            if ('ok' in response && response.ok === false) failed = true;
            if (versions.get(key) === version) {
              if ('superseded' in response && response.superseded === true) superseded.add(key);
              else superseded.delete(key);
            }
          }
          pending.delete(completion);
        }, () => { failed = true; pending.delete(completion); });
        return result;
      });
      return methods.get(key);
    },
  });
  return {
    api: tracked,
    get confirmed() { return !failed && superseded.size === 0; },
    async drain() {
      while (pending.size) await Promise.allSettled([...pending]);
    },
  };
}
