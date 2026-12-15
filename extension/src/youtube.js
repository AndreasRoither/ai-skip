// AI Skip for YouTube Music: content script for www.youtube.com.
// Wires the YouTube page adapter, the storage module and the video guard
// together and marks video tiles. No status dot and no popup messages here:
// the popup's Now tab only follows YouTube Music.
'use strict';

(() => {
  const TAG = '[ytm-ai-skip]';
  const SOURCES = globalThis.YAS_SOURCES;
  const VERDICT = globalThis.YAS_VERDICT;
  const STORE = globalThis.YAS_STORE;
  const MARK_TILES_MS = 500; // how often tiles are re-checked while the page changes

  const log = (...args) => console.log(TAG, ...args);

  // Used as they are when the stored ones cannot be read.
  const settings = structuredClone(STORE.DEFAULTS);
  const listIds = Object.fromEntries(SOURCES.map((s) => [s.id, new Set()]));

  log('content script loaded');

  // ---- one live copy per page -------------------------------------------
  // Reloading or updating the add-on leaves the old content script running in
  // open tabs, cut off from its settings, so it could keep pausing videos with
  // no way to switch it off. Each copy claims the page; a copy that finds a
  // newer claim, or that has lost its connection to the add-on, shuts itself
  // down. The key differs from YouTube Music's, so the two never clash.

  const instanceId = `${Date.now()}-${Math.random()}`;
  document.documentElement.dataset.yasYtInstance = instanceId;

  const store = STORE.create({
    area: browser.storage.local,
    onChanged: browser.storage.onChanged,
    log,
  });
  const ytPage = globalThis.YAS_YT_PAGE.create({ document, sel: globalThis.YAS_YT_SEL });
  ytPage.removeStale();
  const guard = globalThis.YAS_VIDEO_GUARD.create({
    page: ytPage,
    clock: {
      now: () => Date.now(),
      setTimeout: (f, ms) => setTimeout(f, ms),
      clearTimeout: (id) => clearTimeout(id),
    },
    recordSkip: (video, verdict) => store.recordSkip(video, verdict, Date.now()),
    allowArtist: (artist) => store.addToList('allowed', artist),
    onChange: () => {},
    log,
    alive: () => alive(),
  });
  let stopWatch = null;
  let stopStore = null;
  let dead = false;

  function alive() {
    if (dead) return false;
    let ok = false;
    try {
      ok = Boolean(browser.runtime.id) && document.documentElement.dataset.yasYtInstance === instanceId;
    } catch {
      ok = false;
    }
    if (!ok) shutDown();
    return ok;
  }

  function shutDown() {
    dead = true;
    if (stopWatch) stopWatch();
    if (stopStore) stopStore();
    clearTimeout(markTimer);
    // A newer copy has claimed the page and keeps the video paused, so this
    // copy lets go without playing it (no burst of audio). Disabled or removed
    // add-on: nothing will judge the video any more, so it is played again.
    let replaced = false;
    try {
      replaced = document.documentElement.dataset.yasYtInstance !== instanceId;
    } catch {
      replaced = false;
    }
    guard.stop({ release: !replaced });
    log('old copy shut down');
  }

  // The guard gets its own copies, so it can tell what changed.
  const guardInputs = () => ({ settings: { ...settings }, listIds: { ...listIds } });

  // ---- marking tiles --------------------------------------------------------

  function markTiles() {
    if (!alive()) return;
    const active = settings.enabled && settings.youtube && settings.markRows;
    const lists = VERDICT.listsFrom(settings, listIds);
    for (const tile of ytPage.tiles()) {
      const verdict = active ? VERDICT.judgeArtists(tile.artists, lists) : null;
      tile.setMark(VERDICT.markFor(verdict));
    }
    ytPage.setHideMarked(active && settings.hideMarked);
  }

  let markTimer = null;
  function scheduleMarkTiles() {
    if (markTimer || dead) return;
    markTimer = setTimeout(() => {
      markTimer = null;
      markTiles();
    }, MARK_TILES_MS);
  }

  // ---- settings -------------------------------------------------------------

  stopStore = store.onChange((change) => {
    if (!alive()) return;
    if (change.settings) Object.assign(settings, change.settings);
    if (change.listIds) Object.assign(listIds, change.listIds);
    // Judges the current video again; an allowed artist resumes it.
    guard.setInputs(guardInputs());
    markTiles();
  });

  // ---- start --------------------------------------------------------------

  function start() {
    if (!alive()) return;
    markTiles();
    stopWatch = ytPage.watch({
      videoChanged: guard.videoChanged,
      tilesChanged: scheduleMarkTiles,
      play: guard.play,
      loadStart: guard.loadStart,
    });
    guard.videoChanged();
  }

  Promise.all([store.loadSettings(), store.loadListIds()]).then(
    ([stored, ids]) => {
      Object.assign(settings, stored);
      Object.assign(listIds, ids);
    },
    (err) => log('could not load settings, using defaults', err),
  ).then(() => {
    guard.setInputs(guardInputs());
    start();
  });
})();
