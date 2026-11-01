import { cpSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TranscriptMapper, type MapperEvent } from '../src/mapper.js';
import { loadClaudeHistory } from '../src/sessions.js';
import { realSessionFns } from '../src/transport.js';
import { SID } from './fixtures/builders.js';

/**
 * IDX-144/145/146: Rahul's v0.1.16 sandbox chat (two screenshots, SessionStart hooks, /compact twice, queued prompts),
 * content redacted, read back through the real Agent SDK reader (getSessionMessages), as the host does.
 */
const ID = '0f3c9a59-7d1e-4c2b-9a8e-1f2d3c4b5a60';
const DIR = '/tmp/idx-fixture-project';
let cfg: string;
let prev: string | undefined;
beforeAll(() => {
  cfg = mkdtempSync(join(tmpdir(), 'idx-cli-rows-'));
  const proj = join(cfg, 'projects', '-tmp-idx-fixture-project');
  mkdirSync(proj, { recursive: true });
  cpSync(new URL('./fixtures/transcripts/compact-in-idx.jsonl', import.meta.url), join(proj, `${ID}.jsonl`));
  prev = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = cfg;
});
afterAll(() => {
  if (prev === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = prev;
  rmSync(cfg, { recursive: true, force: true });
});

describe('IDX-144/145 transcript read-back after /compact (real SDK reader, redacted real transcript)', () => {
  it('the SDK hands back the CLI rows with their flags (what the filter relies on)', async () => {
    const rows = await realSessionFns.getSessionMessages(ID, { dir: DIR });
    const flags = rows.map((r) => Object.keys(r).filter((k) => ['isCompactSummary', 'is_meta', 'isCompletedLocalCommand'].includes(k)).sort().join(','));
    expect(flags).toContain('isCompactSummary,is_meta');
    expect(flags.filter((f) => f === 'isCompletedLocalCommand')).toHaveLength(2);
  });

  it('no compaction summary, no raw wrappers: the command reads "/compact", its "Compacted" output is gone', async () => {
    const h = await loadClaudeHistory(ID, 'idx-s1', { dir: DIR, now: () => 1 });
    expect(h.compacted).toBe(true);
    expect(h.compactSummary).toMatch(/being continued/);
    expect(h.messages.some((m) => m.parts.some((p) => p.type === 'text' && p.text === h.compactSummary))).toBe(false);
    const text = h.messages.flatMap((m) => m.parts.flatMap((p) => (p.type === 'text' ? [`${m.role}:${p.text}`] : [])));
    expect(text.some((t) => /<local-command|<command-name|being continued/.test(t))).toBe(false);
    expect(text).toContain('user:/compact');
    // The command echo keeps its uuid: IDX's own "/compact" prompt is recognised (never read back as new).
    expect(h.messages.find((m) => m.role === 'user')?.id).toBe('043e12aa-482b-4b3b-a62f-8560b57fbf81');
    expect(h.checkpoints.map((c) => c.messageId)).toEqual(['043e12aa-482b-4b3b-a62f-8560b57fbf81']);
  });
});

describe('IDX-144 live: local_command_output', () => {
  const run = (msgs: readonly SDKMessage[]): MapperEvent[] => { const m = new TranscriptMapper('idx-s1', () => 42); return msgs.flatMap((x) => m.handle(x)); };
  const out = (content: string) => ({ type: 'system', subtype: 'local_command_output', content, uuid: '00000000-0000-4000-8000-0000000000bb', session_id: SID }) as unknown as SDKMessage;
  it('is a calm info line; /compact\'s "Compacted" and empty output add nothing', () => {
    expect(run([out('Set model to Opus')])).toEqual([{ kind: 'notice', id: 'local:00000000-0000-4000-8000-0000000000bb', part: { type: 'notice', kind: 'info', title: 'Set model to Opus' } }]);
    expect(run([out('<local-command-stdout>Compacted </local-command-stdout>')])).toEqual([]);
    expect(run([out('Compacted ')])).toEqual([]);
    expect(run([out('')])).toEqual([]);
  });
  it('IDX-146: a hook systemMessage that is a markdown heading becomes a plain title', () => {
    const evs = run([{ type: 'system', subtype: 'hook_response', hook_id: 'h', hook_name: 'SessionStart:compact', hook_event: 'SessionStart', output: JSON.stringify({ systemMessage: '# claude-mem status\n\nredacted' }), stdout: '', stderr: '', exit_code: 0, outcome: 'success', uuid: 'u', session_id: SID } as unknown as SDKMessage]);
    expect(evs[0]).toMatchObject({ kind: 'notice', part: { kind: 'hook', title: 'claude-mem status' } });
  });
});
