// In-memory stand-in for the YAS_PAGE instance (the YouTube Music page adapter).
// Tests set `track`, `queue`, `label`, `video`, `repeat` and `nextMissing`, and
// read `presses`. `onPress` runs on every successful pressNext, so a test can
// move `track` along the queue the way the real player would.
export function fakePage() {
  const page = {
    track: null, // { title, artists }
    queue: [], // [{ title, artists, viaData, selected }]
    label: { hits: [], found: false },
    video: null,
    repeat: false,
    nextMissing: false,
    presses: 0,
    onPress: null,
    handlers: null,
    rowList: [],
    hideMarked: false,
    staleDotsRemoved: 0,
    readTrack: () => (page.track ? structuredClone(page.track) : null),
    readQueue: () => structuredClone(page.queue),
    probeLabel: () => structuredClone(page.label),
    rows: () => page.rowList,
    setHideMarked(on) {
      page.hideMarked = Boolean(on);
    },
    repeatOne: () => page.repeat,
    pressNext() {
      if (page.nextMissing) return false;
      page.presses += 1;
      if (page.onPress) page.onPress(page);
      return true;
    },
    mainVideo: () => page.video,
    watch(handlers) {
      page.handlers = handlers;
      return () => {
        page.handlers = null;
      };
    },
    removeStaleDots() {
      page.staleDotsRemoved += 1;
    },
  };
  return page;
}
