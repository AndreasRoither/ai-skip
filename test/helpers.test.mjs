import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeClock } from './helpers/clock.mjs';
import { fakeStorage } from './helpers/storage.mjs';

test('fake clock runs timers scheduled while advancing, in time order', () => {
  const clock = fakeClock();
  const seen = [];
  clock.setTimeout(() => { seen.push('a'); clock.setTimeout(() => seen.push('c'), 5); }, 10);
  clock.setTimeout(() => seen.push('b'), 12);
  clock.advance(20);
  assert.deepEqual(seen, ['a', 'b', 'c']);
  assert.equal(clock.now(), 20);
});

test('fake storage merges defaults and reports removals as undefined', async () => {
  const s = fakeStorage({ a: 1 }, { asyncEvents: false });
  const events = [];
  s.onChanged.addListener((c, area) => events.push([c, area]));
  assert.deepEqual(await s.area.get({ a: 0, b: 2 }), { a: 1, b: 2 });
  await s.area.remove('a');
  assert.deepEqual(events, [[{ a: { oldValue: 1, newValue: undefined } }, 'local']]);
});
