// AI Skip for YouTube Music: queue look-ahead planner and landing guard.
//
// Hides how the Queue is read for a Jump: which Row is the current Track, how
// long the run of AI tracks after it is, where the Jump should land, and
// whether Jumps keep landing where the Queue said. Pure: no page, no clock.
'use strict';

(() => {
  const { norm } = globalThis.YAS_VERDICT;

  // items: [{ title, artists, viaData, selected }] as read from the Queue;
  // track: the playing { title, artists } or null; judge(artists) -> Verdict
  // ({allowed:true}, a skip Verdict, or null); max: longest run worth jumping.
  // Returns { usable, items, withIds, current, ai, landOn }: what comes right
  // after the current track, the run of AI tracks and the first track after
  // them. `usable` is false whenever the picture is unclear.
  function plan(items, track, judge, { max }) {
    const result = {
      usable: false,
      items: items.length,
      withIds: items.filter((i) => i.viaData).length,
      current: -1,
      ai: [],
      landOn: null,
    };
    if (!items.length || !track) return result;

    // The current item must be identified beyond doubt, or nothing is jumped.
    const title = norm(track.title);
    const selected = items.map((item, i) => (item.selected ? i : -1)).filter((i) => i >= 0);
    const sameTitle = items.map((item, i) => (norm(item.title) === title ? i : -1)).filter((i) => i >= 0);
    let current = -1;
    if (selected.length === 1 && norm(items[selected[0]].title) === title) current = selected[0];
    else if (!selected.length && sameTitle.length === 1) current = sameTitle[0];
    if (current < 0) return result;
    result.current = current;

    let i = current + 1;
    for (; i < items.length; i += 1) {
      const verdict = judge(items[i].artists);
      if (!verdict || verdict.allowed) break;
      result.ai.push({ title: items[i].title, artists: items[i].artists, verdict });
    }
    result.landOn = i < items.length ? items[i].title : null;
    // Jump only when there is a clean track to land on and the run is short;
    // a longer run is left to the normal skipping, which stops after a few.
    result.usable = result.ai.length > 0 && result.ai.length <= max && result.landOn !== null;
    return result;
  }

  // Watches where Jumps land. expect(title) records the Landing a Jump aims
  // for; settled(track, jumping) is called for every new track: while the
  // Jump is still pressing it does nothing, afterwards it checks the Landing
  // once and clears the expectation. After maxMisses wrong Landings `broken`
  // stays true: the Queue is not being read right, so Jumps stop.
  function createLandingGuard({ maxMisses = 2 } = {}) {
    let expected = null;
    let misses = 0;
    let broken = false;
    return {
      expect(title) {
        expected = title;
      },
      settled(track, jumping) {
        if (expected === null || jumping) return;
        // A jump over AI tracks just finished: did it land where the queue said?
        if (norm(track.title) !== norm(expected)) {
          misses += 1;
          if (misses >= maxMisses) broken = true; // the queue is not being read right
        }
        expected = null;
      },
      get broken() {
        return broken;
      },
      get misses() {
        return misses;
      },
    };
  }

  globalThis.YAS_LOOKAHEAD = Object.freeze({ plan, createLandingGuard });
})();
