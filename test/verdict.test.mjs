import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from './helpers/load.mjs';

const ctx = load(['extension/src/sources.js', 'extension/src/verdict.js']);
const V = ctx.YAS_VERDICT;

// Plain values out of the vm realm.
const plain = (x) => JSON.parse(JSON.stringify(x));
const id = (c) => 'UC' + c.repeat(22);

const lists = (over = {}) => ({ allowed: [], blocked: [], switches: {}, listIds: {}, ...over });

test('listsFrom maps settings.sources to switches and passes listIds through', () => {
  const ids = { ammit: new Set([id('a')]) };
  const settings = { allowed: [{ name: 'A' }], blocked: [{ name: 'B' }], sources: { ammit: false }, enabled: true };
  const built = V.listsFrom(settings, ids);
  assert.equal(built.switches, settings.sources);
  assert.equal(built.listIds, ids);
  assert.equal(built.allowed, settings.allowed);
  assert.equal(built.blocked, settings.blocked);
  assert.deepEqual(Object.keys(built).sort(), ['allowed', 'blocked', 'listIds', 'switches']);
});

test('norm folds NFKC, case and whitespace; null and undefined give empty', () => {
  assert.equal(V.norm('  Ｄａｆｔ\tPUNK \n Band '), 'daft punk band');
  assert.equal(V.norm(null), '');
  assert.equal(V.norm(undefined), '');
});

test('cleanEntry trims and caps names, rejects empty or non-string names', () => {
  assert.deepEqual(plain(V.cleanEntry({ name: '  Foo  ', channelId: id('a') })), { name: 'Foo', channelId: id('a') });
  assert.equal(V.cleanEntry({ name: '   ' }), null);
  assert.equal(V.cleanEntry({ name: 42 }), null);
  assert.equal(V.cleanEntry(null), null);
  assert.equal(V.cleanEntry({ name: 'x'.repeat(250) }).name.length, 200);
});

test('cleanEntry keeps only well-formed channel IDs', () => {
  assert.equal(V.cleanEntry({ name: 'A', channelId: 'UC' + 'a'.repeat(21) }).channelId, null); // 23 chars
  assert.equal(V.cleanEntry({ name: 'A', channelId: 'UC' + 'a'.repeat(23) }).channelId, null); // 25 chars
  assert.equal(V.cleanEntry({ name: 'A', channelId: 'XX' + 'a'.repeat(22) }).channelId, null);
  assert.equal(V.cleanEntry({ name: 'A', channelId: 123 }).channelId, null);
  assert.equal(V.cleanEntry({ name: 'A', channelId: 'UC' + 'a-_9'.repeat(5) + 'zz' }).channelId, 'UC' + 'a-_9'.repeat(5) + 'zz');
});

test('matches: channel IDs beat names when both sides have one', () => {
  assert.equal(V.matches({ name: 'Same', channelId: id('a') }, { name: 'Same', channelId: id('b') }), false);
  assert.equal(V.matches({ name: 'Old name', channelId: id('a') }, { name: 'New name', channelId: id('a') }), true);
});

test('matches: name fallback when either side lacks a channel ID', () => {
  assert.equal(V.matches({ name: 'The  Band', channelId: null }, { name: 'the band', channelId: id('a') }), true);
  assert.equal(V.matches({ name: 'Ｂａｎｄ', channelId: id('a') }, { name: ' band ', channelId: null }), true);
  assert.equal(V.matches({ name: 'Band', channelId: null }, { name: 'Bandit', channelId: null }), false);
  assert.equal(V.inList([{ name: 'X', channelId: null }, { name: 'Band', channelId: null }], { name: 'BAND' }), true);
  assert.equal(V.inList([], { name: 'Band' }), false);
});

test('judgeArtists: allowlist beats blocklist beats sources', () => {
  const a = { name: 'Alpha', channelId: id('a') };
  const b = { name: 'Beta', channelId: id('b') };
  const listIds = { ammit: new Set([id('a'), id('b')]) };
  const blocked = [{ name: 'beta', channelId: null }];

  assert.deepEqual(plain(V.judgeArtists([a, b], lists({ blocked, listIds, allowed: [{ name: 'alpha', channelId: null }] }))), { allowed: true });
  assert.deepEqual(plain(V.judgeArtists([a, b], lists({ blocked, listIds }))), {
    kind: 'blocked', reason: 'You blocked Beta', culprit: b,
  });
  assert.deepEqual(plain(V.judgeArtists([a, b], lists({ listIds }))), {
    kind: 'community', source: 'ammit', reason: 'Alpha is on the Ammit merged list', culprit: a,
  });
  assert.equal(V.judgeArtists([a, b], lists()), null);
});

test('judgeArtists: sources apply in registry order and only when switched on', () => {
  const a = { name: 'Alpha', channelId: id('a') };
  const b = { name: 'Beta', channelId: id('b') };
  const listIds = { cevval: new Set([id('a')]), ammit: new Set([id('b')]) };
  const first = V.judgeArtists([a, b], lists({ listIds }));
  assert.equal(first.source, 'ammit');
  assert.equal(first.culprit.name, 'Beta');

  const off = V.judgeArtists([a, b], lists({ listIds, switches: { ammit: false } }));
  assert.deepEqual(plain(off), { kind: 'community', source: 'cevval', reason: 'Alpha is on the Cevval list', culprit: a });
});

test('judgeArtists: defaultOff source is ignored until switched on', () => {
  const a = { name: 'Alpha', channelId: id('a') };
  const listIds = { mankidev: new Set([id('a')]) };
  assert.equal(V.judgeArtists([a], lists({ listIds })), null);
  assert.equal(V.judgeArtists([a], lists({ listIds, switches: { mankidev: true } })).reason, 'Alpha is on the mankidev crawler list');
});

test('judgeArtists: sources need a channel ID; missing sets count as empty', () => {
  const noId = { name: 'Alpha', channelId: null };
  assert.equal(V.judgeArtists([noId], lists({ listIds: { ammit: new Set([id('a')]) } })), null);
  assert.equal(V.judgeArtists([{ name: 'A', channelId: id('a') }], lists({ listIds: {} })), null);
});

test('decide: artist verdict wins over the label; allowed suppresses the label', () => {
  const a = { name: 'Alpha', channelId: id('a') };
  const label = { found: true, skipLabel: true };

  const allowed = V.decide({ title: 't', artists: [a] }, lists({ allowed: [{ name: 'Alpha', channelId: null }] }), label);
  assert.deepEqual(plain(allowed), { verdict: null, allowedByUser: true });

  const blocked = V.decide({ title: 't', artists: [a] }, lists({ blocked: [{ name: 'Alpha', channelId: null }] }), label);
  assert.equal(blocked.verdict.kind, 'blocked');
  assert.equal(blocked.allowedByUser, false);
});

test('decide: label verdict only with skipLabel on and the label found', () => {
  const combined = { name: 'Alpha & Beta', channelId: null, combined: true };
  const a = { name: 'Alpha', channelId: id('a') };
  const track = { title: 't', artists: [combined, a] };

  assert.deepEqual(plain(V.decide(track, lists(), { found: true, skipLabel: true })), {
    verdict: { kind: 'label', reason: "YouTube's AI label", culprit: a },
    allowedByUser: false,
  });
  assert.deepEqual(plain(V.decide(track, lists(), { found: true, skipLabel: false })), { verdict: null, allowedByUser: false });
  assert.deepEqual(plain(V.decide(track, lists(), { found: false, skipLabel: true })), { verdict: null, allowedByUser: false });
});

test('decide: label culprit is null when only combined artists exist', () => {
  const track = { title: 't', artists: [{ name: 'A & B', channelId: null, combined: true }] };
  assert.equal(V.decide(track, lists(), { found: true, skipLabel: true }).verdict.culprit, null);
});

test('markFor maps verdicts to row marks', () => {
  assert.equal(V.markFor({ kind: 'blocked', reason: 'r' }), 'BLOCKED');
  assert.equal(V.markFor({ kind: 'community', reason: 'r' }), 'AI');
  assert.equal(V.markFor({ kind: 'label', reason: 'r' }), 'AI');
  assert.equal(V.markFor({ allowed: true }), null);
  assert.equal(V.markFor(null), null);
});

test('describe: every branch, dot and popup wording', () => {
  const base = { enabled: true, paused: false, verdict: null, skipped: false, allowedByUser: false, maxSkips: 5 };
  const verdict = { kind: 'blocked', reason: 'You blocked X' };
  const d = (over) => plain(V.describe({ ...base, ...over }));

  // Off wins over everything else.
  assert.deepEqual(d({ enabled: false, paused: true, verdict }), { code: 'off', dotText: 'off', popupText: 'Skipping is off' });
  assert.deepEqual(d({ paused: true, verdict, maxSkips: 7 }), {
    code: 'paused', dotText: 'stopped after 7 AI tracks in a row', popupText: 'Stopped: too many AI tracks in a row',
  });
  assert.deepEqual(d({ verdict, allowedByUser: true }), { code: 'skip', dotText: 'skip (You blocked X)', popupText: 'Skipping: You blocked X' });
  assert.deepEqual(d({ verdict, skipped: true }), { code: 'skip', dotText: 'skip (You blocked X)', popupText: 'Skipped: You blocked X' });
  assert.deepEqual(d({ allowedByUser: true }), { code: 'play', dotText: 'play (allowed by you)', popupText: 'Allowed by you' });
  assert.deepEqual(d({}), { code: 'play', dotText: 'play', popupText: 'Allowed' });
});

test('historyAction: every branch', () => {
  const who = { name: 'Alpha', channelId: id('a') };
  const blockedList = { blocked: [{ name: 'alpha', channelId: null }], allowed: [] };
  const allowedList = { blocked: [], allowed: [{ name: 'Other', channelId: id('a') }] };
  const empty = { blocked: [], allowed: [] };

  assert.equal(V.historyAction({ kind: 'blocked', culprit: who }, blockedList), 'unblock');
  // Blocked once, since unblocked: nothing to offer.
  assert.equal(V.historyAction({ kind: 'blocked', culprit: who }, empty), null);
  assert.equal(V.historyAction({ kind: 'blocked', culprit: who }, allowedList), 'allowed');
  assert.equal(V.historyAction({ kind: 'community', culprit: who }, empty), 'allow');
  assert.equal(V.historyAction({ kind: 'label', culprit: who }, blockedList), 'allow');
  assert.equal(V.historyAction({ kind: 'community', culprit: who }, allowedList), 'allowed');
  assert.equal(V.historyAction({ kind: 'label', culprit: null }, empty), null);
  assert.equal(V.historyAction({ kind: 'blocked' }, blockedList), null);
});

