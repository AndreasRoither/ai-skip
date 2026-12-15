// AI Skip for YouTube Music: every youtube.com selector, used only by
// yt-page.js, the YouTube page adapter. Checked on the live page on
// 2026-12-15 unless marked UNVERIFIED. Never match on aria-labels: they are
// localized.
'use strict';

(() => {
  globalThis.YAS_YT_SEL = Object.freeze({
    // Watch page: the page element carries the video ID; its playerData holds
    // videoDetails (channelId, author, title, videoId), possibly stale after
    // an in-page navigation.
    watchFlexy: 'ytd-watch-flexy',
    // Channel box under the video; its data links the channel.
    owner: 'ytd-watch-flexy ytd-video-owner-renderer',
    watchTitle: 'ytd-watch-metadata h1',
    // The main player and its video; ads are announced by classes on it.
    player: '#movie_player',
    playerVideo: '#movie_player video',
    adClasses: Object.freeze(['ad-showing', 'ad-interrupting']),
    adOverlay: '.ytp-ad-player-overlay',
    // Hover previews on tiles play in their own player; never the main video.
    preview: '#inline-preview-player',
    // While the miniplayer is up the page is not a watch page for us.
    miniplayer: 'ytd-miniplayer[active]',
    // Shorts: one renderer per reel; the one on screen has `is-active`.
    reel: 'ytd-reel-video-renderer',
    activeReel: 'ytd-reel-video-renderer[is-active]',
    reelActiveAttr: 'is-active',
    reelVideo: 'video',
    // UNVERIFIED: the shared Shorts player, when the reel holds no video itself.
    shortsVideo: '#shorts-player video',
    // UNVERIFIED: the player inside the active reel (banner host).
    reelPlayer: '.html5-video-player',
    // UNVERIFIED (a headless click did not move on; real browsers expected to).
    nextShort: '#navigation-button-down button',
    // Channel pages: the canonical link names the channel (/channel/UC…).
    canonical: 'link[rel="canonical"]',
    // Tiles whose own data carries byline runs with channel IDs.
    dataTiles: 'ytd-video-renderer, ytd-compact-video-renderer, ytd-grid-video-renderer',
    // New tiles: no data of their own; a descendant has class content-id-<videoId>.
    lockup: 'yt-lockup-view-model',
    lockupId: '[class*="content-id-"]',
    // Home and channel grids: the item's data holds content.lockupViewModel.
    richItem: 'ytd-rich-item-renderer',
    // Watch page sidebar: its data lists the lockups shown in it.
    sidebar: 'ytd-watch-next-secondary-results-renderer',
    // This add-on's own banner over a paused video.
    banner: '#yas-banner',
    // Page parts that change constantly and never hold tiles: the players
    // (watch, Shorts, reels, hover preview) and the banner. Changes inside
    // them are not tile changes.
    quietAreas: '#movie_player, #shorts-player, .html5-video-player, #yas-banner',
  });
})();
