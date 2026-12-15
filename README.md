<a name="readme-top"></a>

<!-- PROJECT LOGO -->
<div align="center">
  <img src="doc/img/readme-banner.png" alt="The AI Skip for YouTube Music icon: a skip-forward symbol on a dark tile" width="640">

  <h2 align="center"><a href="https://github.com/AndreasRoither/ytm-ai-skip/releases/latest">AI Skip for YouTube Music</a></h2>

  <p align="center">
    Firefox add-on that keeps AI-generated music out of YouTube Music.
    <br />
    <br />
  </p>

  <p align="center">
    <a href="https://github.com/AndreasRoither/ytm-ai-skip/releases/latest"><img src="https://img.shields.io/github/v/release/AndreasRoither/ytm-ai-skip?label=release&color=green" alt="Latest release" /></a>
    <a href="https://www.mozilla.org/firefox/"><img src="https://img.shields.io/badge/Firefox-140+-FF7139?logo=firefoxbrowser&logoColor=white" alt="Firefox 140+" /></a>
    <a href="https://zen-browser.app/"><img src="https://img.shields.io/badge/Zen-supported-F76F53" alt="Zen supported" /></a>
    <a href="https://developer.mozilla.org/docs/Mozilla/Add-ons/WebExtensions"><img src="https://img.shields.io/badge/Manifest-V3-4A90D9" alt="Manifest V3" /></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT licence" /></a>
  </p>
</div>

## About The Project

YouTube Music has no setting to filter out AI music, so I built one.
This add-on skips AI tracks, marks them in playlists, and lets me block or allow artists myself.

It works in Firefox and Firefox-based browsers such as Zen.

> **Status: early.** I use it daily, but parts of it rely on guesses about YouTube Music's page that have not all been confirmed.
> See [Known Limits](#known-limits).

## Key Features

- **Skips AI Tracks:** A track is skipped when:
  - the artist is on a community list,
  - the track carries YouTube's own AI label,
  - or you blocked the artist yourself.
- **Hold Until Checked:** Each new track is held for a moment until the artist is known, so a skipped track is not heard.
- **Queue Lookahead:** AI tracks coming up in the queue are jumped over shortly before the current track ends, and when you press Next.
- **Stops Instead Of Looping:** When everything coming up is AI, playback stops after five skips instead of skipping forever.
- **Marks Or Hides:** AI tracks get a badge in playlists, search results, the queue and the home page, or are hidden entirely.
- **Allow And Block Lists:** Your own lists. An allowed artist is never skipped.
- **History:** The last 30 skips with the reason, and one-click undo.
- **Backup And Restore:** Your lists as a file.
- **Switches For Everything:** Every source and every behaviour has its own switch in the popup.

<p align="right">(<a href="#readme-top">back to top</a>)</p>

## Want to use it?

1.  Open the [latest release](https://github.com/AndreasRoither/ytm-ai-skip/releases/latest) and download the `.xpi` file.
2.  In Firefox or Zen, open `about:addons`, click the gear icon, choose **Install Add-on From File** and pick the downloaded file.
3.  Open or reload [music.youtube.com](https://music.youtube.com).

The add-on updates itself from this repository. There is no version on addons.mozilla.org.

<p align="right">(<a href="#readme-top">back to top</a>)</p>

## Where The Lists Come From

The add-on downloads these lists once a day and uses only the YouTube channel IDs in them. Nothing is bundled.

| Source                                                                                                                                  | Kind                                                 | On by default |
| --------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- | ------------- |
| [Ammit merged list](https://github.com/CappyT/ammit), directly listed channels                                                          | Curated                                              | Yes           |
| Ammit, channels matched by name                                                                                                         | Name search; can hit real artists with the same name | No            |
| [mankidev crawler list](https://github.com/mankidev/aimusic-blocklist)                                                                  | Automated guesses from release patterns              | No            |
| [Cevval list](https://github.com/cevvalkoala/CevvalYoutubeAIBlocklist)                                                                  | Curated                                              | Yes           |
| [AiSList](https://github.com/Override92/AiSList), via [channel-ID conversion](https://github.com/theSiegs/aislist-channel-ids)          | Community reports, all AI channels                   | Yes           |

**The add-on does not decide who is AI. The lists do.**
If an artist is listed wrongly, allow them in the popup and report it to the list's maintainers. The History tab names the list behind each skip.

Licences and credits for the lists are in [CREDITS.md](CREDITS.md).

## Privacy And Permissions

- **No Data Leaves Your Browser:** Nothing about you or what you listen to is sent anywhere.
- **Network Requests:** Only the daily list downloads from `raw.githubusercontent.com`, and Firefox's own update check against this repository.
- **Local Storage:** Your lists, settings and history stay in the browser.
- **Permissions:**
  - `music.youtube.com` to read the player and queue, skip tracks and mark rows.
  - The list files of four repositories on `raw.githubusercontent.com`. No other address on that host is reachable.
  - `storage` and `alarms` to keep settings and refresh the lists daily.

<p align="right">(<a href="#readme-top">back to top</a>)</p>

## What It Will Never Do

The add-on only uses controls YouTube Music already offers, in your own browser.
To stay within YouTube's Terms of Service, it will not:

- skip, mute, block or hide ads, or get around ad detection;
- unlock Premium features such as background play;
- download, record or cache audio or video;
- like, dislike, report or flag anything on your behalf;
- send requests to YouTube or its APIs beyond what the page itself loads.

Pull requests that add any of these will not be merged.

## Known Limits

- **AI Label Detection Is Unconfirmed:** The add-on looks for a short "AI" text near the player.
  - English only.
  - Cannot tell "partly AI" from "fully AI".
  - A labeled track plays for one to three seconds before it is skipped, because the label appears after the track starts.
- **Queue Lookahead Is Unconfirmed:** It reads data YouTube Music attaches to queue items. If that data is shaped differently than expected, lookahead does nothing and normal skipping takes over. It switches itself off after two jumps that land somewhere unexpected.
- **Lists Miss Things And Can Be Wrong:** The curated music lists are months old. The crawler list is fresh but guesses, and can include prolific real artists.
- **Channel Mismatch:** Some lists hold an artist's regular YouTube channel while YouTube Music links a separate music channel. Those artists are missed.
- **Page Changes Break It:** Everything that reads or changes YouTube Music's page is in `extension/src/page.js`, with its selectors in `extension/src/selectors.js`.
- **Firefox Only:** It uses a Firefox-specific way to read page data.
- **No Mobile Apps.**

<p align="right">(<a href="#readme-top">back to top</a>)</p>

## File Structure Overview

```bash
.
├── extension/                # The add-on itself, plain JavaScript, no build step
│   ├── manifest.json
│   ├── icons/
│   ├── popup/
│   │   ├── popup.html        # Toolbar popup: Now, History, Lists, Settings
│   │   ├── popup.js
│   │   ├── popup.css
│   │   ├── backup.html       # Back up and restore lists (opens in a tab)
│   │   ├── backup.js
│   │   └── shared.js         # Helpers shared by popup and backup page
│   └── src/
│       ├── background.js     # Downloads the community lists once a day
│       ├── ingest.js         # Parses and checks downloaded lists
│       ├── content.js        # Wires the page, settings and session; status dot
│       ├── page.js           # Every read and change of YouTube Music's page
│       ├── session.js        # Per-track checks: hold, skip, loop guard, jumps
│       ├── lookahead.js      # Plans jumps over AI tracks in the queue
│       ├── verdict.js        # Matching artists against lists; verdict wording
│       ├── store.js          # Settings, lists and history in storage
│       ├── selectors.js      # Every YouTube Music selector, used by page.js
│       ├── sources.js        # The community lists and their addresses
│       └── page.css          # Status dot and row badges on the page
├── test/                     # Node tests for the modules (npm test)
├── scripts/
│   └── add-update.mjs        # Adds a released version to updates.json
├── .github/workflows/
│   └── release.yml           # Signs with Mozilla and publishes a release
├── doc/img/                  # README banner
├── updates.json              # Update manifest installed copies check
├── CHANGELOG.md
├── GLOSSARY.md               # The words used in code and docs
├── CREDITS.md                # Lists and their licences
└── RELEASING.md              # How to sign and release a version
```

## Want to clone it?

### Prerequisites

* Firefox 140 or later, or a Firefox-based browser such as Zen
* Node.js (v22 or later recommended), only needed for linting, testing and building

### Installation

1.  Clone the repository:
    ```bash
    git clone https://github.com/AndreasRoither/ytm-ai-skip.git
    cd ytm-ai-skip
    ```
2.  Open `about:debugging#/runtime/this-firefox`.
3.  Click **Load Temporary Add-on** and pick `extension/manifest.json`.

<p align="right">(<a href="#readme-top">back to top</a>)</p>

## Running the Project

After changing code, press **Reload** next to the add-on in `about:debugging`.

Lint with Mozilla's add-on linter:
  ```bash
  npm run lint
  ```
Run the tests (Node, no browser needed):
  ```bash
  npm test
  ```
Build an unsigned zip in `dist/`:
  ```bash
  npm run build
  ```
Start a fresh Firefox with the add-on loaded:
  ```bash
  npm run start
  ```

### Debugging

The status dot on the page (bottom left, above the player bar) shows what the add-on read and decided.
**Copy debug info** in it is the first thing to attach to a bug report.

### Releasing

Signing with Mozilla and publishing a release is described in [RELEASING.md](RELEASING.md).

## Built With

* [WebExtensions](https://developer.mozilla.org/docs/Mozilla/Add-ons/WebExtensions) (Manifest V3)
* Plain JavaScript, HTML and CSS (no framework, no build step)
* [web-ext](https://github.com/mozilla/web-ext) (Linting, building, signing)
* [GitHub Actions](https://docs.github.com/actions) (Release workflow)

## Todo

- [ ] Confirm AI label detection on the live page
- [ ] Confirm queue lookahead on the live page
- [ ] Decide on defaults for new installs (status dot)
- [ ] YouTube support (videos and Shorts)
  - [ ] Marking and hiding on home, search and sidebar
  - [ ] Watch page: banner, skip or pause
  - [ ] Shorts
- [ ] Tests in the repository

## Licence

Code: [MIT](LICENSE). The lists have their own licences, see [CREDITS.md](CREDITS.md).

This project is not affiliated with, endorsed by or sponsored by YouTube or Google.
YouTube and YouTube Music are trademarks of Google LLC.

<p align="right">(<a href="#readme-top">back to top</a>)</p>
