import { describe, expect, it, vi } from 'vitest';
import { earlierRunsHelpers, endEarlierHelpers, parseEtime, parsePs } from './crashpad-orphans';

const DIR = '/Users/x/Library/Application Support/IDX-nightly/crashes';
const helper = (db: string, tail = ' --annotation=prod=Electron --handshake-fd=15') =>
  `/Users/x/Applications/IDX Nightly.app/Contents/Frameworks/Electron Framework.framework/Helpers/chrome_crashpad_handler --no-rate-limit --database=${db}${tail}`;
const ps = [
  ` 100 4-13:19:07 ${helper(DIR)}`,       // an earlier run of this folder, days old
  ` 101 01-14:35:26 ${helper(DIR)}`,      // another earlier run
  ` 102 15:20 ${helper(DIR)}`,            // this run's own (younger than the run)
  ` 103 4-13:19:07 ${helper('/Users/x/Library/Application Support/Slack/Crashpad', ' --no-upload-gzip')}`, // another app
  ` 104 4-13:19:07 ${helper('/Users/x/Library/Application Support/IDX-nightly-scratch/crashes')}`,         // another data folder, same prefix
  ` 105 4-13:19:07 /Applications/Loom.app/Contents/Resources/binaries/loom_crashpad_handler --database=${DIR}`, // not a chrome helper name
  ` 106 3-09:42:15 ${helper(DIR, '')}`,   // flag last on the line
].join('\n');

describe('IDX-1855 earlier runs\' crash helpers', () => {
  it('parses ps elapsed time', () => {
    expect(parseEtime('15:39')).toBe(939);
    expect(parseEtime('01-14:35:26')).toBe(86_400 + 14 * 3600 + 35 * 60 + 26);
    expect(parseEtime('nope')).toBeNull();
  });
  it('picks only this folder\'s helpers older than this run', () => {
    expect(earlierRunsHelpers(parsePs(ps), { crashDir: DIR, uptimeS: 15 * 60 + 30, selfPid: 999 })).toEqual([100, 101, 106]);
  });
  it('never picks the run\'s own helper, even when old enough by clock skew', () => {
    expect(earlierRunsHelpers(parsePs(` 102 15:20 ${helper(DIR)}`), { crashDir: DIR, uptimeS: 20 * 60, selfPid: 999 })).toEqual([]);
  });
  it('signals them with the injected kill and survives one that is gone', () => {
    const kill = vi.fn((pid: number) => { if (pid === 101) throw new Error('ESRCH'); });
    const done = endEarlierHelpers({ crashDir: DIR, uptimeS: 930, selfPid: 999, ps: () => ps, kill });
    expect(kill.mock.calls.map((c) => c[0])).toEqual([100, 101, 106]);
    expect(done).toEqual([100, 106]);
  });
  it('a failing ps changes nothing', () => {
    expect(endEarlierHelpers({ crashDir: DIR, uptimeS: 930, selfPid: 999, ps: () => { throw new Error('boom'); } })).toEqual([]);
  });
});
