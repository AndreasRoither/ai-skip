// AI Skip for YouTube Music: playback session.
//
// Hides the per-track lifecycle of the playing Track: waiting for the player
// bar to settle, judging, probing for YouTube's AI label, the Hold, the Skip,
// the Loop guard and its survived timer, Jumps over the Queue (the busy flag,
// the Landing guard and the fallback judge), and History recording calls.
// Everything it touches comes in through create(deps): the page adapter, the
// clock, History recording, a change callback, a log and the liveness check.
'use strict';

(() => {
  const VERDICT = globalThis.YAS_VERDICT;
  const LOOKAHEAD = globalThis.YAS_LOOKAHEAD;

  const SETTLE_MS = 200; // the bar updates in several steps; wait for it to settle
  const HOLD_MAX_MS = 1200; // longest a new track is kept paused while it is checked
  const SKIP_HOLD_MS = 4000; // longest silence while waiting for the next track after a skip
  const JUST_JUDGED_MS = 1500; // a track judged this recently is not held again
  const PRE_SKIP_LEAD_S = 0.4; // how long before a track ends the jump over AI tracks starts
  const PRE_SKIP_MAX = 4; // most queued AI tracks jumped over in one go
  const CLICK_GAP_MS = 80; // spacing between the clicks of one jump
  const LABEL_PROBE_MS = [800, 2500]; // the AI label may render after the track info
  const SURVIVED_MS = 3000; // a track still allowed after this ends a run of skips
  const MAX_SKIPS = 5; // this many skips inside the window = stop, likely a loop
  const SKIP_WINDOW_MS = 30000;

  // Identity of a track as shown in the player bar: its artists (channel ID
  // when known) and title. The combined extra artist is left out.
  const trackKey = (t) =>
    `${t.artists.filter((a) => !a.combined).map((a) => a.channelId || a.name).join(',')}::${t.title}`;

  // deps = { page, clock: { now, setTimeout, clearTimeout }, recordSkip(track, verdict),
  // onChange(), log(...args), alive() -> boolean } -> session. Nothing acts
  // until setInputs() has given it settings; alive() false makes every
  // handler and timer return without acting.
  function create({ page, clock, recordSkip, onChange, log, alive }) {
    // Until the first setInputs() everything is off, so nothing is held or skipped.
    let settings = { enabled: false, holdStart: false, skipAhead: false, skipLabel: false, sources: {}, blocked: [], allowed: [] };
    let listIds = {};
    let stopped = false;

    const state = {
      track: null,
      key: null,
      verdict: null, // { kind, reason, culprit } when the track should be skipped
      allowedByUser: false,
      skipped: false,
      stoppedByLoopGuard: false,
      labelFound: false,
      labelHits: null, // null = not checked yet
      judgedAt: 0, // when the current track was first judged
    };
    // Queue lookahead bookkeeping, shown in the debug info.
    // `busy` is true from the moment a jump is decided until its last press.
    const ahead = { timer: null, jumpTimer: null, forKey: null, busy: false, last: null };
    const landing = LOOKAHEAD.createLandingGuard({ maxMisses: 2 });
    let skipTimes = [];
    let settleTimer = null;
    let trackTimers = [];

    const live = () => !stopped && alive();
    const lists = () => VERDICT.listsFrom(settings, listIds);
    const judgeArtists = (artists) => VERDICT.judgeArtists(artists, lists());

    // ---- deciding ---------------------------------------------------------

    function judge() {
      if (!state.track) return;
      const decided = VERDICT.decide(state.track, lists(), { found: state.labelFound, skipLabel: settings.skipLabel });
      state.verdict = decided.verdict;
      state.allowedByUser = decided.allowedByUser;
      // No skip while a jump is pressing "next": it would add an extra press.
      // The jump judges again once it is over.
      if (state.verdict && settings.enabled && !state.stoppedByLoopGuard && !state.skipped && !ahead.busy) skip();
      // An allowed track may start playing, but only once the track judged is
      // the one being held, not the previous one still shown in the bar.
      const judgedThisOne = state.judgedAt >= hold.since;
      if (!settings.enabled || (!state.verdict && judgedThisOne)) endHold(true);
      onChange();
    }

    function probeAiLabel() {
      if (!live()) return;
      const { hits, found } = page.probeLabel();
      state.labelHits = hits;
      state.labelFound = found;
      if (hits.length) log('possible AI label:', hits);
      judge();
    }

    // ---- holding a track until it has been checked --------------------------
    // When the player loads a new track it is kept paused until the player bar
    // shows who it is by. An AI track is then skipped without ever being heard;
    // anything else starts a fraction of a second late. Every hold has a time
    // limit, so if the page behaves unexpectedly the worst case is a short pause.

    const hold = { active: false, held: false, video: null, timer: null, since: 0 };

    const mainVideo = () => hold.video || page.mainVideo();

    function beginHold(video, maxMs) {
      if (!video || !settings.enabled || !settings.holdStart || state.stoppedByLoopGuard) return;
      if (!hold.active) hold.held = false;
      hold.active = true;
      hold.since = clock.now();
      hold.video = video;
      clock.clearTimeout(hold.timer);
      hold.timer = clock.setTimeout(() => endHold(true), maxMs);
      if (!video.paused) {
        video.pause();
        hold.held = true;
      }
    }

    function endHold(resume) {
      if (!hold.active) return;
      clock.clearTimeout(hold.timer);
      const { video, held } = hold;
      hold.active = false;
      hold.held = false;
      hold.video = null;
      if (resume && held && video) {
        const started = video.play();
        if (started?.catch) started.catch(() => {});
      }
    }

    // The player started loading a track.
    function loadStart(video) {
      if (video?.nodeName !== 'VIDEO' || !live()) return;
      // The bar sometimes updates before the audio loads. If this track was just
      // judged and allowed there is nothing to wait for.
      const justJudged = clock.now() - state.judgedAt < JUST_JUDGED_MS;
      if (justJudged && !state.verdict) return;
      beginHold(video, HOLD_MAX_MS);
    }

    // The page tried to start playback while a track is being held.
    function play(target) {
      if (!hold.active || target !== hold.video || !live()) return;
      target.pause();
      hold.held = true;
    }

    // ---- looking ahead in the queue ------------------------------------------
    // Skipping a track once it has loaded always risks a moment of sound. So the
    // queue is read ahead: if the next tracks are AI, they are jumped over in one
    // go, by pressing "next" several times while playback is held, both shortly
    // before the current track ends and when you press "next" yourself.

    // What comes right after the current track: the run of AI tracks, and the
    // first track after them. `usable` is false whenever the picture is unclear.
    const lookAhead = () => LOOKAHEAD.plan(page.readQueue(), state.track, judgeArtists, { max: PRE_SKIP_MAX });

    const canSkipAhead = () =>
      settings.enabled && settings.skipAhead && !state.stoppedByLoopGuard && !landing.broken && !ahead.busy;

    // Presses "next" `clicks` times with playback held, landing after the AI run.
    // The first press comes `delay` ms from now. The jump counts as running from
    // this moment, so nothing else can press "next" in the meantime; every way
    // out of it ends it again.
    function jumpOver(look, clicks, delay) {
      ahead.busy = true;
      let done = 0;
      const press = () => {
        ahead.jumpTimer = null;
        if (!live()) {
          // Shutting down ends the jump too (stop() has done it already when
          // the content script shut down).
          ahead.busy = false;
          return;
        }
        if (done === 0) {
          if (clicks < 1) {
            endJump();
            return;
          }
          beginHold(mainVideo(), SKIP_HOLD_MS);
          // The page reports a missing Next button only by failing the press:
          // then the hold just begun is ended again and nothing is recorded.
          if (!page.pressNext()) {
            endHold(true);
            endJump();
            return;
          }
          landing.expect(look.landOn);
          ahead.last = { at: clock.now(), jumped: look.ai.length, landOn: look.landOn };
          for (const item of look.ai) recordSkip({ title: item.title, artists: item.artists }, item.verdict);
        } else {
          page.pressNext();
        }
        done += 1;
        if (done < clicks) ahead.jumpTimer = clock.setTimeout(press, CLICK_GAP_MS);
        else endJump();
      };
      if (delay > 0) ahead.jumpTimer = clock.setTimeout(press, delay);
      else press();
    }

    // Skips were held back while the jump ran. The track it lands on is judged
    // when the bar settles on it; if the bar never moves, the track it still
    // shows is judged here instead (a new track clears this timer).
    function endJump() {
      clock.clearTimeout(ahead.jumpTimer);
      ahead.jumpTimer = null;
      ahead.busy = false;
      trackTimers.push(clock.setTimeout(() => {
        if (live()) judge();
      }, HOLD_MAX_MS));
    }

    // Near the end of a track: if AI tracks come next, jump over them just
    // before the track ends instead of letting the first one start.
    function timeUpdate(video) {
      if (video?.nodeName !== 'VIDEO' || !live() || !canSkipAhead()) return;
      if (ahead.timer || ahead.forKey === state.key || video.paused || state.verdict) return;
      const left = video.duration - video.currentTime;
      if (!Number.isFinite(left) || left > 3 || left <= 0) return;
      ahead.forKey = state.key; // one look per track
      if (page.repeatOne() || !lookAhead().usable) return;
      const key = state.key;
      const wait = Math.max(0, (left - PRE_SKIP_LEAD_S) * 1000 / (video.playbackRate || 1));
      ahead.timer = clock.setTimeout(() => {
        ahead.timer = null;
        if (!live() || !canSkipAhead() || state.key !== key || video.paused) return;
        const look = lookAhead(); // read again: the queue may have changed
        if (look.usable) jumpOver(look, look.ai.length + 1, 0);
      }, wait);
    }

    // You pressed "next" and the next track is AI: your click moves to it, and
    // extra presses carry on past the AI run.
    function userNext() {
      if (!live() || !canSkipAhead()) return;
      const look = lookAhead();
      if (!look.usable) return;
      beginHold(mainVideo(), SKIP_HOLD_MS);
      jumpOver(look, look.ai.length, CLICK_GAP_MS);
    }

    // () -> today's debug shape of the Queue as read now, plus the last Jump
    // and the Landing guard's count.
    function queueDebug() {
      const look = lookAhead();
      return {
        items: look.items,
        withChannelIds: look.withIds,
        currentIndex: look.current,
        aiNext: look.ai.map((a) => a.title),
        landOn: look.landOn,
        usable: look.usable,
        lastJump: ahead.last,
        misses: landing.misses,
        switchedOff: landing.broken,
      };
    }

    // ---- skipping ---------------------------------------------------------

    function skip() {
      const now = clock.now();
      skipTimes = skipTimes.filter((t) => now - t < SKIP_WINDOW_MS);
      if (skipTimes.length >= MAX_SKIPS) {
        // Everything coming up seems to be AI: stop playback instead of skipping
        // on, or letting this one play.
        state.stoppedByLoopGuard = true;
        endHold(false);
        const video = mainVideo();
        if (video && !video.paused) video.pause();
        log('too many skips in a row, playback stopped');
        return;
      }
      // Re-read right before acting: never skip a track other than the one judged.
      const current = page.readTrack();
      if (!current || trackKey(current) !== state.key) return;
      // Stay silent until the next track has been checked.
      beginHold(mainVideo(), SKIP_HOLD_MS);
      // The page reports a missing Next button only by failing the press:
      // then the hold just begun is ended again and nothing is recorded.
      if (!page.pressNext()) {
        endHold(true);
        log('next button not found');
        return;
      }
      skipTimes.push(now);
      state.skipped = true;
      log('skipping:', state.track.title, '-', state.verdict.reason);
      recordSkip(state.track, state.verdict);
    }

    function settled() {
      if (!live()) return;
      const track = page.readTrack();
      if (!track) return;
      const key = trackKey(track);
      if (key === state.key) return;
      state.track = track;
      state.key = key;
      state.skipped = false;
      state.labelFound = false;
      state.labelHits = null;
      state.judgedAt = clock.now();
      clock.clearTimeout(ahead.timer);
      ahead.timer = null;
      ahead.forKey = null;
      // A jump over AI tracks just finished: did it land where the queue said?
      landing.settled(track, ahead.busy);
      log('track:', track.title, track.artists);

      trackTimers.forEach((id) => clock.clearTimeout(id));
      trackTimers = LABEL_PROBE_MS.map((ms) => clock.setTimeout(probeAiLabel, ms));
      // A track that is still allowed once every check has run ends a run of
      // skips. Checked late on purpose: the label arrives after the track starts.
      trackTimers.push(clock.setTimeout(() => {
        if (!live() || state.verdict) return;
        skipTimes = [];
        state.stoppedByLoopGuard = false;
        onChange();
      }, SURVIVED_MS));
      judge();
    }

    // ---- inputs and page events ---------------------------------------------

    // { settings: all ten settings, listIds: { [sourceId]: Set } } replaces
    // both and judges the current track again. Switching back on gives the
    // loop guard a fresh start.
    function setInputs(inputs) {
      if (stopped) return;
      const wasEnabled = settings.enabled;
      settings = inputs.settings;
      listIds = inputs.listIds;
      if (settings.enabled && !wasEnabled) {
        state.stoppedByLoopGuard = false;
        skipTimes = [];
      }
      if (state.track) judge();
      else onChange();
    }

    // The player bar was found: judge what it shows right away.
    function barReady() {
      settled();
    }

    // The player bar changed: judge it once it has stopped changing.
    function barChanged() {
      if (stopped) return;
      clock.clearTimeout(settleTimer);
      settleTimer = clock.setTimeout(settled, SETTLE_MS);
    }

    // () -> what the status dot and the popup show about the current track.
    const snapshot = () => ({
      track: state.track,
      verdict: state.verdict,
      allowedByUser: state.allowedByUser,
      skipped: state.skipped,
      paused: state.stoppedByLoopGuard, // public name: the loop guard stopped playback
      labelHits: state.labelHits,
      labelFound: state.labelFound,
    });

    // Clears every timer, ends any jump and lets a held track play.
    function stop() {
      stopped = true;
      clock.clearTimeout(settleTimer);
      settleTimer = null;
      trackTimers.forEach((id) => clock.clearTimeout(id));
      trackTimers = [];
      clock.clearTimeout(ahead.timer);
      ahead.timer = null;
      clock.clearTimeout(ahead.jumpTimer);
      ahead.jumpTimer = null;
      ahead.busy = false;
      endHold(true);
    }

    return Object.freeze({
      setInputs,
      barReady,
      barChanged,
      loadStart,
      play,
      timeUpdate,
      userNext,
      snapshot,
      queueDebug,
      stop,
    });
  }

  globalThis.YAS_SESSION = Object.freeze({ MAX_SKIPS, create });
})();
