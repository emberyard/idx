// IDX-1346: the updater counts only the app's own binary as "Nightly is open".
//   node --test scripts/nightly/process-match.test.mjs
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { appPidsFromPs } from './process-match.mjs';

const APP = 'IDX Nightly';
const bundle = `/Users/x/Applications/${APP}.app/Contents`;

describe('appPidsFromPs', () => {
  it('counts the main binary', () => {
    assert.deepEqual(appPidsFromPs(`  101 ${bundle}/MacOS/${APP}\n`, APP), [101]);
  });
  it('ignores shells, grep and node whose arguments mention the path', () => {
    const out = ['  200 /bin/zsh', '  201 grep', '  202 node', '  203 /usr/bin/tail'].join('\n');
    assert.deepEqual(appPidsFromPs(out, APP), []);
  });
  it('ignores the crashpad handler and Helper apps inside the bundle', () => {
    const out = [
      `  300 ${bundle}/Frameworks/Electron Framework.framework/Helpers/chrome_crashpad_handler`,
      `  301 ${bundle}/Frameworks/${APP} Helper (Renderer).app/Contents/MacOS/${APP} Helper (Renderer)`,
    ].join('\n');
    assert.deepEqual(appPidsFromPs(out, APP), []);
  });
  it('picks the main binary out of a mixed listing', () => {
    const out = `  1 /sbin/launchd\n  101 ${bundle}/MacOS/${APP}\n  301 ${bundle}/Frameworks/${APP} Helper.app/Contents/MacOS/${APP} Helper\n`;
    assert.deepEqual(appPidsFromPs(out, APP), [101]);
  });
  it('gives none for empty output', () => {
    assert.deepEqual(appPidsFromPs('', APP), []);
    assert.deepEqual(appPidsFromPs(undefined, APP), []);
  });
});
