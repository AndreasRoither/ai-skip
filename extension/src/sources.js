// The community lists this add-on can download. Loaded by the background
// script, the content script and the popup, so the registry lives in one place.
//
// Only YouTube channel IDs are ever taken from a list. Names, scores and
// anything else in the files are ignored.
//
// Credits and licences (data is downloaded at run time, never bundled):
// - Ammit merged list: github.com/CappyT/ammit (GPL-3), compiled from
//   Soul Over AI (CC BY 4.0), CennoxX, cevval, surasshu and eye-wave.
// - mankidev: github.com/mankidev/aimusic-blocklist (MIT).
// - Cevval: github.com/cevvalkoala/CevvalYoutubeAIBlocklist (public domain).
// - AiSList: github.com/Override92/AiSList (CC BY-NC 4.0, non-commercial),
//   converted to channel IDs by github.com/theSiegs/aislist-channel-ids.
'use strict';

const AMMIT = 'https://raw.githubusercontent.com/CappyT/ammit/main/';

// Each source's `format` is parsed by ingest.js (YAS_INGEST), the only place
// that reads list files.
globalThis.YAS_SOURCES = [
  // About 70% of Ammit's channel IDs were not listed by anyone: they were found
  // by searching YouTube Music for a name taken from a Spotify list and taking
  // the first artist with exactly that name. For a common name that can be a
  // real artist. Ammit publishes which IDs those are, so the list is split in
  // two and the name-matched part is off unless switched on.
  {
    id: 'ammit',
    name: 'Ammit merged list',
    note: 'Curated',
    url: AMMIT + 'extension/data/blocklist.json',
    nameMatchedUrl: AMMIT + 'sources/resolved.json',
    keep: 'direct',
    format: 'artists-json',
    minCount: 1000,
  },
  {
    id: 'ammit-names',
    name: 'Ammit, matched by name',
    note: 'May hit real namesakes',
    url: AMMIT + 'extension/data/blocklist.json',
    nameMatchedUrl: AMMIT + 'sources/resolved.json',
    keep: 'name-matched',
    format: 'artists-json',
    minCount: 1000,
    defaultOff: true,
  },
  {
    id: 'mankidev',
    name: 'mankidev crawler list',
    note: 'Automated guesses',
    url: 'https://raw.githubusercontent.com/mankidev/aimusic-blocklist/main/data/blocklist.json',
    format: 'artists-json',
    minCount: 1000,
    // Guesses from release patterns can hit prolific real artists, so marking
    // them as AI is opt-in.
    defaultOff: true,
  },
  {
    id: 'cevval',
    name: 'Cevval list',
    note: 'Curated',
    url: 'https://raw.githubusercontent.com/cevvalkoala/CevvalYoutubeAIBlocklist/main/CevvalYoutubeAIblocklist.txt',
    format: 'abp-text',
    minCount: 200,
  },
  {
    id: 'aislist',
    name: 'AiSList',
    note: 'Not only music',
    url: 'https://raw.githubusercontent.com/theSiegs/aislist-channel-ids/main/lists/aislist_blocklist_ids.txt',
    format: 'ids-text',
    minCount: 5000,
  },
];

// Whether a source is switched on, given the saved per-source switches.
globalThis.YAS_SOURCE_ON = (source, switches) =>
  (switches || {})[source.id] ?? !source.defaultOff;
