// AI Skip for YouTube Music: toolbar popup.
'use strict';

const { el } = YAS_DOM;
const { inList, describe, historyAction } = YAS_VERDICT;
const { DEFAULTS, SWITCHES } = YAS_STORE;
const REFRESH_MS = 1500;
const SOURCES = globalThis.YAS_SOURCES;

const store = YAS_STORE.create({ area: browser.storage.local, onChanged: browser.storage.onChanged });

let settings = structuredClone(DEFAULTS);
let skipHistory = [];
let listMeta = {};
let page = { error: 'loading' };

const $ = (id) => document.getElementById(id);

// ---- talking to the YouTube Music tab -------------------------------------

// Prefers the tab you are on, then one that is making sound.
async function queryPage() {
  let tabs;
  try {
    tabs = await browser.tabs.query({ url: 'https://music.youtube.com/*' });
  } catch {
    return { error: 'notab' };
  }
  if (!tabs.length) return { error: 'notab' };
  tabs.sort((a, b) => (b.active - a.active) || (b.audible - a.audible));
  for (const tab of tabs) {
    try {
      const reply = await browser.tabs.sendMessage(tab.id, { type: 'getState' });
      if (reply) return reply;
    } catch {
      // This tab has no content script (opened before install); try the next.
    }
  }
  return { error: 'noscript' };
}

// ---- rendering ------------------------------------------------------------

function button(text, className, onClick) {
  const b = el('button', className, text);
  b.addEventListener('click', onClick);
  return b;
}

function renderNow() {
  const box = $('now');
  box.replaceChildren();
  if (page.error === 'loading') return;
  if (page.error === 'notab') {
    box.append(el('div', 'empty', 'YouTube Music is not open in any tab.'));
    return;
  }
  if (page.error === 'noscript') {
    box.append(el('div', 'empty', 'Not connected to the YouTube Music tab. Reload that tab.'));
    return;
  }
  if (!page.track) {
    box.append(el('div', 'empty', 'Nothing playing yet.'));
    return;
  }

  box.append(el('div', 'title', page.track.title));

  const { code, popupText } = describe({
    enabled: settings.enabled,
    paused: page.paused,
    verdict: page.verdict,
    skipped: page.skipped,
    allowedByUser: page.allowedByUser,
  });
  let cls = 'verdict';
  if (code === 'off') cls += ' off';
  else if (code === 'paused' || code === 'skip') cls += ' skip';
  const verdict = el('div', cls);
  verdict.append(el('span', 'dot'), el('span', '', popupText));
  box.append(verdict);

  for (const artist of page.track.artists.filter((a) => !a.combined)) {
    const row = el('div', 'artist');
    const name = el('span', '', artist.name);
    const buttons = el('div', 'buttons');
    if (inList(settings.allowed, artist)) {
      name.append(el('span', 'tag', 'allowed'));
      buttons.append(button('Remove', '', () => store.removeFromList('allowed', artist)));
    } else if (inList(settings.blocked, artist)) {
      name.append(el('span', 'tag', 'blocked'));
      buttons.append(button('Unblock', '', () => store.removeFromList('blocked', artist)));
    } else {
      buttons.append(
        button('Allow', '', () => store.addToList('allowed', artist)),
        button('Block', 'primary', () => store.addToList('blocked', artist)),
      );
    }
    row.append(name, buttons);
    box.append(row);
  }
}

function ago(time) {
  const mins = Math.round((Date.now() - time) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${Math.round(hours / 24)} d ago`;
}

function renderHistory() {
  const list = $('history');
  list.replaceChildren();
  $('clear-history').hidden = !skipHistory.length;
  if (!skipHistory.length) {
    list.append(el('li', 'empty', 'Nothing skipped yet.'));
    return;
  }
  for (const item of skipHistory) {
    const li = el('li');
    const text = el('div');
    text.append(
      el('div', 'title', item.title),
      el('div', 'sub', `${item.reason} · ${ago(item.time)}`),
    );
    li.append(text);
    const who = item.culprit;
    const action = historyAction(item, settings);
    if (action === 'unblock') {
      li.append(button('Unblock', '', () => store.removeFromList('blocked', who)));
    } else if (action === 'allow') {
      li.append(button('Allow artist', '', () => store.addToList('allowed', who)));
    } else if (action === 'allowed') {
      li.append(el('span', 'tag', 'allowed'));
    }
    list.append(li);
  }
}

function renderList(listName, emptyText) {
  const list = $(listName);
  const entries = settings[listName];
  list.replaceChildren();
  $(`${listName}-count`).textContent = entries.length ? `(${entries.length})` : '';
  if (!entries.length) {
    list.append(el('li', 'empty', emptyText));
    return;
  }
  for (const entry of [...entries].reverse()) {
    const li = el('li');
    li.append(el('span', '', entry.name), button('Remove', '', () => removeFrom(listName, entry)));
    list.append(li);
  }
}

function metaText(meta) {
  if (!meta || (!meta.count && !meta.error)) return { text: 'Not downloaded yet' };
  if (!meta.count) return { text: `Could not download: ${meta.error}`, error: true };
  const when = meta.listUpdated || `checked ${ago(meta.fetchedAt)}`;
  const text = `${meta.count.toLocaleString('en')} · ${when}`;
  return meta.error ? { text: `${text}. Last update failed: ${meta.error}`, error: true } : { text };
}

function renderSources() {
  const box = $('sources');
  box.replaceChildren();
  for (const source of SOURCES) {
    const row = el('label', 'row source');
    const text = el('div');
    const meta = metaText(listMeta[source.id]);
    text.append(
      el('div', '', source.name),
      el('div', meta.error ? 'sub error' : 'sub', `${source.note} · ${meta.text}`),
    );
    const sw = el('span', 'switch small');
    const input = el('input');
    input.type = 'checkbox';
    input.checked = globalThis.YAS_SOURCE_ON(source, settings.sources);
    input.addEventListener('change', () => store.setSourceSwitch(source.id, input.checked));
    sw.append(input, el('span', 'track'));
    row.append(text, sw);
    box.append(row);
  }
}

function render() {
  for (const id of SWITCHES) $(id).checked = settings[id];
  $('hideMarked').disabled = !settings.markRows;
  $('head-status').textContent = settings.enabled ? 'Skipping is on' : 'Skipping is off';
  renderNow();
  renderSources();
  renderHistory();
  renderList('blocked', 'Nobody blocked yet. Use Block on a playing track.');
  renderList('allowed', 'Nobody here yet. Allowed artists are never skipped.');
}

async function refreshPage() {
  page = await queryPage();
  renderNow();
}

// ---- events ---------------------------------------------------------------

for (const id of SWITCHES) {
  $(id).addEventListener('change', (e) => store.saveSettings({ [id]: e.target.checked }));
}

for (const tab of document.querySelectorAll('[role="tab"]')) {
  tab.addEventListener('click', () => {
    for (const other of document.querySelectorAll('[role="tab"]')) {
      const selected = other === tab;
      other.setAttribute('aria-selected', String(selected));
      $(`tab-${other.dataset.tab}`).hidden = !selected;
    }
  });
}

$('refresh').addEventListener('click', async (e) => {
  e.target.disabled = true;
  e.target.textContent = 'Updating';
  try {
    await browser.runtime.sendMessage({ type: 'refreshList' });
  } catch {
    // The result, good or bad, arrives through storage.
  }
  e.target.disabled = false;
  e.target.textContent = 'Update now';
});

$('clear-history').addEventListener('click', () => store.clearHistory());

$('backup').addEventListener('click', () => {
  browser.tabs.create({ url: browser.runtime.getURL('popup/backup.html') });
  window.close();
});

store.onChange((change) => {
  if (change.settings) Object.assign(settings, change.settings);
  if (change.history) skipHistory = change.history;
  if (change.listMeta) listMeta = change.listMeta;
  render();
  refreshPage();
});

(async () => {
  try {
    [settings, skipHistory, listMeta] = await Promise.all([
      store.loadSettings(),
      store.loadHistory(),
      store.loadListMeta(),
    ]);
  } catch {
    settings = structuredClone(DEFAULTS);
    skipHistory = [];
    listMeta = {};
  }
  render();
  await refreshPage();
  setInterval(refreshPage, REFRESH_MS);
})();
