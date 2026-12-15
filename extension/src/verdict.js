// AI Skip for YouTube Music: the verdict module.
//
// Hides how a track's artists are compared with the user's lists and the
// sources, in which order the rules apply, which mark a row gets, which action
// a history entry offers, and every user-facing verdict and status wording
// (popup and status dot). Pure: no browser, document, clock or timers.
'use strict';

(() => {
  // Lower-case, NFKC-normalised, single-spaced and trimmed; null/undefined -> ''.
  const norm = (s) => (s || '').normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();

  // A clean list entry { name, channelId }, or null when the input is not
  // usable. Names are trimmed and capped at 200 characters; a channel ID is
  // kept only when it has YouTube's UC + 22 characters shape.
  function cleanEntry(raw) {
    if (!raw || typeof raw.name !== 'string') return null;
    const name = raw.name.trim().slice(0, 200);
    if (!name) return null;
    const channelId =
      typeof raw.channelId === 'string' && /^UC[\w-]{22}$/.test(raw.channelId)
        ? raw.channelId
        : null;
    return { name, channelId };
  }

  // Whether an entry names an artist. Channel IDs decide when both sides have
  // one; names are the fallback.
  const matches = (entry, artist) =>
    entry.channelId && artist.channelId
      ? entry.channelId === artist.channelId
      : norm(entry.name) === norm(artist.name);

  // Whether any entry of a list names the artist.
  const inList = (list, artist) => list.some((e) => matches(e, artist));

  // The one place settings become the `lists` of judgeArtists, decide and historyAction.
  const listsFrom = (settings, listIds) => ({
    allowed: settings.allowed,
    blocked: settings.blocked,
    switches: settings.sources,
    listIds,
  });

  // What your lists and the sources say about a set of artists:
  // { allowed: true }, a skip verdict { kind, source?, reason, culprit }, or
  // null. Order: your allowlist, your blocklist, then the sources in registry
  // order, each only when switched on. lists = { allowed, blocked, switches,
  // listIds } with listIds { [sourceId]: Set<channelId> }; a missing set is empty.
  function judgeArtists(artists, lists) {
    if (artists.some((a) => inList(lists.allowed, a))) return { allowed: true };

    let hit = artists.find((a) => inList(lists.blocked, a));
    if (hit) return { kind: 'blocked', reason: `You blocked ${hit.name}`, culprit: hit };

    for (const source of globalThis.YAS_SOURCES) {
      if (!globalThis.YAS_SOURCE_ON(source, lists.switches)) continue;
      const ids = lists.listIds[source.id];
      if (!ids) continue;
      hit = artists.find((a) => a.channelId && ids.has(a.channelId));
      if (hit) {
        return { kind: 'community', source: source.id, reason: `${hit.name} is on the ${source.name}`, culprit: hit };
      }
    }
    return null;
  }

  // The verdict for the playing track: { verdict, allowedByUser }. verdict is
  // a skip verdict or null. The playing track also gets YouTube's label, which
  // only shows once it plays; label = { found, skipLabel }. The label counts
  // only when no artist rule decided and the user has not allowed an artist.
  function decide(track, lists, label) {
    const byArtist = judgeArtists(track.artists, lists);
    const allowedByUser = Boolean(byArtist?.allowed);
    if (byArtist) return { verdict: byArtist.allowed ? null : byArtist, allowedByUser };
    if (label.skipLabel && label.found) {
      return {
        verdict: { kind: 'label', reason: "YouTube's AI label", culprit: track.artists.find((a) => !a.combined) || null },
        allowedByUser,
      };
    }
    return { verdict: null, allowedByUser };
  }

  // The mark for a row: 'BLOCKED' for your blocklist, 'AI' for any other skip
  // verdict, null for { allowed: true } or no verdict.
  const markFor = (verdict) =>
    verdict && !verdict.allowed ? (verdict.kind === 'blocked' ? 'BLOCKED' : 'AI') : null;

  // Status code and wording for the status dot and the popup.
  // s = { enabled, paused, verdict, skipped, allowedByUser, maxSkips } ->
  // { code: 'off'|'paused'|'skip'|'play', dotText, popupText }.
  function describe(s) {
    if (!s.enabled) return { code: 'off', dotText: 'off', popupText: 'Skipping is off' };
    if (s.paused) {
      return {
        code: 'paused',
        dotText: `stopped after ${s.maxSkips} AI tracks in a row`,
        popupText: 'Stopped: too many AI tracks in a row',
      };
    }
    if (s.verdict) {
      return {
        code: 'skip',
        dotText: `skip (${s.verdict.reason})`,
        popupText: `${s.skipped ? 'Skipped' : 'Skipping'}: ${s.verdict.reason}`,
      };
    }
    return {
      code: 'play',
      dotText: s.allowedByUser ? 'play (allowed by you)' : 'play',
      popupText: s.allowedByUser ? 'Allowed by you' : 'Allowed',
    };
  }

  // What a history entry offers for its culprit, given lists = { blocked,
  // allowed }: 'unblock' when you blocked it and it is still blocked, 'allow'
  // when something else skipped it and it is not allowed yet, 'allowed' when it
  // is already allowed, null otherwise (no culprit, or blocked then unblocked).
  function historyAction(item, lists) {
    const who = item.culprit;
    if (!who) return null;
    if (item.kind === 'blocked' && inList(lists.blocked, who)) return 'unblock';
    if (item.kind !== 'blocked' && !inList(lists.allowed, who)) return 'allow';
    if (inList(lists.allowed, who)) return 'allowed';
    return null;
  }

  globalThis.YAS_VERDICT = Object.freeze({
    norm,
    cleanEntry,
    matches,
    inList,
    listsFrom,
    judgeArtists,
    decide,
    markFor,
    describe,
    historyAction,
  });
})();
