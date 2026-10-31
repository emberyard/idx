import { describe, expect, it, vi } from 'vitest';
import { automationGuardHook, buildQueryOptions, scriptsOtherApps } from '../src/options.js';

const base = { cwd: '/tmp/x', claudeExecutable: '/bin/claude', baseEnv: {}, profileEnv: {}, mode: 'ask' as const, canUseTool: async () => ({ behavior: 'allow' as const, updatedInput: {} }) };
const pre = (command: string) => ({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, tool_use_id: 't', cwd: '/tmp/x', session_id: 's', transcript_path: '' }) as never;
const run = (h: ReturnType<typeof automationGuardHook>, command: string) => h(pre(command), 't', { signal: new AbortController().signal });

describe('IDX-209 Automation guard', () => {
  it('spots commands that script other Mac apps and nothing else', () => {
    for (const c of ['osascript -e \'tell application "System Events" to keystroke "a"\'', '/usr/bin/osascript x.scpt', 'cd x && osascript -l JavaScript y.js', 'echo hi; osacompile -o a b']) expect(scriptsOtherApps(c), c).toBe(true);
    for (const c of ['ls -la', 'echo "no osascript here" > notes.txt', 'git log --oneline', 'npm run build', 'grep -r osascriptish .']) expect(scriptsOtherApps(c), c).toBe(c.includes('no osascript here'));
  });
  it('denies with the reason while off, reports the attempt, and lets it through while on', async () => {
    const report = vi.fn();
    let allowed = false;
    const hook = automationGuardHook(() => allowed, report);
    const denied = await run(hook, 'osascript -e "x"') as { hookSpecificOutput?: { permissionDecision?: string; permissionDecisionReason?: string } };
    expect(denied.hookSpecificOutput?.permissionDecision).toBe('deny');
    expect(denied.hookSpecificOutput?.permissionDecisionReason).toMatch(/turned off/);
    expect(report).toHaveBeenCalledWith('osascript -e "x"', true);
    allowed = true;
    expect(await run(hook, 'osascript -e "x"')).toEqual({ continue: true });
    expect(report).toHaveBeenLastCalledWith('osascript -e "x"', false);
    report.mockClear();
    expect(await run(hook, 'ls')).toEqual({ continue: true });
    expect(report).not.toHaveBeenCalled();
  });
  it('tells the agent in the system prompt only while off; no guard configured changes nothing', () => {
    expect(buildQueryOptions({ ...base, macAutomationAllowed: () => false }).systemPrompt).toMatchObject({ preset: 'claude_code', append: expect.stringMatching(/osascript/) });
    expect(buildQueryOptions({ ...base, macAutomationAllowed: () => true }).systemPrompt).toEqual({ type: 'preset', preset: 'claude_code' });
    const none = buildQueryOptions(base);
    expect(none.systemPrompt).toEqual({ type: 'preset', preset: 'claude_code' });
    expect(none.hooks?.PreToolUse).toHaveLength(3); // file hooks + the IDX-739 Bypass hold callback + the IDX-739 wait guard
    expect(buildQueryOptions({ ...base, macAutomationAllowed: () => false }).hooks?.PreToolUse).toHaveLength(4);
  });
});
