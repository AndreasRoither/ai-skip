// AI Skip for YouTube Music: content script.
// Wires the page adapter, the storage module and the playback session
// together, marks rows, draws the status dot and answers the popup's questions.
'use strict';

(() => {
  const TAG = '[ytm-ai-skip]';
  const SOURCES = globalThis.YAS_SOURCES;
  const VERDICT = globalThis.YAS_VERDICT;
  const STORE = globalThis.YAS_STORE;
  const SESSION = globalThis.YAS_SESSION;
  const MARK_ROWS_MS = 500; // how often rows are re-checked while the page changes

  const log = (...args) => console.log(TAG, ...args);

  // Used as they are when the stored ones cannot be read.
  const settings = structuredClone(STORE.DEFAULTS);
  const listIds = Object.fromEntries(SOURCES.map((s) => [s.id, new Set()]));

  log('content script loaded');

  // ---- one live copy per page -------------------------------------------
  // Reloading or updating the add-on leaves the old content script running in
  // open tabs, cut off from its settings, so it could keep skipping with no way
  // to switch it off. Each copy claims the page; a copy that finds a newer
  // claim, or that has lost its connection to the add-on, shuts itself down.

  const instanceId = `${Date.now()}-${Math.random()}`;
  document.documentElement.dataset.yasInstance = instanceId;

  const store = STORE.create({
    area: browser.storage.local,
    onChanged: browser.storage.onChanged,
    log,
  });
  const page = globalThis.YAS_PAGE.create({ document, sel: globalThis.YAS_SEL });
  page.removeStaleDots();
  const session = SESSION.create({
    page,
    clock: {
      now: () => Date.now(),
      setTimeout: (f, ms) => setTimeout(f, ms),
      clearTimeout: (id) => clearTimeout(id),
    },
    recordSkip: (track, verdict) => store.recordSkip(track, verdict, Date.now()),
    onChange: () => renderChip(),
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
      ok = Boolean(browser.runtime.id) && document.documentElement.dataset.yasInstance === instanceId;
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
    session.stop();
    chip.remove();
    log('old copy shut down');
  }

  // The session gets its own copies, so it can tell what changed.
  const sessionInputs = () => ({ settings: { ...settings }, listIds: { ...listIds } });

  // ---- marking rows before they play --------------------------------------

  function markRows() {
    if (!alive()) return;
    const active = settings.enabled && settings.markRows;
    const lists = VERDICT.listsFrom(settings, listIds);
    for (const row of page.rows()) {
      const verdict = active ? VERDICT.judgeArtists(row.artists, lists) : null;
      row.setMark(VERDICT.markFor(verdict));
    }
    page.setHideMarked(active && settings.hideMarked);
  }

  let markTimer = null;
  function scheduleMarkRows() {
    if (markTimer || dead) return;
    markTimer = setTimeout(() => {
      markTimer = null;
      markRows();
    }, MARK_ROWS_MS);
  }

  // ---- on-page status dot (switchable from the popup) ---------------------
  // A small coloured dot: green = playing, red = skipping, amber = paused by
  // the loop guard, grey = off. Hover shows details; click keeps them open.

  const chip = document.createElement('div');
  chip.id = 'yas-chip';
  const dot = document.createElement('button');
  dot.className = 'yas-dot';
  dot.title = 'AI Skip for YouTube Music';
  const wrap = document.createElement('div');
  wrap.className = 'yas-wrap';
  const panel = document.createElement('div');
  panel.className = 'yas-panel';
  const panelText = document.createElement('div');
  const copy = document.createElement('button');
  copy.className = 'yas-copy';
  copy.textContent = 'Copy debug info';
  panel.append(panelText, copy);
  wrap.append(panel);
  chip.append(wrap, dot);

  dot.addEventListener('click', () => chip.classList.toggle('yas-pinned'));
  copy.addEventListener('click', () => {
    const s = session.snapshot();
    const info = { track: s.track, labelHits: s.labelHits, verdict: s.verdict, queue: session.queueDebug() };
    navigator.clipboard.writeText(JSON.stringify(info, null, 2)).then(
      () => { copy.textContent = 'Copied'; },
      () => { copy.textContent = 'Could not copy'; },
    );
    setTimeout(() => { copy.textContent = 'Copy debug info'; }, 2000);
  });

  function labelText(s) {
    if (s.labelHits === null) return 'checking';
    if (!s.labelHits.length) return 'none found';
    return s.labelFound ? 'FOUND' : 'something similar found';
  }

  function renderChip() {
    if (!settings.debugBox) {
      chip.remove();
      return;
    }
    const s = session.snapshot();
    const t = s.track;
    const st = VERDICT.describe({
      enabled: settings.enabled,
      paused: s.paused,
      verdict: s.verdict,
      skipped: s.skipped,
      allowedByUser: s.allowedByUser,
      maxSkips: SESSION.MAX_SKIPS,
    });
    chip.dataset.status = t || st.code === 'off' ? st.code : 'off';
    let text;
    if (!t) {
      text = 'AI Skip for YouTube Music: running, waiting for a track';
    } else {
      const artists = t.artists
        .filter((a) => !a.combined)
        .map((a) => `${a.name}${a.channelId ? ' (id ok)' : ' (no id)'}`)
        .join(', ');
      text = `AI Skip for YouTube Music: ${st.dotText}\n${t.title}: ${artists || 'no artist read'}\nAI label: ${labelText(s)}`;
    }
    // Only touch the page when something changed.
    if (panelText.textContent !== text) panelText.textContent = text;
    if (!chip.isConnected) document.body.appendChild(chip);
  }

  // ---- settings and popup messages ---------------------------------------

  stopStore = store.onChange((change) => {
    if (!alive()) return;
    if (change.settings) Object.assign(settings, change.settings);
    if (change.listIds) Object.assign(listIds, change.listIds);
    // Judges again; switching back on gives the loop guard a fresh start.
    session.setInputs(sessionInputs());
    renderChip();
    markRows();
  });

  browser.runtime.onMessage.addListener((msg) => {
    if (msg?.type !== 'getState' || dead) return undefined;
    const s = session.snapshot();
    return Promise.resolve({
      track: s.track,
      verdict: s.verdict,
      allowedByUser: s.allowedByUser,
      skipped: s.skipped,
      paused: s.paused,
    });
  });

  // ---- start --------------------------------------------------------------

  function start() {
    renderChip();
    markRows();
    stopWatch = page.watch({
      barReady: () => {
        session.barReady();
        log('watching player bar');
      },
      barChanged: session.barChanged,
      rowsChanged: scheduleMarkRows,
      loadStart: session.loadStart,
      play: session.play,
      timeUpdate: session.timeUpdate,
      userNext: session.userNext,
    });
  }

  Promise.all([store.loadSettings(), store.loadListIds()]).then(
    ([stored, ids]) => {
      Object.assign(settings, stored);
      Object.assign(listIds, ids);
    },
    (err) => log('could not load settings, using defaults', err),
  ).then(() => {
    session.setInputs(sessionInputs());
    start();
  });
})();
