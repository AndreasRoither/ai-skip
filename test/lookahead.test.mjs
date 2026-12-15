import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from './helpers/load.mjs';

const ctx = load(['extension/src/sources.js', 'extension/src/verdict.js', 'extension/src/lookahead.js']);
const { plan, createLandingGuard } = ctx.YAS_LOOKAHEAD;

const plain = (x) => JSON.parse(JSON.stringify(x));

// Artists named 'ai*' are judged AI, 'ok*' allowed by the user, anything else gets no verdict.
const judge = (artists) => {
  const name = artists[0]?.name || '';
  if (name.startsWith('ai')) return { kind: 'blocked', reason: `You blocked ${name}`, culprit: artists[0] };
  if (name.startsWith('ok')) return { allowed: true };
  return null;
};
const item = (title, artist, extra = {}) => ({
  title,
  artists: [{ name: artist, channelId: null }],
  viaData: false,
  selected: false,
  ...extra,
});
const track = (title) => ({ title, artists: [{ name: 'x', channelId: null }] });
const opts = { max: 4 };

test('empty queue or no track is unusable', () => {
  assert.deepEqual(plain(plan([], track('A'), judge, opts)), {
    usable: false, items: 0, withIds: 0, current: -1, ai: [], landOn: null,
  });
  const r = plain(plan([item('A', 'x'), item('B', 'ai1')], null, judge, opts));
  assert.equal(r.usable, false);
  assert.equal(r.current, -1);
  assert.equal(r.items, 2);
});

test('single selected item with matching title is current, landing after the AI run', () => {
  const items = [
    item('A', 'x'),
    item('  Song   ONE ', 'x', { selected: true }),
    item('B', 'ai1'),
    item('C', 'ai2'),
    item('D', 'y'),
  ];
  const r = plain(plan(items, track('song one'), judge, opts));
  assert.equal(r.current, 1);
  assert.equal(r.usable, true);
  assert.equal(r.landOn, 'D');
  assert.deepEqual(r.ai.map((a) => a.title), ['B', 'C']);
  assert.equal(r.ai[0].verdict.reason, 'You blocked ai1');
  assert.deepEqual(r.ai[1].artists, [{ name: 'ai2', channelId: null }]);
});

test('selected item whose title differs from the track is unusable', () => {
  const items = [item('A', 'x', { selected: true }), item('B', 'ai1'), item('C', 'y')];
  const r = plain(plan(items, track('B'), judge, opts));
  assert.equal(r.current, -1);
  assert.equal(r.usable, false);
  assert.deepEqual(r.ai, []);
});

test('more than one selected item is unusable even if one matches', () => {
  const items = [item('A', 'x', { selected: true }), item('B', 'ai1', { selected: true }), item('C', 'y')];
  assert.equal(plan(items, track('A'), judge, opts).current, -1);
});

test('no selection: a unique title match is current, duplicate titles are unusable', () => {
  const unique = [item('A', 'x'), item('B', 'ai1'), item('C', 'y')];
  const r = plain(plan(unique, track('a'), judge, opts));
  assert.equal(r.current, 0);
  assert.equal(r.usable, true);
  assert.equal(r.landOn, 'C');

  const dup = [item('A', 'x'), item('B', 'ai1'), item('A', 'z'), item('C', 'y')];
  const d = plain(plan(dup, track('A'), judge, opts));
  assert.equal(d.current, -1);
  assert.equal(d.usable, false);
});

test('AI run stops at an allowed verdict and at no verdict', () => {
  const allowedStop = [item('A', 'x', { selected: true }), item('B', 'ai1'), item('C', 'ok1'), item('D', 'ai2')];
  const r = plain(plan(allowedStop, track('A'), judge, opts));
  assert.deepEqual(r.ai.map((a) => a.title), ['B']);
  assert.equal(r.landOn, 'C');
  assert.equal(r.usable, true);

  const nullStop = [item('A', 'x', { selected: true }), item('B', 'y'), item('C', 'ai1')];
  const n = plain(plan(nullStop, track('A'), judge, opts));
  assert.deepEqual(n.ai, []);
  assert.equal(n.landOn, 'B');
  assert.equal(n.usable, false); // nothing to jump over
});

test('run of exactly max is usable, longer is unusable', () => {
  const build = (n) => [
    item('A', 'x', { selected: true }),
    ...Array.from({ length: n }, (_, i) => item(`AI${i}`, `ai${i}`)),
    item('Z', 'y'),
  ];
  const atMax = plain(plan(build(4), track('A'), judge, opts));
  assert.equal(atMax.usable, true);
  assert.equal(atMax.landOn, 'Z');
  const over = plain(plan(build(5), track('A'), judge, opts));
  assert.equal(over.ai.length, 5);
  assert.equal(over.landOn, 'Z');
  assert.equal(over.usable, false);
  assert.equal(plan(build(2), track('A'), judge, { max: 1 }).usable, false);
});

test('AI run reaching the end of the queue has no landing and is unusable', () => {
  const items = [item('A', 'x', { selected: true }), item('B', 'ai1'), item('C', 'ai2')];
  const r = plain(plan(items, track('A'), judge, opts));
  assert.equal(r.ai.length, 2);
  assert.equal(r.landOn, null);
  assert.equal(r.usable, false);
});

test('withIds counts items read through item data', () => {
  const items = [
    item('A', 'x', { viaData: true }),
    item('B', 'ai1'),
    item('C', 'y', { viaData: true }),
    item('D', 'y', { viaData: true }),
  ];
  const r = plain(plan(items, null, judge, opts));
  assert.equal(r.items, 4);
  assert.equal(r.withIds, 3);
});

test('landing guard ignores settles while jumping and checks the first one after', () => {
  const g = createLandingGuard({});
  g.expect('Land Here');
  g.settled(track('Something Else'), true);
  assert.equal(g.misses, 0);
  g.settled(track('land  here'), false);
  assert.equal(g.misses, 0);
  assert.equal(g.broken, false);
});

test('landing guard counts a miss on mismatch and breaks after two', () => {
  const g = createLandingGuard({});
  g.expect('D');
  g.settled(track('E'), false);
  assert.equal(g.misses, 1);
  assert.equal(g.broken, false);
  g.expect('D');
  g.settled(track('F'), false);
  assert.equal(g.misses, 2);
  assert.equal(g.broken, true);
});

test('landing guard clears the expectation after one settle', () => {
  const g = createLandingGuard({});
  g.expect('D');
  g.settled(track('E'), false);
  // Later tracks without a new jump are not landings.
  g.settled(track('F'), false);
  g.settled(track('G'), false);
  assert.equal(g.misses, 1);
  assert.equal(g.broken, false);
  // Without any expectation nothing is counted.
  const fresh = createLandingGuard({});
  fresh.settled(track('X'), false);
  assert.equal(fresh.misses, 0);
});

test('landing guard honours maxMisses', () => {
  const g = createLandingGuard({ maxMisses: 1 });
  g.expect('D');
  g.settled(track('E'), false);
  assert.equal(g.broken, true);
});
