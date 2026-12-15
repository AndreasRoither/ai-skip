// AI Skip for YouTube Music: background script.
// Downloads the community lists once a day and hands them to ingest.js, which
// turns each file into the channel IDs the content script uses; store.js keeps
// them. Sources are defined in sources.js. Only lists switched on in the popup
// are downloaded; a list switched on is fetched right away, and one switched
// off keeps its last copy untouched.
//
// The lists are other people's files, fetched from a moving branch, so every
// download is treated as untrusted:
// - fixed HTTPS addresses, no redirects, no cookies, 30 s timeout, 10 MB cap;
// - ingest.js keeps only well-formed channel IDs and rejects implausible lists
//   (the old copy is kept);
// - one source failing never touches the others.
// The worst a bad list can do is get real artists skipped. The allowlist always
// wins over every list, and each skip in the history names its source.
'use strict';

const SOURCES = globalThis.YAS_SOURCES;
const INGEST = globalThis.YAS_INGEST;
const store = globalThis.YAS_STORE.create({
  area: browser.storage.local,
  onChanged: browser.storage.onChanged,
});
const ALARM = 'refresh-list';
const DAY_MS = 24 * 60 * 60 * 1000;
const TIMEOUT_MS = 30000;
const MAX_BYTES = 10 * 1024 * 1024;

// Reads a response as text, giving up once it passes the size cap.
async function readCapped(res) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > MAX_BYTES) {
      await reader.cancel();
      throw new Error('file too large');
    }
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}

// Downloads one file as text. Files shared by two sources are fetched once
// per refresh run.
async function download(url, cache) {
  if (cache.has(url)) return cache.get(url);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`download failed (HTTP ${res.status})`);
    const text = await readCapped(res);
    cache.set(url, text);
    return text;
  } finally {
    clearTimeout(timer);
  }
}

// Downloads, checks and stores one source; returns its new meta. On any
// failure nothing is stored and the old meta is kept with the error.
async function refreshSource(source, old, cache) {
  try {
    const main = await download(source.url, cache);
    // If the name-match file cannot be read the source fails as a whole: the
    // unsplit list is never used as a fallback.
    const nameMatched = source.nameMatchedUrl
      ? await download(source.nameMatchedUrl, cache)
      : undefined;
    const { ids, meta } = INGEST.ingest(source, { main, nameMatched }, old, Date.now());
    await store.saveListIds(source.id, ids);
    return meta;
  } catch (err) {
    return INGEST.failedMeta(old, err);
  }
}

let running = null;

const readSwitches = async () => (await store.loadSettings()).sources;

// Refreshes every source that is switched on, one after another. Concurrent
// calls share one run. The switches are read again before each source, so a
// list switched on while a run is in progress is still downloaded by that run,
// even if the run had already passed it.
function refreshAll() {
  if (running) return running;
  running = (async () => {
    const listMeta = await store.loadListMeta();
    const cache = new Map();
    const done = new Set();
    for (;;) {
      const switches = await readSwitches();
      const source = SOURCES.find((s) => !done.has(s.id) && globalThis.YAS_SOURCE_ON(s, switches));
      if (!source) break;
      done.add(source.id);
      listMeta[source.id] = await refreshSource(source, listMeta[source.id], cache);
      await store.saveListMeta(listMeta);
    }
    return listMeta;
  })().finally(() => { running = null; });
  return running;
}

async function refreshIfStale() {
  const listMeta = await store.loadListMeta();
  const switches = await readSwitches();
  const stale = SOURCES.some((s) => {
    if (!globalThis.YAS_SOURCE_ON(s, switches)) return false;
    const at = listMeta[s.id]?.fetchedAt;
    return !at || Date.now() - at > DAY_MS;
  });
  if (stale) await refreshAll();
}

function ensureAlarm() {
  browser.alarms.create(ALARM, { periodInMinutes: 24 * 60 });
}

browser.runtime.onInstalled.addListener(async () => {
  // A new version may define the lists differently, so stored copies are
  // dropped and downloaded again from scratch (see store.resetLists).
  await store.resetLists();
  ensureAlarm();
  refreshAll();
});
browser.runtime.onStartup.addListener(() => {
  ensureAlarm();
  refreshIfStale();
});
browser.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM) refreshAll();
});
browser.runtime.onMessage.addListener((msg) =>
  msg?.type === 'refreshList' ? refreshAll() : undefined,
);
// A list switched on in the popup is downloaded now, not at the next alarm. If
// a run is already going, it picks the list up itself (see refreshAll).
store.onChange(({ settings, previous }) => {
  if (!settings || !('sources' in settings)) return;
  const before = previous.settings.sources;
  const switchedOn = SOURCES.some((s) =>
    !globalThis.YAS_SOURCE_ON(s, before) && globalThis.YAS_SOURCE_ON(s, settings.sources));
  if (switchedOn) refreshAll();
});
