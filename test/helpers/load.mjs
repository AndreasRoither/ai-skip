// Loads the add-on's classic scripts into one fresh global scope, the way the
// manifest does, so tests reach each module through its YAS_* global.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export function load(files, extraGlobals = {}) {
  const context = vm.createContext({
    console,
    structuredClone,
    TextDecoder,
    URL,
    ...extraGlobals,
  });
  for (const file of files) {
    const full = path.join(ROOT, file);
    vm.runInContext(fs.readFileSync(full, 'utf8'), context, { filename: full });
  }
  return context;
}
