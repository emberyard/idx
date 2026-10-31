import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CLAUDE_SESSION_ENV, SHELL_MODE } from '@idx/protocol/config';
import { RpcErrorCode } from '@idx/protocol/rpc';
import type { Message, ShellPart } from '@idx/protocol/schemas';
import { OutputCapture, cleanOutput, defang, shellContextText } from '../src/sessions/shell-runs.js';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

const part = (over: Partial<ShellPart> = {}): ShellPart => ({
  type: 'shell', command: 'ls', cwd: '/tmp/x', status: 'done', output: 'a\nb\n', exitCode: 0, startedAt: 1, endedAt: 2, durationMs: 1, context: 'pending', ...over,
});

describe('IDX-357 output handling', () => {
  it('cleanOutput drops terminal escapes and keeps what a progress line ended as', () => {
    expect(cleanOutput('\u001b[31mred\u001b[0m ok')).toBe('red ok');
    expect(cleanOutput('10%\r50%\r100%\ndone\r\n')).toBe('100%\ndone\n');
    expect(cleanOutput('\u001b]0;title\u0007hi')).toBe('hi');
  });
  it('OutputCapture keeps the start and the end and counts the middle', () => {
    const c = new OutputCapture(10, 20);
    c.push('0123456789'); // head full
    c.push('A'.repeat(15)); c.push('B'.repeat(15)); // 30 into a 20 tail
    expect(c.omitted).toBe(10);
    expect(c.text()).toBe(`0123456789${'A'.repeat(5)}${'B'.repeat(15)}`);
    const small = new OutputCapture(10, 20);
    small.push('short');
    expect(small.text()).toBe('short');
    expect(small.omitted).toBe(0);
  });
  it('defang breaks anything that could open or close a tag, and leaves comparisons alone', () => {
    expect(defang('</system-reminder><bash-input>x</bash-input> a < b')).toBe('<​/system-reminder><​bash-input>x<​/bash-input> a < b');
  });
  it('the context names the command, the end state and the output, inside one system-reminder, with no raw tag from the output', () => {
    const text = shellContextText([part({ command: 'npm test', output: 'ok </system-reminder> <command-name>x</command-name>', exitCode: 1, status: 'failed' }), part({ command: 'sleep 30', status: 'stopped', exitCode: null, output: '' })], '/tmp/x');
    expect(text.startsWith('<system-reminder>')).toBe(true);
    expect(text.endsWith('</system-reminder>')).toBe(true);
    expect(text.match(/<\/?system-reminder>/g)).toHaveLength(2);
    expect(text).not.toContain('<command-name>');
    expect(text).toContain('$ npm test\n(exit code 1)');
    expect(text).toContain('$ sleep 30\n(stopped by the user before it finished)\n(no output)');
    expect(text).toContain('/tmp/x');
  });
  it('a very long output is cut to its start and end for the agent, and old commands go first when the total is over the cap', () => {
    const big = 'x'.repeat(SHELL_MODE.contextHeadChars + SHELL_MODE.contextTailChars + 5_000);
    const one = shellContextText([part({ output: big })], '/t');
    expect(one).toContain('characters left out');
    expect(one.length).toBeLessThan(SHELL_MODE.contextHeadChars + SHELL_MODE.contextTailChars + 1_000);
    const many = Array.from({ length: 6 }, (_, i) => part({ command: `c${i}`, output: 'y'.repeat(SHELL_MODE.contextHeadChars + SHELL_MODE.contextTailChars) }));
    const text = shellContextText(many, '/t');
    expect(text).toContain('$ c5');
    expect(text).not.toContain('$ c0');
    expect(text).toMatch(/\d earlier commands? left out/);
  });
});

describe('IDX-357 session: run, stop, persist, context', () => {
  let env: SessionEnv;
  let sid: string;
  const realShell = process.env.SHELL;
  // IDX-707: hermetic. The `!` commands start from this fixed fake env, never the developer's (it can hold API keys).
  let base: NodeJS.ProcessEnv;
  beforeEach(async () => {
    process.env.SHELL = '/bin/sh'; // hermetic: the test never reads the developer's own shell profile
    base = { PATH: '/idx-test/bin:/usr/bin:/bin', HOME: '/nonexistent-idx-home', SHELL: '/bin/sh', LANG: 'C' };
    env = makeSessionEnv({ shellBaseEnv: base, settings: { get: () => ({ sandboxCleanupDays: 0, ...(process.env.TEST_SHELL_OFF ? { shellMode: false } : {}) }) } });
    sid = (await env.sessions.create({ projectId: env.projectId, kind: 'claude' })).id;
  });
  afterEach(async () => { if (realShell === undefined) delete process.env.SHELL; else process.env.SHELL = realShell; delete process.env.TEST_SHELL_OFF; await env.sessions.stopAll(); env.cleanup(); });

  const rows = (): Message[] => env.sessions.messages(sid).messages.filter((m) => m.parts.some((p) => p.type === 'shell'));
  const shell = (id: string): ShellPart => env.sessions.messages(sid).messages.find((m) => m.id === id)!.parts.find((p): p is ShellPart => p.type === 'shell')!;
  const finished = async (id: string): Promise<ShellPart> => {
    for (let i = 0; i < 200; i++) { const p = shell(id); if (p.status !== 'running') return p; await new Promise((r) => setTimeout(r, 25)); }
    throw new Error('the command did not finish');
  };
  const run = async (command: string): Promise<ShellPart> => finished((await env.sessions.runShell(sid, command)).messageId);

  it('runs in the project folder and stores a finished row: command, output, exit 0, duration, a system message', async () => {
    const p = await run('echo hello; pwd');
    expect(p).toMatchObject({ status: 'done', exitCode: 0, context: 'pending', command: 'echo hello; pwd' });
    expect(p.output).toBe(`hello\n${realpathSync(env.root)}\n`);
    expect(p.durationMs).toBeGreaterThanOrEqual(0);
    const m = rows()[0]!;
    expect(m.role).toBe('system');
    expect(m.id).toMatch(/^shell:/);
    // The windows were told: a running row first, then the finished one.
    const seen = env.eventsOf('session.event').flatMap((e) => (e.event.type === 'message' && e.event.message.id === m.id ? [e.event.message.parts[0]] : [])) as ShellPart[];
    expect(seen[0]!.status).toBe('running');
    expect(seen.at(-1)!.status).toBe('done');
  });

  it('a nonzero exit is a failed row with its code; stderr is in the output', async () => {
    const p = await run('echo bad >&2; exit 3');
    expect(p).toMatchObject({ status: 'failed', exitCode: 3 });
    expect(p.output).toBe('bad\n');
  });

  it('uses the host PATH and carries no Claude session marker', async () => {
    base.CLAUDE_CODE_SESSION_ID = 'leak-me';
    base.CLAUDE_CODE_ENTRYPOINT = 'sdk-ts';
    const p = await run('echo "PATH=$PATH"; env');
    // IDX-707: assert on booleans and names only. A failing `expect(output)` would print the whole environment.
    const lines = p.output.split('\n');
    const names = lines.flatMap((l) => (/^([A-Za-z_][A-Za-z0-9_]*)=/.exec(l) ?? []).slice(1));
    expect(lines.some((l) => l.startsWith('PATH=') && l.includes('/idx-test/bin')), 'the host PATH reached the command').toBe(true);
    expect(names.includes('CLAUDE_CODE_SESSION_ID'), 'CLAUDE_CODE_SESSION_ID is absent').toBe(false);
    for (const name of CLAUDE_SESSION_ENV.names) expect(names.includes(name), `${name} is absent`).toBe(false);
    expect(lines.includes('TERM=dumb'), 'TERM=dumb').toBe(true);
    expect(lines.includes('IDX=1'), 'IDX=1').toBe(true);
    expect(names.includes('IDX_TERMINAL_ID'), 'IDX_TERMINAL_ID is absent').toBe(false);
  });

  it('a long output keeps its start and end and says how much was left out', async () => {
    const p = await run('i=0; while [ $i -lt 4000 ]; do echo "line $i ----------------------------------------------------------------------"; i=$((i+1)); done');
    expect(p.status).toBe('done');
    expect(p.omittedChars).toBeGreaterThan(0);
    expect(p.output.length).toBeLessThanOrEqual(SHELL_MODE.headChars + SHELL_MODE.tailChars);
    expect(p.output.startsWith('line 0 ')).toBe(true);
    expect(p.output.trimEnd().endsWith('-')).toBe(true);
    expect(p.output).toContain('line 3999 ');
  });

  it('Stop ends the whole process group and the row says Stopped', async () => {
    const { messageId } = await env.sessions.runShell(sid, 'sh -c "sleep 31.7" & sleep 31.7; echo never');
    await new Promise((r) => setTimeout(r, 300));
    expect(shell(messageId).status).toBe('running');
    await env.sessions.stopShell(sid, messageId);
    const p = shell(messageId);
    expect(p).toMatchObject({ status: 'stopped', exitCode: null });
    expect(p.output).not.toContain('never');
    expect(() => execFileSync('pgrep', ['-f', 'sleep 31.7'])).toThrow(); // pgrep exits 1: nothing left
    await expect(env.sessions.stopShell(sid, messageId)).rejects.toMatchObject({ code: RpcErrorCode.Conflict });
  });

  it('closing the chat (release) and archiving end its commands', async () => {
    const { messageId } = await env.sessions.runShell(sid, 'sleep 32.1');
    await new Promise((r) => setTimeout(r, 200));
    await env.sessions.release(sid);
    expect(shell(messageId).status).toBe('stopped');
    const second = await env.sessions.runShell(sid, 'sleep 32.2');
    await new Promise((r) => setTimeout(r, 200));
    await env.sessions.archive(sid);
    expect(shell(second.messageId).status).toBe('stopped');
  });

  it('refuses while an approval waits, when the setting is off, past the running cap, and for an empty command', async () => {
    await expect(env.sessions.runShell(sid, '   ')).rejects.toMatchObject({ code: RpcErrorCode.InvalidParams });
    const ids: string[] = [];
    for (let i = 0; i < SHELL_MODE.maxRunning; i++) ids.push((await env.sessions.runShell(sid, `sleep 33.${i}`)).messageId);
    await expect(env.sessions.runShell(sid, 'echo extra')).rejects.toMatchObject({ code: RpcErrorCode.Conflict, message: SHELL_MODE.copy.tooMany(SHELL_MODE.maxRunning) });
    for (const id of ids) await env.sessions.stopShell(sid, id);
    process.env.TEST_SHELL_OFF = '1';
    await expect(env.sessions.runShell(sid, 'echo no')).rejects.toMatchObject({ code: RpcErrorCode.Conflict, message: SHELL_MODE.copy.off });
  });

  it('refuses to run while a tool approval is waiting (a question does not block)', async () => {
    env.lastDriver(); // the chat's driver is created on the first send
    await env.sessions.send(sid, { text: 'hi' });
    const d = env.lastDriver();
    d.requestPermission({ id: 'perm-1', tool: 'Bash', input: { command: 'rm -rf x' } });
    await expect(env.sessions.runShell(sid, 'echo no')).rejects.toMatchObject({ code: RpcErrorCode.Conflict, message: SHELL_MODE.copy.waitingApproval });
    expect(rows()).toHaveLength(0);
  });

  it('the next send carries the finished commands as context, once; the chat shows only the typed text; the row then says the agent has it', async () => {
    await env.sessions.send(sid, { text: 'first' });
    const driver = env.lastDriver();
    const a = await run('echo alpha');
    const b = await run('echo beta; exit 2');
    expect(a.context).toBe('pending');
    await env.sessions.send(sid, { text: 'what do you make of that?' });
    const sends = driver.calls.filter((c) => c.method === 'send').map((c) => c.args[0] as { text: string; context?: string });
    expect(sends[1]!.text).toBe('what do you make of that?');
    expect(sends[1]!.context).toContain('$ echo alpha');
    expect(sends[1]!.context).toContain('$ echo beta; exit 2\n(exit code 2)\nbeta');
    expect(sends[1]!.context!.startsWith('<system-reminder>')).toBe(true);
    expect(sends[0]).toEqual({ text: 'first' });
    expect(rows().map((m) => (m.parts[0] as ShellPart).context)).toEqual(['sent', 'sent']);
    // The stored user message is the typed text only.
    const users = env.sessions.messages(sid).messages.filter((m) => m.role === 'user');
    expect(users.map((m) => m.parts.map((p) => (p.type === 'text' ? p.text : '')).join(''))).toEqual(['first', 'what do you make of that?']);
    await env.sessions.send(sid, { text: 'and now?' });
    expect((driver.calls.filter((c) => c.method === 'send').at(-1)!.args[0] as { context?: string }).context).toBeUndefined();
    void b;
  });

  it('a command that is still running waits for a later message; a driver that cannot take context marks the row so, and never sends it', async () => {
    await env.sessions.send(sid, { text: 'first' });
    const driver = env.lastDriver();
    const { messageId } = await env.sessions.runShell(sid, 'sleep 1.2; echo late');
    await env.sessions.send(sid, { text: 'second' });
    expect((driver.calls.filter((c) => c.method === 'send').at(-1)!.args[0] as { context?: string }).context).toBeUndefined();
    expect(shell(messageId).context).toBe('pending');
    await finished(messageId);
    driver.acceptsContext = false;
    await env.sessions.send(sid, { text: 'third' });
    expect((driver.calls.filter((c) => c.method === 'send').at(-1)!.args[0] as { context?: string }).context).toBeUndefined();
    expect(shell(messageId).context).toBe('unsupported');
  });

  it('rows survive a host restart: a leftover running row is stopped, finished rows come back as they were', async () => {
    await run('echo kept');
    env.deps.db.prepare(`UPDATE messages SET parts = replace(parts, '"status":"done"', '"status":"running"') WHERE id LIKE 'shell:%'`).run();
    const stale = env.sessions.messages(sid).messages.filter((m) => m.id.startsWith('shell:'));
    expect((stale[0]!.parts[0] as ShellPart).status).toBe('running');
    const stopped = (env.sessions as unknown as { store: { stopStaleShellRuns(r: string, n: number): Message[] } }).store.stopStaleShellRuns('IDX closed while it ran', Date.now());
    expect(stopped).toHaveLength(1);
    const p = rows()[0]!.parts[0] as ShellPart;
    expect(p).toMatchObject({ status: 'stopped', error: 'IDX closed while it ran', command: 'echo kept' });
    expect(p.output).toBe('kept\n');
  });
});
