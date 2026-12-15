// AI Skip for YouTube Music: the YouTube video guard.
//
// Hides the playback policy for the Video on www.youtube.com: when a changed
// page is read again, how a Video is judged, pausing an AI Video on the watch
// page and showing the Banner, waiting out ads without touching anything,
// holding the pause against the page's own attempts to resume, the Banner's
// "Play anyway" and "Allow artist", the Skip of an AI short with its Loop
// guard, and History recording calls. Everything it touches comes in through
// create(deps): the YouTube page adapter, the clock, History recording,
// allowing an artist, a change callback, a log and the liveness check. The
// media element is used only through paused, pause() and play().
'use strict';

(() => {
  const VERDICT = globalThis.YAS_VERDICT;

  const CHANGE_MS = 300; // the page updates in several steps; read it once it has settled
  const NULL_RETRIES = 5; // a changed page may not show its video yet: read again this often
  const AD_POLL_MS = 500; // how often an ad is checked for having ended
  const AD_MAX_CHECKS = 120; // 60 s of ad checks, then wait for the next change instead
  const REPAUSE_MAX = 3; // the page resuming more often than this ...
  const REPAUSE_WINDOW_MS = 2000; // ... inside this window means the user wants the video
  const PRESS_GAP_MS = 1000; // the same short judged again this soon is never pressed twice
  // Same values as YouTube Music's session on purpose; youtube.com does not load session.js.
  const MAX_SKIPS = 5; // this many shorts skipped inside the window = stop, likely a loop
  const SKIP_WINDOW_MS = 30000;
  const MAX_REMEMBERED = 200; // videoIds kept per tab for "recorded" and "played anyway"

  // deps = { page, clock: { now, setTimeout, clearTimeout }, recordSkip(video, verdict),
  // allowArtist(culprit), onChange(), log(...args), alive() -> boolean } -> guard.
  // Nothing acts until setInputs() has given it settings; alive() false makes
  // every handler and timer return without acting.
  function create({ page, clock, recordSkip, allowArtist, onChange, log, alive }) {
    // Until the first setInputs() everything is off, so nothing is paused or skipped.
    let settings = { enabled: false, youtube: false, sources: {}, blocked: [], allowed: [] };
    let listIds = {};
    let stopped = false;

    let changeTimer = null;
    let nullReads = 0;
    let adTimer = null;
    let adChecks = 0; // ad checks since the current wait began
    let skipTimes = [];
    let stoppedByLoopGuard = false;
    let lastPress = null; // { videoId, at } of the last next-short press
    // Outlive a change of Video, so that going back to a Video in this tab
    // neither adds a second History entry nor blocks what the user chose to play.
    const recordedIds = new Set();
    const playedAnywayIds = new Set();

    // Per-Video state; a new videoId starts it afresh.
    const fresh = () => ({
      video: null,
      verdict: null,
      blocking: false, // the guard decided to keep this Video paused behind the Banner
      bannerUp: false,
      pausedMedia: null, // the media element the guard paused, if any
      repauses: [], // when the page's resumes were undone
      awaitingNext: false, // "next short" was pressed; wait for the page to change
    });
    let state = fresh();

    const live = () => !stopped && alive();
    const active = () => Boolean(settings.enabled && settings.youtube);
    const playedAnyway = () => Boolean(state.video && playedAnywayIds.has(state.video.videoId));

    // Insertion order is age; re-adding makes an id the newest.
    function remember(set, id) {
      set.delete(id);
      set.add(id);
      if (set.size > MAX_REMEMBERED) set.delete(set.values().next().value);
    }

    function markPlayedAnyway() {
      remember(playedAnywayIds, state.video.videoId);
      state.blocking = false;
      state.pausedMedia = null;
    }

    function record() {
      const { videoId } = state.video;
      if (recordedIds.has(videoId)) return;
      remember(recordedIds, videoId);
      recordSkip(state.video, state.verdict);
    }

    function cancelAdWait() {
      clock.clearTimeout(adTimer);
      adTimer = null;
    }

    function hideBanner() {
      if (!state.bannerUp) return;
      state.bannerUp = false;
      page.hideBanner();
    }

    // Lets a Video play again, but only one the guard paused itself, and
    // never while an ad plays.
    function release() {
      const media = state.pausedMedia;
      state.pausedMedia = null;
      if (!media || !media.paused || page.adShowing()) return;
      const started = media.play();
      if (started?.catch) started.catch(() => {});
    }

    function pauseMedia(media) {
      if (!media || media.paused) return;
      media.pause();
      state.pausedMedia = media;
    }

    // The Banner's buttons act only for the Video they were shown for.
    const isCurrent = (videoId) => live() && state.video?.videoId === videoId;

    function playAnyway(videoId) {
      if (!isCurrent(videoId)) return;
      markPlayedAnyway();
      cancelAdWait();
      hideBanner();
      // The user's choice also covers a Video they had paused themselves.
      const media = page.mainVideo();
      if (media && media.paused && !page.adShowing()) {
        const started = media.play();
        if (started?.catch) started.catch(() => {});
      }
      onChange();
    }

    function allow(videoId) {
      if (!isCurrent(videoId) || !state.verdict?.culprit) return;
      // The resulting store change comes back through setInputs, which clears
      // the verdict, hides the Banner and lets a Video the guard paused play.
      allowArtist(state.verdict.culprit);
    }

    function showBanner() {
      const { videoId, title } = state.video;
      state.bannerUp = true;
      page.showBanner({
        videoId,
        title,
        reason: state.verdict.reason,
        onPlay: () => playAnyway(videoId),
        onAllow: () => allow(videoId),
      });
    }

    // Pause the Video and show the Banner; record the Video once.
    function block() {
      state.blocking = true;
      pauseMedia(page.mainVideo());
      if (!state.bannerUp || !page.bannerShown()) showBanner();
      record();
    }

    function skipShort() {
      const { videoId } = state.video;
      const now = clock.now();
      if (lastPress && lastPress.videoId === videoId && now - lastPress.at < PRESS_GAP_MS) return;
      skipTimes = skipTimes.filter((t) => now - t < SKIP_WINDOW_MS);
      if (stoppedByLoopGuard || skipTimes.length >= MAX_SKIPS) {
        if (!stoppedByLoopGuard) log('too many skips in a row, playback stopped');
        stoppedByLoopGuard = true;
        block();
        return;
      }
      if (!page.nextShort()) {
        log('next short button not found');
        block();
        return;
      }
      skipTimes.push(now);
      lastPress = { videoId, at: now };
      state.awaitingNext = true;
      log('skipping:', state.video.title, '-', state.verdict.reason);
      record();
    }

    // Acts on a standing verdict; during an ad touches nothing and checks again later.
    function enforce() {
      if (page.adShowing()) {
        waitForAd();
        return;
      }
      if (state.video.kind === 'short' && !state.blocking) skipShort();
      else block();
    }

    function waitForAd() {
      if (adTimer) return;
      adChecks = 0;
      const tick = () => {
        adTimer = null;
        if (!live()) return;
        if (page.adShowing()) {
          adChecks += 1;
          if (adChecks >= AD_MAX_CHECKS) {
            // The next change or play judges again.
            log('ad wait timed out');
            return;
          }
          adTimer = clock.setTimeout(tick, AD_POLL_MS);
          return;
        }
        judge();
      };
      adTimer = clock.setTimeout(tick, AD_POLL_MS);
    }

    function judge() {
      cancelAdWait();
      const video = state.video;
      if (!video) {
        onChange();
        return;
      }
      state.verdict = VERDICT.decide(video, VERDICT.listsFrom(settings, listIds), { found: false, skipLabel: false }).verdict;
      if (!state.verdict || !active()) {
        state.blocking = false;
        hideBanner();
        release();
        // A clean Video ends a run of skipped shorts.
        if (!state.verdict && active()) {
          skipTimes = [];
          stoppedByLoopGuard = false;
        }
      } else if (playedAnyway()) {
        // The user chose this Video earlier in this tab; a pause carried over
        // from the previous Video is undone.
        release();
      } else if (!state.awaitingNext) {
        enforce();
      }
      onChange();
    }

    // Reads the page once it has settled. A changed page that shows no Video
    // yet is read again a few times; after that the Video is gone.
    function read() {
      changeTimer = null;
      if (!live()) return;
      const video = page.currentVideo();
      if (!video) {
        if (nullReads < NULL_RETRIES) {
          nullReads += 1;
          changeTimer = clock.setTimeout(read, CHANGE_MS);
          return;
        }
        if (!state.video) return;
        // Navigated away (or the miniplayer took over): forget the Video
        // without resuming it.
        cancelAdWait();
        hideBanner();
        state = fresh();
        onChange();
        return;
      }
      if (video.videoId !== state.video?.videoId) {
        cancelAdWait();
        hideBanner();
        // YouTube plays the next Video in the same media element: a pause the
        // guard made for the previous Video stays the guard's, so judge()
        // undoes it when the new Video is clean.
        const carried = state.pausedMedia;
        state = fresh();
        state.pausedMedia = carried;
        log('video:', video.title, video.artists);
      }
      state.video = video;
      state.awaitingNext = false;
      judge();
    }

    // ---- inputs and page events ---------------------------------------------

    // { settings: all settings incl. youtube, listIds: { [sourceId]: Set } }
    // replaces both and judges the current Video again. Switching back on
    // gives the loop guard a fresh start.
    function setInputs(inputs) {
      if (stopped) return;
      const wasActive = active();
      settings = inputs.settings;
      listIds = inputs.listIds;
      if (active() && !wasActive) {
        stoppedByLoopGuard = false;
        skipTimes = [];
      }
      judge();
    }

    // The page navigated or loaded media: read it once it has settled.
    function videoChanged() {
      if (!live()) return;
      nullReads = 0;
      cancelAdWait();
      clock.clearTimeout(changeTimer);
      changeTimer = clock.setTimeout(read, CHANGE_MS);
    }

    // The main video started loading new media, so the Video is about to
    // change: stop holding the old one at once, before the settled read,
    // without resuming anything. Clearing the verdict keeps play() from
    // blocking again until read() has judged the page.
    function loadStart() {
      if (!live()) return;
      cancelAdWait();
      state.blocking = false;
      state.verdict = null;
      hideBanner();
      onChange();
    }

    // The page started playback of the main video.
    function play(target) {
      if (!live() || !state.video || !state.verdict || !active() || playedAnyway()) return;
      // YouTube reuses the <video>: a play for the next Video can arrive
      // before the settled read. Never pause that one for the old verdict.
      if (page.currentVideo()?.videoId !== state.video.videoId) {
        videoChanged();
        return;
      }
      if (page.adShowing()) return;
      if (!state.blocking) {
        // Not blocked yet (an ad wait gave up, or it is still waiting): judge now.
        if (!state.awaitingNext) {
          enforce();
          onChange();
        }
        return;
      }
      const now = clock.now();
      state.repauses = state.repauses.filter((t) => now - t < REPAUSE_WINDOW_MS);
      if (state.repauses.length >= REPAUSE_MAX) {
        // The user clearly wants this one.
        log('played anyway after repeated resumes:', state.video.title);
        markPlayedAnyway();
        hideBanner();
        onChange();
        return;
      }
      state.repauses.push(now);
      pauseMedia(target);
      if (!state.bannerUp || !page.bannerShown()) showBanner();
    }

    // () -> what the guard knows about the current Video.
    const snapshot = () => ({
      video: state.video,
      verdict: state.verdict,
      bannerShown: state.bannerUp && page.bannerShown(),
      stoppedByLoopGuard,
    });

    // Clears every timer and hides the Banner. Only a Video the guard paused
    // plays again, and not with release: false: a newer copy of the content
    // script has taken over the page and keeps it paused, so resuming here
    // would let a moment of audio through.
    function stop({ release: resume = true } = {}) {
      stopped = true;
      clock.clearTimeout(changeTimer);
      changeTimer = null;
      cancelAdWait();
      hideBanner();
      if (resume) release();
    }

    return Object.freeze({ setInputs, videoChanged, loadStart, play, snapshot, stop });
  }

  globalThis.YAS_VIDEO_GUARD = Object.freeze({ MAX_SKIPS, create });
})();
