import { existsSync } from 'node:fs';
import { basename } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { FakeDriver } from '../src/sessions/fake-driver.js';
import { shortTitle } from '../src/projects/chat-title.js';
import { COPY_FAILURE, classifyStartFailure } from '@idx/protocol/config-start-failure';
import { SEND_LATENCY } from '@idx/protocol/config';
import { methods } from '@idx/protocol/schemas';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

/**
 * IDX-1520: the first-send test matrix, host layer (fake drivers only, no real CLI, no sign-in).
 * where x CLI x first message. A cell that is a known gap is `it.fails` and names its finding (FS-n) from the IDX-1520 audit.
 */

let env: SessionEnv | undefined;
afterEach(async () => { await env?.sessions.stopAll(); env?.cleanup(); env = undefined; });

const CLIS = ['claude', 'gemini', 'grok', 'cursor'] as const;
type Cli = typeof CLIS[number];

const mkEnv = (): { e: SessionEnv; drivers: FakeDriver[] } => {
  const drivers: FakeDriver[] = [];
  const e = makeSessionEnv({
    autoReply: true, gemini: true, grok: true,
    cursor: (id: string) => { const d = new FakeDriver(id, { kind: 'cursor' }); drivers.push(d); return d; },
  });
  return { e, drivers };
};
const sends = (d: FakeDriver): Array<{ text: string; context?: string; imagePaths?: string[] }> =>
  d.calls.filter((c) => c.method === 'send').map((c) => c.args[0] as { text: string; context?: string; imagePaths?: string[] });
const driverOf = (e: SessionEnv, extra: FakeDriver[], sessionId: string): FakeDriver => {
  const d = [...e.made, ...extra].find((x) => x.sessionId === sessionId);
  if (!d) throw new Error(`no driver for ${sessionId}`);
  return d;
};

const at = (n: number, tail: string): string => `${'a'.repeat(n - tail.length)}${tail}`;
const MESSAGES: Record<string, string> = {
  '1 char': 'x',
  '3,999 chars': at(3999, ' end'),
  '4,001 chars': at(4001, ' end'),
  '20,000 chars': `${'word '.repeat(3999)}last`,
  '200,000 chars': `${'line of text\n'.repeat(15_384)}done`,
  'emoji at the 4,000 cut': `${'a'.repeat(3999)}👨‍👩‍👧 tail`,
  'CJK at the 4,000 cut': `${'a'.repeat(3999)}漢字のテキスト`,
};

type Where = 'project' | 'no project' | 'sandbox project';
const start = async (e: SessionEnv, where: Where, kind: Cli, firstPrompt: string) => {
  if (where === 'no project') return (await e.sessions.quickStart({ kind, firstPrompt })).session;
  if (where === 'sandbox project') {
    const p = await e.projects.createSandbox({ asProject: true });
    return e.sessions.create({ projectId: p.id, kind });
  }
  return e.sessions.create({ projectId: e.projectId, kind });
};

describe('IDX-1520 first send, host: the whole message reaches the CLI, once', () => {
  for (const where of ['project', 'no project', 'sandbox project'] as const) {
    for (const kind of CLIS) {
      for (const [label, text] of Object.entries(MESSAGES)) {
        it(`${where} · ${kind} · ${label}`, async () => {
          const { e, drivers } = mkEnv();
          env = e;
          const s = await start(e, where, kind, text);
          expect(e.sessions.get(s.id).kind).toBe(kind);
          await e.sessions.send(s.id, { text });
          const got = sends(driverOf(e, drivers, s.id));
          expect(got).toHaveLength(1);
          expect(got[0]!.text).toBe(text);
          // A chat view never shows the hidden context: the stored user row is exactly what was typed.
          const user = e.sessions.messages(s.id).messages.filter((m) => m.role === 'user');
          expect(user.map((m) => m.parts.map((p) => (p.type === 'text' ? p.text : '')).join(''))).toEqual([text]);
          // The title is short and never empty.
          const title = e.sessions.get(s.id).title;
          expect(title.length).toBeGreaterThan(0);
          expect(title.length).toBeLessThanOrEqual(80);
          if (where === 'no project') {
            const folder = basename(e.projects.get(s.projectId).path);
            expect(existsSync(e.projects.get(s.projectId).path)).toBe(true);
            expect(folder.length).toBeLessThan(80);
            expect(folder).not.toMatch(/[\uD800-\uDFFF�]/); // never half an emoji or a replacement character
          }
        });
      }
    }
  }
});

describe('IDX-1520 first send, host: attachments and context', () => {
  it('text plus an image: the image path reaches the driver and the row', async () => {
    const { e, drivers } = mkEnv();
    env = e;
    const s = await e.sessions.create({ projectId: e.projectId, kind: 'claude' });
    await e.sessions.send(s.id, { text: 'look at this', images: ['/tmp/idx-1520-shot.png'] });
    expect(sends(driverOf(e, drivers, s.id))[0]!.imagePaths).toEqual(['/tmp/idx-1520-shot.png']);
  });

  // FS-9 was: the window refused a blank message, but the host and the tools did not. The shared schema now refuses it for every caller.
  it('FS-9: only whitespace is refused at the host door; an image with no text still goes', () => {
    const send = methods['session.send'].params;
    expect(send.safeParse({ id: 's1', input: { text: '   ' } }).success).toBe(false);
    expect(send.safeParse({ id: 's1', input: { text: '' } }).success).toBe(false);
    expect(send.safeParse({ id: 's1', input: { text: '', images: ['/tmp/a.png'] } }).success).toBe(true);
    expect(send.safeParse({ id: 's1', input: { text: ' hi ' } }).success).toBe(true);
    const r = send.safeParse({ id: 's1', input: { text: ' \n ' } });
    expect(r.success ? '' : r.error.issues[0]!.message).toBe(SEND_LATENCY.copy.blank);
  });
});

describe('IDX-1520 first send, host: the title comes from what was typed', () => {
  const paste = (text: string) => `hi\n\nPasted text:\n\`\`\`\n${text}\n\`\`\``;

  it('typed text plus a paste: the title is the typed words', async () => {
    const { e } = mkEnv();
    env = e;
    const s = await e.sessions.create({ projectId: e.projectId, kind: 'claude' });
    await e.sessions.send(s.id, { text: paste('some log line\n'.repeat(400)) });
    expect(e.sessions.get(s.id).title).toBe('Hi');
  });

  // FS-4 was: a ticket key inside a paste became the title prefix (fixed on dev: a ticket key is never read from message text).
  it('FS-4: a ticket key that is only inside the pasted text does not prefix the title', async () => {
    const { e } = mkEnv();
    env = e;
    const s = await e.sessions.create({ projectId: e.projectId, kind: 'claude' });
    await e.sessions.send(s.id, { text: paste(`notes from ABC-123 and more\n${'x\n'.repeat(400)}`) });
    await new Promise((r) => setTimeout(r, 20));
    await e.sessions.refreshLabels(s.id);
    expect(e.sessions.get(s.id).title).toBe('Hi');
  });

  // FS-5 was: a message that is only a paste was titled "Pasted text" (the label line the window adds).
  it('FS-5: only a paste: the title comes from the paste, not from its label', () => {
    expect(shortTitle(`Pasted text:\n\`\`\`\nPlan the release for Friday\n${'x\n'.repeat(400)}\`\`\``)).toBe('Plan the release for Friday');
    expect(shortTitle(`Pasted text 1:\n\`\`\`\`\nFix the login page\n\`\`\`\`\n\nPasted text 2:\n\`\`\`\nmore\n\`\`\``)).toBe('Fix the login page');
    // A paste longer than what is read still names the chat (its closing fence is past the cut).
    expect(shortTitle(`Pasted text:\n\`\`\`\nPlan the release\n${'x\n'.repeat(20_000)}\`\`\``)).toBe('Plan the release');
  });

  it('FS-5: a no-project chat whose first message is only a paste is named from the paste', async () => {
    const { e } = mkEnv();
    env = e;
    const text = `Pasted text:\n\`\`\`\nPlan the release for Friday\n${'x\n'.repeat(400)}\`\`\``;
    const { session } = await e.sessions.quickStart({ kind: 'claude', firstPrompt: text });
    await e.sessions.send(session.id, { text });
    expect(e.sessions.get(session.id).title).toBe('Plan the release for Friday');
    expect(basename(e.projects.get(session.projectId).path)).not.toMatch(/^pasted/i);
  });
});

describe('IDX-1520 second Enter during start, host', () => {
  // Gemini-kind fake: no mid-turn input (ACP: a second session/prompt aborts or waits on the running one), so the host must hold the second.
  const holdEnv = () => {
    const e = makeSessionEnv({ gemini: true, holdPrefix: '!hold' });
    env = e;
    return e;
  };
  it('gemini: a second send AFTER the first returned is held by the host (control)', async () => {
    const e = holdEnv();
    const s = await e.sessions.create({ projectId: e.projectId, kind: 'gemini' });
    await e.sessions.send(s.id, { text: '!hold first' });
    await e.sessions.send(s.id, { text: 'second' });
    expect(sends(driverOf(e, [], s.id)).map((x) => x.text)).toEqual(['!hold first']);
  });
  it('gemini: two sends at once (second Enter while the first is starting): the second is held, not pushed into the running turn', async () => {
    const e = holdEnv();
    const s = await e.sessions.create({ projectId: e.projectId, kind: 'gemini' });
    await Promise.all([e.sessions.send(s.id, { text: '!hold first' }), e.sessions.send(s.id, { text: 'second' })]);
    expect(sends(driverOf(e, [], s.id)).map((x) => x.text)).toEqual(['!hold first']);
  });
  it('gemini: two sends at once on a stopped chat (both wait for the resume)', async () => {
    const e = holdEnv();
    const s = await e.sessions.create({ projectId: e.projectId, kind: 'gemini' });
    await e.sessions.stopProject(e.projectId);
    await Promise.all([e.sessions.send(s.id, { text: '!hold first' }), e.sessions.send(s.id, { text: 'second' })]);
    const all = e.made.filter((x) => x.sessionId === s.id).flatMap((x) => sends(x).map((y) => y.text));
    expect(all).toEqual(['!hold first']);
  });
});

describe('IDX-1520 first send, host: a project with "a copy per chat" on', () => {
  type Deps = { prepareCopy?: (s: unknown, o: unknown) => Promise<void>; copyChoice?: (projectId: string) => boolean | undefined };
  const depsOf = (e: SessionEnv): Deps => (e.sessions as unknown as { deps: Deps }).deps;

  for (const kind of CLIS) {
    for (const [label, text] of Object.entries({ '1 char': 'x', '200,000 chars': 'line of text\n'.repeat(15_385) })) {
      it(`own copy · ${kind} · ${label}: the copy is asked for before the CLI starts and the message arrives whole`, async () => {
        const { e, drivers } = mkEnv();
        env = e;
        const asked: string[] = [];
        depsOf(e).prepareCopy = async (s) => { asked.push((s as { id: string }).id); };
        const s = await e.sessions.create({ projectId: e.projectId, kind, ownCopy: true });
        expect(asked).toEqual([s.id]);
        await e.sessions.send(s.id, { text });
        expect(sends(driverOf(e, drivers, s.id))[0]!.text).toBe(text);
      });
    }
  }

  // FS-12 was: when making the copy failed (git worktree add refused: disk full, locked index, a path too long), create only logged it
  // and started the CLI in the SHARED project folder, saying nothing. Now nothing starts: the start fails with the plain reason, Retry
  // tries the copy again, and only the person's "Start in the project folder instead" runs this one chat there.
  const failingCopy = (e: SessionEnv) => {
    let fail = true;
    depsOf(e).prepareCopy = async () => { if (fail) throw new Error("fatal: could not create work tree dir '/x/.idx/copies/abc': No space left on device"); };
    return { heal: () => { fail = false; } };
  };
  const started = (e: SessionEnv, id: string) => e.made.filter((d) => d.sessionId === id).flatMap((d) => d.calls.filter((c) => c.method === 'start' || c.method === 'resume'));

  it('FS-12: a copy that could not be made stops the start with the reason in words; nothing runs in the project folder', async () => {
    const { e } = mkEnv();
    env = e;
    failingCopy(e);
    const s = await e.sessions.create({ projectId: e.projectId, kind: 'claude', ownCopy: true });
    expect(s.status).toBe('error');
    expect(classifyStartFailure(s.lastError ?? '')).toBe('no-copy');
    expect(s.lastError).toContain('the disk is full');
    expect(s.lastError).not.toContain('fatal:');
    expect(started(e, s.id)).toEqual([]);
    // The first send (and its Retry) never starts the CLI in the shared folder: it fails with the same reason.
    await expect(e.sessions.send(s.id, { text: 'hi' })).rejects.toThrow(/own copy of the project could not be made/);
    await expect(e.sessions.send(s.id, { text: 'hi' })).rejects.toThrow(/own copy of the project could not be made/);
    expect(started(e, s.id)).toEqual([]);
    // Even with the mark for a copy still to be made gone, the stored failure blocks.
    (e.sessions as unknown as { copyPending: { delete(id: string): void } }).copyPending.delete(s.id);
    await expect(e.sessions.resume(s.id)).resolves.toMatchObject({ status: 'error' });
    expect(started(e, s.id)).toEqual([]);
  });

  it('FS-12: Retry tries the copy again and starts the chat once the copy is made', async () => {
    const { e } = mkEnv();
    env = e;
    const copy = failingCopy(e);
    const s = await e.sessions.create({ projectId: e.projectId, kind: 'claude', ownCopy: true });
    copy.heal();
    const after = await e.sessions.resume(s.id, { restart: true });
    expect(after.status).not.toBe('error');
    expect(started(e, s.id)).toHaveLength(1);
    await e.sessions.send(s.id, { text: 'hi' });
    expect(sends(driverOf(e, [], s.id)).map((x) => x.text)).toEqual(['hi']);
  });

  it('FS-12: "Start in the project folder instead" runs only this chat there, says so, and the message then goes', async () => {
    const { e } = mkEnv();
    env = e;
    failingCopy(e);
    const s = await e.sessions.create({ projectId: e.projectId, kind: 'claude', ownCopy: true });
    const after = await e.sessions.startInProjectFolder(s.id);
    expect(after.status).not.toBe('error');
    const starts = started(e, s.id);
    expect(starts).toHaveLength(1);
    expect((starts[0]!.args[0] as { cwd: string }).cwd).toBe(e.projects.get(e.projectId).path);
    const notes = e.sessions.messages(s.id).messages.flatMap((m) => m.parts.filter((p) => p.type === 'notice').map((p) => (p as { title: string }).title));
    expect(notes).toContain(COPY_FAILURE.inFolderNote);
    await e.sessions.send(s.id, { text: 'hi' });
    expect(sends(driverOf(e, [], s.id)).map((x) => x.text)).toEqual(['hi']);
    // The next chat in this project still asks for its own copy.
    const next = await e.sessions.create({ projectId: e.projectId, kind: 'claude', ownCopy: true });
    expect(next.status).toBe('error');
  });
});

describe('IDX-1520 first send, host: a long unbroken first message', () => {
  // FS-15 was: chat-title.ts PATH_RE was quadratic on one long run of word characters (base64, minified JSON, a hash list without
  // spaces): 40,000 characters took about 1 s per pass, and 200,000 froze the host for about 150 s. Now the title reads only the
  // start of the text (CHAT_TITLE.readMaxChars) and a path match starts only where a run starts.
  it('FS-15: titling a 40,000-character unbroken first message takes under 100 ms', () => {
    const t = Date.now();
    shortTitle('y'.repeat(40_000));
    expect(Date.now() - t).toBeLessThan(100);
  });

  for (const [label, text] of Object.entries({
    'one run of letters': 'y'.repeat(200_000),
    'base64-like': 'QUJD/+9='.repeat(25_000),
    'a path-like run': 'a/'.repeat(100_000),
    'open markers': '[Image'.repeat(33_000),
    'open bold': '**a '.repeat(50_000),
  })) {
    it(`FS-15: 200,000 characters (${label}) through the whole first send in a no-project chat stay under 3 s`, async () => {
      const { e } = mkEnv();
      env = e;
      const t = Date.now();
      const { session } = await e.sessions.quickStart({ kind: 'claude', firstPrompt: text });
      await e.sessions.send(session.id, { text });
      await e.sessions.refreshLabels(session.id);
      expect(Date.now() - t).toBeLessThan(3_000);
      expect(e.sessions.get(session.id).title.length).toBeGreaterThan(0);
    });
  }
});
