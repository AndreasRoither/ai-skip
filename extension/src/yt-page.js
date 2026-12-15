// AI Skip for YouTube Music: the YouTube (www.youtube.com) page adapter.
// Every read and write of youtube.com goes through here, and only here uses
// YAS_YT_SEL: the video on the watch page or the active short, video tiles,
// the main player's video, ads, the next-short button, the add-on's banner,
// and the page's navigation and media events. Page data is only read (via
// wrappedJSObject in Firefox), never written or run; only well-formed channel
// IDs and plain text are copied out. Callers get plain objects back; no page
// node or page data leaves this file. This file owns no timers.
'use strict';

(() => {
  const CHANNEL_ID = /^UC[\w-]{22}$/;
  const VIDEO_ID = /^[\w-]{11}$/;
  const TEXT_MAX = 200; // longest text copied out of page data
  const RUNS_MAX = 20; // most byline runs read from one tile
  const LIST_MAX = 500; // most entries read from one container list
  const SEARCH_NODES_MAX = 3000; // most objects visited looking for a channel link
  const SEARCH_DEPTH_MAX = 16;
  const CONTENT_ID = /(?:^|\s)content-id-([\w-]+)/;

  const channelIdOf = (value) => (typeof value === 'string' && CHANNEL_ID.test(value) ? value : null);

  // Plain text from a page string or a YouTube text object
  // ({ simpleText }, { runs: [{ text }] }, { content }); '' when none.
  function textOf(value) {
    let out = '';
    if (typeof value === 'string') {
      out = value;
    } else if (value && typeof value === 'object') {
      if (typeof value.simpleText === 'string') out = value.simpleText;
      else if (typeof value.content === 'string') out = value.content;
      else if (value.runs && typeof value.runs.length === 'number') {
        const count = Math.min(value.runs.length, RUNS_MAX);
        for (let i = 0; i < count; i += 1) {
          const part = value.runs[i]?.text;
          if (typeof part === 'string') out += part;
        }
      }
    }
    return out.trim().slice(0, TEXT_MAX);
  }

  const countOf = (list, max) => (list && typeof list.length === 'number' ? Math.min(list.length, max) : 0);

  // The page's own view of an element (Firefox content scripts see page data
  // through wrappedJSObject); test pages attach plain data to the element.
  const pageSide = (el) => el.wrappedJSObject || el;

  // Reads one property of an element's page-side object; undefined on failure.
  function pageProp(el, name) {
    try {
      return pageSide(el)[name];
    } catch {
      return undefined;
    }
  }

  // Channel links in byline runs: [{ name, channelId }], each channel once.
  function artistsFromRuns(data) {
    const artists = [];
    try {
      for (const field of ['longBylineText', 'ownerText', 'shortBylineText']) {
        const runs = data?.[field]?.runs;
        const count = countOf(runs, RUNS_MAX);
        for (let i = 0; i < count; i += 1) {
          const channelId = channelIdOf(runs[i]?.navigationEndpoint?.browseEndpoint?.browseId);
          if (!channelId || artists.some((a) => a.channelId === channelId)) continue;
          artists.push({ name: textOf(runs[i]?.text) || channelId, channelId });
        }
        if (artists.length) break;
      }
    } catch {
      // Unreadable data: no artists.
    }
    return artists;
  }

  // The first channel link anywhere inside `root` (bounded walk, document
  // order): { channelId, name }, name '' when the link has no text; or null.
  function findChannel(root) {
    try {
      const stack = [[root, 0]];
      let visited = 0;
      while (stack.length && visited < SEARCH_NODES_MAX) {
        const [node, depth] = stack.pop();
        visited += 1;
        if (!node || typeof node !== 'object') continue;
        const runId = channelIdOf(node.navigationEndpoint?.browseEndpoint?.browseId);
        if (runId) return { channelId: runId, name: textOf(node.text) };
        const id = channelIdOf(node.browseEndpoint?.browseId);
        if (id) return { channelId: id, name: '' };
        if (depth >= SEARCH_DEPTH_MAX) continue;
        const keys = Object.keys(node);
        for (let i = keys.length - 1; i >= 0; i -= 1) {
          const child = node[keys[i]];
          if (child && typeof child === 'object') stack.push([child, depth + 1]);
        }
      }
    } catch {
      // Unreadable data: no channel.
    }
    return null;
  }

  // The channel of a lockupViewModel: { channelId, name } or null. The name is
  // the first metadata text when present, else the channel ID.
  function channelOfLockup(lockup) {
    try {
      const meta = lockup?.metadata?.lockupMetadataViewModel;
      const channelId = channelIdOf(
        meta?.image?.decoratedAvatarViewModel?.rendererContext?.commandContext?.onTap?.innertubeCommand
          ?.browseEndpoint?.browseId,
      );
      if (!channelId) return null;
      const name = textOf(meta?.metadata?.contentMetadataViewModel?.metadataRows?.[0]?.metadataParts?.[0]?.text);
      return { channelId, name: name || channelId };
    } catch {
      return null;
    }
  }

  // Create the adapter for one page.
  // deps: { document, sel (YAS_YT_SEL) }. The MutationObserver used by watch()
  // and the location come from document.defaultView, so a test document
  // brings its own.
  function create({ document, sel }) {
    const view = document.defaultView;

    function path() {
      try {
        const p = view?.location?.pathname;
        return typeof p === 'string' ? p : '';
      } catch {
        return '';
      }
    }

    // Every kind of video tile, used by tiles() and watch().
    const tileSelector = `${sel.richItem}, ${sel.dataTiles}, ${sel.lockup}`;

    const isWatch = () => path() === '/watch';
    const shortId = () => /^\/shorts\/([\w-]{11})(?![\w-])/.exec(path())?.[1] || null;

    // The reel on screen: the one marked active, or the only one.
    function activeReel() {
      const active = document.querySelector(sel.activeReel);
      if (active) return active;
      const reels = document.querySelectorAll(sel.reel);
      return reels.length === 1 ? reels[0] : null;
    }

    // The channel and title in the watch-next data's info renderers:
    // { channelId, name, title } or null.
    function watchNextOwner(data) {
      try {
        const contents = data?.contents?.twoColumnWatchNextResults?.results?.results?.contents;
        const count = countOf(contents, LIST_MAX);
        let owner = null;
        let title = '';
        for (let i = 0; i < count; i += 1) {
          const primary = contents[i]?.videoPrimaryInfoRenderer;
          if (primary && !title) title = textOf(primary.title);
          const renderer = contents[i]?.videoSecondaryInfoRenderer?.owner?.videoOwnerRenderer;
          const channelId = channelIdOf(renderer?.navigationEndpoint?.browseEndpoint?.browseId);
          if (channelId && !owner) owner = { channelId, name: textOf(renderer.title?.runs?.[0]?.text) };
        }
        return owner ? { ...owner, title } : null;
      } catch {
        return null;
      }
    }

    function watchVideo() {
      if (document.querySelector(sel.miniplayer)) return null;
      const flexy = document.querySelector(sel.watchFlexy);
      const videoId = flexy?.getAttribute('video-id');
      if (!videoId || !VIDEO_ID.test(videoId)) return null;
      // playerData is left over from the previous video after an in-page
      // navigation: trust it only when it is about this video.
      try {
        const details = pageProp(flexy, 'playerData')?.videoDetails;
        const channelId = channelIdOf(details?.channelId);
        if (channelId && details.videoId === videoId) {
          return {
            kind: 'watch',
            videoId,
            title: textOf(details.title),
            artists: [{ name: textOf(details.author) || channelId, channelId }],
          };
        }
      } catch {
        // Unreadable player data: try the watch-next data.
      }
      // The watch-next data and the channel box lag behind an in-page
      // navigation too, and carry no video ID of their own: trust them only
      // while the watch-next data says it is about this video. Otherwise null,
      // and the caller asks again once the page has caught up.
      const data = pageProp(flexy, 'data');
      let endpointId;
      try {
        endpointId = data?.currentVideoEndpoint?.watchEndpoint?.videoId;
      } catch {
        endpointId = undefined;
      }
      if (endpointId !== videoId) return null;
      const next = watchNextOwner(data);
      const owner = document.querySelector(sel.owner);
      const found = next || (owner ? findChannel(pageProp(owner, 'data')) : null);
      if (!found) return null;
      return {
        kind: 'watch',
        videoId,
        title: next?.title || textOf(document.querySelector(sel.watchTitle)?.textContent),
        artists: [{ name: found.name || found.channelId, channelId: found.channelId }],
      };
    }

    function shortVideo(videoId) {
      const reel = activeReel();
      if (!reel) return null;
      try {
        const data = pageProp(reel, 'data');
        // A reel whose data names another video is stale.
        const dataId = data?.videoId ?? data?.command?.reelWatchEndpoint?.videoId;
        if (typeof dataId === 'string' && dataId !== videoId) return null;
        const overlay = data?.reelPlayerOverlayRenderer;
        const found = findChannel(overlay);
        if (!found) return null;
        const title = textOf(
          overlay?.reelPlayerHeaderSupportedRenderers?.reelPlayerHeaderRenderer?.reelTitleText,
        );
        return {
          kind: 'short',
          videoId,
          title,
          artists: [{ name: found.name || found.channelId, channelId: found.channelId }],
        };
      } catch {
        return null;
      }
    }

    // The video on the watch page or the short on screen:
    // { kind: 'watch'|'short', videoId, title, artists: [{ name, channelId }] },
    // or null elsewhere, while the miniplayer is up, or when the channel is
    // unknown.
    function currentVideo() {
      if (isWatch()) return watchVideo();
      const id = shortId();
      return id ? shortVideo(id) : null;
    }

    // The channel whose page this is (/channel/UC… or /@handle), or null.
    function pageChannel() {
      const p = path();
      const direct = /^\/channel\/(UC[\w-]{22})(?![\w-])/.exec(p);
      if (direct) return direct[1];
      if (!p.startsWith('/@')) return null;
      const href = document.querySelector(sel.canonical)?.getAttribute('href') || '';
      return /\/channel\/(UC[\w-]{22})(?![\w-])/.exec(href)?.[1] || null;
    }

    // contentId -> { channelId, name } for the lockups listed in the sidebar's data.
    function sidebarChannels() {
      const map = new Map();
      for (const container of document.querySelectorAll(sel.sidebar)) {
        try {
          const results = pageProp(container, 'data')?.results;
          const add = (item) => {
            const lockup = item?.lockupViewModel;
            const id = lockup?.contentId;
            if (typeof id !== 'string' || map.has(id)) return;
            const channel = channelOfLockup(lockup);
            if (channel) map.set(id, channel);
          };
          const count = countOf(results, LIST_MAX);
          for (let i = 0; i < count; i += 1) {
            add(results[i]);
            const contents = results[i]?.itemSectionRenderer?.contents;
            const inner = countOf(contents, LIST_MAX);
            for (let j = 0; j < inner; j += 1) add(contents[j]);
          }
        } catch {
          // Unreadable data: those lockups stay unmarked.
        }
      }
      return map;
    }

    function lockupVideoId(el) {
      const host = el.matches(sel.lockupId) ? el : el.querySelector(sel.lockupId);
      return CONTENT_ID.exec(host?.getAttribute('class') || '')?.[1] || null;
    }

    function richItemArtists(el, channelPage) {
      try {
        const content = pageProp(el, 'data')?.content;
        if (content?.lockupViewModel) {
          const channel = channelOfLockup(content.lockupViewModel);
          if (channel) return [channel];
        } else if (content?.videoRenderer) {
          const artists = artistsFromRuns(content.videoRenderer);
          if (artists.length) return artists;
        }
      } catch {
        // Unreadable data: fall back to the page's channel.
      }
      return channelPage ? [{ name: channelPage, channelId: channelPage }] : [];
    }

    // Every video tile, each once: [{ artists, setMark(mark|null) }]. A tile
    // inside a home/channel grid item is that item. setMark writes
    // data-yas-mark on the tile's outer element only when the mark changes.
    // Container data is read once per call.
    function tiles() {
      const list = [];
      let sidebar = null;
      let channelPage;
      for (const el of document.querySelectorAll(tileSelector)) {
        let artists;
        if (el.matches(sel.richItem)) {
          if (channelPage === undefined) channelPage = pageChannel();
          artists = richItemArtists(el, channelPage);
        } else if (el.closest(sel.richItem)) {
          continue; // the grid item is the tile
        } else if (el.matches(sel.lockup)) {
          if (!sidebar) sidebar = sidebarChannels();
          const channel = sidebar.get(lockupVideoId(el));
          artists = channel ? [channel] : [];
        } else {
          artists = artistsFromRuns(pageProp(el, 'data'));
        }
        const setMark = (mark) => {
          if (mark) {
            if (el.getAttribute('data-yas-mark') !== mark) el.setAttribute('data-yas-mark', mark);
          } else if (el.hasAttribute('data-yas-mark')) {
            el.removeAttribute('data-yas-mark');
          }
        };
        list.push({ artists: artists.map(({ name, channelId }) => ({ name, channelId })), setMark });
      }
      return list;
    }

    // Marked tiles are hidden by page.css while this attribute is on.
    function setHideMarked(on) {
      document.documentElement.toggleAttribute('data-yas-hide', Boolean(on));
    }

    // The main player's video on the watch page, the active reel's video on
    // Shorts; never a hover preview or an inactive reel.
    function mainVideo() {
      let video = null;
      if (isWatch()) {
        video = document.querySelector(sel.playerVideo);
      } else if (shortId()) {
        const reel = activeReel();
        video = reel?.querySelector(sel.reelVideo) || null;
        if (!video && reel) video = document.querySelector(sel.shortsVideo);
      }
      return video && !video.closest(sel.preview) ? video : null;
    }

    // True while YouTube plays an ad in the main player or, on Shorts, in the
    // active reel's player (which is not #movie_player).
    function adShowing() {
      const hasAdClass = (player) => Boolean(player) && sel.adClasses.some((c) => player.classList.contains(c));
      if (hasAdClass(document.querySelector(sel.player))) return true;
      if (shortId() && hasAdClass(activeReel()?.querySelector(sel.reelPlayer))) return true;
      return Boolean(document.querySelector(sel.adOverlay));
    }

    // Presses YouTube's "next short" button; false when there is none.
    function nextShort() {
      const button = document.querySelector(sel.nextShort);
      if (!button) return false;
      button.click();
      return true;
    }

    // ---- banner ---------------------------------------------------------------

    // Keeps clicks on the banner away from the player (which would toggle
    // playback or fullscreen).
    const STOP_EVENTS = ['click', 'dblclick', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'touchstart'];
    const stopEvent = (e) => e.stopPropagation();

    let banner = null; // { el, play, allow, onPlay, onAllow }

    function bannerHost() {
      if (isWatch()) return document.querySelector(sel.player);
      if (!shortId()) return null;
      const reel = activeReel();
      return reel ? reel.querySelector(sel.reelPlayer) || reel : null;
    }

    function hideBanner() {
      if (!banner) return;
      const { el, play, allow, onPlay, onAllow } = banner;
      banner = null;
      play.removeEventListener('click', onPlay);
      allow.removeEventListener('click', onAllow);
      for (const type of STOP_EVENTS) el.removeEventListener(type, stopEvent);
      el.remove();
    }

    // Shows the add-on's banner over the player, replacing any earlier one.
    // Text is set with textContent only. Returns false when there is no player
    // to put it on.
    function showBanner({ title, reason, onPlay, onAllow }) {
      hideBanner();
      const host = bannerHost();
      if (!host) return false;
      const el = document.createElement('div');
      el.id = 'yas-banner';
      el.className = 'yas-banner';
      el.setAttribute('role', 'alert');
      const heading = document.createElement('p');
      heading.className = 'yas-banner-title';
      heading.textContent = typeof title === 'string' ? title : '';
      const why = document.createElement('p');
      why.className = 'yas-banner-reason';
      why.textContent = typeof reason === 'string' ? reason : '';
      const actions = document.createElement('div');
      actions.className = 'yas-banner-actions';
      const play = document.createElement('button');
      play.type = 'button';
      play.className = 'yas-banner-play';
      play.textContent = 'Play anyway';
      const allow = document.createElement('button');
      allow.type = 'button';
      allow.className = 'yas-banner-allow';
      allow.textContent = 'Allow artist';
      actions.append(play, allow);
      el.append(heading, why, actions);
      const state = {
        el,
        play,
        allow,
        onPlay: () => onPlay?.(),
        onAllow: () => onAllow?.(),
      };
      play.addEventListener('click', state.onPlay);
      allow.addEventListener('click', state.onAllow);
      for (const type of STOP_EVENTS) el.addEventListener(type, stopEvent);
      host.append(el);
      banner = state;
      return true;
    }

    // True while this adapter's banner is on the page (a re-render by YouTube
    // can detach it).
    function bannerShown() {
      return Boolean(banner && banner.el.isConnected);
    }

    // Removes banners left behind by an older copy of the add-on.
    function removeStale() {
      for (const el of document.querySelectorAll(sel.banner)) {
        if (el !== banner?.el) el.remove();
      }
    }

    // ---- watching ---------------------------------------------------------------

    // Starts watching the page; returns stop(), which removes every observer
    // and listener installed here. handlers: { videoChanged(), tilesChanged(),
    // play(target), loadStart(target) }. Media events count only when they
    // come from mainVideo(). Nothing here is debounced.
    function watch(handlers) {
      const { MutationObserver } = view;
      const fromMain = (e) => e.target && e.target === mainVideo();
      const onNavigate = () => handlers.videoChanged();
      const onLoadStart = (e) => {
        if (!fromMain(e)) return;
        handlers.loadStart?.(e.target);
        handlers.videoChanged();
      };
      const onLoadedData = (e) => {
        if (fromMain(e)) handlers.videoChanged();
      };
      const onPlay = (e) => {
        if (fromMain(e)) handlers.play(e.target);
      };

      // Players redraw their time display and progress bar many times a
      // second; only changes that add, remove or re-render tiles count, so
      // tiles are not re-read every 500 ms while a video plays.
      const isOrHasTile = (node) =>
        node.nodeType === 1 && (node.matches(tileSelector) || Boolean(node.querySelector(tileSelector)));
      const touchesTiles = (r) => {
        const target = r.target;
        if (target.closest?.(sel.quietAreas)) return false;
        // YouTube reuses tile elements for other videos and re-renders their
        // insides, so a change inside a tile counts too.
        if (target.closest?.(tileSelector)) return true;
        for (const node of r.addedNodes) if (isOrHasTile(node)) return true;
        for (const node of r.removedNodes) if (isOrHasTile(node)) return true;
        return false;
      };

      const observer = new MutationObserver((records) => {
        let reelChanged = false;
        let treeChanged = false;
        for (const r of records) {
          if (r.type === 'attributes') {
            if (r.attributeName === sel.reelActiveAttr && r.target.matches?.(sel.reel)) reelChanged = true;
          } else if (r.type === 'childList' && !treeChanged && touchesTiles(r)) {
            treeChanged = true;
          }
        }
        if (reelChanged) handlers.videoChanged();
        if (treeChanged) handlers.tilesChanged();
      });
      observer.observe(document.body, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: [sel.reelActiveAttr],
      });
      document.addEventListener('yt-navigate-finish', onNavigate);
      document.addEventListener('loadstart', onLoadStart, true);
      document.addEventListener('loadeddata', onLoadedData, true);
      document.addEventListener('play', onPlay, true);

      return function stop() {
        observer.disconnect();
        document.removeEventListener('yt-navigate-finish', onNavigate);
        document.removeEventListener('loadstart', onLoadStart, true);
        document.removeEventListener('loadeddata', onLoadedData, true);
        document.removeEventListener('play', onPlay, true);
      };
    }

    return Object.freeze({
      currentVideo,
      tiles,
      setHideMarked,
      mainVideo,
      adShowing,
      nextShort,
      showBanner,
      hideBanner,
      bannerShown,
      watch,
      removeStale,
    });
  }

  globalThis.YAS_YT_PAGE = Object.freeze({ create });
})();
