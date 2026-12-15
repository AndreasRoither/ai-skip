import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from './helpers/load.mjs';
import { fakeClock } from './helpers/clock.mjs';
import { fakeVideo } from './helpers/media.mjs';
import { fakePage } from './helpers/page.mjs';

const ctx = load([
  'extension/src/sources.js',
  'extension/src/verdict.js',
  'extension/src/lookahead.js',
  'extension/src/session.js',
]);
const { create, MAX_SKIPS } = ctx.YAS_SESSION;

const plain = (x) => JSON.parse(JSON.stringify(x));
const T0 = 100000;
const CH = 'UCabcdefghijklmnopqrstuv'; // a well-formed channel ID
const SETTINGS = {
  enabled: true,
  debugBox: true,
  holdStart: true,
  skipAhead: true,
  markRows: true,
  hideMarked: false,
  skipLabel: true,
  sources: {},
  blocked: [{ name: 'Robo', channelId: null }],
  allowed: [{ name: 'Friend', channelId: null }],
};
const LABEL = { hits: [{ text: 'AI', counts: true, html: '<span>AI</span>', parent: 'DIV' }], found: true };

const track = (title, artist = 'Human', channelId = null) => ({ title, artists: [{ name: artist, channelId }] });
const item = (title, artist = 'Human', selected = false) => ({
  title,
  artists: [{ name: artist, channelId: null }],
  viaData: false,
  selected,
});
const JUMP_QUEUE = [item('A', 'Human', true), item('B1', 'Robo'), item('B2', 'Robo'), item('C')];

function setup({ settings = {}, listIds = {}, current = null, video = fakeVideo() } = {}) {
  const page = fakePage();
  page.track = current;
  page.video = video;
  const clock = fakeClock(T0);
  const records = [];
  const logs = [];
  const live = { ok: true };
  let changes = 0;
  const session = create({
    page,
    clock,
    recordSkip: (t, v) => records.push(plain({ track: t, verdict: v })),
    onChange: () => {
      changes += 1;
    },
    log: (...args) => logs.push(args),
    alive: () => live.ok,
  });
  const inputs = (more = {}) => ({ settings: { ...SETTINGS, ...settings, ...more }, listIds });
  session.setInputs(inputs());
  return { page, clock, session, records, logs, live, video, inputs, changes: () => changes };
}

// Settles on the track the page shows now, after the bar's debounce.
function settle(s) {
  s.session.barChanged();
  s.clock.advance(200);
}

test('MAX_SKIPS is exported for the wording', () => {
  assert.equal(MAX_SKIPS, 5);
});

test('an allowed track releases the hold once it is judged and plays', () => {
  const s = setup({ current: track('A') });
  s.session.barReady();
  s.clock.advance(2000);
  s.session.loadStart(s.video);
  assert.equal(s.video.paused, true);
  assert.equal(s.video.pauses, 1);
  s.page.track = track('B', 'Friend');
  s.session.barChanged();
  s.clock.advance(199);
  assert.equal(s.video.paused, true, 'still held while the bar settles');
  s.clock.advance(1);
  assert.equal(s.video.plays, 1);
  assert.equal(s.video.paused, false);
  const snap = plain(s.session.snapshot());
  assert.equal(snap.track.title, 'B');
  assert.equal(snap.verdict, null);
  assert.equal(snap.allowedByUser, true);
  assert.equal(s.page.presses, 0);
});

test('the page starting playback during a hold is paused again', () => {
  const s = setup({ current: track('A') });
  s.session.barReady();
  s.clock.advance(2000);
  s.session.loadStart(s.video);
  s.video.play();
  s.session.play(s.video);
  assert.equal(s.video.paused, true);
  s.session.play(fakeVideo()); // another element is not touched
  s.page.track = track('B');
  settle(s);
  assert.equal(s.video.paused, false);
});

test('judging the previous track does not release the hold; the hold ends after 1.2 s', () => {
  const s = setup({ current: track('A') });
  s.session.barReady();
  s.clock.advance(2000);
  s.session.loadStart(s.video);
  s.clock.advance(500); // label probe of A at 2.5 s judges A again
  assert.equal(s.video.paused, true);
  assert.equal(s.video.plays, 0);
  s.clock.advance(699);
  assert.equal(s.video.plays, 0);
  s.clock.advance(1);
  assert.equal(s.video.plays, 1);
  assert.equal(s.video.paused, false);
});

test('loadStart and timeUpdate ignore media that is not the VIDEO element', () => {
  const s = setup({ current: track('A') });
  s.page.queue = JUMP_QUEUE;
  s.session.barReady();
  s.clock.advance(2000);
  const audio = { ...fakeVideo({ duration: 200, currentTime: 198 }), nodeName: 'AUDIO' };
  s.session.loadStart(audio);
  s.session.timeUpdate(audio);
  s.clock.advance(5000);
  assert.equal(audio.pauses, 0);
  assert.equal(s.video.pauses, 0, 'no hold');
  assert.equal(s.page.presses, 0, 'no pre-skip');
  assert.equal(s.records.length, 0);
});

test('a track judged and allowed under 1.5 s ago is not held on load', () => {
  const s = setup({ current: track('A') });
  s.session.barReady();
  s.clock.advance(1499);
  s.session.loadStart(s.video);
  assert.equal(s.video.pauses, 0);
  s.clock.advance(1);
  s.session.loadStart(s.video);
  assert.equal(s.video.pauses, 1);
  s.session.loadStart({ nodeName: 'AUDIO', paused: false, pause() { throw new Error('touched'); } });
});

test('no hold when holdStart is off', () => {
  const s = setup({ current: track('A'), settings: { holdStart: false } });
  s.session.barReady();
  s.clock.advance(2000);
  s.session.loadStart(s.video);
  assert.equal(s.video.pauses, 0);
});

test('a blocked track is skipped once and recorded in History', () => {
  const s = setup({ current: track('B', 'Robo') });
  s.session.barReady();
  assert.equal(s.page.presses, 1);
  assert.deepEqual(s.records, [{
    track: { title: 'B', artists: [{ name: 'Robo', channelId: null }] },
    verdict: { kind: 'blocked', reason: 'You blocked Robo', culprit: { name: 'Robo', channelId: null } },
  }]);
  assert.ok(s.logs.some((l) => l[0] === 'skipping:' && l[1] === 'B' && l[3] === 'You blocked Robo'));
  const snap = plain(s.session.snapshot());
  assert.equal(snap.skipped, true);
  assert.equal(snap.verdict.kind, 'blocked');
  // Held silent while the next track loads.
  assert.equal(s.video.paused, true);
  s.clock.advance(3999); // label probes judge again: no second skip
  assert.equal(s.page.presses, 1);
  assert.equal(s.records.length, 1);
  assert.equal(s.video.plays, 0);
  s.clock.advance(1);
  assert.equal(s.video.plays, 1, 'the skip hold lasts 4 s');
});

test('a community list skips by channel ID only while its switch is on', () => {
  const ids = { ammit: new Set([CH]) };
  const s = setup({ current: track('C', 'Bot', CH), listIds: ids });
  s.session.barReady();
  assert.equal(s.page.presses, 1);
  assert.deepEqual(s.records[0].verdict, {
    kind: 'community', source: 'ammit', reason: 'Bot is on the Ammit merged list', culprit: { name: 'Bot', channelId: CH },
  });

  const off = setup({ current: track('C', 'Bot', CH), listIds: ids, settings: { sources: { ammit: false } } });
  off.session.barReady();
  assert.equal(off.page.presses, 0);
});

test('missing Next button: nothing is recorded and playback is not left held', () => {
  const s = setup({ current: track('B', 'Robo') });
  s.page.nextMissing = true;
  s.session.barReady();
  assert.equal(s.records.length, 0);
  assert.equal(s.video.paused, false);
  assert.equal(s.video.plays, s.video.pauses);
  assert.equal(s.session.snapshot().skipped, false);
  assert.ok(s.logs.some((l) => l[0] === 'next button not found'));
  s.clock.advance(5000); // probes judge again: still nothing recorded or paused
  assert.equal(s.records.length, 0);
  assert.equal(s.video.paused, false);
});

test('missing Next button during a jump: nothing is recorded and the jump ends', () => {
  const s = setup({ current: track('A') });
  s.page.queue = JUMP_QUEUE;
  s.session.barReady();
  s.clock.advance(5000);
  s.page.nextMissing = true;
  s.session.userNext();
  s.clock.advance(80);
  assert.equal(s.records.length, 0);
  assert.equal(s.video.paused, false);
  assert.equal(s.session.queueDebug().lastJump, null);
  s.page.nextMissing = false;
  s.session.userNext(); // the jump is over: a new one may start
  s.clock.advance(160);
  assert.equal(s.page.presses, 2);
});

test('the AI label found by a probe skips the track', () => {
  const s = setup({ current: track('A') });
  s.session.barReady();
  s.page.label = LABEL;
  s.clock.advance(799);
  assert.equal(s.page.presses, 0);
  s.clock.advance(1);
  assert.equal(s.page.presses, 1);
  assert.deepEqual(s.records[0].verdict, {
    kind: 'label', reason: "YouTube's AI label", culprit: { name: 'Human', channelId: null },
  });
  assert.ok(s.logs.some((l) => l[0] === 'possible AI label:'));
  const snap = plain(s.session.snapshot());
  assert.equal(snap.labelFound, true);
  assert.equal(snap.labelHits.length, 1);
});

test('no skip when the bar changed between judging and skipping', () => {
  const s = setup({ current: track('A') });
  s.session.barReady();
  s.page.label = LABEL;
  s.page.track = track('B'); // the bar moved on; its debounce has not run yet
  s.clock.advance(800);
  assert.equal(s.page.presses, 0);
  assert.equal(s.records.length, 0);
  const snap = plain(s.session.snapshot());
  assert.equal(snap.verdict.kind, 'label');
  assert.equal(snap.skipped, false);
});

// Plays a row of blocked tracks; every press moves the bar to the next one.
function blockedRun(s, count) {
  const tracks = Array.from({ length: count }, (_, i) => track(`R${i + 1}`, 'Robo'));
  let at = 0;
  s.page.track = tracks[0];
  s.page.onPress = (p) => {
    at += 1;
    p.track = tracks[at] || track(`R${at + 1}`, 'Robo');
  };
  s.session.barReady();
  for (let i = 1; i < count; i += 1) settle(s);
}

test('the loop guard stops playback after 5 skips in 30 s; a survived track resets it', () => {
  const s = setup();
  blockedRun(s, 6);
  assert.equal(s.page.presses, 5);
  assert.equal(s.records.length, 5);
  assert.equal(s.session.snapshot().paused, true);
  assert.ok(s.logs.some((l) => l[0] === 'too many skips in a row, playback stopped'));
  assert.equal(s.video.paused, true);
  s.clock.advance(10000);
  assert.equal(s.video.paused, true, 'no hold resumes playback after the guard');
  assert.equal(s.video.plays, 0);
  assert.equal(s.session.snapshot().paused, true, 'a skip verdict does not survive');

  s.page.onPress = null;
  s.page.track = track('C');
  settle(s);
  s.clock.advance(2999);
  assert.equal(s.session.snapshot().paused, true);
  const before = s.changes();
  s.clock.advance(1);
  assert.equal(s.session.snapshot().paused, false);
  assert.ok(s.changes() > before);

  s.page.track = track('R7', 'Robo');
  settle(s);
  assert.equal(s.page.presses, 6, 'the run of skips starts afresh');
});

test('skips older than 30 s no longer count towards the loop guard', () => {
  const s = setup();
  blockedRun(s, 5); // skips at T0, +200, +400, +600, +800; R6 shown
  s.clock.advance(29000);
  settle(s); // R6 judged at T0 + 30000: the first skip has left the window
  assert.equal(s.page.presses, 6);
  assert.equal(s.session.snapshot().paused, false);

  const t = setup();
  blockedRun(t, 5);
  t.clock.advance(28999);
  settle(t); // T0 + 29999: still five inside the window
  assert.equal(t.page.presses, 5);
  assert.equal(t.session.snapshot().paused, true);
});

test('switching enabled from off to on resets the loop guard; other input changes do not', () => {
  const s = setup();
  blockedRun(s, 6);
  assert.equal(s.session.snapshot().paused, true);
  s.session.setInputs(s.inputs({ blocked: [...SETTINGS.blocked, { name: 'Other', channelId: null }] }));
  assert.equal(s.session.snapshot().paused, true);
  s.session.setInputs(s.inputs({ enabled: false }));
  assert.equal(s.session.snapshot().paused, true);
  s.session.setInputs(s.inputs({ enabled: true }));
  assert.equal(s.session.snapshot().paused, false);
  // Judged again at once: the blocked track still shown is skipped.
  assert.equal(s.page.presses, 6);
});

test('switching off releases a hold and stops skipping', () => {
  const s = setup({ current: track('A') });
  s.session.barReady();
  s.clock.advance(2000);
  s.session.loadStart(s.video);
  s.session.setInputs(s.inputs({ enabled: false }));
  assert.equal(s.video.plays, 1);
  s.page.track = track('B', 'Robo');
  settle(s);
  assert.equal(s.page.presses, 0);
});

test('user Next jumps over the AI run, pressing 80 ms apart; another Next inside the gap is ignored', () => {
  const s = setup({ current: track('A') });
  s.page.queue = JUMP_QUEUE;
  s.session.barReady();
  s.clock.advance(5000);
  s.session.userNext();
  assert.equal(s.video.paused, true, 'held while jumping');
  assert.equal(s.page.presses, 0);
  s.clock.advance(40);
  s.session.userNext();
  s.clock.advance(39);
  assert.equal(s.page.presses, 0);
  s.clock.advance(1);
  assert.equal(s.page.presses, 1);
  assert.deepEqual(s.records.map((r) => r.track.title), ['B1', 'B2']);
  assert.equal(s.records[0].verdict.reason, 'You blocked Robo');
  s.clock.advance(40);
  s.session.userNext();
  s.clock.advance(40);
  assert.equal(s.page.presses, 2);
  s.clock.advance(1000);
  assert.equal(s.page.presses, 2);
  assert.equal(s.records.length, 2);
  assert.deepEqual(plain(s.session.queueDebug()), {
    items: 4,
    withChannelIds: 0,
    currentIndex: 0,
    aiNext: ['B1', 'B2'],
    landOn: 'C',
    usable: true,
    lastJump: { at: T0 + 5080, jumped: 2, landOn: 'C' },
    misses: 0,
    switchedOff: false,
  });
});

test('no jump when skipAhead is off or the queue is unclear', () => {
  const off = setup({ current: track('A'), settings: { skipAhead: false } });
  off.page.queue = JUMP_QUEUE;
  off.session.barReady();
  off.session.userNext();
  off.clock.advance(1000);
  assert.equal(off.page.presses, 0);

  const unclear = setup({ current: track('A') });
  unclear.page.queue = [item('A'), item('A'), item('B1', 'Robo'), item('C')]; // two matches, none selected
  unclear.session.barReady();
  unclear.session.userNext();
  unclear.clock.advance(1000);
  assert.equal(unclear.page.presses, 0);
  assert.equal(unclear.video.pauses, 0);
});

test('a track settling during a jump is not skipped until the jump is over', () => {
  const s = setup({ current: track('A') });
  s.page.queue = [item('A', 'Human', true), item('B1', 'Robo'), item('B2', 'Robo'), item('B3', 'Robo'), item('B4', 'Robo'), item('C')];
  s.session.barReady();
  s.clock.advance(5000);
  s.page.track = track('B1', 'Robo'); // your click moved the bar
  s.session.userNext();
  s.session.barChanged();
  s.clock.advance(200); // presses at 80, 160; B1 settles while the jump runs
  assert.equal(s.page.presses, 2);
  const snap = plain(s.session.snapshot());
  assert.equal(snap.verdict.kind, 'blocked');
  assert.equal(snap.skipped, false);
  s.clock.advance(120);
  assert.equal(s.page.presses, 4);
  s.clock.advance(679);
  assert.equal(s.page.presses, 4);
  s.clock.advance(1); // B1's first label probe judges it again, the jump over
  assert.equal(s.page.presses, 5);
});

test('after a jump the track still shown is judged 1.2 s after the last press', () => {
  const s = setup({ current: track('A') });
  s.page.queue = JUMP_QUEUE;
  s.session.barReady();
  s.clock.advance(2450);
  s.page.label = LABEL;
  s.session.userNext(); // presses at +80 and +160; the bar never moves
  s.clock.advance(50); // the 2.5 s label probe finds the label mid-jump
  assert.equal(s.session.snapshot().verdict.kind, 'label');
  assert.equal(s.page.presses, 0);
  s.clock.advance(110);
  assert.equal(s.page.presses, 2);
  s.clock.advance(1199);
  assert.equal(s.page.presses, 2);
  s.clock.advance(1);
  assert.equal(s.page.presses, 3);
  assert.equal(s.records.length, 3);
  assert.equal(s.records[2].track.title, 'A');
  assert.equal(s.records[2].verdict.kind, 'label');
});

test('two missed landings switch the lookahead off', () => {
  const s = setup({ current: track('A') });
  s.session.barReady();
  s.clock.advance(5000);
  const jump = (from, next, landing) => {
    s.page.queue = [item(from, 'Human', true), item('B1', 'Robo'), item(next)];
    s.session.userNext();
    s.clock.advance(80);
    s.page.track = track(landing);
    settle(s);
  };
  jump('A', 'C', 'c'); // lands where planned (names compared normalised)
  assert.equal(s.page.presses, 1);
  assert.equal(s.session.queueDebug().misses, 0);
  jump('c', 'D', 'X');
  assert.equal(s.page.presses, 2);
  assert.equal(s.session.queueDebug().misses, 1);
  assert.equal(s.session.queueDebug().switchedOff, false);
  jump('X', 'E', 'Y');
  assert.equal(s.page.presses, 3);
  assert.equal(s.session.queueDebug().misses, 2);
  assert.equal(s.session.queueDebug().switchedOff, true);
  s.page.queue = [item('Y', 'Human', true), item('B1', 'Robo'), item('F')];
  s.session.userNext();
  s.clock.advance(1000);
  assert.equal(s.page.presses, 3);
});

test('a track settling mid-jump on another title is not a landing miss', () => {
  const s = setup({ current: track('A') });
  s.page.queue = [item('A', 'Human', true), item('B1', 'Robo'), item('B2', 'Robo'), item('B3', 'Robo'), item('B4', 'Robo'), item('C')];
  s.session.barReady();
  s.clock.advance(5000);
  s.page.track = track('B1', 'Robo'); // your click moved the bar
  s.session.userNext(); // presses at 80, 160, 240, 320; lands on C
  settle(s); // B1 settles at 200, while the jump is still pressing
  s.clock.advance(120);
  assert.equal(s.page.presses, 4);
  s.page.track = track('C');
  settle(s);
  assert.equal(s.session.queueDebug().misses, 0);
  assert.equal(s.session.queueDebug().switchedOff, false);
});

test('near the end of a track the AI run is jumped with ai + 1 presses', () => {
  const s = setup({ current: track('A'), video: fakeVideo({ duration: 200, currentTime: 190 }) });
  s.page.queue = JUMP_QUEUE;
  s.session.barReady();
  s.clock.advance(5000);
  s.session.timeUpdate(s.video); // 10 s left: too early, and no look is used up
  s.video.currentTime = 197.5;
  s.session.timeUpdate(s.video); // 2.5 s left: jump 0.4 s before the end
  s.clock.advance(2099);
  assert.equal(s.page.presses, 0);
  s.clock.advance(1);
  assert.equal(s.page.presses, 1);
  assert.equal(s.video.paused, true);
  assert.deepEqual(s.records.map((r) => r.track.title), ['B1', 'B2']);
  s.clock.advance(80);
  assert.equal(s.page.presses, 2);
  s.clock.advance(80);
  assert.equal(s.page.presses, 3);
  s.clock.advance(1000);
  assert.equal(s.page.presses, 3);
});

test('no pre-skip when the track changes before the jump is due', () => {
  const s = setup({ current: track('A'), video: fakeVideo({ duration: 200, currentTime: 197.5 }) });
  s.page.queue = JUMP_QUEUE;
  s.session.barReady();
  s.clock.advance(5000);
  s.session.timeUpdate(s.video); // armed for 2.1 s from now
  s.page.track = track('D');
  settle(s);
  s.clock.advance(5000);
  assert.equal(s.page.presses, 0);
  assert.equal(s.records.length, 0);
});

test('the pre-skip wait scales with the playback rate', () => {
  const s = setup({ current: track('A'), video: fakeVideo({ duration: 200, currentTime: 197.5, playbackRate: 2 }) });
  s.page.queue = JUMP_QUEUE;
  s.session.barReady();
  s.clock.advance(5000);
  s.session.timeUpdate(s.video);
  s.clock.advance(1049);
  assert.equal(s.page.presses, 0);
  s.clock.advance(1);
  assert.equal(s.page.presses, 1);
});

test('no pre-skip when the video was paused by the time the jump is due', () => {
  const s = setup({ current: track('A'), video: fakeVideo({ duration: 200, currentTime: 197.5 }) });
  s.page.queue = JUMP_QUEUE;
  s.session.barReady();
  s.clock.advance(5000);
  s.session.timeUpdate(s.video);
  s.video.pause();
  s.clock.advance(5000);
  assert.equal(s.page.presses, 0);
});

test('repeat-one prevents the pre-skip, and the track gets only one look', () => {
  const s = setup({ current: track('A'), video: fakeVideo({ duration: 200, currentTime: 198 }) });
  s.page.queue = JUMP_QUEUE;
  s.page.repeat = true;
  s.session.barReady();
  s.clock.advance(5000);
  s.session.timeUpdate(s.video);
  s.clock.advance(5000);
  assert.equal(s.page.presses, 0);
  s.page.repeat = false;
  s.session.timeUpdate(s.video);
  s.clock.advance(5000);
  assert.equal(s.page.presses, 0);
});

test('alive() false: page events do nothing', () => {
  const s = setup({ current: track('B', 'Robo') });
  s.page.queue = JUMP_QUEUE;
  s.live.ok = false;
  s.session.barReady();
  settle(s);
  assert.equal(s.session.snapshot().track, null);
  assert.equal(s.page.presses, 0);
  s.session.loadStart(s.video);
  s.session.userNext();
  s.video.currentTime = 198;
  s.session.timeUpdate(s.video);
  s.clock.advance(5000);
  assert.equal(s.video.pauses, 0);
  assert.equal(s.page.presses, 0);
  assert.equal(s.records.length, 0);
});

test('alive() false: pending probes, jumps and pre-skips do nothing', () => {
  const probe = setup({ current: track('A') });
  probe.session.barReady();
  probe.page.label = LABEL;
  probe.live.ok = false;
  probe.clock.advance(5000);
  assert.equal(probe.session.snapshot().labelHits, null);
  assert.equal(probe.page.presses, 0);

  const jump = setup({ current: track('A') });
  jump.page.queue = JUMP_QUEUE;
  jump.session.barReady();
  jump.clock.advance(5000);
  jump.session.userNext();
  jump.live.ok = false;
  jump.clock.advance(1000);
  assert.equal(jump.page.presses, 0);
  assert.equal(jump.records.length, 0);

  const pre = setup({ current: track('A'), video: fakeVideo({ duration: 200, currentTime: 198 }) });
  pre.page.queue = JUMP_QUEUE;
  pre.session.barReady();
  pre.clock.advance(5000);
  pre.session.timeUpdate(pre.video);
  pre.live.ok = false;
  pre.clock.advance(5000);
  assert.equal(pre.page.presses, 0);
  assert.equal(pre.records.length, 0);
});

test('alive() false: the survived timer does not report a change', () => {
  const s = setup({ current: track('A') });
  s.session.barReady();
  s.live.ok = false;
  const before = s.changes();
  s.clock.advance(5000);
  assert.equal(s.changes(), before);
});

test('stop() clears every timer, ends the jump and resumes a held track', () => {
  const s = setup({ current: track('A') });
  s.page.queue = JUMP_QUEUE;
  s.session.barReady(); // label probes and survived timer
  s.clock.advance(2000);
  s.session.loadStart(s.video); // hold timer
  s.session.userNext(); // jump timer
  s.session.barChanged(); // settle timer
  assert.ok(s.clock.pending() > 0);
  s.session.stop();
  assert.equal(s.clock.pending(), 0);
  assert.equal(s.video.plays, 1);
  assert.equal(s.video.paused, false);
  s.session.barChanged();
  s.session.setInputs(s.inputs());
  assert.equal(s.clock.pending(), 0);
  assert.equal(s.page.presses, 0);
});
