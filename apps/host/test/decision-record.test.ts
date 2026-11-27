import { PERMISSION_ANSWER } from '@idx/protocol/config';
import type { NoticePart } from '@idx/protocol/schemas';
import { afterEach, describe, expect, it } from 'vitest';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

let env: SessionEnv;
afterEach(async () => { await env.sessions.stopAll(); env.cleanup(); });

const records = (sessionId: string): NoticePart[] => env.sessions.messages(sessionId).messages
  .flatMap((m) => m.parts.filter((p): p is NoticePart => p.type === 'notice' && p.decision !== undefined));

const ASK = { questions: [{ header: 'Relief', question: 'Which relief steps may I take?', multiSelect: true, options: [{ label: 'Quit Chrome', description: 'closes tabs' }, { label: 'Stop the build' }, { label: 'Clear caches' }] }] };

async function chat(): Promise<{ id: string; ask: (id: string) => void }> {
  env = makeSessionEnv();
  const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
  const d = env.lastDriver();
  return { id: s.id, ask: (id) => { d.requestPermission({ id, tool: 'AskUserQuestion', isQuestion: true, input: ASK }); } };
}

describe('IDX-1546: every question leaves one record, whatever happened to it', () => {
  it('answered: the title names the choice; the record keeps the question, every option with the chosen ones marked', async () => {
    const c = await chat();
    c.ask('q1');
    await env.sessions.answerPermission(c.id, 'q1', 'allow', { answers: { 'Which relief steps may I take?': ['Quit Chrome', 'Clear caches'] }, via: 'mac' });
    const [r] = records(c.id);
    expect(r!.title).toBe('You answered: Quit Chrome, Clear caches');
    expect(r!.title).not.toMatch(/AskUserQuestion/);
    expect(r!.decision).toMatchObject({ kind: 'question', outcome: 'answered', who: 'mac', asked: 'Which relief steps may I take?' });
    expect(r!.decision!.questions![0]!.options.map((o) => [o.label, o.chosen])).toEqual([['Quit Chrome', true], ['Stop the build', false], ['Clear caches', true]]);
    expect(r!.detail).toBeUndefined(); // no raw time string
  });

  it('Other with text: the typed words are the answer', async () => {
    const c = await chat();
    c.ask('q1');
    await env.sessions.answerPermission(c.id, 'q1', 'allow', { answers: { 'Which relief steps may I take?': ['Stop the build', 'only the slow one'] }, via: 'mac' });
    const [r] = records(c.id);
    expect(r!.title).toBe('You answered: Stop the build, only the slow one');
    expect(r!.decision!.questions![0]).toMatchObject({ other: 'only the slow one' });
  });

  it('skipped with a note: the title says skipped, the record keeps what was offered and his words (not the wrapper sentence)', async () => {
    const c = await chat();
    c.ask('q1');
    await env.sessions.answerPermission(c.id, 'q1', 'deny', { message: `${PERMISSION_ANSWER.denyReasonPrefix}\nJust pick the simplest one`, via: 'mac' });
    const [r] = records(c.id);
    expect(r!.title).toBe('You skipped this question');
    expect(r!.decision).toMatchObject({ outcome: 'skipped', note: 'Just pick the simplest one' });
    expect(r!.decision!.questions![0]!.options).toHaveLength(3);
    expect(r!.decision!.questions![0]!.options.every((o) => !o.chosen)).toBe(true);
  });

  it('dismissed (denied with no note): skipped, no note', async () => {
    const c = await chat();
    c.ask('q1');
    await env.sessions.answerPermission(c.id, 'q1', 'deny', { via: 'mac' });
    expect(records(c.id)[0]!.decision).toMatchObject({ outcome: 'skipped', who: 'mac' });
    expect(records(c.id)[0]!.decision!.note).toBeUndefined();
  });

  it('closed by the CLI with nobody pressing (a message sent instead, a stop): skipped, who = none', async () => {
    const c = await chat();
    c.ask('q1');
    env.lastDriver().events.emit('permissionResolved', { id: 'q1', resolvedAs: 'cancelled' });
    expect(records(c.id)[0]!.decision).toMatchObject({ outcome: 'skipped', who: 'none', kind: 'question' });
    expect(records(c.id)[0]!.title).toBe('You skipped this question');
  });

  it('from the phone: same shape, the device is named', async () => {
    const c = await chat();
    c.ask('q1');
    await env.sessions.answerPermission(c.id, 'q1', 'allow', { answers: { 'Which relief steps may I take?': ['Clear caches'] }, via: 'phone', phoneName: "Rahul's iPhone", phonePath: 'tailscale' });
    expect(records(c.id)[0]!.decision).toMatchObject({ outcome: 'answered', who: 'phone' });
    expect(records(c.id)[0]!.decision!.by).toContain("Rahul's iPhone");
  });

  it('answered for him while away: one row with the choice marked, never two rows', async () => {
    const c = await chat();
    c.ask('q1');
    await env.sessions.answerPermission(c.id, 'q1', 'allow', { answers: { 'Which relief steps may I take?': 'Quit Chrome' }, via: 'away' });
    env.sessions.noteAway(c.id, 'q1', 'Quit Chrome');
    const rows = records(c.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.awayChoice).toEqual({ chose: 'Quit Chrome' });
    expect(rows[0]!.decision).toMatchObject({ outcome: 'away', who: 'away' });
    expect(rows[0]!.decision!.questions![0]!.options.find((o) => o.label === 'Quit Chrome')!.chosen).toBe(true);
  });

  it('a plan: approved, or kept planning with his note', async () => {
    env = makeSessionEnv();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    const d = env.lastDriver();
    d.requestPermission({ id: 'p1', tool: 'ExitPlanMode', input: { plan: '1. Add the test\n2. Fix the bug' } });
    d.requestPermission({ id: 'p2', tool: 'ExitPlanMode', input: { plan: '1. Rewrite everything' } });
    await env.sessions.answerPermission(s.id, 'p1', 'allow', { mode: 'accept-edits', via: 'mac' });
    await env.sessions.answerPermission(s.id, 'p2', 'deny', { message: `${PERMISSION_ANSWER.keepPlanning}\n${PERMISSION_ANSWER.keepPlanningFeedbackPrefix}\nsmaller steps`, via: 'mac' });
    const [a, b] = records(s.id);
    expect(a!.title).toBe('You approved the plan');
    expect(a!.decision).toMatchObject({ kind: 'plan', outcome: 'approved', asked: '1. Add the test\n2. Fix the bug' });
    expect(b!.title).toBe('You kept planning');
    expect(b!.decision).toMatchObject({ outcome: 'kept_planning', note: 'smaller steps' });
  });

  it('an approval: what was asked to run and Allowed / Denied; a tool with no command never shows its internal name alone', async () => {
    env = makeSessionEnv();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    const d = env.lastDriver();
    d.requestPermission({ id: 'a1', tool: 'Bash', input: { command: 'rm -rf build' } });
    d.requestPermission({ id: 'a2', tool: 'Edit', input: { file_path: '/p/src/a.ts' } });
    await env.sessions.answerPermission(s.id, 'a1', 'deny', { via: 'mac' });
    await env.sessions.answerPermission(s.id, 'a2', 'allow', { via: 'mac' });
    const [a, b] = records(s.id);
    expect(a!.decision).toMatchObject({ kind: 'approval', outcome: 'denied', asked: 'rm -rf build' });
    expect(b!.decision).toMatchObject({ outcome: 'allowed' });
    expect(b!.title).toContain('/p/src/a.ts');
  });

  it('the record is stored: a reload (reading the stored messages again) has it, and its id is stable', async () => {
    const c = await chat();
    c.ask('q1');
    await env.sessions.answerPermission(c.id, 'q1', 'allow', { answers: { 'Which relief steps may I take?': ['Clear caches'] }, via: 'mac' });
    const raw = JSON.parse(JSON.stringify(env.sessions.messages(c.id).messages));
    const row = raw.find((m: { id: string }) => m.id === 'decision:q1');
    expect(row.parts[0].decision.questions[0].options).toHaveLength(3);
  });
});
