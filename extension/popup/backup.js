// AI Skip for YouTube Music: back up and restore the blocked and allowed lists.
// Lives in a tab because Firefox closes a popup as soon as a file picker opens.
'use strict';

const MAX_ENTRIES = 5000;
const store = YAS_STORE.create({ area: browser.storage.local, onChanged: browser.storage.onChanged });
const $ = (id) => document.getElementById(id);

function say(text, isError) {
  $('status').textContent = text;
  $('status').className = isError ? 'error' : '';
}

const loadLists = () => store.loadSettings();

async function showSummary() {
  const { blocked, allowed } = await loadLists();
  $('summary').textContent = `${blocked.length} blocked, ${allowed.length} always allowed.`;
}

$('export').addEventListener('click', async () => {
  const { blocked, allowed } = await loadLists();
  const data = { app: 'ytm-ai-skip', version: 1, exported: new Date().toISOString(), blocked, allowed };
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `ytm-ai-skip-lists-${data.exported.slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  say('Backup file saved to your downloads.');
});

$('import').addEventListener('click', () => $('file').click());

$('file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (data?.app !== 'ytm-ai-skip' || !Array.isArray(data.blocked) || !Array.isArray(data.allowed)) {
      throw new Error('not an AI Skip for YouTube Music backup');
    }
    if (data.blocked.length > MAX_ENTRIES || data.allowed.length > MAX_ENTRIES) {
      throw new Error('too many entries');
    }
    const added = await store.mergeIntoLists({ blocked: data.blocked, allowed: data.allowed });
    say(`Restored: ${added.blocked} blocked and ${added.allowed} allowed artists added.`);
    showSummary();
  } catch (err) {
    say(`Could not restore that file: ${err.message}.`, true);
  }
});

store.onChange(showSummary);
showSummary();
