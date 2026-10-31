import { describe, expect, it } from 'vitest';
import { buildQueryOptions } from '../src/options.js';
import { judgeWait, waitGuardHook } from '../src/wait-guard.js';

const held = (c: string, bg = false) => judgeWait(c, bg)?.reason ?? null;
const pre = (command: string, extra: Record<string, unknown> = {}) => ({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command, ...extra }, tool_use_id: 't', cwd: '/tmp/x', session_id: 's', transcript_path: '' }) as never;
const base = { cwd: '/tmp/x', claudeExecutable: '/bin/claude', baseEnv: {}, profileEnv: {}, mode: 'bypass' as const, canUseTool: async () => ({ behavior: 'allow' as const, updatedInput: {} }) };

describe('IDX-739 wait guard: what is held', () => {
  it('a foreground sleep over 90 s (any unit, summed arguments)', () => {
    for (const c of ['sleep 600', 'sleep 91', 'sleep 2m', 'sleep 1.5h', 'echo hi && sleep 120 && echo done', 'sleep 60 60']) expect(held(c), c).toMatch(/sleep/);
  });
  it('short sleeps and sleeps run in the background pass', () => {
    for (const c of ['sleep 5', 'sleep 90', 'sleep 1m', 'sleep 0.5', 'echo sleep 600 is long', 'ls']) expect(held(c), c).toBeNull();
    expect(held('sleep 600', true)).toBeNull();
  });
  it('a poll loop with no cap', () => {
    for (const c of ['until curl -sf localhost:3000; do sleep 2; done', 'while true; do sleep 30; done', 'while [ ! -f /tmp/done ]; do sleep 5; done', 'until grep -q ready log.txt; do\n  sleep 3\ndone']) expect(held(c), c).toMatch(/no cap/);
  });
  it('a poll loop with a cap, a PID wait, a finite loop or plain reading passes', () => {
    for (const c of [
      'end=$((SECONDS+600)); until curl -sf localhost:3000 || [ $SECONDS -ge $end ]; do sleep 2; done',
      'for i in $(seq 1 20); do curl -sf localhost:3000 && break; sleep 3; done',
      'while kill -0 $PID 2>/dev/null; do sleep 5; done',
      'i=0; while [ $i -lt 30 ]; do i=$((i+1)); sleep 2; done',
      'while read line; do echo $line; done < file.txt',
      'until curl -sf localhost:3000; do sleep 2; [ $((n++)) -gt 30 ] && exit 1; done',
    ]) expect(held(c), c).toBeNull();
  });
  it('pgrep -f inside a wait loop, or matching text that is also in the command', () => {
    for (const c of ['until ! pgrep -f vitest; do sleep 5; done', 'while pgrep -f "build-all" >/dev/null; do sleep 5; done', 'pgrep -f serve.js || node serve.js']) expect(held(c), c).toMatch(/pgrep/);
  });
  it('a one-off pgrep -f check, or pgrep without -f, passes', () => {
    for (const c of ['pgrep -f vitest', 'pgrep node | head -1', 'pgrep -x node']) expect(held(c), c).toBeNull();
  });
});

describe('IDX-739 wait guard: the hook', () => {
  const call = (command: string, extra: Record<string, unknown> = {}) => waitGuardHook()(pre(command, extra), 't', { signal: new AbortController().signal });
  it('denies with a one-line reason and a capped form; passes everything else', async () => {
    const denied = await call('sleep 600') as { hookSpecificOutput?: { permissionDecision?: string; permissionDecisionReason?: string } };
    expect(denied.hookSpecificOutput?.permissionDecision).toBe('deny');
    expect(denied.hookSpecificOutput?.permissionDecisionReason).toMatch(/^IDX: sleep 600 s .*seq 1 20/);
    expect(denied.hookSpecificOutput?.permissionDecisionReason).not.toContain('\n');
    expect(await call('ls')).toEqual({ continue: true });
    expect(await call('sleep 600', { run_in_background: true })).toEqual({ continue: true });
  });
  it('is on for Bash by default (also in Bypass) and off only when asked', () => {
    expect(buildQueryOptions(base).hooks?.PreToolUse?.some((m) => m.matcher === 'Bash')).toBe(true);
    expect(buildQueryOptions({ ...base, waitGuard: false }).hooks?.PreToolUse?.some((m) => m.matcher === 'Bash')).toBe(false);
  });
});
