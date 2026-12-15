// Every YouTube Music selector lives here and is used only by page.js, the
// page adapter.
// Player-bar selectors match what two other open-source add-ons (Ammit,
// YTM No Slop) use; Ammit verified them on the live page in 2026-07.
// Never match on aria-labels: they are localized.
'use strict';

globalThis.YAS_SEL = {
  playerBar: 'ytmusic-player-bar',
  title: 'ytmusic-player-bar .title',
  byline: 'ytmusic-player-bar .byline',
  next: 'ytmusic-player-bar .next-button button',
  // UNVERIFIED: where YouTube's own "AI" label is expected to appear.
  labelScope: 'ytmusic-player-page, ytmusic-player-bar',
  // Every element in that area is a candidate; only text-only ones are read.
  labelCandidate: '*',
  // Parts of that area holding song titles, artist names or lyrics. Text there
  // is never the label: a queued song called "AI" must not trigger a skip.
  labelExclude:
    'ytmusic-player-queue, ytmusic-player-queue-item, ytmusic-tab-renderer, ' +
    'ytmusic-description-shelf-renderer, .title, .byline, [hidden]',
  // UNVERIFIED: track rows and cards that can be marked before they play:
  // playlist, album and search rows, queue items, home page cards.
  rows:
    'ytmusic-responsive-list-item-renderer, ytmusic-player-queue-item, ' +
    'ytmusic-two-row-item-renderer',
  // Artist links inside such a row: only channel pages count as artists.
  rowArtistLink: 'a[href*="channel/"]',
  // UNVERIFIED: the play queue ("Up next"), in play order.
  queueItems: 'ytmusic-player-queue ytmusic-player-queue-item',
  // Hidden twin of a queue item (the video version of a song, or the reverse).
  queueExclude: '#counterpart-renderer',
  queueTitle: '.song-title',
  queueByline: '.byline',
  nextHost: 'ytmusic-player-bar .next-button',
  // The player's media element; the first on the page is the one playing.
  video: 'video',
  // This add-on's own status dot, possibly left behind by an older copy.
  chip: '#yas-chip',
};
