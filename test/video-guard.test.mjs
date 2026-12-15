import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from './helpers/load.mjs';
import { fakeClock } from './helpers/clock.mjs';
import { fakeVideo } from './helpers/media.mjs';

const ctx = load(['extension/src/sources.js', 'extension/src/verdict.js', 'extension/src/video-guard.js']);
const { create, MAX_SKIPS } = ctx.YAS_VIDEO_GUARD;

const plain = (x) => JSON.parse(JSON.stringify(x));
const T0 = 100000;
const SETTINGS = {
  enabled: true,
  youtube: true,
  debugBox: false,
  holdStart: true,
  skipAhead: true,
  markRows: true,
  hideMarked: false,
  skipLabel: true,
  sources: {},
  blocked: [{ name: 'Robo', channelId: null }],
  allowed: [],
};

const watch = (videoId, artist = 'Robo') => ({
  kind: 'watch',
  videoId,
  title: `Title ${videoId}`,
  artists: [{ name: artist, channelId: null }],
});
const short = (videoId, artist = 'Robo') => ({ ...watch(videoId, artist), kind: 'short' });

// Stand-in for the YouTube page adapter (YAS_YT_PAGE instance), as far as the guard uses it.
function fakeYtPage() {
  return {
    current: null,
    video: fakeVideo(),
    ad: false,
    nextOk: true,
    reads: 0,
    nextPresses: 0,
    banners: [], // every showBanner() argument, in order
    hides: 0,
    shown: false,
    currentVideo() {
      this.reads += 1;
      return this.current;
    },
    mainVideo() {
      return this.video;
    },
    adShowing() {
      return this.ad;
    },
    nextShort() {
      this.nextPresses += 1;
      return this.nextOk;
    },
    showBanner(b) {
      this.banners.push(b);
      this.shown = true;
    },
    hideBanner() {
      this.hides += 1;
      this.shown = false;
    },
    bannerShown() {
      return this.shown;
    },
    lastBanner() {
      return this.banners.at(-1);
    },
  };
}

function setup({ settings = {}, current = null, video = fakeVideo() } = {}) {
  const page = fakeYtPage();
  page.current = current;
  page.video = video;
  const clock = fakeClock(T0);
  const records = [];
  const allowed = [];
  const logs = [];
  const live = { ok: true };
  const guard = create({
    page,
    clock,
    recordSkip: (v, verdict) => records.push(plain({ video: v, verdict })),
    allowArtist: (culprit) => allowed.push(plain(culprit)),
    onChange: () => {},
    log: (...args) => logs.push(args.join(' ')),
    alive: () => live.ok,
  });
  const inputs = (more = {}) => ({ settings: { ...SETTINGS, ...settings, ...more }, listIds: {} });
  guard.setInputs(inputs());
  return { page, clock, guard, records, allowed, logs, live, video, inputs };
}

// The page changed and settled.
function change(s) {
  s.guard.videoChanged();
  s.clock.advance(300);
}

// The page resumes playback and reports it.
function resume(s) {
  s.video.play();
  s.guard.play(s.video);
}

test('three quick change events read the page once and pause the AI video once', () => {
  const s = setup({ current: watch('a') });
  s.guard.videoChanged();
  s.clock.advance(100);
  s.guard.videoChanged();
  s.clock.advance(100);
  s.guard.videoChanged();
  s.clock.advance(299);
  assert.equal(s.page.reads, 0);
  s.clock.advance(1);
  assert.equal(s.page.reads, 1);
  assert.equal(s.video.pauses, 1);
  assert.equal(s.page.banners.length, 1);
  assert.equal(s.page.lastBanner().videoId, 'a');
  assert.equal(s.page.lastBanner().reason, 'You blocked Robo');
  assert.equal(s.records.length, 1);
  assert.equal(s.records[0].video.videoId, 'a');
  assert.equal(s.guard.snapshot().bannerShown, true);
});

test('a clean video is left alone', () => {
  const s = setup({ current: watch('a', 'Human') });
  change(s);
  assert.equal(s.video.pauses, 0);
  assert.equal(s.page.banners.length, 0);
  assert.equal(s.records.length, 0);
  assert.equal(s.guard.snapshot().verdict, null);
});

test('during an ad nothing is paused or shown; the video is paused once the ad ends', () => {
  const s = setup({ current: watch('a') });
  s.page.ad = true;
  change(s);
  s.clock.advance(5000);
  resume(s); // the page plays while the ad shows
  assert.equal(s.video.pauses, 0);
  assert.equal(s.page.banners.length, 0);
  assert.equal(s.records.length, 0);
  s.page.ad = false;
  s.clock.advance(500);
  assert.equal(s.video.pauses, 1);
  assert.equal(s.page.banners.length, 1);
  assert.equal(s.records.length, 1);
});

test('the ad wait gives up after 60 s and the next play judges again', () => {
  const s = setup({ current: watch('a') });
  s.page.ad = true;
  change(s);
  s.clock.advance(60000);
  assert.ok(s.logs.includes('ad wait timed out'));
  assert.equal(s.clock.pending(), 0);
  assert.equal(s.video.pauses, 0);
  s.page.ad = false;
  s.guard.play(s.video);
  assert.equal(s.video.paused, true);
  assert.equal(s.page.banners.length, 1);
});

test('the page resuming is undone three times, then the video is left playing', () => {
  const s = setup({ current: watch('a') });
  change(s);
  for (let i = 0; i < 3; i++) {
    s.clock.advance(100);
    resume(s);
    assert.equal(s.video.paused, true, `resume ${i + 1} is undone`);
  }
  s.clock.advance(100);
  resume(s);
  assert.equal(s.video.paused, false);
  assert.equal(s.page.shown, false);
  assert.equal(s.guard.snapshot().bannerShown, false);
  // It stays playing, also when the store changes.
  s.guard.setInputs(s.inputs());
  resume(s);
  assert.equal(s.video.paused, false);
});

test('a banner detached by the page is shown again when the page plays', () => {
  const s = setup({ current: watch('a') });
  change(s);
  s.page.shown = false; // YouTube re-rendered the player
  resume(s);
  assert.equal(s.video.paused, true);
  assert.equal(s.page.banners.length, 2);
  assert.equal(s.guard.snapshot().bannerShown, true);
});

test('Play anyway plays the video and it is not paused again', () => {
  const s = setup({ current: watch('a') });
  change(s);
  s.page.lastBanner().onPlay();
  assert.equal(s.video.paused, false);
  assert.equal(s.page.shown, false);
  resume(s);
  s.guard.setInputs(s.inputs());
  change(s);
  assert.equal(s.video.paused, false);
  assert.equal(s.records.length, 1);
});

test('a banner callback from the previous video is ignored', () => {
  const s = setup({ current: watch('a') });
  change(s);
  const old = s.page.lastBanner();
  s.page.current = watch('b');
  change(s);
  assert.equal(s.page.lastBanner().videoId, 'b');
  old.onPlay();
  old.onAllow();
  assert.equal(s.video.paused, true);
  assert.equal(s.page.shown, true);
  assert.deepEqual(s.allowed, []);
  s.page.lastBanner().onAllow();
  assert.deepEqual(s.allowed, [{ name: 'Robo', channelId: null }]);
});

test('Allow artist lets a video the guard paused play again', () => {
  const s = setup({ current: watch('a') });
  change(s);
  s.page.lastBanner().onAllow();
  assert.deepEqual(s.allowed, [{ name: 'Robo', channelId: null }]);
  // The store change comes back through setInputs.
  s.guard.setInputs(s.inputs({ allowed: [{ name: 'Robo', channelId: null }] }));
  assert.equal(s.video.paused, false);
  assert.equal(s.page.shown, false);
});

test('Allow artist does not start a video the user had paused', () => {
  const s = setup({ current: watch('a'), video: fakeVideo({ paused: true }) });
  change(s);
  assert.equal(s.page.shown, true);
  s.page.lastBanner().onAllow();
  s.guard.setInputs(s.inputs({ allowed: [{ name: 'Robo', channelId: null }] }));
  assert.equal(s.video.plays, 0);
  assert.equal(s.page.shown, false);
});

test('switching YouTube off lets a video the guard paused play again', () => {
  const s = setup({ current: watch('a') });
  change(s);
  s.guard.setInputs(s.inputs({ youtube: false }));
  assert.equal(s.video.paused, false);
  assert.equal(s.page.shown, false);
  resume(s);
  assert.equal(s.video.paused, false);
});

test('switching YouTube off does not start a video the user had paused', () => {
  const s = setup({ current: watch('a'), video: fakeVideo({ paused: true }) });
  change(s);
  s.guard.setInputs(s.inputs({ youtube: false }));
  assert.equal(s.video.plays, 0);
  assert.equal(s.page.shown, false);
});

test('stop() hides the banner, clears every timer and does not start a user-paused video', () => {
  const s = setup({ current: watch('a'), video: fakeVideo({ paused: true }) });
  change(s);
  s.page.ad = true;
  s.guard.videoChanged();
  s.clock.advance(300); // an ad wait is running
  s.guard.stop();
  assert.equal(s.clock.pending(), 0);
  assert.equal(s.page.shown, false);
  assert.equal(s.video.plays, 0);
});

test('stop({ release: false }) leaves a video the guard paused paused; stop() resumes it', () => {
  const kept = setup({ current: watch('a') });
  change(kept);
  kept.guard.stop({ release: false });
  assert.equal(kept.video.paused, true);
  assert.equal(kept.video.plays, 0);
  assert.equal(kept.page.shown, false);
  assert.equal(kept.clock.pending(), 0);

  const freed = setup({ current: watch('a') });
  change(freed);
  freed.guard.stop();
  assert.equal(freed.video.paused, false);
  assert.equal(freed.video.plays, 1);
});

test('navigating from a blocked video to a clean one that plays before the page settles', () => {
  const s = setup({ current: watch('a') });
  change(s);
  assert.equal(s.video.pauses, 1);
  // YouTube reuses the <video>: the clean video plays before the debounced read.
  s.page.current = watch('b', 'Human');
  s.guard.videoChanged();
  resume(s);
  assert.equal(s.video.paused, false);
  assert.equal(s.video.pauses, 1);
  s.clock.advance(300);
  assert.equal(s.video.paused, false);
  assert.equal(s.video.pauses, 1);
  assert.equal(s.page.shown, false);
  assert.equal(s.guard.snapshot().bannerShown, false);
  assert.equal(s.guard.snapshot().video.videoId, 'b');
});

test('a clean video after a blocked one is resumed when the page does not start it', () => {
  const s = setup({ current: watch('a') });
  change(s);
  s.page.current = watch('b', 'Human');
  change(s);
  assert.equal(s.video.paused, false);
  assert.equal(s.video.plays, 1);
  assert.equal(s.page.shown, false);
});

test('a clean video after one the user paused is not started', () => {
  const s = setup({ current: watch('a'), video: fakeVideo({ paused: true }) });
  change(s);
  s.page.current = watch('b', 'Human');
  change(s);
  assert.equal(s.video.plays, 0);
});

test('loadStart during a block stops holding the video at once without resuming it', () => {
  const s = setup({ current: watch('a') });
  change(s);
  s.guard.loadStart(s.video);
  assert.equal(s.page.shown, false);
  assert.equal(s.guard.snapshot().bannerShown, false);
  assert.equal(s.video.paused, true);
  assert.equal(s.video.plays, 0);
  // The page has not shown the next video yet and starts playback.
  resume(s);
  assert.equal(s.video.paused, false);
  assert.equal(s.video.pauses, 1);
});

test('going back to a recorded AI video blocks it again without a second History entry', () => {
  const s = setup({ current: watch('a') });
  change(s);
  s.page.current = watch('b', 'Human');
  change(s);
  s.page.current = watch('a');
  change(s);
  assert.equal(s.video.paused, true);
  assert.equal(s.page.lastBanner().videoId, 'a');
  assert.equal(s.records.length, 1);
});

test('a short seen again on a later lap is skipped but not recorded again', () => {
  const s = setup();
  for (const id of ['s1', 's2', 's1', 's2']) {
    s.page.current = short(id);
    s.clock.advance(1000);
    change(s);
  }
  assert.equal(s.page.nextPresses, 4);
  assert.deepEqual(
    s.records.map((r) => r.video.videoId),
    ['s1', 's2'],
  );
});

test('a video played anyway stays allowed after navigating away and back', () => {
  const s = setup({ current: watch('a') });
  change(s);
  s.page.lastBanner().onPlay();
  s.page.current = watch('b', 'Human');
  change(s);
  s.page.current = watch('a');
  change(s);
  resume(s);
  assert.equal(s.video.paused, false);
  assert.equal(s.video.pauses, 1);
  assert.equal(s.page.banners.length, 1);
  assert.equal(s.records.length, 1);
});

test('a page that shows its video late is still judged', () => {
  const s = setup({ current: null });
  change(s);
  s.clock.advance(600);
  s.page.current = watch('a');
  s.clock.advance(300);
  assert.equal(s.video.paused, true);
  assert.equal(s.page.banners.length, 1);
});

test('a page that never shows a video stops being read after five retries', () => {
  const s = setup({ current: null });
  change(s);
  s.clock.advance(10000);
  assert.equal(s.page.reads, 6);
  assert.equal(s.clock.pending(), 0);
});

test('an AI short is skipped with the next-short control and recorded once', () => {
  const s = setup({ current: short('s1') });
  change(s);
  assert.equal(s.page.nextPresses, 1);
  assert.equal(s.video.pauses, 0);
  assert.equal(s.page.banners.length, 0);
  assert.equal(s.records.length, 1);
});

test('the same short judged again within 1 s is pressed only once', () => {
  const s = setup({ current: short('s1') });
  change(s);
  // The page has not moved on yet and reports another change, then the store changes.
  change(s);
  s.guard.setInputs(s.inputs());
  s.guard.play(s.video);
  assert.equal(s.page.nextPresses, 1);
  assert.equal(s.records.length, 1);
});

test(`the loop guard stops skipping shorts after ${MAX_SKIPS} skips and pauses instead`, () => {
  const s = setup();
  for (let i = 0; i < MAX_SKIPS; i++) {
    s.page.current = short(`s${i}`);
    change(s);
  }
  assert.equal(s.page.nextPresses, MAX_SKIPS);
  assert.equal(s.guard.snapshot().stoppedByLoopGuard, false);
  s.page.current = short('last');
  change(s);
  assert.equal(s.page.nextPresses, MAX_SKIPS);
  assert.equal(s.video.paused, true);
  assert.equal(s.page.lastBanner().videoId, 'last');
  assert.equal(s.guard.snapshot().stoppedByLoopGuard, true);
});

test('a missing next-short control falls back to pausing with the banner', () => {
  const s = setup({ current: short('s1') });
  s.page.nextOk = false;
  change(s);
  assert.equal(s.page.nextPresses, 1);
  assert.equal(s.video.paused, true);
  assert.equal(s.page.lastBanner().videoId, 's1');
  assert.equal(s.records.length, 1);
});

test('timers do nothing once the content script is no longer alive', () => {
  const s = setup({ current: watch('a') });
  s.guard.videoChanged();
  s.live.ok = false;
  s.clock.advance(300);
  assert.equal(s.page.reads, 0);
  assert.equal(s.video.pauses, 0);
});
