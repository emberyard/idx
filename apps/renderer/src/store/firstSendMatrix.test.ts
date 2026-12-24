import { RpcErrorCode } from '@idx/protocol/rpc';
import { methods } from '@idx/protocol/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { composeMessage } from '../composer/paste';
import { createFakeHost, type FakeHost } from '../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { createActions } from './actions';
import { loadFailedOutgoing, saveFailedOutgoing, type Outgoing } from './outgoing';
import { createIdxStore } from './store';
import { useToasts } from '../ui/Toast';
import { SHELL_MODE } from '#config';
import { draftMemory } from './restoreMemory';
import { draftPartsOf } from '../composer/paste';

/**
 * IDX-1520: the first-send test matrix, window layer. The fake host runs the REAL protocol schema on what the window sends
 * (the same check the host's RPC server makes), so a limit the window can exceed fails here the way it fails for the person.
 * A known gap is `it.fails` and names its finding (FS-n) from the IDX-1520 audit.
 */

const P1 = '11111111-1111-4111-8111-111111111111';
const SANDBOX = '22222222-2222-4222-8222-222222222222';

/** Same translation as host/client.ts `session.send`, then the host's own schema. */
const toWireSend = (p: { sessionId: string; text: string; attachments: { path: string; kind: 'image' | 'file' }[]; delivery?: string }) => {
  const images = p.attachments.filter((a) => a.kind === 'image').map((a) => a.path);
  const files = p.attachments.filter((a) => a.kind === 'file').map((a) => `@${a.path}`);
  const text = files.length ? `${p.text}\n\n${files.join('\n')}` : p.text;
  return { id: p.sessionId, input: { text, ...(images.length ? { images } : {}), ...(p.delivery ? { delivery: p.delivery } : {}) } };
};
const checked = <T,>(method: keyof typeof methods, params: unknown, ok: () => T): T => {
  const r = (methods[method].params as { safeParse(x: unknown): { success: boolean; error?: { issues: { message: string; path: unknown[] }[] } } }).safeParse(params);
  if (!r.success) throw new Error(`${r.error!.issues[0]!.message} -> at ${r.error!.issues[0]!.path.join('.')}`);
  return ok();
};

const schemaHost = (): FakeHost => {
  const host = createFakeHost();
  host.handlers['session.quickStart'] = (p) => checked('session.quickStart', p, () => ({ project: makeProject({ id: SANDBOX, kind: 'sandbox' }), session: makeSession({ id: 'sq', projectId: SANDBOX }) }));
  host.handlers['session.create'] = (p) => checked('session.create', p, () => makeSession({ id: 's1', projectId: P1 }));
  host.handlers['session.send'] = (p) => checked('session.send', toWireSend(p as never), () => ({ messageId: 'm1' }) as never);
  return host;
};

type Where = 'project' | 'no project';
const setup = (where: Where, host: FakeHost = schemaHost()) => {
  const base = createIdxStore('w').getState();
  const store = createIdxStore('w1', {
    liveKnown: true, live: {},
    activeProjectId: where === 'project' ? P1 : null,
    projects: where === 'project' ? { [P1]: makeProject({ id: P1 }) } : {},
    profiles: [makeProfile({ id: 'pr' })],
    draft: { ...base.draft, profileId: 'pr' },
  } as never);
  return { store, host, actions: createActions(host, store) };
};
const sentText = (host: FakeHost): string | undefined => (host.calls.filter((c) => c.method === 'session.send').pop()?.params as { text?: string } | undefined)?.text;
const bubbles = (store: ReturnType<typeof createIdxStore>): Outgoing[] => Object.values(store.getState().outgoing).flat();

const at = (n: number, tail: string): string => `${'a'.repeat(n - tail.length)}${tail}`;
const MESSAGES: Record<string, { text: string; attachments?: { path: string; kind: 'image' | 'file' }[]; long: boolean }> = {
  '1 char': { text: 'x', long: false },
  '3,999 chars': { text: at(3999, ' end'), long: false },
  '4,001 chars': { text: at(4001, ' end'), long: true },
  '20,000 chars': { text: `${'word '.repeat(3999)}last`, long: true },
  '200,000 chars': { text: `${'line of text\n'.repeat(15_384)}done`, long: true },
  'emoji at the 4,000 cut': { text: `${'a'.repeat(3999)}👨‍👩‍👧`, long: true },
  'CJK at the 4,000 cut': { text: `${'a'.repeat(3999)}漢字`, long: true },
  'only a paste chip (6,000 chars)': { text: composeMessage('', [{ text: 'log line\n'.repeat(700) }]), long: true },
  'typed text plus a paste chip': { text: composeMessage('hi', [{ text: 'log line\n'.repeat(700) }]), long: true },
  'text plus an image': { text: 'look at this', attachments: [{ path: '/tmp/idx-1520.png', kind: 'image' }], long: false },
  'text plus a file chip': { text: 'read this', attachments: [{ path: '/tmp/idx-1520.txt', kind: 'file' }], long: false },
};

beforeEach(() => { vi.spyOn(console, 'warn').mockImplementation(() => undefined); });

describe('IDX-1520 first send, window: the first message starts the chat and arrives whole', () => {
  // FS-1 was: a no-project first message over 4,000 characters was refused by `firstPrompt`'s cap (fixed by #1494, IDX-1520).
  for (const where of ['project', 'no project'] as const) {
    for (const [label, m] of Object.entries(MESSAGES)) {
      it(`${where} · ${label}`, async () => {
        const { store, host, actions } = setup(where);
        const r = await actions.send({ text: m.text, attachments: m.attachments ?? [], mode: 'send' });
        expect(r.sent).toBe(true);
        expect(sentText(host)).toBe(m.text);
        expect(bubbles(store)).toEqual([]);
        if (where === 'no project') {
          const hint = (host.calls.find((c) => c.method === 'session.quickStart')!.params as { firstPrompt?: string }).firstPrompt ?? '';
          expect(hint.length).toBeLessThanOrEqual(200);
          expect(hint).not.toMatch(/Pasted text/);
        }
      });
    }
  }
});

describe('IDX-1520 after a failed first send', () => {
  const LONG = composeMessage('hi', [{ text: 'IDX-1519 log line\n'.repeat(700) }]);
  const SCHEMA = 'Too big: expected string to have <=4000 characters -> at firstPrompt';
  const refusingOnce = (where: Where) => {
    const host = schemaHost();
    const good = host.handlers['session.quickStart']!;
    host.handlers['session.quickStart'] = () => { host.handlers['session.quickStart'] = good; return Promise.reject(new Error(SCHEMA)); };
    return setup(where, host);
  };

  it('the bubble stays, Not sent, in plain words (FS-2 fixed by #1494)', async () => {
    const { store, actions } = refusingOnce('no project');
    const r = await actions.send({ text: LONG, attachments: [], mode: 'send' });
    expect(r.sent).toBe(false);
    expect(bubbles(store).map((b) => b.state)).toEqual(['failed']);
    expect(bubbles(store)[0]!.error ?? '').not.toMatch(/expected string|Too big|-> at /);
  });

  it('Retry sends it once the host takes it, whole', async () => {
    const { store, host, actions } = refusingOnce('no project');
    await actions.send({ text: LONG, attachments: [], mode: 'send' });
    const [key, [b]] = Object.entries(store.getState().outgoing)[0]!;
    expect((await actions.retryOutgoing(key, b!.id)).sent).toBe(true);
    expect(sentText(host)).toBe(LONG);
  });

  it('Edit puts the typed text back in the box and the paste back as a chip (FS-3 fixed by #1494)', async () => {
    const { store, actions } = refusingOnce('no project');
    await actions.send({ text: LONG, attachments: [], mode: 'send' });
    const [key, [b]] = Object.entries(store.getState().outgoing)[0]!;
    actions.editOutgoing(key, b!.id);
    const put = draftPartsOf(draftMemory.get(key)?.text ?? '');
    expect(put.text).toBe('hi');
    expect(put.pasted.length).toBe(1);
  });
  it('Edit after a failure gives the picture back to the box', async () => {
    const host = schemaHost();
    host.handlers['session.send'] = () => Promise.reject(new Error('The agent stopped.'));
    const { store, actions } = setup('project', host);
    await actions.send({ text: 'look', attachments: [{ path: '/tmp/idx-1520.png', kind: 'image' }], mode: 'send' });
    const [key, [b]] = Object.entries(store.getState().outgoing)[0]!;
    actions.editOutgoing(key, b!.id);
    expect(draftMemory.get(key)?.text).toBe('look');
    expect(draftMemory.get(key)?.attachments.map((a) => (a.kind === 'text' ? '' : a.path))).toEqual(['/tmp/idx-1520.png']);
  });

  // FS-6 was: Retry that met a missing / signed-out CLI took the bubble away and put only the TEXT back; the pictures and files were lost.
  it('FS-6: Retry that finds the CLI gone hands the picture back with the text', async () => {
    const host = schemaHost();
    host.handlers['session.send'] = () => Promise.reject(new Error('The agent stopped.'));
    const { store, actions } = setup('project', host);
    await actions.send({ text: 'look', attachments: [{ path: '/tmp/idx-1520.png', kind: 'image' }], mode: 'send' });
    const [key, [b]] = Object.entries(store.getState().outgoing)[0]!;
    const missing = Object.assign(new Error('Claude Code was not found'), { code: RpcErrorCode.ClaudeNotFound });
    host.handlers['session.send'] = () => Promise.reject(missing);
    const r = await actions.retryOutgoing(key, b!.id);
    expect(r.sent).toBe(false);
    expect((r as { kept?: boolean }).kept).not.toBe(true); // the bubble went away (precondition: this is the "CLI missing" branch)
    expect(draftMemory.get(key)?.attachments.map((a) => (a.kind === 'text' ? '' : a.path))).toEqual(['/tmp/idx-1520.png']);
  });
});

describe('IDX-1520 second Enter while the first send starts the chat', () => {
  it('project: the second message joins the chat the first one creates (one session.create)', async () => {
    const host = schemaHost();
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    host.handlers['session.create'] = async (p) => { await gate; return checked('session.create', p, () => makeSession({ id: 's1', projectId: P1 })); };
    const { actions } = setup('project', host);
    const a = actions.send({ text: 'first', attachments: [], mode: 'send' });
    const b = actions.send({ text: 'second', attachments: [], mode: 'send' });
    release();
    const [ra, rb] = await Promise.all([a, b]);
    expect([ra.sent, rb.sent]).toEqual([true, true]);
    expect(host.calls.filter((c) => c.method === 'session.create')).toHaveLength(1);
    expect(host.calls.filter((c) => c.method === 'session.send').map((c) => (c.params as { text: string }).text)).toEqual(['first', 'second']);
  });

  // FS-7 was: with No project the second Enter was refused while the chat was starting, so the text stayed in the box. Now it joins the
  // start that is running, like a project draft (IDX-663).
  it('FS-7: no project: the second message joins the chat the first one creates', async () => {
    const host = schemaHost();
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    host.handlers['session.quickStart'] = async (p) => { await gate; return checked('session.quickStart', p, () => ({ project: makeProject({ id: SANDBOX, kind: 'sandbox' }), session: makeSession({ id: 'sq', projectId: SANDBOX }) })); };
    const { actions } = setup('no project', host);
    const a = actions.send({ text: 'first', attachments: [], mode: 'send' });
    const b = actions.send({ text: 'second', attachments: [], mode: 'send' });
    release();
    const [ra, rb] = await Promise.all([a, b]);
    expect([ra.sent, rb.sent]).toEqual([true, true]);
    expect(host.calls.filter((c) => c.method === 'session.quickStart')).toHaveLength(1);
    expect(host.calls.filter((c) => c.method === 'session.send').map((c) => (c.params as { text: string }).text)).toEqual(['first', 'second']);
  });
});

describe('IDX-1520 a Not sent bubble across a reload', () => {
  const bubble = (id: string, text: string): Outgoing => ({ id, text, attachments: [], mode: 'send', at: 1, state: 'failed', cli: 'Claude', starting: true });
  beforeEach(() => { localStorage.clear(); });

  it('a 200,000-character bubble comes back after a reload', () => {
    const text = 'x'.repeat(200_000);
    saveFailedOutgoing('w-reload', { k: [bubble('a', text)] });
    expect(loadFailedOutgoing('w-reload').k?.[0]?.text).toBe(text);
  });

  // FS-8 was: when the new list did not fit in local storage, the OLD list stayed stored, so a bubble sent since came back after a reload
  // as Not sent (Retry would send it twice). Now the old list is removed and what fits is kept.
  it('FS-8: storage full: a reload never brings back a bubble that was already sent', () => {
    saveFailedOutgoing('w-full', { k: [bubble('old', 'sent since')] });
    const real = Storage.prototype.setItem;
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
      if (value.length > 1_000_000) throw new DOMException('quota', 'QuotaExceededError');
      return real.call(this, key, value);
    });
    try {
      saveFailedOutgoing('w-full', { k: [bubble('new', 'y'.repeat(2_000_000))] }); // 'old' was sent; only the huge new one failed
    } finally { spy.mockRestore(); }
    expect(loadFailedOutgoing('w-full').k?.map((b) => b.id) ?? []).not.toContain('old');
  });

  it('FS-8: storage full with several bubbles: the largest is left out, the rest still come back', () => {
    const real = Storage.prototype.setItem;
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
      if (value.length > 1_000_000) throw new DOMException('quota', 'QuotaExceededError');
      return real.call(this, key, value);
    });
    try {
      saveFailedOutgoing('w-full2', { k: [bubble('small', 'hi'), bubble('huge', 'y'.repeat(2_000_000))], j: [bubble('other', 'there')] });
    } finally { spy.mockRestore(); }
    const back = loadFailedOutgoing('w-full2');
    expect([...(back.k ?? []), ...(back.j ?? [])].map((b) => b.id).sort()).toEqual(['other', 'small']);
  });
});

describe('IDX-1520 other composer sends: what the person reads when a limit is hit', () => {
  // FS-14 was: a `!` command over SHELL_MODE.commandMaxChars said only the generic "Try again ...". Now it is refused before sending,
  // with the limit in words.
  it('FS-14: a `!` command over the limit says it is too long', async () => {
    const host = schemaHost();
    host.handlers['session.runShell'] = (p) => checked('session.runShell', { id: (p as { sessionId: string }).sessionId, command: (p as { command: string }).command }, () => ({ messageId: 'm' }) as never);
    const { actions } = setup('project', host);
    useToasts.setState({ items: [] } as never);
    expect(await actions.runShell('s1', 'echo '.repeat(Math.ceil(SHELL_MODE.commandMaxChars / 5) + 1))).toBe(false);
    const said = (useToasts.getState() as unknown as { items: { title: string; description?: string }[] }).items.map((t) => `${t.title} ${t.description ?? ''}`).join(' | ');
    expect(said).not.toMatch(/Too big|expected string|-> at /);
    expect(said).toMatch(/too long|shorter|characters/i);
    expect(host.calls.some((c) => c.method === 'session.runShell')).toBe(false);
  });
});
