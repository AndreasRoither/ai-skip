// Tests for the YouTube Music page adapter (extension/src/page.js) against
// small linkedom pages built from the selectors in selectors.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseHTML } from 'linkedom';
import { load } from './helpers/load.mjs';

const ctx = load(['extension/src/selectors.js', 'extension/src/page.js']);
const SEL = ctx.YAS_SEL;
const { YAS_PAGE } = ctx;

const ID_A = 'UCAAAAAAAAAAAAAAAAAAAAAA';
const ID_B = 'UCb1-_b1-_b1-_b1-_b1-_xy';
const ID_C = 'UCcccccccccccccccccccccc';

const plain = (x) => JSON.parse(JSON.stringify(x));
const fixture = (name) => fs.readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
// linkedom delivers MutationObserver records in a microtask.
const flush = () => new Promise((resolve) => setImmediate(resolve));

function open(html) {
  const window = parseHTML(html);
  const { document } = window;
  // linkedom splits text at entities ("A, B &amp; C" becomes three text nodes); browsers keep one.
  document.documentElement.normalize();
  const page = YAS_PAGE.create({ document, sel: SEL, log() {} });
  return { window, document, page };
}

const openBody = (body) => open(`<!doctype html><html><head></head><body>${body}</body></html>`);

const playerBar = (title, byline) =>
  `<ytmusic-player-bar><yt-formatted-string class="title">${title}</yt-formatted-string>` +
  `<yt-formatted-string class="byline">${byline}</yt-formatted-string></ytmusic-player-bar>`;

// linkedom has no capture phase: a bubbling event is how a document-level
// capture listener sees an event fired on an element there.
function fire(window, target, type) {
  target.dispatchEvent(new window.Event(type, { bubbles: true }));
}

function recorder() {
  const calls = [];
  const handlers = {};
  for (const name of ['barReady', 'barChanged', 'rowsChanged', 'loadStart', 'play', 'timeUpdate', 'userNext']) {
    handlers[name] = (...args) => calls.push([name, ...args]);
  }
  return { handlers, calls, count: (name) => calls.filter((c) => c[0] === name).length };
}

// ---- reading the player bar ------------------------------------------------

test('readTrack reads linked artists up to the first bullet', () => {
  const { page } = open(fixture('player-bar.html'));
  assert.deepEqual(plain(page.readTrack()), {
    title: 'AI',
    artists: [
      { name: 'Alpha', channelId: ID_A },
      { name: 'Beta', channelId: ID_B },
    ],
  });
});

test('a linked artist followed by unlinked text keeps both and stops at the bullet', () => {
  const { page } = openBody(playerBar('Song', `<a href="channel/${ID_A}">Alpha</a>, Guest • Album • 2024`));
  assert.deepEqual(plain(page.readTrack().artists), [
    { name: 'Alpha', channelId: ID_A },
    { name: 'Guest', channelId: null },
  ]);
});

test("unlinked 'A, B & C' gives each part plus the whole as a combined extra", () => {
  const { page } = openBody(playerBar('Song', 'A, B &amp; C • Album • 2024'));
  assert.deepEqual(plain(page.readTrack().artists), [
    { name: 'A', channelId: null },
    { name: 'B', channelId: null },
    { name: 'C', channelId: null },
    { name: 'A, B & C', channelId: null, combined: true },
  ]);
});

test("'Earth, Wind & Fire' without a bullet keeps the whole name as a combined extra", () => {
  const { page } = openBody(playerBar('September', 'Earth, Wind &amp; Fire'));
  const artists = plain(page.readTrack().artists);
  assert.deepEqual(artists.at(-1), { name: 'Earth, Wind & Fire', channelId: null, combined: true });
  assert.deepEqual(artists.slice(0, -1).map((a) => a.name), ['Earth', 'Wind', 'Fire']);
});

test('featured artists split on feat. and the bullet ends the artists', () => {
  const { page } = openBody(playerBar('Song', 'Solo Artist feat. Guest • Single'));
  assert.deepEqual(plain(page.readTrack().artists), [
    { name: 'Solo Artist', channelId: null },
    { name: 'Guest', channelId: null },
    { name: 'Solo Artist feat. Guest', channelId: null, combined: true },
  ]);
});

test('a single unlinked artist gets no combined extra', () => {
  const { page } = openBody(playerBar('Song', 'Just One • Album'));
  assert.deepEqual(plain(page.readTrack().artists), [{ name: 'Just One', channelId: null }]);
});

test('only an exact UC + 22 character channel ID is taken from a link', () => {
  const byline =
    `<a href="channel/${ID_A}">Ok</a>, ` +
    `<a href="channel/${ID_A}x">Too long</a>, ` +
    `<a href="channel/${ID_A.slice(0, -1)}">Too short</a>, ` +
    `<a href="channel/XX${ID_A.slice(2)}">Wrong prefix</a>, ` +
    `<a href="browse/${ID_A}">Not a channel page</a>, ` +
    `<a href="https://music.youtube.com/channel/${ID_B}?si=1">Query ok</a> • Album`;
  const { page } = openBody(playerBar('Song', byline));
  assert.deepEqual(
    plain(page.readTrack().artists).map((a) => [a.name, a.channelId]),
    [
      ['Ok', ID_A],
      ['Too long', null],
      ['Too short', null],
      ['Wrong prefix', null],
      ['Not a channel page', null],
      ['Query ok', ID_B],
    ],
  );
});

test('readTrack is null while the bar has no title or no byline', () => {
  assert.equal(openBody(playerBar('  ', 'Artist')).page.readTrack(), null);
  assert.equal(
    openBody('<ytmusic-player-bar><yt-formatted-string class="title">Song</yt-formatted-string></ytmusic-player-bar>')
      .page.readTrack(),
    null,
  );
  assert.equal(openBody('').page.readTrack(), null);
});

// ---- the AI label -------------------------------------------------------------

test('probeLabel reports strict and loose hits and ignores titles, queue, lyrics and hidden parts', () => {
  const { page } = open(fixture('player-bar.html'));
  assert.deepEqual(plain(page.probeLabel()), {
    hits: [
      { text: 'AI', counts: true, html: '<span class="badge">AI</span>', parent: 'DIV' },
      { text: 'No Gen AI', counts: false, html: '<span>No Gen AI</span>', parent: 'DIV' },
      {
        text: 'Generative AI tools were used',
        counts: false,
        html: '<span>Generative AI tools were used</span>',
        parent: 'DIV',
      },
    ],
    found: true,
  });
});

test("'No Gen AI' alone is a loose hit that never counts as the label", () => {
  const { page } = openBody('<ytmusic-player-page><div><span>No Gen AI</span></div></ytmusic-player-page>');
  const label = plain(page.probeLabel());
  assert.equal(label.found, false);
  assert.deepEqual(label.hits.map((h) => [h.text, h.counts]), [['No Gen AI', false]]);
});

test('label wording: strict forms count, loose forms are only hits, others are ignored', () => {
  const texts = [
    'AI', 'ai', 'Fully generative AI', 'partly Gen AI', 'Made with AI', 'AI-generated', 'AI generated',
    'Generative AI', 'AI music', 'Daily Mix', 'No Gen AI',
  ];
  const spans = texts.map((t) => `<span>${t}</span>`).join('');
  const { page } = openBody(
    `<ytmusic-player-page><div>${spans}<span>AI<i></i></span></div></ytmusic-player-page>`,
  );
  assert.deepEqual(plain(page.probeLabel().hits).map((h) => [h.text, h.counts]), [
    ['AI', true],
    ['ai', true],
    ['Fully generative AI', true],
    ['partly Gen AI', true],
    ['Made with AI', true],
    ['AI-generated', true],
    ['AI generated', true],
    ['Generative AI', false],
    ['No Gen AI', false],
  ]);
});

test('text outside the player page and bar is never read as the label', () => {
  const { page } = openBody('<ytmusic-browse-response><span>AI</span></ytmusic-browse-response>');
  assert.deepEqual(plain(page.probeLabel()), { hits: [], found: false });
});

// ---- the queue ---------------------------------------------------------------

const run = (text, browseId) =>
  browseId === undefined ? { text } : { text, navigationEndpoint: { browseEndpoint: { browseId } } };

function queuePage() {
  const opened = open(fixture('queue.html'));
  const { document } = opened;
  const byId = (id) => document.getElementById(id);
  byId('q-data').wrappedJSObject = {
    data: {
      longBylineText: {
        runs: [
          run('Bot One', ID_A),
          run(' & '),
          run('Bot One again', ID_A),
          run('  Bot Two  ', ID_B),
          run(' • '),
          run('Album', 'MPREb_album1'),
          run('Bad id', `${ID_C}x`),
          run('   ', ID_C),
        ],
      },
      shortBylineText: { runs: [run('Short Only', ID_C)] },
    },
  };
  // No ID in the long byline: the short byline is read instead.
  byId('q-current').wrappedJSObject = {
    data: {
      longBylineText: { runs: [run('Human Band')] },
      shortBylineText: { runs: [run('Human Band', ID_C)] },
    },
  };
  // Firefox throws when a page object has gone away.
  Object.defineProperty(byId('q-broken'), 'wrappedJSObject', {
    get() {
      throw new Error("can't access dead object");
    },
  });
  // Only the first 20 runs are read; the ID sits in run 21.
  byId('q-long').wrappedJSObject = {
    data: {
      longBylineText: {
        runs: [...Array.from({ length: 20 }, (_, i) => run(`part ${i}`)), run('Hidden Bot', ID_A)],
      },
    },
  };
  return opened;
}

test('readQueue reads the queue in order, without the counterpart twin', () => {
  const { page } = queuePage();
  assert.deepEqual(plain(page.readQueue()), [
    {
      title: 'Synthetic Dawn',
      artists: [
        { name: 'Bot One', channelId: ID_A },
        { name: 'Bot Two', channelId: ID_B },
      ],
      viaData: true,
      selected: false,
    },
    { title: 'Real Song', artists: [{ name: 'Human Band', channelId: ID_C }], viaData: true, selected: true },
    {
      title: 'Odd Data',
      artists: [
        { name: 'Earth', channelId: null },
        { name: 'Wind', channelId: null },
        { name: 'Fire', channelId: null },
        { name: 'Earth, Wind & Fire', channelId: null, combined: true },
      ],
      viaData: false,
      selected: false,
    },
    { title: 'Long Runs', artists: [{ name: 'Late Artist', channelId: null }], viaData: false, selected: false },
  ]);
});

test('readQueue falls back to the byline when an item has no data', () => {
  const { page } = open(fixture('queue.html'));
  const first = plain(page.readQueue()[0]);
  assert.equal(first.viaData, false);
  assert.deepEqual(first.artists, [{ name: 'Fake Name', channelId: null }]);
});

test('readQueue items are plain copies: no page node or page data leaks out', () => {
  const { page } = queuePage();
  for (const item of page.readQueue()) {
    assert.deepEqual(Object.keys(item), ['title', 'artists', 'viaData', 'selected']);
    for (const artist of item.artists) {
      assert.ok(Object.values(artist).every((v) => v === null || typeof v !== 'object'));
    }
  }
});

// ---- rows ----------------------------------------------------------------------

test('rows dedupe channel links by ID, else by name, and queue items use the queue rule', () => {
  const { document, page } = open(fixture('rows.html'));
  document.getElementById('r-queue').wrappedJSObject = {
    data: { longBylineText: { runs: [run('Data Artist', ID_C)] } },
  };
  assert.deepEqual(plain(page.rows().map((r) => r.artists)), [
    [
      { name: 'Alpha', channelId: ID_A },
      { name: 'Beta', channelId: ID_B },
      { name: 'Gamma', channelId: null },
    ],
    [],
    [{ name: 'Data Artist', channelId: ID_C }],
  ]);
  delete document.getElementById('r-queue').wrappedJSObject;
  assert.deepEqual(plain(page.rows()[2].artists), [{ name: 'Plain Name', channelId: null }]);
});

test('setMark writes the row only when the mark changes', () => {
  const { document, page } = open(fixture('rows.html'));
  const row = document.getElementById('r-song');
  const writes = [];
  const set = row.setAttribute;
  const remove = row.removeAttribute;
  row.setAttribute = function (...args) {
    writes.push(['set', ...args]);
    return set.apply(this, args);
  };
  row.removeAttribute = function (...args) {
    writes.push(['remove', ...args]);
    return remove.apply(this, args);
  };
  const { setMark } = page.rows()[0];
  setMark(null);
  setMark('AI');
  setMark('AI');
  setMark('BLOCKED');
  setMark('BLOCKED');
  setMark(null);
  setMark(null);
  assert.deepEqual(writes, [
    ['set', 'data-yas-mark', 'AI'],
    ['set', 'data-yas-mark', 'BLOCKED'],
    ['remove', 'data-yas-mark'],
  ]);
  assert.equal(row.hasAttribute('data-yas-mark'), false);
});

test('setHideMarked sets and clears the hide attribute, never toggling blindly', () => {
  const { document, page } = open(fixture('rows.html'));
  const root = document.documentElement;
  page.setHideMarked(true);
  page.setHideMarked(true);
  assert.equal(root.hasAttribute('data-yas-hide'), true);
  page.setHideMarked(false);
  page.setHideMarked(false);
  assert.equal(root.hasAttribute('data-yas-hide'), false);
});

// ---- player controls -------------------------------------------------------------

test('repeatOne reads either repeat-mode attribute of the bar', () => {
  const { document, page } = open(fixture('player-bar.html'));
  const bar = document.querySelector('ytmusic-player-bar');
  assert.equal(page.repeatOne(), false);
  bar.setAttribute('repeat-mode', 'ONE');
  assert.equal(page.repeatOne(), true);
  bar.removeAttribute('repeat-mode');
  bar.setAttribute('repeat-mode_', 'REPEAT_ONE');
  assert.equal(page.repeatOne(), true);
  assert.equal(openBody('').page.repeatOne(), false);
});

test('mainVideo is the first media element on the page, or null', () => {
  const { document, page } = open(fixture('player-bar.html'));
  assert.equal(page.mainVideo(), document.getElementById('main'));
  assert.equal(openBody('').page.mainVideo(), null);
});

test('pressNext returns false without a Next button and clicks it once when present', () => {
  assert.equal(openBody('<ytmusic-player-bar></ytmusic-player-bar>').page.pressNext(), false);
  const { document, page } = open(fixture('player-bar.html'));
  let clicks = 0;
  document.getElementById('next').addEventListener('click', () => { clicks += 1; });
  assert.equal(page.pressNext(), true);
  assert.equal(clicks, 1);
});

test('removeStaleDots removes every leftover status dot and nothing else', () => {
  const { document, page } = openBody('<div id="yas-chip"></div><div id="keep"></div><div id="yas-chip"></div>');
  page.removeStaleDots();
  assert.equal(document.querySelectorAll('#yas-chip').length, 0);
  assert.ok(document.getElementById('keep'));
});

// ---- watching the page -------------------------------------------------------------

test('own presses are not user Next; a real click inside the Next host is', () => {
  const { window, document, page } = open(fixture('player-bar.html'));
  const rec = recorder();
  const stop = page.watch(rec.handlers);
  page.pressNext();
  assert.equal(rec.count('userNext'), 0);
  fire(window, document.querySelector('#next .icon'), 'click');
  assert.equal(rec.count('userNext'), 1);
  fire(window, document.getElementById('previous'), 'click');
  fire(window, document.querySelector('ytmusic-player-bar .title'), 'click');
  assert.equal(rec.count('userNext'), 1);
  // The own-press flag is cleared after each press.
  page.pressNext();
  document.getElementById('next').click();
  assert.equal(rec.count('userNext'), 2);
  stop();
});

test('media events reach the handlers with their target, unfiltered', () => {
  const { window, document, page } = open(fixture('player-bar.html'));
  const rec = recorder();
  const stop = page.watch(rec.handlers);
  const video = document.getElementById('second');
  const div = document.querySelector('.badges');
  fire(window, video, 'loadstart');
  fire(window, div, 'loadstart');
  fire(window, video, 'play');
  fire(window, video, 'timeupdate');
  assert.deepEqual(
    rec.calls.filter((c) => c[0] !== 'barReady'),
    [['loadStart', video], ['loadStart', div], ['play', video], ['timeUpdate', video]],
  );
  stop();
});

test('watch calls barReady synchronously when the bar exists, then barChanged on bar changes', async () => {
  const { document, page } = open(fixture('player-bar.html'));
  const rec = recorder();
  const stop = page.watch(rec.handlers);
  assert.equal(rec.count('barReady'), 1);
  assert.equal(rec.count('barChanged'), 0);
  document.querySelector('ytmusic-player-bar .title').textContent = 'Next Song';
  await flush();
  assert.ok(rec.count('barChanged') >= 1);
  assert.equal(rec.count('barReady'), 1);
  stop();
});

test('watch listens before the bar exists and calls barReady once when it appears', async () => {
  const { window, document, page } = openBody('<div id="app"><video></video></div>');
  const rec = recorder();
  const stop = page.watch(rec.handlers);
  assert.equal(rec.count('barReady'), 0);

  const video = document.querySelector('video');
  fire(window, video, 'play');
  assert.deepEqual(rec.calls, [['play', video]]);

  const other = document.createElement('div');
  document.getElementById('app').append(other);
  await flush();
  assert.equal(rec.count('barReady'), 0);
  assert.ok(rec.count('rowsChanged') >= 1);

  const bar = document.createElement('ytmusic-player-bar');
  bar.innerHTML = '<yt-formatted-string class="title">Song</yt-formatted-string>';
  document.getElementById('app').append(bar);
  await flush();
  assert.equal(rec.count('barReady'), 1);
  assert.equal(rec.count('barChanged'), 0);

  bar.querySelector('.title').textContent = 'Other Song';
  document.getElementById('app').append(document.createElement('span'));
  await flush();
  assert.equal(rec.count('barReady'), 1);
  assert.ok(rec.count('barChanged') >= 1);
  stop();
});

test('stop removes every listener and observer', async () => {
  const { window, document, page } = open(fixture('player-bar.html'));
  const rec = recorder();
  const stop = page.watch(rec.handlers);
  stop();
  rec.calls.length = 0;
  const video = document.getElementById('main');
  for (const type of ['loadstart', 'play', 'timeupdate']) fire(window, video, type);
  document.getElementById('next').click();
  document.querySelector('ytmusic-player-bar .title').textContent = 'Changed';
  document.body.append(document.createElement('ytmusic-responsive-list-item-renderer'));
  await flush();
  assert.deepEqual(rec.calls, []);
});

test('stop before the bar appears also stops waiting for it', async () => {
  const { document, page } = openBody('<div id="app"></div>');
  const rec = recorder();
  const stop = page.watch(rec.handlers);
  stop();
  document.getElementById('app').append(document.createElement('ytmusic-player-bar'));
  await flush();
  assert.deepEqual(rec.calls, []);
});
