// AI Skip for YouTube Music: list ingest.
// Turns the downloaded text of a community list into the channel IDs to store
// and the meta the popup shows. Every Source format is parsed here and only
// here; the background script keeps the download, the schedule, the switches
// and the storage calls.
//
// The lists are other people's files, fetched from a moving branch, so every
// file is treated as untrusted:
// - only strings shaped exactly like a YouTube channel ID are kept;
// - a list that is implausibly small, has shrunk by more than half or has more
//   than doubled since the last good download is rejected and the old one kept.
// Pure: no browser APIs, no clock; the caller passes `now`.
'use strict';

(() => {
  const DAY_MS = 24 * 60 * 60 * 1000;
  const MAX_IDS = 300000;
  const GUARD_EXPIRY_MS = 30 * DAY_MS; // after this long, size-change guards no longer apply
  const CHANNEL_ID = /^UC[\w-]{22}$/;
  const ABP_RULE = /a\[href\*="(UC[\w-]{22})"\]/;
  const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

  // (format, text) -> { ids, listUpdated }. ids are unique well-formed channel
  // IDs in file order; anything else is dropped. listUpdated is 'YYYY-MM-DD' or
  // null. Throws on unparsable JSON or an unexpected layout.
  function parseList(format, text) {
    let candidates = [];
    let listUpdated = null;
    if (format === 'artists-json') {
      const data = JSON.parse(text);
      if (!Array.isArray(data?.artists)) throw new Error('unexpected file layout');
      candidates = data.artists.map((a) => a?.channelId);
      if (typeof data.updated === 'string' && ISO_DATE.test(data.updated)) listUpdated = data.updated;
    } else {
      for (const raw of text.split('\n')) {
        const line = raw.trim();
        if (line.startsWith('!')) {
          const m = /^!\s*Last updated:\s*(\d{4}-\d{2}-\d{2})\s*$/i.exec(line);
          if (m) listUpdated = m[1];
        } else if (format === 'ids-text') {
          candidates.push(line);
        } else if (format === 'abp-text') {
          const m = ABP_RULE.exec(line);
          if (m) candidates.push(m[1]);
        }
      }
    }
    const ids = [...new Set(candidates.filter((id) => typeof id === 'string' && CHANNEL_ID.test(id)))];
    return { ids, listUpdated };
  }

  // text -> Set of channel IDs that a list found by name search (Ammit's
  // resolved.json). Throws on a bad layout or fewer than 100 IDs.
  function parseNameMatched(text) {
    const yt = JSON.parse(text)?.yt;
    if (!yt || typeof yt !== 'object') throw new Error('unexpected file layout');
    const ids = new Set(Object.values(yt).filter((id) => typeof id === 'string' && CHANNEL_ID.test(id)));
    if (ids.size < 100) throw new Error('name-match file looks broken');
    return ids;
  }

  // (source, count, old meta|undefined, now ms) -> nothing; throws when the new
  // count is implausible. Size-change guards apply only while the last good
  // download is younger than 30 days.
  function checkPlausible(source, count, old, now) {
    if (count < source.minCount) throw new Error('list looks broken (too few entries)');
    if (count > MAX_IDS) throw new Error('list looks broken (too many entries)');
    const recent = old?.fetchedAt && now - old.fetchedAt < GUARD_EXPIRY_MS;
    if (recent && old.count) {
      if (count < old.count / 2) throw new Error('list shrank by more than half, kept the old one');
      if (count > old.count * 2) throw new Error('list more than doubled, kept the old one');
    }
  }

  // (source, { main, nameMatched }, old meta|undefined, now ms) -> { ids, meta }
  // with meta = { count, listUpdated, fetchedAt: now, error: null }. Throws on
  // any problem; the caller stores nothing then and records failedMeta.
  function ingest(source, files, old, now) {
    let { ids, listUpdated } = parseList(source.format, files.main);
    if (source.nameMatchedUrl) {
      // If this second file cannot be read the source fails as a whole: the
      // unsplit list is never used as a fallback.
      const guessed = parseNameMatched(files.nameMatched);
      const wantGuessed = source.keep === 'name-matched';
      ids = ids.filter((id) => guessed.has(id) === wantGuessed);
    }
    checkPlausible(source, ids.length, old, now);
    return { ids, meta: { count: ids.length, listUpdated, fetchedAt: now, error: null } };
  }

  // (old meta|undefined, err) -> meta that keeps the last good count, date and
  // fetch time and records why this refresh failed.
  function failedMeta(old, err) {
    const reason = err?.name === 'AbortError' ? 'download timed out' : String(err?.message || err);
    return {
      count: old?.count ?? 0,
      listUpdated: old?.listUpdated ?? null,
      fetchedAt: old?.fetchedAt ?? null,
      error: reason,
    };
  }

  globalThis.YAS_INGEST = Object.freeze({ parseList, parseNameMatched, checkPlausible, ingest, failedMeta });
})();
