// Tests for the YouTube page adapter (extension/src/yt-page.js) against small
// linkedom pages built from the selectors in yt-selectors.js. Page data that
// YouTube attaches to its elements is attached here as plain objects.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseHTML } from 'linkedom';
import { load } from './helpers/load.mjs';

const ctx = load(['extension/src/yt-selectors.js', 'extension/src/yt-page.js']);
const SEL = ctx.YAS_YT_SEL;
const { YAS_YT_PAGE } = ctx;

const ID_A = 'UCAAAAAAAAAAAAAAAAAAAAAA';
const ID_B = 'UCb1-_b1-_b1-_b1-_b1-_xy';
const ID_C = 'UCcccccccccccccccccccccc';
const VID_A = 'vidAAAAAAAA';
const VID_B = 'vidBBBBBBBB';

const plain = (x) => JSON.parse(JSON.stringify(x));
const fixture = (name) => fs.readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
// linkedom delivers MutationObserver records in a microtask.
const flush = () => new Promise((resolve) => setImmediate(resolve));

function open(name, pathname) {
  const window = parseHTML(fixture(name), { location: { pathname } });
  const { document } = window;
  document.documentElement.normalize();
  const page = YAS_YT_PAGE.create({ document, sel: SEL });
  return { window, document, page, $: (s) => document.querySelector(s) };
}

// linkedom has no capture phase: a bubbling event is how a document-level
// capture listener sees an event fired on an element there.
function fire(window, target, type) {
  target.dispatchEvent(new window.Event(type, { bubbles: true }));
}

function recorder() {
  const calls = [];
  const handlers = {};
  for (const name of ['videoChanged', 'tilesChanged', 'play', 'loadStart']) {
    handlers[name] = (...args) => calls.push([name, ...args]);
  }
  return { handlers, calls, count: (name) => calls.filter((c) => c[0] === name).length };
}

const run = (text, browseId) => ({ text, navigationEndpoint: { browseEndpoint: { browseId } } });

// A lockupViewModel as YouTube attaches it to the sidebar / grid containers.
function lockup(contentId, channelId, channelName) {
  const metadata = {
    title: { content: 'Video title' },
    metadata: channelName
      ? { contentMetadataViewModel: { metadataRows: [{ metadataParts: [{ text: { content: channelName } }] }] } }
      : undefined,
  };
  if (channelId) {
    metadata.image = {
      decoratedAvatarViewModel: {
        rendererContext: {
          commandContext: { onTap: { innertubeCommand: { browseEndpoint: { browseId: channelId } } } },
        },
      },
    };
  }
  return { contentId, metadata: { lockupMetadataViewModel: metadata } };
}

// ---- watch page: currentVideo ----------------------------------------------------

test('currentVideo reads the watch page video from playerData when it is about this video', () => {
  const { page, $ } = open('yt-watch.html', '/watch');
  $('ytd-watch-flexy').playerData = {
    videoDetails: { videoId: VID_A, channelId: ID_A, author: ' Alpha ', title: 'Song A' },
  };
  assert.deepEqual(plain(page.currentVideo()), {
    kind: 'watch',
    videoId: VID_A,
    title: 'Song A',
    artists: [{ name: 'Alpha', channelId: ID_A }],
  });
});

test('currentVideo reads page data through wrappedJSObject when the page offers it', () => {
  const { page, $ } = open('yt-watch.html', '/watch');
  $('ytd-watch-flexy').wrappedJSObject = {
    playerData: { videoDetails: { videoId: VID_A, channelId: ID_A, author: 'Alpha', title: 'Song A' } },
  };
  assert.equal(page.currentVideo().artists[0].channelId, ID_A);
});

test('stale playerData (another video) with no channel box data gives null', () => {
  const { page, $ } = open('yt-watch.html', '/watch');
  $('ytd-watch-flexy').playerData = {
    videoDetails: { videoId: VID_B, channelId: ID_B, author: 'Beta', title: 'Previous song' },
  };
  assert.equal(page.currentVideo(), null);
});

// The watch-next data YouTube attaches to ytd-watch-flexy.
function watchNext(videoId, { channelId, name, title } = {}) {
  const contents = [];
  if (title) contents.push({ videoPrimaryInfoRenderer: { title: { runs: [{ text: title }] } } });
  if (channelId) {
    contents.push({
      videoSecondaryInfoRenderer: {
        owner: {
          videoOwnerRenderer: {
            title: { runs: [run(name, channelId)] },
            navigationEndpoint: { browseEndpoint: { browseId: channelId } },
          },
        },
      },
    });
  }
  return {
    currentVideoEndpoint: { watchEndpoint: { videoId } },
    contents: { twoColumnWatchNextResults: { results: { results: { contents } } } },
  };
}

test('stale playerData falls back to the channel box data and the page title', () => {
  const { page, $ } = open('yt-watch.html', '/watch');
  $('ytd-watch-flexy').playerData = { videoDetails: { videoId: VID_B, channelId: ID_B, author: 'Beta' } };
  $('ytd-watch-flexy').data = watchNext(VID_A);
  $('#owner').data = { title: { runs: [run('Alpha', ID_A)] } };
  assert.deepEqual(plain(page.currentVideo()), {
    kind: 'watch',
    videoId: VID_A,
    title: 'Watch Title',
    artists: [{ name: 'Alpha', channelId: ID_A }],
  });
});

test('the channel box is not trusted while the watch-next data is about another video or missing', () => {
  const { page, $ } = open('yt-watch.html', '/watch');
  $('#owner').data = { title: { runs: [run('Beta', ID_B)] } };
  assert.equal(page.currentVideo(), null, 'no watch-next data');
  $('ytd-watch-flexy').data = watchNext(VID_B);
  assert.equal(page.currentVideo(), null, 'watch-next data still about the previous video');
});

test('the watch-next data names the channel and title when it is about this video', () => {
  const { page, $ } = open('yt-watch.html', '/watch');
  $('ytd-watch-flexy').playerData = { videoDetails: { videoId: VID_B, channelId: ID_B, author: 'Beta' } };
  $('ytd-watch-flexy').data = watchNext(VID_A, { channelId: ID_A, name: 'Alpha', title: 'Song A' });
  $('#owner').data = { title: { runs: [run('Gamma', ID_C)] } };
  assert.deepEqual(plain(page.currentVideo()), {
    kind: 'watch',
    videoId: VID_A,
    title: 'Song A',
    artists: [{ name: 'Alpha', channelId: ID_A }],
  });
});

test('stale watch-next data (another video) gives null', () => {
  const { page, $ } = open('yt-watch.html', '/watch');
  $('ytd-watch-flexy').data = watchNext(VID_B, { channelId: ID_B, name: 'Beta', title: 'Previous song' });
  assert.equal(page.currentVideo(), null);
});

test('channel IDs that are not exactly UC + 22 characters are never taken', () => {
  const { page, $ } = open('yt-watch.html', '/watch');
  $('ytd-watch-flexy').playerData = {
    videoDetails: { videoId: VID_A, channelId: `${ID_A}x`, author: 'Alpha' },
  };
  $('#owner').data = { title: { runs: [run('Alpha', 'UCshort'), run('Alpha', `${ID_A}x`)] } };
  assert.equal(page.currentVideo(), null);
});

test('currentVideo is null while the miniplayer is up', () => {
  const { page, document, $ } = open('yt-watch.html', '/watch');
  $('ytd-watch-flexy').playerData = { videoDetails: { videoId: VID_A, channelId: ID_A, author: 'Alpha' } };
  const mini = document.createElement('ytd-miniplayer');
  mini.setAttribute('active', '');
  document.body.append(mini);
  assert.equal(page.currentVideo(), null);
});

test('currentVideo is null off the watch and Shorts pages, even with a leftover flexy', () => {
  const { page, $ } = open('yt-watch.html', '/results');
  $('ytd-watch-flexy').playerData = { videoDetails: { videoId: VID_A, channelId: ID_A, author: 'Alpha' } };
  assert.equal(page.currentVideo(), null);
  assert.equal(page.mainVideo(), null);
});

test('reading page data that throws gives null instead of an error', () => {
  const { page, $ } = open('yt-watch.html', '/watch');
  Object.defineProperty($('ytd-watch-flexy'), 'playerData', {
    get() {
      throw new Error('dead object');
    },
  });
  Object.defineProperty($('#owner'), 'data', {
    get() {
      throw new Error('dead object');
    },
  });
  assert.equal(page.currentVideo(), null);
});

// ---- Shorts -------------------------------------------------------------------------

test('currentVideo reads the active short from its overlay data', () => {
  const { page, $ } = open('yt-shorts.html', `/shorts/${VID_B}`);
  $('#reel-1').data = { reelPlayerOverlayRenderer: { channel: { runs: [run('Alpha', ID_A)] } } };
  $('#reel-2').data = {
    reelPlayerOverlayRenderer: {
      reelPlayerHeaderSupportedRenderers: {
        reelPlayerHeaderRenderer: {
          reelTitleText: { runs: [{ text: 'Short ' }, { text: 'B' }] },
          channelTitleText: { runs: [run('@beta', 'UCnot-a-channel'), run('@beta', ID_B)] },
        },
      },
    },
  };
  assert.deepEqual(plain(page.currentVideo()), {
    kind: 'short',
    videoId: VID_B,
    title: 'Short B',
    artists: [{ name: '@beta', channelId: ID_B }],
  });
});

test('a short whose reel data names another video gives null', () => {
  const { page, $ } = open('yt-shorts.html', `/shorts/${VID_B}`);
  $('#reel-2').data = { videoId: VID_A, reelPlayerOverlayRenderer: { channel: { runs: [run('Alpha', ID_A)] } } };
  assert.equal(page.currentVideo(), null);
});

test('nextShort presses the next-short button and reports a missing one', () => {
  const { page, $ } = open('yt-shorts.html', `/shorts/${VID_B}`);
  let clicks = 0;
  $('#next-short').addEventListener('click', () => {
    clicks += 1;
  });
  assert.equal(page.nextShort(), true);
  assert.equal(clicks, 1);
  $('#navigation-button-down').remove();
  assert.equal(page.nextShort(), false);
});

// ---- main video ---------------------------------------------------------------------

test('mainVideo is the player video on the watch page, never the hover preview', () => {
  const { page, $ } = open('yt-watch.html', '/watch');
  assert.equal(page.mainVideo(), $('#main-video'));
});

test('mainVideo on Shorts is the active reel video, never an inactive reel', () => {
  const { page, $ } = open('yt-shorts.html', `/shorts/${VID_B}`);
  assert.equal(page.mainVideo(), $('#reel-2-video'));
  $('#reel-2').removeAttribute('is-active');
  assert.equal(page.mainVideo(), null, 'two reels, none active: no main video');
});

test('adShowing follows the ad classes on the player and the ad overlay', () => {
  const { page, document, $ } = open('yt-watch.html', '/watch');
  assert.equal(page.adShowing(), false);
  $('#movie_player').classList.add('ad-showing');
  assert.equal(page.adShowing(), true);
  $('#movie_player').classList.remove('ad-showing');
  $('#movie_player').classList.add('ad-interrupting');
  assert.equal(page.adShowing(), true);
  $('#movie_player').classList.remove('ad-interrupting');
  const overlay = document.createElement('div');
  overlay.className = 'ytp-ad-player-overlay';
  $('#movie_player').append(overlay);
  assert.equal(page.adShowing(), true);
});

test('adShowing on Shorts follows the ad classes on the active reel player only', () => {
  const { page, $ } = open('yt-shorts.html', `/shorts/${VID_B}`);
  assert.equal(page.adShowing(), false);
  $('#reel-1 .html5-video-player').classList.add('ad-showing');
  assert.equal(page.adShowing(), false, 'an inactive reel');
  $('#reel-2 .html5-video-player').classList.add('ad-interrupting');
  assert.equal(page.adShowing(), true);
});

// ---- tiles ----------------------------------------------------------------------------

test('search tiles read channels from their byline runs', () => {
  const { page, $ } = open('yt-search.html', '/results');
  $('#search-a').data = {
    ownerText: { runs: [run('Alpha', ID_A)] },
    longBylineText: { runs: [run('Alpha', ID_A), { text: ' & ' }, run('Beta', ID_B), run('Beta again', ID_B)] },
  };
  const tiles = page.tiles();
  assert.deepEqual(plain(tiles.map((t) => t.artists)), [
    [
      { name: 'Alpha', channelId: ID_A },
      { name: 'Beta', channelId: ID_B },
    ],
    [],
  ]);
});

test('tiles returns plain copies: later page data changes and extra fields never show', () => {
  const { page, $ } = open('yt-search.html', '/results');
  const data = { longBylineText: { runs: [{ ...run('Alpha', ID_A), secret: 'page object' }] } };
  $('#search-a').wrappedJSObject = { data };
  const [tile] = page.tiles();
  data.longBylineText.runs[0].text = 'Changed';
  assert.deepEqual(plain(tile.artists), [{ name: 'Alpha', channelId: ID_A }]);
  assert.deepEqual(Object.keys(tile.artists[0]).sort(), ['channelId', 'name']);
});

test('sidebar lockups take their channel from the sidebar container data', () => {
  const { page, $ } = open('yt-watch.html', '/watch');
  $('#sidebar').data = {
    results: [
      { itemSectionRenderer: { contents: [{ lockupViewModel: lockup(VID_B, ID_B, 'Beta') }] } },
      { lockupViewModel: lockup('vidZZZZZZZZ', null, 'No avatar') },
    ],
  };
  $('#compact').data = { longBylineText: { runs: [run('Gamma', ID_C)] } };
  const tiles = page.tiles();
  assert.deepEqual(plain(tiles.map((t) => t.artists)), [
    [{ name: 'Beta', channelId: ID_B }],
    [],
    [{ name: 'Gamma', channelId: ID_C }],
  ]);
  tiles[0].setMark('AI');
  assert.equal($('#lockup-a').getAttribute('data-yas-mark'), 'AI');
});

test('home grid items read the avatar channel and are marked as one tile', () => {
  const { page, $ } = open('yt-grid.html', '/');
  $('#rich-a').data = { content: { lockupViewModel: lockup(VID_A, ID_A) } };
  const tiles = page.tiles();
  assert.equal(tiles.length, 2, 'the lockup inside a grid item is not a second tile');
  assert.deepEqual(plain(tiles.map((t) => t.artists)), [[{ name: ID_A, channelId: ID_A }], []]);
  tiles[0].setMark('BLOCKED');
  assert.equal($('#rich-a').getAttribute('data-yas-mark'), 'BLOCKED');
  assert.equal($('#rich-a yt-lockup-view-model').hasAttribute('data-yas-mark'), false);
});

test("channel page grid items without an avatar take the page's channel from the canonical link", () => {
  const { page, $ } = open('yt-grid.html', '/@gamma/videos');
  $('#rich-a').data = { content: { lockupViewModel: lockup(VID_A, null) } };
  $('#rich-b').data = { content: { lockupViewModel: lockup(VID_B, ID_A, 'Alpha') } };
  assert.deepEqual(plain(page.tiles().map((t) => t.artists)), [
    [{ name: ID_C, channelId: ID_C }],
    [{ name: 'Alpha', channelId: ID_A }],
  ]);
});

test('the canonical link is not used off channel pages', () => {
  const { page, $ } = open('yt-grid.html', '/');
  $('#rich-a').data = { content: { lockupViewModel: lockup(VID_A, null) } };
  assert.deepEqual(plain(page.tiles()[0].artists), []);
});

test('setMark writes the attribute only when the mark changes', async () => {
  const { page, window, $ } = open('yt-search.html', '/results');
  const tile = $('#search-a');
  const writes = [];
  new window.MutationObserver((records) => writes.push(...records.map((r) => r.attributeName))).observe(tile, {
    attributes: true,
  });
  const [first] = page.tiles();
  first.setMark('AI');
  first.setMark('AI');
  await flush();
  assert.deepEqual(writes, ['data-yas-mark']);
  first.setMark('BLOCKED');
  first.setMark(null);
  first.setMark(null);
  await flush();
  assert.deepEqual(writes, ['data-yas-mark', 'data-yas-mark', 'data-yas-mark']);
  assert.equal(tile.hasAttribute('data-yas-mark'), false);
});

test('setHideMarked toggles data-yas-hide on <html>', () => {
  const { page, document } = open('yt-search.html', '/results');
  page.setHideMarked(true);
  assert.equal(document.documentElement.hasAttribute('data-yas-hide'), true);
  page.setHideMarked(false);
  assert.equal(document.documentElement.hasAttribute('data-yas-hide'), false);
});

// ---- banner ---------------------------------------------------------------------------

test('the banner shows text as text, never as markup, inside the player', () => {
  const { page, $ } = open('yt-watch.html', '/watch');
  assert.equal(page.showBanner({ videoId: VID_A, title: '<b>Song</b>', reason: 'AI <i>artist</i>' }), true);
  const banner = $('#movie_player #yas-banner');
  assert.ok(banner);
  assert.equal(banner.querySelector('b'), null);
  assert.equal(banner.querySelector('i'), null);
  assert.match(banner.textContent, /<b>Song<\/b>/);
  assert.match(banner.textContent, /AI <i>artist<\/i>/);
  const buttons = [...banner.querySelectorAll('button')].map((b) => b.textContent);
  assert.deepEqual(buttons, ['Play anyway', 'Allow artist']);
});

test('banner buttons call the latest handlers; hideBanner removes it and is idempotent', () => {
  const { page, document, $ } = open('yt-watch.html', '/watch');
  const calls = [];
  page.showBanner({ title: 'One', reason: 'r', onPlay: () => calls.push('play1'), onAllow: () => calls.push('allow1') });
  page.showBanner({ title: 'Two', reason: 'r', onPlay: () => calls.push('play2'), onAllow: () => calls.push('allow2') });
  assert.equal(document.querySelectorAll('#yas-banner').length, 1);
  assert.match($('#yas-banner').textContent, /Two/);
  const [play, allow] = $('#yas-banner').querySelectorAll('button');
  play.click();
  allow.click();
  assert.deepEqual(calls, ['play2', 'allow2']);
  assert.equal(page.bannerShown(), true);
  page.hideBanner();
  page.hideBanner();
  assert.equal($('#yas-banner'), null);
  assert.equal(page.bannerShown(), false);
  play.click();
  assert.deepEqual(calls, ['play2', 'allow2'], 'a removed banner calls nothing');
});

test('a click on the banner does not reach the player', () => {
  const { page, window, $ } = open('yt-watch.html', '/watch');
  let playerClicks = 0;
  $('#movie_player').addEventListener('click', () => {
    playerClicks += 1;
  });
  page.showBanner({ title: 't', reason: 'r', onPlay() {}, onAllow() {} });
  fire(window, $('#yas-banner .yas-banner-play'), 'click');
  assert.equal(playerClicks, 0);
});

test('bannerShown is false once YouTube re-renders the banner away', () => {
  const { page, $ } = open('yt-watch.html', '/watch');
  page.showBanner({ title: 't', reason: 'r' });
  $('#yas-banner').remove();
  assert.equal(page.bannerShown(), false);
});

test('on Shorts the banner goes into the active reel', () => {
  const { page, $ } = open('yt-shorts.html', `/shorts/${VID_B}`);
  page.showBanner({ title: 't', reason: 'r' });
  assert.ok($('#reel-2 #yas-banner'));
  assert.equal($('#reel-1 #yas-banner'), null);
});

test('removeStale removes leftover banners but keeps this copy’s own', () => {
  const { page, document, $ } = open('yt-watch.html', '/watch');
  const stale = document.createElement('div');
  stale.id = 'yas-banner';
  document.body.append(stale);
  page.showBanner({ title: 't', reason: 'r' });
  page.removeStale();
  assert.equal(stale.isConnected, false);
  assert.ok($('#movie_player #yas-banner'));
  assert.equal(page.bannerShown(), true);
});

// ---- watching ---------------------------------------------------------------------------

test('watch reports navigation and main-video media events; stop removes everything', async () => {
  const { page, window, document, $ } = open('yt-watch.html', '/watch');
  const rec = recorder();
  const stop = page.watch(rec.handlers);
  const video = $('#main-video');
  document.dispatchEvent(new window.Event('yt-navigate-finish'));
  fire(window, video, 'loadstart');
  fire(window, video, 'loadeddata');
  fire(window, video, 'play');
  document.body.append(document.createElement('ytd-video-renderer'));
  await flush();
  assert.equal(rec.count('videoChanged'), 3);
  assert.deepEqual(
    rec.calls.filter((c) => c[0] === 'loadStart' || c[0] === 'play'),
    [
      ['loadStart', video],
      ['play', video],
    ],
  );
  assert.equal(rec.count('tilesChanged'), 1);

  stop();
  const before = rec.calls.length;
  document.dispatchEvent(new window.Event('yt-navigate-finish'));
  fire(window, video, 'loadstart');
  fire(window, video, 'play');
  document.body.append(document.createElement('div'));
  await flush();
  assert.equal(rec.calls.length, before);
});

test('player and banner redraws are not tile changes; added or removed tiles are', async () => {
  const { page, document, $ } = open('yt-watch.html', '/watch');
  const rec = recorder();
  const stop = page.watch(rec.handlers);
  const time = document.createElement('span');
  time.className = 'ytp-time-current';
  $('#movie_player .ytp-chrome-bottom').append(time);
  time.textContent = '0:01';
  page.showBanner({ title: 't', reason: 'r' });
  page.hideBanner();
  document.body.append(document.createElement('div'));
  await flush();
  assert.equal(rec.count('tilesChanged'), 0);

  const section = document.createElement('div');
  section.append(document.createElement('yt-lockup-view-model'));
  $('#sidebar').append(section);
  await flush();
  assert.equal(rec.count('tilesChanged'), 1, 'a tile inside an added node');

  $('#compact').remove();
  await flush();
  assert.equal(rec.count('tilesChanged'), 2, 'a removed tile');
  stop();
});

test('play and loads from a hover preview never reach the handlers', async () => {
  const { page, window, $ } = open('yt-watch.html', '/watch');
  const rec = recorder();
  const stop = page.watch(rec.handlers);
  const preview = $('#preview-video');
  fire(window, preview, 'play');
  fire(window, preview, 'loadstart');
  fire(window, preview, 'loadeddata');
  await flush();
  assert.deepEqual(rec.calls, []);
  stop();
});

test('a reel becoming active is a video change; an inactive reel playing is ignored', async () => {
  const { page, window, $ } = open('yt-shorts.html', `/shorts/${VID_B}`);
  const rec = recorder();
  const stop = page.watch(rec.handlers);
  fire(window, $('#reel-1-video'), 'play');
  $('#reel-2').removeAttribute('is-active');
  $('#reel-1').setAttribute('is-active', '');
  await flush();
  assert.equal(rec.count('play'), 0);
  assert.ok(rec.count('videoChanged') >= 1);
  assert.equal(rec.count('tilesChanged'), 0, 'attribute changes are not tile changes');
  stop();
});
