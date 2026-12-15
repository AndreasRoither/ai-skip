import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load } from './helpers/load.mjs';
import { fakeStorage } from './helpers/storage.mjs';

const ctx = load(['extension/src/sources.js', 'extension/src/verdict.js', 'extension/src/store.js']);
const { YAS_STORE } = ctx;

const plain = (x) => JSON.parse(JSON.stringify(x));
const id = (c) => `UC${c.repeat(22)}`;
// Lets storage events (delivered in a microtask, like Firefox) arrive.
const settle = () => new Promise((resolve) => setImmediate(resolve));
const isTypeError = (err) => err?.name === 'TypeError';

function setup(initial = {}, extra = {}) {
  const storage = fakeStorage(initial);
  const store = YAS_STORE.create({ area: storage.area, onChanged: storage.onChanged, ...extra });
  return { storage, store };
}

// What an install of today's version has in storage.
const TODAY = {
  enabled: false,
  debugBox: false,
  holdStart: true,
  skipAhead: false,
  markRows: true,
  hideMarked: true,
  skipLabel: false,
  sources: { mankidev: true, cevval: false },
  blocked: [{ name: 'Fake Band', channelId: id('a') }],
  allowed: [{ name: 'Real Singer', channelId: null }],
  history: [{
    time: 1700000000000, title: 'Song', artists: [{ name: 'Fake Band', channelId: id('a') }],
    kind: 'blocked', source: null, reason: 'You blocked Fake Band',
    culprit: { name: 'Fake Band', channelId: id('a') },
  }],
  listMeta: { ammit: { count: 1500, listUpdated: '2026-01-02', fetchedAt: 1700000000000, error: null } },
  ids_ammit: [id('b'), id('c')],
  ids_cevval: [id('d')],
  communityIds: ['old'],
};

test('DEFAULTS, SWITCHES and HISTORY_MAX keep today\'s values', () => {
  assert.deepEqual(plain(YAS_STORE.DEFAULTS), {
    enabled: true, youtube: true, debugBox: true, holdStart: true, skipAhead: true, markRows: true,
    hideMarked: false, skipLabel: true, sources: {}, blocked: [], allowed: [],
  });
  assert.deepEqual([...YAS_STORE.SWITCHES],
    ['enabled', 'youtube', 'skipLabel', 'debugBox', 'markRows', 'hideMarked', 'holdStart', 'skipAhead']);
  assert.equal(YAS_STORE.HISTORY_MAX, 30);
});

test('loadSettings fills settings never stored with their defaults and returns only the eleven keys', async () => {
  const { store } = setup({ enabled: false, blocked: [{ name: 'X', channelId: null }], history: [1] });
  const settings = await store.loadSettings();
  assert.deepEqual(plain(settings), {
    ...plain(YAS_STORE.DEFAULTS), enabled: false, blocked: [{ name: 'X', channelId: null }],
  });
});

test('loadSettings hands out copies: changing them never changes the defaults', async () => {
  const { store } = setup();
  const first = await store.loadSettings();
  first.blocked.push({ name: 'X', channelId: null });
  first.sources.ammit = false;
  const second = await store.loadSettings();
  assert.deepEqual(plain(second.blocked), []);
  assert.deepEqual(plain(second.sources), {});
  assert.deepEqual(plain(YAS_STORE.DEFAULTS.blocked), []);
});

test('an install of today\'s version keeps its settings, lists, IDs, meta and history', async () => {
  const { store } = setup(TODAY);
  const settings = await store.loadSettings();
  // Today's installs predate the youtube switch: it reads as on.
  assert.equal(settings.youtube, true);
  for (const key of Object.keys(YAS_STORE.DEFAULTS)) {
    if (key !== 'youtube') assert.deepEqual(plain(settings[key]), TODAY[key], key);
  }
  const ids = await store.loadListIds();
  assert.deepEqual([...ids.ammit], TODAY.ids_ammit);
  assert.deepEqual([...ids.cevval], TODAY.ids_cevval);
  assert.deepEqual([...ids.mankidev], []);
  assert.deepEqual(Object.keys(ids).sort(), [...ctx.YAS_SOURCES.map((s) => s.id)].sort());
  assert.deepEqual(plain(await store.loadListMeta()), TODAY.listMeta);
  assert.deepEqual(plain(await store.loadHistory()), TODAY.history);
});

test('empty storage reads as empty IDs, meta and history', async () => {
  const { store } = setup();
  const ids = await store.loadListIds();
  for (const source of ctx.YAS_SOURCES) assert.equal(ids[source.id].size, 0, source.id);
  assert.deepEqual(plain(await store.loadListMeta()), {});
  assert.deepEqual(plain(await store.loadHistory()), []);
});

test('loadSettings and loadListIds reject when storage cannot be read', async () => {
  const fail = () => Promise.reject(new Error('broken'));
  const store = YAS_STORE.create({
    area: { get: fail, set: fail, remove: fail },
    onChanged: fakeStorage().onChanged,
  });
  await assert.rejects(store.loadSettings(), /broken/);
  await assert.rejects(store.loadListIds(), /broken/);
});

test('saveSettings writes known settings and throws a TypeError at once for any other key', async () => {
  const { storage, store } = setup();
  await store.saveSettings({ enabled: false, hideMarked: true });
  assert.equal(storage.dump().enabled, false);
  assert.equal(storage.dump().hideMarked, true);
  assert.throws(() => store.saveSettings({ markRows: false, history: [] }), isTypeError);
  assert.throws(() => store.saveSettings({ listMeta: {} }), isTypeError);
  assert.throws(() => store.saveSettings({ ids_ammit: [] }), isTypeError);
  await settle();
  // Nothing from the rejected patches was written, not even its valid part.
  assert.equal('markRows' in storage.dump(), false);
  assert.equal('history' in storage.dump(), false);
});

test('setSourceSwitch keeps the other sources\' switches', async () => {
  const { storage, store } = setup({ sources: { mankidev: true, cevval: false } });
  await store.setSourceSwitch('ammit', false);
  assert.deepEqual(storage.dump().sources, { mankidev: true, cevval: false, ammit: false });
  await store.setSourceSwitch('mankidev', false);
  assert.deepEqual(storage.dump().sources, { mankidev: false, cevval: false, ammit: false });
});

test('two quick source switches both land', async () => {
  const { storage, store } = setup();
  await Promise.all([store.setSourceSwitch('ammit', false), store.setSourceSwitch('mankidev', true)]);
  assert.deepEqual(storage.dump().sources, { ammit: false, mankidev: true });
});

test('addToList appends a cleaned entry and refuses duplicates by channel ID and by name', async () => {
  const { storage, store } = setup({ blocked: [{ name: 'Fake Band', channelId: id('a') }] });
  // Same channel, other name: already listed.
  assert.equal(await store.addToList('blocked', { name: 'Renamed', channelId: id('a') }), false);
  // No channel ID on the new one: names decide, after normalising.
  assert.equal(await store.addToList('blocked', { name: '  FAKE   band ', channelId: null }), false);
  // Same name but both have different channel IDs: a different artist.
  assert.equal(await store.addToList('blocked', { name: 'Fake Band', channelId: id('b') }), true);
  // Extra fields dropped, name trimmed, malformed channel ID turned into null.
  assert.equal(await store.addToList('blocked', { name: ' New One ', channelId: 'UCshort', extra: 1 }), true);
  assert.deepEqual(storage.dump().blocked, [
    { name: 'Fake Band', channelId: id('a') },
    { name: 'Fake Band', channelId: id('b') },
    { name: 'New One', channelId: null },
  ]);
});

test('addToList rejects unusable artists without writing', async () => {
  const { storage, store } = setup();
  assert.equal(await store.addToList('allowed', null), false);
  assert.equal(await store.addToList('allowed', { name: '   ' }), false);
  assert.equal(await store.addToList('allowed', { name: 42, channelId: id('a') }), false);
  assert.equal('allowed' in storage.dump(), false);
  assert.throws(() => store.addToList('sources', { name: 'X' }), isTypeError);
});

test('two quick adds to a list keep both entries', async () => {
  const { storage, store } = setup();
  const results = await Promise.all([
    store.addToList('allowed', { name: 'One', channelId: null }),
    store.addToList('allowed', { name: 'Two', channelId: null }),
    store.addToList('allowed', { name: 'one', channelId: null }),
  ]);
  assert.deepEqual(results, [true, true, false]);
  assert.deepEqual(storage.dump().allowed.map((e) => e.name), ['One', 'Two']);
});

test('removeFromList removes every matching entry and leaves the rest', async () => {
  const { storage, store } = setup({
    blocked: [
      { name: 'Fake Band', channelId: null },
      { name: 'Other', channelId: id('a') },
      { name: 'fake  band', channelId: id('b') },
      { name: 'Keep', channelId: null },
    ],
    allowed: [{ name: 'Fake Band', channelId: null }],
  });
  await store.removeFromList('blocked', { name: 'Fake Band', channelId: null });
  assert.deepEqual(storage.dump().blocked, [
    { name: 'Other', channelId: id('a') },
    { name: 'Keep', channelId: null },
  ]);
  // By channel ID even when the name differs.
  await store.removeFromList('blocked', { name: 'Whatever', channelId: id('a') });
  assert.deepEqual(storage.dump().blocked, [{ name: 'Keep', channelId: null }]);
  assert.deepEqual(storage.dump().allowed, [{ name: 'Fake Band', channelId: null }]);
});

test('mergeIntoLists adds only new usable entries and counts them per list', async () => {
  const { storage, store } = setup({
    blocked: [{ name: 'Old', channelId: id('a') }],
    allowed: [{ name: 'Friend', channelId: null }],
  });
  const added = await store.mergeIntoLists({
    blocked: [
      { name: 'Old renamed', channelId: id('a') },
      { name: 'New', channelId: id('b') },
      { name: 'new', channelId: null },
      { name: '' },
      null,
      { name: 'Another', channelId: null },
    ],
    allowed: [{ name: 'FRIEND', channelId: id('c') }],
  });
  assert.deepEqual(plain(added), { blocked: 2, allowed: 0 });
  assert.deepEqual(storage.dump().blocked, [
    { name: 'Old', channelId: id('a') },
    { name: 'New', channelId: id('b') },
    { name: 'Another', channelId: null },
  ]);
  assert.deepEqual(storage.dump().allowed, [{ name: 'Friend', channelId: null }]);
});

const track = (title) => ({ title, artists: [{ name: `${title} artist`, channelId: null }] });
const verdict = (name) => ({ kind: 'community', source: 'Cevval list', reason: `${name} is on the Cevval list`, culprit: { name, channelId: id('z') } });

test('recordSkip writes today\'s entry shape', async () => {
  const { storage, store } = setup();
  await store.recordSkip(track('A'), { kind: 'blocked', reason: 'You blocked X', culprit: { name: 'X', channelId: null } }, 1234);
  assert.deepEqual(storage.dump().history, [{
    time: 1234,
    title: 'A',
    artists: [{ name: 'A artist', channelId: null }],
    kind: 'blocked',
    source: null,
    reason: 'You blocked X',
    culprit: { name: 'X', channelId: null },
  }]);
});

test('three skips recorded at once are all kept, newest first', async () => {
  const { storage, store } = setup({ history: TODAY.history });
  store.recordSkip(track('A'), verdict('a'), 1);
  store.recordSkip(track('B'), verdict('b'), 2);
  await store.recordSkip(track('C'), verdict('c'), 3);
  const history = storage.dump().history;
  assert.deepEqual(history.map((h) => h.title), ['C', 'B', 'A', 'Song']);
  assert.equal(history[0].source, 'Cevval list');
});

test('history is capped at 30, dropping the oldest', async () => {
  const old = Array.from({ length: 30 }, (_, i) => ({ ...TODAY.history[0], title: `old ${i}` }));
  const { storage, store } = setup({ history: old });
  await store.recordSkip(track('new'), verdict('n'), 5);
  const history = storage.dump().history;
  assert.equal(history.length, 30);
  assert.equal(history[0].title, 'new');
  assert.equal(history[29].title, 'old 28');
});

test('a failed history write is logged, never rejects, and the next write still happens', async () => {
  const storage = fakeStorage();
  let failures = 1;
  const area = {
    get: (k) => storage.area.get(k),
    remove: (k) => storage.area.remove(k),
    set: (items) => (failures-- > 0 ? Promise.reject(new Error('quota')) : storage.area.set(items)),
  };
  const logged = [];
  const store = YAS_STORE.create({ area, onChanged: storage.onChanged, log: (...args) => logged.push(args) });
  const first = store.recordSkip(track('A'), verdict('a'), 1);
  const second = store.recordSkip(track('B'), verdict('b'), 2);
  await first; // must resolve, not reject
  await second;
  assert.equal(logged.length, 1);
  assert.equal(logged[0][0], 'could not save skip history');
  assert.match(String(logged[0][1]), /quota/);
  assert.deepEqual(storage.dump().history.map((h) => h.title), ['B']);
});

test('recordSkip without a log still never rejects', async () => {
  const fail = () => Promise.reject(new Error('broken'));
  const store = YAS_STORE.create({ area: { get: fail, set: fail, remove: fail }, onChanged: fakeStorage().onChanged });
  await store.recordSkip(track('A'), verdict('a'), 1);
});

test('clearHistory empties the history after pending skips are written', async () => {
  const { storage, store } = setup({ history: TODAY.history });
  store.recordSkip(track('A'), verdict('a'), 1);
  await store.clearHistory();
  assert.deepEqual(storage.dump().history, []);
});

test('list IDs and list meta are stored under today\'s keys', async () => {
  const { storage, store } = setup();
  await store.saveListIds('cevval', [id('a'), id('b')]);
  const meta = { cevval: { count: 2, listUpdated: null, fetchedAt: 9, error: null } };
  await store.saveListMeta(meta);
  assert.deepEqual(storage.dump(), { ids_cevval: [id('a'), id('b')], listMeta: meta });
  assert.deepEqual([...(await store.loadListIds()).cevval], [id('a'), id('b')]);
});

test('resetLists removes exactly the legacy keys, listMeta and every source\'s IDs', async () => {
  const { storage, store } = setup({
    ...TODAY,
    communityMeta: {},
    skipCommunity: true,
    ids_mankidev: [id('e')],
    'ids_ammit-names': [id('f')],
    ids_aislist: [id('g')],
  });
  await store.resetLists();
  const left = storage.dump();
  // Settings, lists and history that were seeded stay; nothing else does.
  const kept = Object.keys(TODAY)
    .filter((key) => key !== 'listMeta' && key !== 'communityIds' && !key.startsWith('ids_'));
  assert.deepEqual(Object.keys(left).sort(), kept.sort());
  assert.deepEqual(left.blocked, TODAY.blocked);
  assert.deepEqual(left.history, TODAY.history);
});

test('onChange delivers one payload per event with new and old settings, defaults filling gaps', async () => {
  const { store } = setup({ enabled: true });
  const seen = [];
  store.onChange((c) => seen.push(plain(c)));
  await store.saveSettings({ enabled: false, blocked: [{ name: 'X', channelId: null }] });
  await settle();
  assert.deepEqual(seen, [{
    settings: { enabled: false, blocked: [{ name: 'X', channelId: null }] },
    previous: { settings: { enabled: true, blocked: [] } },
    listIds: null,
    listMeta: null,
    history: null,
  }]);
});

test('onChange reports a removed setting as its default', async () => {
  const { storage, store } = setup({ hideMarked: true, sources: { ammit: false } });
  const seen = [];
  store.onChange((c) => seen.push(plain(c)));
  await storage.area.remove(['hideMarked', 'sources']);
  await settle();
  assert.deepEqual(seen[0].settings, { hideMarked: false, sources: {} });
  assert.deepEqual(seen[0].previous.settings, { hideMarked: true, sources: { ammit: false } });
});

test('onChange delivers changed list IDs as Sets, a removed list as an empty Set', async () => {
  const { storage, store } = setup({ ids_ammit: [id('a')] });
  const seen = [];
  store.onChange((c) => seen.push(c));
  await store.saveListIds('cevval', [id('b'), id('c')]);
  await settle();
  await storage.area.remove('ids_ammit');
  await settle();
  assert.equal(seen.length, 2);
  assert.deepEqual(Object.keys(seen[0].listIds), ['cevval']);
  assert.deepEqual([...seen[0].listIds.cevval], [id('b'), id('c')]);
  assert.equal(seen[0].settings, null);
  assert.deepEqual(Object.keys(seen[1].listIds), ['ammit']);
  assert.equal(seen[1].listIds.ammit.size, 0);
  assert.ok(typeof seen[1].listIds.ammit.has === 'function');
});

test('onChange delivers list meta and history', async () => {
  const { storage, store } = setup({ listMeta: { a: 1 } });
  const seen = [];
  store.onChange((c) => seen.push(plain(c)));
  await store.saveListMeta({ cevval: { count: 3 } });
  await settle();
  await store.recordSkip(track('A'), verdict('a'), 7);
  await settle();
  await storage.area.remove('listMeta');
  await settle();
  assert.deepEqual(seen[0].listMeta, { cevval: { count: 3 } });
  assert.equal(seen[0].history, null);
  assert.equal(seen[1].history.length, 1);
  assert.equal(seen[1].history[0].title, 'A');
  assert.equal(seen[1].listMeta, null);
  assert.deepEqual(seen[2].listMeta, {});
});

test('onChange fires even for unrelated keys and stops after unsubscribe', async () => {
  const { storage, store } = setup();
  const seen = [];
  const stop = store.onChange((c) => seen.push(plain(c)));
  await storage.area.set({ somethingElse: 1 });
  await settle();
  assert.deepEqual(seen, [{ settings: null, previous: { settings: null }, listIds: null, listMeta: null, history: null }]);
  stop();
  await store.saveSettings({ enabled: false });
  await settle();
  assert.equal(seen.length, 1);
});

test('onChange ignores events from other storage areas', async () => {
  let listener;
  const onChanged = { addListener: (fn) => { listener = fn; }, removeListener: () => {} };
  const store = YAS_STORE.create({ area: fakeStorage().area, onChanged });
  const seen = [];
  store.onChange((c) => seen.push(c));
  listener({ enabled: { oldValue: true, newValue: false } }, 'sync');
  assert.equal(seen.length, 0);
  listener({ enabled: { oldValue: true, newValue: false } }, 'local');
  assert.equal(seen.length, 1);
});
