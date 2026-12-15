// In-memory stand-in for browser.storage.local and browser.storage.onChanged.
export function fakeStorage(initial = {}, { asyncEvents = true } = {}) {
  const data = structuredClone(initial);
  const listeners = new Set();
  // Firefox delivers onChanged after the write resolves; asyncEvents mimics that.
  const emit = (changes) => {
    if (!Object.keys(changes).length) return;
    const fire = () => {
      for (const fn of [...listeners]) fn(structuredClone(changes), 'local');
    };
    if (asyncEvents) queueMicrotask(fire);
    else fire();
  };
  const area = {
    async get(keys) {
      if (keys === null || keys === undefined) return structuredClone(data);
      if (typeof keys === 'string') keys = [keys];
      const out = {};
      if (Array.isArray(keys)) {
        for (const k of keys) if (k in data) out[k] = structuredClone(data[k]);
      } else {
        for (const [k, def] of Object.entries(keys)) out[k] = k in data ? structuredClone(data[k]) : structuredClone(def);
      }
      return out;
    },
    async set(items) {
      const changes = {};
      for (const [k, v] of Object.entries(items)) {
        changes[k] = { oldValue: data[k], newValue: structuredClone(v) };
        data[k] = structuredClone(v);
      }
      emit(changes);
    },
    async remove(keys) {
      if (typeof keys === 'string') keys = [keys];
      const changes = {};
      for (const k of keys) {
        if (!(k in data)) continue;
        changes[k] = { oldValue: data[k], newValue: undefined };
        delete data[k];
      }
      emit(changes);
    },
  };
  const onChanged = {
    addListener: (fn) => listeners.add(fn),
    removeListener: (fn) => listeners.delete(fn),
    hasListener: (fn) => listeners.has(fn),
  };
  return { area, onChanged, dump: () => structuredClone(data) };
}
