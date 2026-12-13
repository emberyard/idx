import { readFileSync } from 'node:fs';
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, it } from 'vitest';
import { CROSS_ORG_NOTE } from '@idx/protocol/config';
import { TranscriptMapper, type MapperEvent } from '../src/mapper.js';
import { assistant, SID } from './fixtures/builders.js';

/** Recorded by the parity audit (SDK 0.3.296, CLI 2.1.295): one Explore subagent + one background Bash. Paths scrubbed. */
const probe = readFileSync(new URL('./fixtures/probe-subagent-background.jsonl', import.meta.url), 'utf8')
  .trim().split('\n').map((l) => JSON.parse(l) as SDKMessage);

const mk = () => new TranscriptMapper('idx-s1', () => 42);
const run = (msgs: readonly SDKMessage[], m = mk()): MapperEvent[] => msgs.flatMap((x) => m.handle(x));
const tasks = (evs: MapperEvent[]) => evs.flatMap((e) => (e.kind === 'task' ? [e.part] : []));
const notices = (evs: MapperEvent[]) => evs.flatMap((e) => (e.kind === 'notice' ? [e] : []));
const sys = (subtype: string, extra: Record<string, unknown>): SDKMessage =>
  ({ type: 'system', subtype, uuid: '00000000-0000-4000-8000-0000000000aa', session_id: SID, ...extra }) as unknown as SDKMessage;

describe('IDX-62 activity mapping — recorded probe', () => {
  const evs = run(probe);

  it('tracks the subagent as a local_agent task with its type, description, tokens and final state', () => {
    const sub = tasks(evs).filter((t) => t.taskId === 'a2f42aa2f9c294aff');
    expect(sub[0]).toMatchObject({ taskType: 'local_agent', subagentType: 'Explore', description: 'List project files', status: 'running', background: false, toolUseId: 'toolu_01K99g8VKUuV1NBxBati4uCQ' });
    expect(sub.find((t) => t.tokens === 29498)).toMatchObject({ toolUses: 1, lastTool: 'Bash', summary: 'Running List all files excluding .git directory and count them' });
    expect(sub.at(-1)).toMatchObject({ status: 'completed', endedAt: 1791842416900 });
  });

  it('tracks the background shell to completion with its output file, and marks its finish in the transcript', () => {
    const bg = tasks(evs).filter((t) => t.taskId === 'bjk6n4s0r');
    expect(bg[0]).toMatchObject({ taskType: 'local_bash', background: true, status: 'running' });
    expect(bg.at(-1)).toMatchObject({ status: 'completed', outputFile: expect.stringMatching(/tasks\/bjk6n4s0r\.output$/) });
    const done = notices(evs).filter((n) => n.part.kind === 'task_done');
    expect(done).toHaveLength(1);
    expect(done[0]!.part).toMatchObject({ title: 'Background task finished', taskId: 'bjk6n4s0r', detail: expect.stringContaining('completed (exit code 0)') });
  });

  it('keeps the subagent prompt out of the steps and tags its tool results with the Agent call', () => {
    const steps = evs.flatMap((e) => (e.kind === 'message' && e.message.parentToolUseId ? [e.message] : []));
    expect(steps.every((m) => m.parentToolUseId === 'toolu_01K99g8VKUuV1NBxBati4uCQ')).toBe(true);
    expect(steps.map((m) => m.id)).toEqual(['tool:toolu_01YE4amYuuMnCKzkabNxB8oi']);
  });

  it('shows hook systemMessages and failures (deferred for SessionStart), not plain context output', () => {
    const hooks = notices(evs).filter((n) => n.part.kind === 'hook');
    expect(hooks.map((h) => [h.part.tone, h.part.title, h.deferred])).toEqual([
      ['info', 'Fixture notice: a SessionStart hook says hello.', true],
      ['error', 'SessionStart hook error', true],
    ]);
    expect(hooks[0]!.part.detail).toContain('Second line of detail.');
  });

  it('adds no row for an allowed rate-limit state', () => {
    expect(notices(evs).filter((n) => n.part.kind === 'limit')).toEqual([]);
  });
});

describe('IDX-62 activity mapping — compaction, retries, limits', () => {
  it('compacting → activity, then a boundary notice with the token counts and a context refresh', () => {
    const m = mk();
    expect(run([sys('status', { status: 'compacting' })], m)).toEqual([{ kind: 'activity', activity: { kind: 'compacting' } }]);
    const evs = run([sys('compact_boundary', { compact_metadata: { trigger: 'manual', pre_tokens: 91000, post_tokens: 12000 } })], m);
    expect(evs[0]).toEqual({ kind: 'activity', activity: { kind: 'none' } });
    expect(evs[1]).toMatchObject({ kind: 'notice', part: { kind: 'compact', title: 'Conversation compacted', preTokens: 91000, postTokens: 12000 } });
    expect(evs[2]).toEqual({ kind: 'compacted' });
  });

  it('a failed compaction is a notice', () => {
    const evs = run([sys('status', { status: null, compact_result: 'failed', compact_error: 'Not enough messages' })]);
    expect(notices(evs)[0]!.part).toMatchObject({ kind: 'compact', tone: 'error', title: 'Compaction failed', detail: expect.stringContaining('not enough conversation') });
  });

  it('IDX-1564: a failed compaction says why in plain words; an unknown reason is shown as the CLI said it', () => {
    const plain = notices(run([sys('status', { status: null, compact_result: 'failed', compact_error: 'Not enough messages' })]))[0]!.part;
    expect(plain).toMatchObject({ detail: expect.stringContaining('not enough conversation') });
    const odd = notices(run([sys('status', { status: null, compact_result: 'failed', compact_error: 'Disk exploded' })]))[0]!.part;
    expect(odd).toMatchObject({ detail: 'Disk exploded' });
  });

  it('api_retry → a retry activity, cleared by the next model output', () => {
    const m = mk();
    expect(run([sys('api_retry', { attempt: 2, max_retries: 10, retry_delay_ms: 1200, error_status: 529, error: 'overloaded' })], m))
      .toEqual([{ kind: 'activity', activity: { kind: 'retry', attempt: 2, maxRetries: 10, delayMs: 1200, error: 'overloaded' } }]);
    expect(run([assistant('msg_r', { type: 'text', text: 'back' })], m)).toContainEqual({ kind: 'activity', activity: { kind: 'none' } });
  });

  it('a rejected limit is a notice with the reset time in ms; a repeat of the same state adds nothing; recovery clears it', () => {
    const m = mk();
    const limit = (status: string) => ({ type: 'rate_limit_event', rate_limit_info: { status, resetsAt: 1791844800, rateLimitType: 'five_hour' }, uuid: `u-${status}`, session_id: SID }) as unknown as SDKMessage;
    const first = notices(run([limit('rejected')], m));
    expect(first[0]!.part).toMatchObject({ kind: 'limit', tone: 'error', limitStatus: 'rejected', resetsAt: 1791844800000, title: 'Usage limit reached · 5-hour limit' });
    expect(notices(run([limit('rejected')], m))).toEqual([]);
    expect(notices(run([limit('allowed')], m))[0]!.part).toMatchObject({ limitStatus: 'allowed', tone: 'info' });
  });

  it('ticket 364: a rejection that extra usage covers is a warning row, not a stop', () => {
    const ev = { type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: 1791844800, rateLimitType: 'seven_day', isUsingOverage: true, overageStatus: 'allowed' }, uuid: 'c1', session_id: SID } as unknown as SDKMessage;
    expect(notices(run([ev]))[0]!.part).toMatchObject({ limitStatus: 'allowed_warning', tone: 'warning', title: 'Over your weekly limit · extra usage is covering it' });
  });

  it('a warning row never freezes a percent: the live figure lives in the account usage, not in a kept row', () => {
    const ev = { type: 'rate_limit_event', rate_limit_info: { status: 'allowed_warning', resetsAt: 1791844800, rateLimitType: 'five_hour', unifiedWindows: { five_hour: { utilization: 0.83, resetsAt: 1791844800 } } }, uuid: 'w1', session_id: SID } as unknown as SDKMessage;
    expect(notices(run([ev]))[0]!.part.title).toBe('Approaching your 5-hour limit');
  });

  it('a SessionStart notice that says the same thing on the next launch keeps its row id', () => {
    const h = (id: string) => sys('hook_response', { hook_id: id, hook_name: 'SessionStart:startup', hook_event: 'SessionStart', output: '{"systemMessage":"same"}', stdout: '', stderr: '', exit_code: 0, outcome: 'success' });
    expect(notices(run([h('launch-1')]))[0]!.id).toBe(notices(run([h('launch-2')]))[0]!.id);
  });

  it('a hook that blocks (exit 2) is a warning row with its reason', () => {
    const evs = run([sys('hook_response', { hook_id: 'h1', hook_name: 'PreToolUse:Bash', hook_event: 'PreToolUse', output: '', stdout: '', stderr: 'rm -rf is not allowed', exit_code: 2, outcome: 'success' })]);
    expect(notices(evs)[0]).toMatchObject({ id: 'hook:idx-s1:h1', part: { tone: 'warning', title: 'Blocked by PreToolUse hook', detail: 'PreToolUse:Bash\nrm -rf is not allowed' } });
    expect(notices(evs)[0]!.deferred).toBeUndefined();
  });

  it('does not repeat a hook systemMessage the CLI echoes as "<hook> says: …"', () => {
    const m = mk();
    run([sys('hook_response', { hook_id: 'h3', hook_name: 'SessionStart:compact', hook_event: 'SessionStart', output: '{"systemMessage":"Scratch hook ran"}', stdout: '', stderr: '', exit_code: 0, outcome: 'success' })], m);
    expect(run([sys('informational', { content: 'SessionStart:compact says: Scratch hook ran', level: 'notice' })], m)).toEqual([]);
    expect(notices(run([sys('informational', { content: 'Something else', level: 'notice' })], m))).toHaveLength(1);
  });

  it('ticket 1651: "SessionStart:compact says: <persisted-output>" is one quiet hook row, never raw tags', () => {
    const evs = notices(run([sys('informational', { content: 'SessionStart:compact says: <persisted-output>\n</persisted-output>', level: 'notice' })]));
    expect(evs).toHaveLength(1);
    expect(evs[0]!.deferred).toBe(true);
    expect(evs[0]!.part).toMatchObject({ kind: 'hook', tone: 'info', title: 'SessionStart:compact hook' });
    expect(JSON.stringify(evs[0]!.part)).not.toContain('<persisted-output>');
  });

  it('ticket 1651: a hook line with real text is a hook row titled by its first line (heading mark and tags removed)', () => {
    const evs = notices(run([sys('informational', { content: 'SessionStart:startup says: # [proj/main] recent context, 2026-01-02\n<persisted-output>notes</persisted-output>', level: 'notice' })]));
    expect(evs[0]!.part).toMatchObject({ kind: 'hook', title: '[proj/main] recent context, 2026-01-02' });
    expect(evs[0]!.part.detail).not.toContain('<');
  });

  it('drops terminal colour codes from hook text', () => {
    const evs = run([sys('hook_response', { hook_id: 'h2', hook_name: 'SessionStart:startup', hook_event: 'SessionStart', output: JSON.stringify({ systemMessage: '\u001b[1m\u001b[36m[proj] recent context\u001b[0m' }), stdout: '', stderr: '', exit_code: 0, outcome: 'success' })]);
    expect(notices(evs)[0]!.part.title).toBe('[proj] recent context');
  });

  it('informational lines: info level hidden, notice/warning shown', () => {
    expect(run([sys('informational', { content: 'debug', level: 'info' })])).toEqual([]);
    expect(notices(run([sys('informational', { content: 'Prompt blocked by hook', level: 'warning' })]))[0]!.part).toMatchObject({ kind: 'info', tone: 'warning', title: 'Prompt blocked by hook' });
  });

  it('IDX-1660: the CLI cross-organization thinking notice is one calm row in IDX words, at any level', () => {
    const text = "Claude can't use thinking from another organization\nClaude's earlier thinking was written while you were signed in to another organization, so Claude can't use it now.";
    for (const level of ['notice', 'warning', 'info']) {
      const n = notices(run([sys('informational', { content: text, level, uuid: `u-${level}` })]));
      expect(n).toHaveLength(1);
      expect(n[0]!.part).toMatchObject({ kind: 'info', tone: 'info', title: CROSS_ORG_NOTE.title, detail: CROSS_ORG_NOTE.detail });
    }
  });

  it('IDX-342: a model-written progress line stays until the next one; step descriptions never overwrite it; a background run adopted late gets it too', () => {
    const m = mk();
    run([sys('task_started', { task_id: 'a1', description: 'Audit login', subagent_type: 'Explore', tool_use_id: 'tu1' })], m);
    const prog = (extra: Record<string, unknown>) => tasks(run([sys('task_progress', { task_id: 'a1', description: 'Audit login', usage: { total_tokens: 10, tool_uses: 1, duration_ms: 5 }, ...extra })], m)).at(-1)!;
    expect(prog({ description: 'Running grep' }).summary).toBe('Running grep');
    expect(prog({ summary: 'Checking the login tests', description: 'Reading a.ts' }).summary).toBe('Checking the login tests');
    expect(prog({ description: 'Reading b.ts', last_tool_name: 'Read' })).toMatchObject({ summary: 'Checking the login tests', lastTool: 'Read' });
    expect(prog({ summary: 'Fixing the redirect' }).summary).toBe('Fixing the redirect');
    const late = tasks(run([sys('task_progress', { task_id: 'zz', description: 'Index docs', subagent_type: 'Explore', summary: 'Reading the docs folder', usage: { total_tokens: 1, tool_uses: 0, duration_ms: 1 } })], m)).at(-1)!;
    expect(late).toMatchObject({ taskId: 'zz', status: 'running', summary: 'Reading the docs folder' });
  });

  it('ambient tasks are never shown; a process exit stops the running ones', () => {
    const m = mk();
    expect(run([sys('task_started', { task_id: 'amb', description: 'watcher', ambient: true })], m)).toEqual([]);
    expect(run([sys('task_notification', { task_id: 'amb', status: 'completed', output_file: '/x', summary: 's' })], m)).toEqual([]);
    run([sys('task_started', { task_id: 'b1', description: 'npm test', task_type: 'local_bash', is_backgrounded: true })], m);
    expect(m.endRunningTasks('Claude Code exited')).toEqual([{ kind: 'task', part: expect.objectContaining({ taskId: 'b1', status: 'stopped', error: 'Claude Code exited' }) }]);
  });

  it('IDX-1404: a background shell keeps the sentence its Bash call gave, so its row is named by it, not by its first shell words', () => {
    const m = mk();
    const command = 'D=/tmp/map; while true; do ls $D | wc -l; sleep 60; done';
    run([assistant('m1', { type: 'tool_use', id: 'tu9', name: 'Bash', input: { command, description: 'Watch the map worker output folder', run_in_background: true } } as never)], m);
    const started = tasks(run([sys('task_started', { task_id: 'b9', tool_use_id: 'tu9', description: command, task_type: 'local_bash', is_backgrounded: true })], m));
    expect(started[0]).toMatchObject({ taskId: 'b9', purpose: 'Watch the map worker output folder', description: command });
    // A later update keeps it.
    const later = tasks(run([sys('task_progress', { task_id: 'b9', tool_use_id: 'tu9', description: 'x' })], m));
    for (const t of later) expect(t.purpose).toBe('Watch the map worker output folder');
    // A call with no sentence gives no purpose.
    run([assistant('m2', { type: 'tool_use', id: 'tu10', name: 'Bash', input: { command: 'sleep 99', run_in_background: true } } as never)], m);
    expect(tasks(run([sys('task_started', { task_id: 'b10', tool_use_id: 'tu10', description: 'sleep 99', task_type: 'local_bash', is_backgrounded: true })], m))[0]!.purpose).toBeUndefined();
  });
});

describe('hook rows are unique per chat (switch test: "Message id collision: hook:…")', () => {
  it('the same SessionStart hook in two chats gives two ids; the same chat keeps one id across restarts', () => {
    const msg = sys('hook_response', { hook_id: 'x', hook_name: 'SessionStart:startup', hook_event: 'SessionStart', output: '{"systemMessage":"same"}', stdout: '', stderr: '', exit_code: 0, outcome: 'success' });
    const idOf = (sid: string) => new TranscriptMapper(sid, () => 1).handle(msg).filter((e) => e.kind === 'notice').map((e) => (e as { id: string }).id)[0];
    expect(idOf('chat-a')).toBeDefined();
    expect(idOf('chat-a')).not.toBe(idOf('chat-b'));
    expect(idOf('chat-a')).toBe(idOf('chat-a'));
  });
});

describe('IDX-233 activity mapping — refusals and plugin installs (SDK 0.3.299 system messages)', () => {
  it('a refusal with a fallback model becomes a warning row naming the fallback', () => {
    const n = notices(run([sys('model_refusal_fallback', { trigger: 'refusal', direction: 'retry', original_model: 'm-a', fallback_model: 'm-b', request_id: null, content: 'Request refused by safety policy', api_refusal_explanation: 'Because.' })]));
    expect(n).toHaveLength(1);
    expect(n[0]!.part).toMatchObject({ kind: 'info', tone: 'warning', title: 'Claude declined this request, retried with m-b' });
    expect(n[0]!.part.detail).toContain('Because.');
    expect(n[0]!.part.detail).toContain('Model: m-a');
  });

  it('a refusal with no fallback becomes a warning row', () => {
    const n = notices(run([sys('model_refusal_no_fallback', { original_model: 'm-a', request_id: null, content: 'Refused' })]));
    expect(n[0]!.part).toMatchObject({ kind: 'info', tone: 'warning', title: 'Claude declined this request', detail: 'Refused\nModel: m-a' });
  });

  it('only a failed plugin install gets a row', () => {
    expect(run([sys('plugin_install', { status: 'started', name: 'p' }), sys('plugin_install', { status: 'installed', name: 'p' })])).toEqual([]);
    const n = notices(run([sys('plugin_install', { status: 'failed', name: 'p', error: 'network' })]));
    expect(n[0]!.part).toMatchObject({ title: 'p could not be installed', detail: 'network', tone: 'warning' });
  });

  it('known noise stays quiet', () => {
    expect(run([sys('permission_denied', { tool_name: 'Bash', tool_use_id: 't', message: 'no' }), sys('memory_recall', { mode: 'select', memories: [] }), sys('worker_shutting_down', { reason: 'x' })])).toEqual([]);
  });
});

// IDX-926: a background helper's reply reaches the finished-task row whole; only the card / tray summary is the short clip.
describe('background task reply on its finished row', () => {
  it('keeps the whole reply on the notice and the 240-character clip on the task', () => {
    const reply = `**Cross-cutting**\n\n- All six primary ids exist.\n\n${'| id | ok |\n| --- | --- |\n'}${Array.from({ length: 40 }, (_, i) => `| model-${i} | yes |`).join('\n')}\n\n\`\`\`json\n{"ok": true}\n\`\`\``;
    const evs = run([
      sys('task_started', { task_id: 'bgr1', tool_use_id: 'toolu_bgr1', description: 'Check the model ids', is_backgrounded: true, task_type: 'local_agent' }),
      sys('task_notification', { task_id: 'bgr1', tool_use_id: 'toolu_bgr1', status: 'completed', summary: reply }),
    ]);
    const done = notices(evs).filter((n) => n.part.kind === 'task_done');
    expect(done[0]!.part.detail).toBe(reply);
    expect(tasks(evs).at(-1)!.summary!.length).toBeLessThanOrEqual(240);
  });
});
