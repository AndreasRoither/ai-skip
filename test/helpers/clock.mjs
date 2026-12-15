// Manual clock: timers run only when the test advances time.
export function fakeClock(start = 0) {
  let time = start;
  let nextId = 1;
  const timers = new Map();
  return {
    now: () => time,
    setTimeout(fn, ms = 0) {
      const id = nextId++;
      timers.set(id, { at: time + Math.max(0, Number(ms) || 0), fn, id });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    advance(ms) {
      const end = time + ms;
      for (;;) {
        let due = null;
        for (const t of timers.values()) {
          if (t.at <= end && (!due || t.at < due.at || (t.at === due.at && t.id < due.id))) due = t;
        }
        if (!due) break;
        timers.delete(due.id);
        time = due.at;
        due.fn();
      }
      time = end;
    },
    pending: () => timers.size,
  };
}
