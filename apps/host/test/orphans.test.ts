import { describe, expect, it, vi } from 'vitest';
import { findOrphans, parsePs, reapOrphans } from '../src/sessions/orphans.js';

const PS = [
  '  101     1 /Users/r/.local/bin/claude --output-format stream-json --verbose --input-format stream-json --resume=aaa-1 --setting-sources=user',
  '  102     1 /Users/r/.local/bin/claude --output-format stream-json --session-id bbb-2',
  '  103   900 /Users/r/.local/bin/claude --output-format stream-json --resume=aaa-1',
  '  104     1 /Users/r/.local/bin/claude --resume aaa-1',
  '  105     1 /Users/r/.local/bin/claude --output-format stream-json --resume=zzz-9',
].join('\n');

describe('orphaned Claude CLIs (Polish A)', () => {
  it('only launchd-parented SDK CLIs of THIS data dir\'s chats are orphans', () => {
    const rows = parsePs(PS);
    expect(rows).toHaveLength(5);
    expect(findOrphans(rows, new Set(['aaa-1', 'bbb-2'])).map((r) => r.pid)).toEqual([101, 102]);
  });
  it('reaps with SIGTERM, logs, and never throws', async () => {
    const kill = vi.fn();
    const log = vi.fn();
    expect(await reapOrphans(new Set(['aaa-1']), { ps: async () => PS, kill, log })).toEqual([101]);
    expect(kill).toHaveBeenCalledWith(101, 'SIGTERM');
    expect(log).toHaveBeenCalledOnce();
    expect(await reapOrphans(new Set(['aaa-1']), { ps: async () => { throw new Error('no ps'); }, kill, log })).toEqual([]);
    expect(await reapOrphans(new Set(), { ps: async () => PS, kill, log })).toEqual([]);
  });
});
