import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from './helpers/load.mjs';

const ctx = load(['extension/src/sources.js', 'extension/src/ingest.js']);
const { parseList, parseNameMatched, checkPlausible, ingest, failedMeta } = ctx.YAS_INGEST;
const plain = (x) => JSON.parse(JSON.stringify(x));
const sourceById = (id) => ({ ...ctx.YAS_SOURCES.find((s) => s.id === id) });

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 15);
// A well-formed channel ID: 'UC' plus 22 word characters.
const id = (n) => 'UC' + String(n).padStart(22, '0');
const ids = (from, count) => Array.from({ length: count }, (_, i) => id(from + i));

test('artists-json: keeps well-formed channel IDs once, in file order, with the updated date', () => {
  const text = JSON.stringify({
    updated: '2026-12-01',
    artists: [
      { name: 'A', channelId: id(1) },
      { name: 'B', channelId: id(2) },
      { name: 'A again', channelId: id(1) },
      { name: 'short', channelId: 'UC123' },
      { name: 'wrong prefix', channelId: 'UX' + '0'.repeat(22) },
      { name: 'bad char', channelId: 'UC' + '0'.repeat(21) + '!' },
      { name: 'padded', channelId: ` ${id(3)}` },
      { name: 'number', channelId: 42 },
      { name: 'none' },
      null,
    ],
  });
  assert.deepEqual(plain(parseList('artists-json', text)), { ids: [id(1), id(2)], listUpdated: '2026-12-01' });
});

test('artists-json: an updated value that is not a plain date is ignored', () => {
  for (const updated of ['2026-12-01T10:00:00Z', 'yesterday', 20261201, undefined]) {
    const text = JSON.stringify({ updated, artists: [{ channelId: id(1) }] });
    assert.equal(parseList('artists-json', text).listUpdated, null);
  }
});

test('artists-json: a file without an artists array throws', () => {
  for (const text of ['{}', '{"artists":{}}', '[]', 'null']) {
    assert.throws(() => parseList('artists-json', text), { message: 'unexpected file layout' });
  }
  assert.throws(() => parseList('artists-json', 'not json'));
});

test('ids-text: one ID per line, trimmed, comments read for the date only', () => {
  const text = [
    '! Title: AI channels',
    '!   Last updated:  2026-11-30  ',
    `${id(1)}\r`,
    `  ${id(2)}  `,
    id(1),
    '',
    `${id(3)} # trailing note`,
    'https://youtube.com/channel/' + id(4),
    `! ${id(5)}`,
  ].join('\n');
  assert.deepEqual(plain(parseList('ids-text', text)), { ids: [id(1), id(2)], listUpdated: '2026-11-30' });
});

test('abp-text: takes the ID from each href rule and the Last updated header', () => {
  const text = [
    '[Adblock Plus 2.0]',
    '! last updated: 2026-10-05',
    `youtube.com##a[href*="${id(1)}"]`,
    `music.youtube.com##ytmusic-responsive-list-item-renderer:has(a[href*="${id(2)}"])`,
    `youtube.com##a[href*="${id(1)}"]`,
    'youtube.com##a[href*="UCshort"]',
    id(3),
    '! Last updated: soon',
  ].join('\n');
  assert.deepEqual(plain(parseList('abp-text', text)), { ids: [id(1), id(2)], listUpdated: '2026-10-05' });
});

test('text formats: no Last updated header gives a null date', () => {
  assert.equal(parseList('ids-text', id(1)).listUpdated, null);
  assert.equal(parseList('abp-text', `##a[href*="${id(1)}"]`).listUpdated, null);
});

test('parseNameMatched: the well-formed IDs among yt values, at least 100 of them', () => {
  const yt = Object.fromEntries(ids(0, 100).map((v, i) => [`Artist ${i}`, v]));
  yt.Dup = id(0);
  yt.Broken = 'UC123';
  yt.Missing = null;
  const set = parseNameMatched(JSON.stringify({ yt }));
  assert.equal(set.size, 100);
  assert.ok(set.has(id(99)));
  assert.ok(!set.has('UC123'));
});

test('parseNameMatched: fewer than 100 IDs or a bad layout throws', () => {
  const yt = Object.fromEntries(ids(0, 99).map((v, i) => [`Artist ${i}`, v]));
  yt.Broken = 'UC123';
  assert.throws(() => parseNameMatched(JSON.stringify({ yt })), { message: 'name-match file looks broken' });
  for (const text of ['{}', '{"yt":"x"}', 'null']) {
    assert.throws(() => parseNameMatched(text), { message: 'unexpected file layout' });
  }
});

// Main file: 300 IDs; name-matched file: the last 120 of them plus 10 the main
// file does not have.
function ammitFiles() {
  const main = JSON.stringify({ updated: '2026-12-10', artists: ids(0, 300).map((channelId) => ({ channelId })) });
  const guessed = [...ids(180, 120), ...ids(1000, 10)];
  const nameMatched = JSON.stringify({ yt: Object.fromEntries(guessed.map((v, i) => [`n${i}`, v])) });
  return { main, nameMatched };
}

test('ingest: the direct source keeps only IDs not found by name', () => {
  const source = { ...sourceById('ammit'), minCount: 1 };
  const { ids: got, meta } = ingest(source, ammitFiles(), undefined, NOW);
  assert.deepEqual([...got], ids(0, 180));
  assert.deepEqual(plain(meta), { count: 180, listUpdated: '2026-12-10', fetchedAt: NOW, error: null });
});

test('ingest: the name-matched source keeps only IDs found by name that the main file lists', () => {
  const source = { ...sourceById('ammit-names'), minCount: 1 };
  const { ids: got, meta } = ingest(source, ammitFiles(), undefined, NOW);
  assert.deepEqual([...got], ids(180, 120));
  assert.equal(meta.count, 120);
});

test('ingest: a broken name-match file fails the source instead of using the unsplit list', () => {
  const source = { ...sourceById('ammit'), minCount: 1 };
  const files = { ...ammitFiles(), nameMatched: JSON.stringify({ yt: { a: id(1) } }) };
  assert.throws(() => ingest(source, files, undefined, NOW), { message: 'name-match file looks broken' });
  assert.throws(() => ingest(source, { main: files.main }, undefined, NOW));
});

test('ingest: a source without a name-match file ignores files.nameMatched', () => {
  const source = sourceById('cevval');
  const main = ids(0, 250).map((v) => `youtube.com##a[href*="${v}"]`).join('\n');
  const { ids: got, meta } = ingest(source, { main }, undefined, NOW);
  assert.equal(got.length, 250);
  assert.deepEqual(plain(meta), { count: 250, listUpdated: null, fetchedAt: NOW, error: null });
});

test('ingest: an implausible list throws', () => {
  const source = sourceById('cevval'); // minCount 200
  const main = ids(0, 199).map((v) => `##a[href*="${v}"]`).join('\n');
  assert.throws(() => ingest(source, { main }, undefined, NOW), { message: 'list looks broken (too few entries)' });
});

test('checkPlausible: below minCount or above 300000 IDs is broken', () => {
  const source = { minCount: 200 };
  assert.throws(() => checkPlausible(source, 199, undefined, NOW), { message: 'list looks broken (too few entries)' });
  checkPlausible(source, 200, undefined, NOW);
  checkPlausible(source, 300000, undefined, NOW);
  assert.throws(() => checkPlausible(source, 300001, undefined, NOW), {
    message: 'list looks broken (too many entries)',
  });
});

test('checkPlausible: against a recent good download, halving or doubling is rejected', () => {
  const source = { minCount: 1 };
  const old = { count: 1000, fetchedAt: NOW - DAY };
  assert.throws(() => checkPlausible(source, 499, old, NOW), {
    message: 'list shrank by more than half, kept the old one',
  });
  checkPlausible(source, 500, old, NOW);
  checkPlausible(source, 2000, old, NOW);
  assert.throws(() => checkPlausible(source, 2001, old, NOW), { message: 'list more than doubled, kept the old one' });
});

test('checkPlausible: size guards expire 30 days after the last good download', () => {
  const source = { minCount: 1 };
  const justInside = { count: 1000, fetchedAt: NOW - 30 * DAY + 1 };
  assert.throws(() => checkPlausible(source, 100, justInside, NOW), {
    message: 'list shrank by more than half, kept the old one',
  });
  const expired = { count: 1000, fetchedAt: NOW - 30 * DAY };
  checkPlausible(source, 100, expired, NOW);
  checkPlausible(source, 5000, expired, NOW);
});

test('checkPlausible: no guard without an old count or fetch time', () => {
  const source = { minCount: 1 };
  checkPlausible(source, 5000, { count: 0, fetchedAt: NOW - DAY }, NOW);
  checkPlausible(source, 5000, { count: 10, fetchedAt: null }, NOW);
  checkPlausible(source, 5000, { count: 10, fetchedAt: null, error: 'download timed out' }, NOW);
});

test('failedMeta: keeps the last good values and records the reason', () => {
  const old = { count: 1234, listUpdated: '2026-12-01', fetchedAt: NOW - DAY, error: null };
  assert.deepEqual(plain(failedMeta(old, new Error('download failed (HTTP 404)'))), {
    count: 1234,
    listUpdated: '2026-12-01',
    fetchedAt: NOW - DAY,
    error: 'download failed (HTTP 404)',
  });
});

test('failedMeta: a first failure has empty values', () => {
  assert.deepEqual(plain(failedMeta(undefined, new Error('file too large'))), {
    count: 0,
    listUpdated: null,
    fetchedAt: null,
    error: 'file too large',
  });
});

test('failedMeta: an aborted download reads as timed out; non-Error throws are stringified', () => {
  const abort = new DOMException('The operation was aborted.', 'AbortError');
  assert.equal(failedMeta(undefined, abort).error, 'download timed out');
  assert.equal(failedMeta(undefined, 'plain string').error, 'plain string');
});
