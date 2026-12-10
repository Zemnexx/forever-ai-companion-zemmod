// What the app embeds of the addons' folders (assets.js): only their own
// files, Lua, .toc and XML. Anything else left in a folder (a luac.out from
// a syntax check, an editor's backup, notes) is never installed in the game.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addonFiles, addonFilesIn, armoryFiles } from '../src/assets.js';

test('only Lua, .toc and XML files are embedded; a stray file in the folder is not; RequestKey.lua stays out', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'addon-files-'));
  try {
    for (const name of ['Core.lua', 'Addon.toc', 'Bindings.xml', 'luac.out', 'notes.txt', 'Core.lua.bak', 'RequestKey.lua']) {
      fs.writeFileSync(path.join(dir, name), name);
    }
    fs.mkdirSync(path.join(dir, 'Folder.lua'));
    assert.deepEqual(Object.keys(addonFilesIn(dir, { skip: ['RequestKey.lua'] })).sort(), ['Addon.toc', 'Bindings.xml', 'Core.lua']);
    assert.deepEqual(addonFilesIn(path.join(dir, 'missing'), { optional: true }), {});
    assert.throws(() => addonFilesIn(path.join(dir, 'missing')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  // The real folders.
  const main = Object.keys(addonFiles());
  assert.ok(main.every((n) => /\.(lua|toc|xml)$/i.test(n)), main.join());
  assert.ok(main.includes('ForeverAICompanion.toc') && main.includes('Bindings.xml'));
  assert.ok(!main.includes('RequestKey.lua'));
  const armory = Object.keys(armoryFiles());
  assert.ok(armory.every((n) => /\.(lua|toc|xml)$/i.test(n)), armory.join());
});
