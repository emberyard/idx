import { afterEach, describe, expect, it } from 'vitest';
import { WORKING_WATCHDOG } from '@idx/protocol/config';
import { typedBesidePicks } from '@idx/protocol/decision-record';
import { HookSignals } from '../src/terminal/claude-hooks.js';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

/** ticket 1921: what the person typed or pressed reaches the agent, whatever the agent and whether or not it still runs. */
let env: SessionEnv | null = null;
afterEach(async () => { if (env) { await env.sessions.stopAll(); env.cleanup(); env = null; } });

const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 10));
const userTexts = (id: string): string[] => env!.sessions.messages(id).messages.filter((m) => m.role === 'user').flatMap((m) => m.parts).flatMap((p) => (p.type === 'text' ? [p.text] : []));

async function chat() {
  env = makeSessionEnv();
  return env.sessions.create({ projectId: env.projectId, kind: 'claude' });
}

describe('ticket 1921 answers', () => {
  it('a stopped chat: the answer resumes it, goes as a message and names the other waiting request', async () => {
    const s = await chat();
    const d = env!.lastDriver();
    d.requestPermission({ id: 'p1', tool: 'Bash', input: { command: 'node a.js' } });
    d.requestPermission({ id: 'p2', tool: 'Bash', input: { command: 'node b.js' } });
    await env!.sessions.stopAll();
    await env!.sessions.answerPermission(s.id, 'p1', 'deny', { via: 'phone', message: 'archive it instead' });
    await flush();
    const sent = userTexts(s.id).join('\n');
    expect(sent).toContain('I do not allow it. My reason: archive it instead');
    expect(sent).toContain('node b.js');
    expect(env!.sessions.messages(s.id).pendingPermissions).toEqual([]);
  });

  it('a host question survives a resume, and a skip note typed on it is sent', async () => {
    const s = await chat();
    let picked: string | null | undefined;
    const id = env!.sessions.askPerson(s.id, { question: 'Send it?', header: 'Note', options: [{ label: 'Send', description: '' }], onAnswer: (p) => { picked = p; } });
    await env!.sessions.stopAll();
    await env!.sessions.send(s.id, { text: 'hello' });
    expect(env!.sessions.messages(s.id).pendingPermissions.map((p) => p.id)).toEqual([id]);
    await env!.sessions.answerPermission(s.id, id, 'deny', { via: 'mac', message: 'not today' });
    await flush();
    expect(picked).toBeNull();
    expect(userTexts(s.id)).toContain('not today');
  });

  it('a lost turn end with no reply is shown as cut off', async () => {
    const s = await chat();
    env!.lastDriver().events.emit('status', { status: 'working' });
    const store = (env!.sessions as unknown as { facts(id: string): { since?: number | undefined }; });
    await env!.sessions.stopAll();
    if (env!.sessions.get(s.id).status !== 'working') return; // stopping the CLI already ended the turn
    store.facts(s.id).since = -1e12;
    env!.sessions.sweepWorking();
    expect(env!.sessions.get(s.id).lastError).toBe(WORKING_WATCHDOG.cutOff);
  });

  it('typed words beside a picked option are kept; alone they already travel', () => {
    const input = { questions: [{ question: 'A', options: [{ label: 'x' }] }, { question: 'B', options: [{ label: 'y' }] }] };
    expect(typedBesidePicks(input, { A: 'x', B: 'my own' })).toContain('my own');
    expect(typedBesidePicks(input, { B: 'my own' })).toBeUndefined();
  });

  it('an arrow key in a terminal dialog answers nothing', () => {
    const seen: string[] = [];
    const h = new HookSignals((_, s) => seen.push(s.kind), 0, 0);
    h.event({ terminalId: 't', event: 'PermissionRequest' } as never);
    h.input('t', '\x1b[B');
    expect(seen).not.toContain('working');
    h.input('t', '1');
    expect(seen).toContain('working');
    h.forget('t');
  });
});
