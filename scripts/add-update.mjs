// Adds a released version to updates.json, the file installed copies of the
// add-on check for updates.
//
//   node scripts/add-update.mjs 0.8.1
//
// The signed file must be attached to the GitHub release tagged v<version>
// under the name ytm-ai-skip-<version>.xpi.
import { readFileSync, writeFileSync } from 'node:fs';

const REPO = 'https://github.com/AndreasRoither/ytm-ai-skip';

const version = process.argv[2];
if (!/^\d+\.\d+\.\d+$/.test(version || '')) {
  console.error('Usage: node scripts/add-update.mjs <version>, for example 0.8.1');
  process.exit(1);
}

const manifest = JSON.parse(readFileSync('extension/manifest.json', 'utf8'));
const gecko = manifest.browser_specific_settings.gecko;
const file = 'updates.json';
const data = JSON.parse(readFileSync(file, 'utf8'));
const entry = (data.addons[gecko.id] ??= { updates: [] });

if (entry.updates.some((u) => u.version === version)) {
  console.log(`${version} is already in ${file}`);
  process.exit(0);
}

entry.updates.push({
  version,
  update_link: `${REPO}/releases/download/v${version}/ytm-ai-skip-${version}.xpi`,
  applications: { gecko: { strict_min_version: gecko.strict_min_version } },
});

const parts = (v) => v.split('.').map(Number);
entry.updates.sort((a, b) => {
  const [x, y] = [parts(a.version), parts(b.version)];
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
});

writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
console.log(`Added ${version} to ${file}`);
