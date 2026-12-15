// AI Skip for YouTube Music: the YouTube Music page adapter.
// Every read and write of YouTube Music's page goes through here, and only
// here uses YAS_SEL: the player bar's track, the queue (including the data
// YouTube Music attaches to queue items), the AI label, the repeat mode, the
// Next button, row marks, and the page's media events. Callers get plain
// objects back; no page node or page data leaves this file.
'use strict';

(() => {
  const CHANNEL_ID = /^UC[\w-]{22}$/;
  const QUEUE_RUNS_MAX = 20; // most byline runs read from one queue item's data

  // Text that counts as YouTube's AI label. UNVERIFIED against the live page and
  // English only. "No Gen AI" must never match.
  const LABEL_STRICT = /^(AI|(fully|partly)\s+gen(erative)?\s*AI|made with AI|AI[- ]generated)$/i;
  // Wider net, shown in the debug box only, to help find the real label.
  const LABEL_LOOSE = /^AI$|gen(erative)?\s*AI|made with AI|AI[- ]generated/i;

  const channelIdFrom = (href) => {
    // Exactly "UC" + 22 characters; anything else is not a channel ID.
    const m = /channel\/(UC[\w-]{22})(?![\w-])/.exec(href || '');
    return m ? m[1] : null;
  };

  // The byline reads "artist(s) • album • year". Artists are channel links, or
  // plain text when they have no channel page. Stop at the first bullet.
  function parseArtists(byline) {
    const artists = [];
    for (const node of byline.childNodes) {
      let text = node.textContent || '';
      let last = false;
      if (text.includes('•')) {
        // A separator on its own ends the artists. When the whole byline is one
        // piece of text ("Artist • Album"), the part before the bullet is kept.
        text = text.split('•')[0];
        last = true;
        if (!text.trim() || node.nodeName === 'A') break;
      }
      if (node.nodeName === 'A') {
        const name = text.trim();
        if (name) artists.push({ name, channelId: channelIdFrom(node.getAttribute('href')) });
        continue;
      }
      // Unlinked text may be several artists ("A, B & C") or one whose name
      // contains those characters ("Earth, Wind & Fire"). Keep the parts, and
      // also the whole text as a hidden extra so either form can match a list.
      const whole = text.trim();
      const parts = whole
        .split(/[,&]|\s(?:feat\.?|ft\.?|featuring)\s/i)
        .map((p) => p.trim())
        .filter(Boolean);
      for (const name of parts) artists.push({ name, channelId: null });
      if (parts.length > 1) artists.push({ name: whole, channelId: null, combined: true });
      if (last) break;
    }
    return artists;
  }

  // Create the adapter for one page.
  // deps: { document, sel (YAS_SEL) }. The MutationObserver used by watch()
  // comes from document.defaultView, so a test document brings its own.
  function create({ document, sel }) {
    // Artist links inside a row (playlist, search, home card): only channel
    // pages count, each listed once.
    function artistsOfRow(row) {
      const artists = [];
      const seen = new Set();
      for (const link of row.querySelectorAll(sel.rowArtistLink)) {
        const name = link.textContent.trim();
        const channelId = channelIdFrom(link.getAttribute('href'));
        const key = channelId || name;
        if (!name || seen.has(key)) continue;
        seen.add(key);
        artists.push({ name, channelId });
      }
      return artists;
    }

    // Artist channel IDs are not in the queue's HTML. They are in the data
    // YouTube Music attaches to each queue item, which Firefox lets a content
    // script read. That data is the page's own, so it is only read, never run,
    // and only well-formed channel IDs and plain text are taken from it.
    function artistsOfQueueItem(el) {
      const artists = [];
      try {
        const data = el.wrappedJSObject?.data;
        for (const field of ['longBylineText', 'shortBylineText']) {
          const runs = data?.[field]?.runs;
          const count = typeof runs?.length === 'number' ? Math.min(runs.length, QUEUE_RUNS_MAX) : 0;
          for (let i = 0; i < count; i += 1) {
            const id = runs[i]?.navigationEndpoint?.browseEndpoint?.browseId;
            const name = runs[i]?.text;
            if (typeof id !== 'string' || !CHANNEL_ID.test(id) || typeof name !== 'string') continue;
            if (!name.trim() || artists.some((a) => a.channelId === id)) continue;
            artists.push({ name: name.trim().slice(0, 200), channelId: id });
          }
          if (artists.length) break;
        }
      } catch {
        // Unreadable data: fall through to the names in the HTML.
      }
      if (artists.length) return { artists, viaData: true };
      const byline = el.querySelector(sel.queueByline);
      return { artists: byline ? parseArtists(byline) : [], viaData: false };
    }

    // The track in the player bar: { title, artists } (artists may include
    // `combined` extras), or null while the bar has no title or byline.
    function readTrack() {
      const titleEl = document.querySelector(sel.title);
      const bylineEl = document.querySelector(sel.byline);
      const title = titleEl?.textContent.trim();
      if (!title || !bylineEl) return null;
      return { title, artists: parseArtists(bylineEl) };
    }

    // The queue in play order: [{ title, artists, viaData, selected }], hidden
    // twins (the video version of a song, or the reverse) left out.
    function readQueue() {
      const items = [];
      for (const el of document.querySelectorAll(sel.queueItems)) {
        if (el.closest(sel.queueExclude)) continue;
        const { artists, viaData } = artistsOfQueueItem(el);
        items.push({
          title: (el.querySelector(sel.queueTitle)?.textContent || '').trim(),
          artists,
          viaData,
          selected: el.hasAttribute('selected'),
        });
      }
      return items;
    }

    // Text near the player that looks like YouTube's AI label:
    // { hits: [{ text, counts, html, parent }], found }. `counts` is true only
    // for the strict wording; `found` is true when any hit counts.
    function probeLabel() {
      const hits = [];
      for (const scope of document.querySelectorAll(sel.labelScope)) {
        for (const el of scope.querySelectorAll(sel.labelCandidate)) {
          if (el.children.length > 0) continue;
          const text = (el.textContent || '').trim();
          if (!text || text.length > 40 || !LABEL_LOOSE.test(text)) continue;
          if (el.closest(sel.labelExclude)) continue;
          hits.push({
            text,
            counts: LABEL_STRICT.test(text),
            html: el.outerHTML.slice(0, 300),
            parent: el.parentElement?.tagName,
          });
        }
      }
      return { hits, found: hits.some((h) => h.counts) };
    }

    // Every markable row: [{ artists, setMark(mark|null) }]. Queue items read
    // their artists the way readQueue does; other rows use their channel links.
    // setMark('AI'|'BLOCKED'|null) touches the row only when the mark changes.
    function rows() {
      const list = [];
      for (const row of document.querySelectorAll(sel.rows)) {
        const isQueueItem = row.nodeName === 'YTMUSIC-PLAYER-QUEUE-ITEM';
        const artists = isQueueItem ? artistsOfQueueItem(row).artists : artistsOfRow(row);
        const setMark = (mark) => {
          if (mark) {
            if (row.getAttribute('data-yas-mark') !== mark) row.setAttribute('data-yas-mark', mark);
          } else if (row.hasAttribute('data-yas-mark')) {
            row.removeAttribute('data-yas-mark');
          }
        };
        list.push({ artists, setMark });
      }
      return list;
    }

    // Marked rows are hidden by page.css while this attribute is on.
    function setHideMarked(on) {
      document.documentElement.toggleAttribute('data-yas-hide', Boolean(on));
    }

    // True when the player repeats the current track.
    function repeatOne() {
      const bar = document.querySelector(sel.playerBar);
      return /ONE/i.test(bar?.getAttribute('repeat-mode') || bar?.getAttribute('repeat-mode_') || '');
    }

    // Presses of "next" made by this script are flagged so they are not mistaken
    // for yours.
    let ownPress = false;

    // Presses the Next button once; false when there is no button.
    function pressNext() {
      const button = document.querySelector(sel.next);
      if (!button) return false;
      ownPress = true;
      try {
        button.click();
      } finally {
        ownPress = false;
      }
      return true;
    }

    // The player's media element (the first on the page), or null.
    function mainVideo() {
      return document.querySelector(sel.video);
    }

    // Starts watching the page; returns stop(), which removes every observer
    // and listener installed here. handlers: { barReady(), barChanged(),
    // rowsChanged(), loadStart(target), play(target), timeUpdate(target),
    // userNext() }. Media handlers get the event target unfiltered. The bar
    // observer waits for the player bar; barReady() runs once, synchronously,
    // when it is found (now or later). Nothing here is debounced.
    function watch(handlers) {
      const { MutationObserver } = document.defaultView;
      const observers = [];
      const onLoadStart = (e) => handlers.loadStart(e.target);
      const onPlay = (e) => handlers.play(e.target);
      const onTimeUpdate = (e) => handlers.timeUpdate(e.target);
      const onClick = (e) => {
        if (ownPress || !e.target?.closest?.(sel.nextHost)) return;
        handlers.userNext();
      };

      const rowObserver = new MutationObserver(() => handlers.rowsChanged());
      rowObserver.observe(document.body, { subtree: true, childList: true });
      observers.push(rowObserver);
      document.addEventListener('loadstart', onLoadStart, true);
      document.addEventListener('play', onPlay, true);
      document.addEventListener('timeupdate', onTimeUpdate, true);
      document.addEventListener('click', onClick, true);

      const follow = (bar) => {
        const barObserver = new MutationObserver(() => handlers.barChanged());
        barObserver.observe(bar, { subtree: true, childList: true, characterData: true });
        observers.push(barObserver);
        handlers.barReady();
      };
      const bar = document.querySelector(sel.playerBar);
      if (bar) {
        follow(bar);
      } else {
        const wait = new MutationObserver(() => {
          const found = document.querySelector(sel.playerBar);
          if (!found) return;
          wait.disconnect();
          follow(found);
        });
        observers.push(wait);
        wait.observe(document.documentElement, { subtree: true, childList: true });
      }

      return function stop() {
        observers.forEach((o) => o.disconnect());
        document.removeEventListener('loadstart', onLoadStart, true);
        document.removeEventListener('play', onPlay, true);
        document.removeEventListener('timeupdate', onTimeUpdate, true);
        document.removeEventListener('click', onClick, true);
      };
    }

    // Removes status dots left behind by an older copy of the add-on.
    function removeStaleDots() {
      for (const stale of document.querySelectorAll(sel.chip)) stale.remove();
    }

    return Object.freeze({
      readTrack,
      readQueue,
      probeLabel,
      rows,
      setHideMarked,
      repeatOne,
      pressNext,
      mainVideo,
      watch,
      removeStaleDots,
    });
  }

  globalThis.YAS_PAGE = Object.freeze({ create });
})();
