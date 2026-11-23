// IDX-1346 / IDX-1363: the updater counts only the installed app's main process as "Nightly is open".
//   node --test scripts/nightly/process-match.test.mjs
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { appPids, classifyAppProcesses } from './process-match.mjs';

const APP = 'IDX Nightly';
const bundle = `/Users/x/Applications/${APP}.app/Contents`;
const binary = `${bundle}/MacOS/${APP}`;
const res = `${bundle}/Resources/app/node_modules/@idx`;
const ps = (rows) => rows.map(([pid, v]) => `  ${pid} ${v}`).join('\n');

describe('appPids', () => {
  it('counts the main binary', () => {
    assert.deepEqual(appPids({ comm: ps([[101, binary]]), args: ps([[101, binary]]), binary }), [101]);
  });
  it('ignores shells, grep, tail and node whose arguments mention the path', () => {
    const rows = [[200, '/bin/zsh'], [201, 'grep'], [202, 'node'], [203, '/usr/bin/tail']];
    const args = ps([[200, `/bin/zsh -c tail -f "${binary}"`], [201, `grep ${binary}`], [202, `node -e ${binary}`], [203, `tail -f ${binary}`]]);
    assert.deepEqual(appPids({ comm: ps(rows), args, binary }), []);
  });
  it('ignores the crashpad handler and Helper apps inside the bundle', () => {
    const crash = `${bundle}/Frameworks/Electron Framework.framework/Helpers/chrome_crashpad_handler`;
    const helper = `${bundle}/Frameworks/${APP} Helper (Renderer).app/Contents/MacOS/${APP} Helper (Renderer)`;
    assert.deepEqual(appPids({ comm: ps([[300, crash], [301, helper]]), args: ps([[300, crash], [301, `${helper} --type=renderer`]]), binary }), []);
  });
  it('does not count the updater launched through the app binary (the Restart button), by pid or by script', () => {
    const upd = `${binary} /Users/x/idx-wt/nightly/scripts/nightly/update.mjs --apply --from-app`;
    const comm = ps([[101, binary], [500, binary], [501, binary]]);
    const args = ps([[101, binary], [500, upd], [501, upd]]);
    const got = classifyAppProcesses({ comm, args, binary, selfPid: 500 });
    assert.deepEqual(got.map((p) => [p.pid, p.kind]), [[101, 'app'], [500, 'self'], [501, 'updater']]);
    assert.deepEqual(appPids({ comm, args, binary, selfPid: 500 }), [101]);
  });
  it('does not count the host or an MCP bridge run through the app binary as Node (an MCP bridge can outlive the app)', () => {
    const comm = ps([[600, binary], [601, binary]]);
    const args = ps([[600, `${binary} ${res}/host/dist/main.js`], [601, `${binary} ${res}/mcp/dist/bin.js --data-dir /Users/x/Library/Application Support/IDX-nightly`]]);
    assert.deepEqual(classifyAppProcesses({ comm, args, binary }).map((p) => p.kind), ['node-script', 'node-script']);
    assert.deepEqual(appPids({ comm, args, binary }), []);
  });
  it('after the app quit, only the updater and helpers remain: nothing counts (the 23 Nov false "did not quit")', () => {
    const comm = ps([[94957, binary], [96027, binary], [700, binary]]);
    const args = ps([[94957, `${binary} ${res}/host/dist/main.js`], [96027, `${binary} ${res}/mcp/dist/bin.js --data-dir /d`], [700, `${binary} /r/scripts/nightly/update.mjs --apply --from-app`]]);
    assert.deepEqual(appPids({ comm, args, binary, selfPid: 700 }), []);
  });
  it('does not count another copy of the app elsewhere (a smoke start, a test stand-in)', () => {
    const other = `/tmp/IDX-1363/Applications/${APP}.app/Contents/MacOS/${APP}`;
    assert.deepEqual(appPids({ comm: ps([[800, other]]), args: ps([[800, other]]), binary }), []);
  });
  it('a process that vanished between the two ps reads is not counted', () => {
    assert.deepEqual(appPids({ comm: ps([[900, binary]]), args: '', binary }), []);
  });
  it('gives none for empty output', () => {
    assert.deepEqual(appPids({ comm: '', args: '', binary }), []);
    assert.deepEqual(appPids({ comm: undefined, args: undefined, binary }), []);
  });
  it('U-4: matches by file identity, so a symlinked or other-case launch path counts and a lookalike file does not', () => {
    const ids = { [binary]: '1:42', '/Users/x/Apps-link/IDX Nightly.app/Contents/MacOS/IDX Nightly': '1:42', [binary.toUpperCase().replace('IDX NIGHTLY', 'IDX Nightly')]: '1:42', '/tmp/copy/IDX Nightly.app/Contents/MacOS/IDX Nightly': '1:99' };
    const stat = (p) => { if (!ids[p]) throw new Error('ENOENT'); const [dev, ino] = ids[p].split(':'); return { dev: Number(dev), ino: Number(ino) }; };
    const paths = Object.keys(ids);
    const comm = ps(paths.map((p, i) => [1000 + i, p]));
    const args = ps(paths.map((p, i) => [1000 + i, p]));
    assert.deepEqual(appPids({ comm, args, binary, stat }), [1000, 1001, 1002]);
  });
  it('U-4: with the binary unreadable (mid-swap), paths are compared ignoring case', () => {
    const stat = () => { throw new Error('ENOENT'); };
    const upper = binary.replace('/Applications/', '/APPLICATIONS/');
    assert.deepEqual(appPids({ comm: ps([[1, upper]]), args: ps([[1, upper]]), binary, stat }), [1]);
  });
});
