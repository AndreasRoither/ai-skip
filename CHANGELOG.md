# Changelog

## Unreleased

- YouTube support on `www.youtube.com`, using the same lists and your own
  block and allow lists:
  - AI videos get the same badge in search results, the sidebar, channel
    pages and the home page, or are hidden ("Hide them instead of dimming").
  - An AI video on the watch page is paused behind a banner with **Play
    anyway** and **Allow artist**, and listed in History.
  - AI Shorts are skipped with YouTube's own next-short button; after five
    skips in 30 seconds the short is paused behind the banner instead.
  - Nothing is paused, played or skipped while an ad plays.
- New switch **Also work on YouTube** in the Settings tab, on by default.
- New permission for `www.youtube.com`: Firefox asks you to approve it when
  the add-on updates.
- Firefox for Android now needs version 142 or newer.

## 0.9.0

- The mankidev crawler list is now off by default, because its automated
  guesses can hit real artists. Installs that never touched its switch will
  have it switched off; turn it back on in the popup's Lists tab.
- Internal restructuring into small testable modules; no change in behaviour.
- Tests: `npm test` (Node, no browser needed).

## 0.8.0

First version prepared for signing and release from this repository.

- Permanent add-on ID and self-update address.
- No change in behaviour from 0.7.0.

## Before 0.8.0 (development builds)

- **0.7.0** Queue lookahead: jumps over AI tracks before they start and when
  Next is pressed. Badges on queue items.
- **0.6.0** New tracks are held until checked. Playback stops when everything
  coming up is AI. Stale copies of the script shut themselves down.
- **0.5.0** Status dot replaces the overlay. AI tracks are marked or hidden in
  playlists. Ammit's list split into directly listed and name-matched channels,
  the latter off by default. Stricter channel ID and name comparison.
- **0.4.0** Four community lists with per-list switches. Hardened list
  downloads.
- **0.3.0** YouTube AI label skipping, community list, allowlist, skip history,
  backup and restore.
- **0.2.0** Toolbar popup, manual blocking and skipping.
- **0.1.0** Skeleton that reads the current track.
