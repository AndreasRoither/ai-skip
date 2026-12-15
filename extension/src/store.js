// AI Skip for YouTube Music: storage of settings, lists, skip history and
// downloaded source lists.
//
// Hides every storage key and its value shape, every default, the history
// shape and cap, the per-Source channel ID keys, list meta, the cleanup of old
// keys and how storage changes are delivered. Nothing else in the add-on talks
// to browser.storage. The keys and shapes are the ones earlier versions wrote,
// so existing installs keep their data.
'use strict';

(() => {
  // verdict.js always loads before this file (manifest, popup.html,
  // backup.html, tests), so it can be read once here.
  const VERDICT = globalThis.YAS_VERDICT;

  const freeze = (value) => {
    for (const inner of Object.values(value)) {
      if (inner && typeof inner === 'object') freeze(inner);
    }
    return Object.freeze(value);
  };

  // The eleven settings and their values on a fresh install.
  const DEFAULTS = freeze({
    enabled: true,
    youtube: true,
    debugBox: true,
    holdStart: true,
    skipAhead: true,
    markRows: true,
    hideMarked: false,
    skipLabel: true,
    sources: {}, // per-list switches; a list not mentioned here uses its default
    blocked: [],
    allowed: [],
  });

  // The popup's on/off Switches, in the order the popup shows them.
  const SWITCHES = Object.freeze([
    'enabled', 'youtube', 'skipLabel', 'debugBox', 'markRows', 'hideMarked', 'holdStart', 'skipAhead',
  ]);

  const HISTORY_MAX = 30;
  const LISTS = ['blocked', 'allowed'];
  // Keys used before 0.4.0, removed by resetLists.
  const LEGACY_KEYS = ['communityIds', 'communityMeta', 'skipCommunity'];

  // Storage key holding one Source's channel IDs.
  const idsKey = (id) => `ids_${id}`;

  // A fresh, unfrozen copy of a setting's default, so callers may change it.
  const defaultOf = (key) => structuredClone(DEFAULTS[key]);
  const freshDefaults = () => structuredClone(DEFAULTS);

  // Runs tasks one after another. A failed task rejects its own promise but
  // never stops the ones queued after it.
  function serial() {
    let tail = Promise.resolve();
    return (task) => {
      const run = tail.then(task);
      tail = run.catch(() => {});
      return run;
    };
  }

  function checkList(listName) {
    if (!LISTS.includes(listName)) throw new TypeError(`unknown list: ${listName}`);
  }

  // Adds the usable entries of `incoming` to `current` (in place), skipping
  // ones already there. Returns how many were added.
  function merge(current, incoming) {
    const { cleanEntry, inList } = VERDICT;
    let added = 0;
    for (const raw of incoming) {
      const entry = cleanEntry(raw);
      if (!entry || inList(current, entry)) continue;
      current.push(entry);
      added += 1;
    }
    return added;
  }

  // area: browser.storage.local (or a stand-in with get/set/remove);
  // onChanged: browser.storage.onChanged; log(...args): optional, used for
  // failures nobody waits on. Returns the store.
  function create({ area, onChanged, log = () => {} }) {
    const sources = () => globalThis.YAS_SOURCES;
    // List and Switch edits read the stored value and write it back; queued so
    // two quick clicks never overwrite each other.
    const editQueue = serial();
    // Several skips can be recorded at once (a jump over a run of AI tracks);
    // they are written one after another so none is lost.
    const historyQueue = serial();

    // -> Promise of all ten settings; a setting never stored gets its default.
    // Rejects when storage cannot be read.
    const loadSettings = () => area.get(freshDefaults());

    // patch: some of the ten settings. Throws a TypeError at once for any other
    // key, before anything is written. -> Promise resolved once written.
    function saveSettings(patch) {
      for (const key of Object.keys(patch)) {
        if (!Object.hasOwn(DEFAULTS, key)) throw new TypeError(`unknown setting: ${key}`);
      }
      return area.set({ ...patch });
    }

    // Switches one Source on or off, keeping the other Sources' Switches.
    const setSourceSwitch = (sourceId, on) =>
      editQueue(async () => {
        const stored = await area.get({ sources: {} });
        await area.set({ sources: { ...stored.sources, [sourceId]: on } });
      });

    // listName: 'blocked' | 'allowed'. Appends a cleaned Entry for the Artist
    // unless it is unusable or already listed. -> Promise<boolean> whether it
    // was added.
    function addToList(listName, artist) {
      checkList(listName);
      return editQueue(async () => {
        const entry = VERDICT.cleanEntry(artist);
        if (!entry) return false;
        const list = (await area.get({ [listName]: [] }))[listName];
        if (VERDICT.inList(list, entry)) return false;
        await area.set({ [listName]: [...list, entry] });
        return true;
      });
    }

    // Removes every Entry of the list that matches the Artist. -> Promise.
    function removeFromList(listName, artist) {
      checkList(listName);
      return editQueue(async () => {
        const { matches } = VERDICT;
        const list = (await area.get({ [listName]: [] }))[listName];
        await area.set({ [listName]: list.filter((e) => !matches(e, artist)) });
      });
    }

    // Restores a backup: adds the usable, not yet listed entries of each list.
    // -> Promise<{ blocked, allowed }> how many were added to each.
    const mergeIntoLists = (incoming) =>
      editQueue(async () => {
        const { blocked, allowed } = await area.get({ blocked: [], allowed: [] });
        const added = {
          blocked: merge(blocked, incoming.blocked || []),
          allowed: merge(allowed, incoming.allowed || []),
        };
        await area.set({ blocked, allowed });
        return added;
      });

    // -> Promise<{ [sourceId]: Set<channelId> }> with a Set for every Source
    // (empty when never downloaded). Rejects when storage cannot be read.
    async function loadListIds() {
      const defaults = Object.fromEntries(sources().map((s) => [idsKey(s.id), []]));
      const stored = await area.get(defaults);
      return Object.fromEntries(sources().map((s) => [s.id, new Set(stored[idsKey(s.id)] || [])]));
    }

    // Stores one Source's channel IDs (an array). -> Promise.
    const saveListIds = (sourceId, ids) => area.set({ [idsKey(sourceId)]: ids });

    // -> Promise<{ [sourceId]: { count, listUpdated, fetchedAt, error } }>.
    const loadListMeta = async () => (await area.get({ listMeta: {} })).listMeta;
    const saveListMeta = (meta) => area.set({ listMeta: meta });

    // -> Promise of the skip History, newest first.
    const loadHistory = async () => (await area.get({ history: [] })).history;

    // Records one Skip at time `now`. Never rejects: a failed write is logged
    // and the next one still happens. -> Promise resolved once handled.
    const recordSkip = (track, verdict, now) =>
      historyQueue(async () => {
        const { history } = await area.get({ history: [] });
        history.unshift({
          time: now,
          title: track.title,
          artists: track.artists,
          kind: verdict.kind,
          source: verdict.source || null,
          reason: verdict.reason,
          culprit: verdict.culprit,
        });
        await area.set({ history: history.slice(0, HISTORY_MAX) });
      }).catch((err) => log('could not save skip history', err));

    // Empties the History. -> Promise.
    const clearHistory = () => historyQueue(() => area.set({ history: [] }));

    // A new version may define the lists differently (0.5.0 split Ammit's in
    // two), so stored copies are dropped and downloaded again from scratch. This
    // also resets the size-change guards, which would otherwise reject the split.
    const resetLists = () =>
      area.remove([...LEGACY_KEYS, 'listMeta', ...sources().map((s) => idsKey(s.id))]);

    // fn(change) runs once per change to local storage, whatever changed:
    // { settings, previous: { settings }, listIds, listMeta, history }, each
    // null when untouched. settings / previous.settings hold only the changed
    // settings (new and old value; a missing value is its default); listIds
    // only the changed Sources (a removed list is an empty Set). -> unsubscribe.
    function onChange(fn) {
      const listener = (changes, areaName) => {
        if (areaName !== 'local') return;
        let settings = null;
        let previous = null;
        for (const key of Object.keys(DEFAULTS)) {
          const change = changes[key];
          if (!change) continue;
          settings ??= {};
          previous ??= {};
          settings[key] = change.newValue ?? defaultOf(key);
          previous[key] = change.oldValue ?? defaultOf(key);
        }
        let listIds = null;
        for (const source of sources()) {
          const change = changes[idsKey(source.id)];
          if (!change) continue;
          listIds ??= {};
          listIds[source.id] = new Set(change.newValue || []);
        }
        fn({
          settings,
          previous: { settings: previous },
          listIds,
          listMeta: changes.listMeta ? changes.listMeta.newValue ?? {} : null,
          history: changes.history ? changes.history.newValue ?? [] : null,
        });
      };
      onChanged.addListener(listener);
      return () => onChanged.removeListener(listener);
    }

    return Object.freeze({
      loadSettings,
      saveSettings,
      setSourceSwitch,
      addToList,
      removeFromList,
      mergeIntoLists,
      loadListIds,
      saveListIds,
      loadListMeta,
      saveListMeta,
      loadHistory,
      recordSkip,
      clearHistory,
      resetLists,
      onChange,
    });
  }

  globalThis.YAS_STORE = Object.freeze({ DEFAULTS, SWITCHES, HISTORY_MAX, create });
})();
