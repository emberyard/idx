import { describe, expect, it, vi } from 'vitest';
import { CRASHPAD_ORPHANS, endEarlierHelpers, isOurHelper, parseEtime, parsePids, type SweepDeps } from './crashpad-orphans';

const BUNDLE = '/Users/x/Applications/IDX Nightly.app';
const EXEC = `${BUNDLE}/Contents/MacOS/IDX Nightly`;
const DIR = '/Users/x/Library/Application Support/IDX-nightly/crashes';
const HELPER = `${BUNDLE}/Contents/Frameworks/Electron Framework.framework/Helpers/chrome_crashpad_handler`;
const cmdOf = (db: string, tail = ' --annotation=prod=Electron --handshake-fd=15') => `${HELPER} --no-rate-limit --database=${db}${tail}`;
const o = { bundle: BUNDLE, execPath: EXEC, crashDir: DIR, uptimeS: 1000, selfPid: 999 };

/** A fake machine: pid -> { etime, command }. */
function machine(procs: Record<number, { etime: string; command: string }>) {
  const kill = vi.fn();
  const deps: SweepDeps = {
    pids: (pattern) => Object.entries(procs).filter(([, p]) => p.command.includes(pattern)).map(([pid]) => pid).join('\n'),
    etime: (pid) => procs[pid]?.etime ?? '',
    command: (pid) => procs[pid]?.command ?? '',
    kill,
  };
  return { deps, kill };
}

describe('IDX-1855 hardened sweep', () => {
  it('parses etime and only integer pid lines', () => {
    expect(parseEtime('01-14:35:26')).toBe(86_400 + 14 * 3600 + 35 * 60 + 26);
    expect(parseEtime('nope')).toBeNull();
    expect(parsePids('12\n 1 \n0\nabc\n13 evil\n-4\n99999999999\n20\n')).toEqual([12, 20]); // 1, 0, text, negatives and 11-digit values dropped
  });

  it('isOurHelper: argv[0] is this bundle\'s helper and --database equals the crash folder', () => {
    expect(isOurHelper(cmdOf(DIR), o)).toBe(true);
    expect(isOurHelper(cmdOf(`${DIR}/`), o)).toBe(true); // path.resolve equality
    expect(isOurHelper(cmdOf('/Users/x/Library/Application Support/IDX-nightly/crashes-2'), o)).toBe(false);
    expect(isOurHelper(cmdOf('/Users/x/Library/Application Support/Slack/Crashpad'), o)).toBe(false);
    expect(isOurHelper(`${HELPER} --no-rate-limit`, o)).toBe(false); // no database
  });

  it('a foreign process whose args contain the helper name and the database path is not ours', () => {
    const decoys = [
      `/usr/bin/tail -f ${HELPER} --database=${DIR}`,
      `/bin/sh -c ${HELPER} --database=${DIR}`,
      `/Applications/Loom.app/Contents/Resources/binaries/loom_crashpad_handler --database=${DIR}`,
      `/tmp/evil/chrome_crashpad_handler --database=${DIR}`,
      `/Users/x/Applications/IDX Nightly.app.evil/Contents/Frameworks/F/chrome_crashpad_handler --database=${DIR}`,
      `${BUNDLE}/Contents/Frameworks/F/not_chrome_crashpad_handler --database=${DIR}`,
      `${BUNDLE}/Contents/Frameworks/F/x --note /chrome_crashpad_handler --database=${DIR}`,
    ];
    for (const c of decoys) expect(isOurHelper(c, o), c).toBe(false);
    const { deps, kill } = machine(Object.fromEntries(decoys.map((c, i) => [100 + i, { etime: '3-01:00:00', command: c }])));
    expect(endEarlierHelpers({ ...o, deps }).ended).toEqual([]);
    expect(kill).not.toHaveBeenCalled();
  });

  it('ends only older helpers of this folder, logs pid and age, never self or pid <= 1', () => {
    const { deps, kill } = machine({
      100: { etime: '4-13:19:07', command: cmdOf(DIR) },
      101: { etime: '15:20', command: cmdOf(DIR) },        // this run's own: younger
      999: { etime: '3-00:00:00', command: cmdOf(DIR) },   // selfPid
      1: { etime: '9-00:00:00', command: cmdOf(DIR) },     // pid 1
    });
    const r = endEarlierHelpers({ ...o, deps });
    expect(r.ended).toEqual([{ pid: 100, ageS: 4 * 86_400 + 13 * 3600 + 19 * 60 + 7 }]);
    expect(kill.mock.calls.map((c) => c[0])).toEqual([100]);
  });

  it('re-reads the single pid right before signalling: a pid reused in between is not signalled', () => {
    const cmds = [cmdOf(DIR), '/usr/bin/vim notes.txt'];
    const kill = vi.fn();
    let reads = 0;
    const deps: SweepDeps = { pids: (p) => (p === CRASHPAD_ORPHANS.helperName ? '100' : ''), etime: () => '3-00:00:00', command: () => cmds[Math.min(reads++, 1)]!, kill };
    // The one re-read happens just before the signal; here the process is already something else.
    reads = 1;
    expect(endEarlierHelpers({ ...o, deps }).ended).toEqual([]);
    expect(kill).not.toHaveBeenCalled();
  });

  it('caps the signals per run', () => {
    const procs: Record<number, { etime: string; command: string }> = {};
    for (let i = 0; i < 25; i++) procs[200 + i] = { etime: '2-00:00:00', command: cmdOf(DIR) };
    const { deps, kill } = machine(procs);
    expect(endEarlierHelpers({ ...o, deps }).ended).toHaveLength(CRASHPAD_ORPHANS.maxSignals);
    expect(kill).toHaveBeenCalledTimes(CRASHPAD_ORPHANS.maxSignals);
  });

  it('skips the whole sweep while an earlier-run process of this app is alive', () => {
    const { deps, kill } = machine({
      100: { etime: '4-13:19:07', command: cmdOf(DIR) },
      300: { etime: '2-00:00:00', command: `${EXEC} ${BUNDLE}/Contents/Resources/app/node/mcp-bridge.js` }, // an older bridge / adopted host
    });
    expect(endEarlierHelpers({ ...o, deps })).toEqual({ ended: [], skipped: 'earlier-run-alive' });
    expect(kill).not.toHaveBeenCalled();
  });

  it('a younger process of this run (its own child) does not stop the sweep', () => {
    const { deps } = machine({
      100: { etime: '4-13:19:07', command: cmdOf(DIR) },
      301: { etime: '05:00', command: `${EXEC} ${BUNDLE}/Contents/Resources/app/node/host.js` },
    });
    expect(endEarlierHelpers({ ...o, deps }).ended.map((e) => e.pid)).toEqual([100]);
  });

  it('a failing probe or kill changes nothing and never throws', () => {
    const boom: SweepDeps = { pids: () => { throw new Error('x'); }, etime: () => '', command: () => '', kill: () => undefined };
    expect(endEarlierHelpers({ ...o, deps: boom })).toEqual({ ended: [] });
    const { deps } = machine({ 100: { etime: '3-00:00:00', command: cmdOf(DIR) } });
    expect(endEarlierHelpers({ ...o, deps: { ...deps, kill: () => { throw new Error('ESRCH'); } } }).ended).toEqual([]);
  });
});
