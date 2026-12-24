import { RUN_SHELL } from '#config';
import { describe, expect, it, vi } from 'vitest';
import { createIdxStore } from '../store/store';
import { pickTerminal, sendToTerminal, type SendDeps } from './sendToTerminal';

const C = RUN_SHELL.copy;

/** A project with the given right-panel tabs (ids; `{ id, launch }` for a Claude tab) and an optional open drawer. */
function setup(o: { tabs?: Array<string | { id: string; launch?: unknown; restored?: true; inChat?: true }>; drawer?: string; mounted?: string[]; front?: string | null; busy?: string[]; send?: 'sent' | 'no-shell' | 'no-bracketed'; ready?: boolean; path?: string } = {}) {
  const store = createIdxStore('w1', {
    activeProjectId: 'p1',
    projects: { p1: { id: 'p1', name: 'proj', path: o.path ?? '/Users/r/proj' } } as never,
    terminals: { p1: (o.tabs ?? []).map((t) => (typeof t === 'string' ? { id: t } : t)) as never },
    ...(o.drawer ? { drawer: { open: true, height: 240 }, drawerTerminals: { p1: o.drawer } } : {}),
  });
  const closeTerminal = vi.fn();
  const openTerminal = vi.fn(async () => {
    const id = 'new1';
    store.setState((s) => ({ terminals: { ...s.terminals, p1: [...(s.terminals.p1 ?? []), { id }] } }));
    return id;
  });
  const sendShell = vi.fn(() => o.send ?? 'sent');
  const whenReady = vi.fn(async () => o.ready ?? true);
  const deps: SendDeps = {
    store, actions: { openTerminal, closeTerminal } as never,
    registry: { has: (id: string) => (o.mounted ?? [...(o.tabs ?? []).map((t) => (typeof t === 'string' ? t : t.id)), ...(o.drawer ? [o.drawer] : [])]).includes(id), front: () => o.front ?? null, exited: () => false, whenReady, sendShell },
    client: { call: vi.fn(async (_m: string, p: { terminalId: string }) => ({ command: (o.busy ?? []).includes(p.terminalId) ? 'npm run dev' : null })) } as never,
  };
  return { deps, store, openTerminal, closeTerminal, sendShell, whenReady };
}

describe('IDX-541 which terminal gets the text', () => {
  it('the terminal in front, when it is one of the project\'s shells', async () => {
    const { deps } = setup({ tabs: ['a', 'b'], front: 'a' });
    expect(await pickTerminal(deps, 'p1')).toEqual({ id: 'a', drawer: false });
  });
  it('else the newest shell tab', async () => {
    const { deps } = setup({ tabs: ['a', 'b'] });
    expect(await pickTerminal(deps, 'p1')).toEqual({ id: 'b', drawer: false });
  });
  it('the open drawer counts, and is chosen when it is in front', async () => {
    const { deps } = setup({ tabs: ['a'], drawer: 'd', front: 'd' });
    expect(await pickTerminal(deps, 'p1')).toEqual({ id: 'd', drawer: true });
  });
  it('a Claude / login tab, a chat\'s own terminal and a tab restored from a relaunch are never used', async () => {
    const { deps } = setup({ tabs: [{ id: 'c', launch: { type: 'claude-handoff', sessionId: 's' } }, { id: 'x', inChat: true }, { id: 'r', restored: true }], front: 'c' });
    expect(await pickTerminal(deps, 'p1')).toBeNull();
  });
  it('a shell that is running a command is skipped (Run never types into a program)', async () => {
    const { deps } = setup({ tabs: ['a', 'b'], front: 'b', busy: ['b'] });
    expect(await pickTerminal(deps, 'p1')).toEqual({ id: 'a', drawer: false });
    const all = setup({ tabs: ['a'], busy: ['a'] });
    expect(await pickTerminal(all.deps, 'p1')).toBeNull();
  });
  it('a tab that is not on screen in this window (never mounted, or popped out) is skipped', async () => {
    const { deps } = setup({ tabs: ['a', 'b'], mounted: ['a'] });
    expect(await pickTerminal(deps, 'p1')).toEqual({ id: 'a', drawer: false });
  });
});

describe('IDX-541 sending', () => {
  it('uses the shell that is there and names it by its place among the panel tabs', async () => {
    const { deps, sendShell, openTerminal } = setup({ tabs: ['a', 'b'], front: 'b' });
    const r = await sendToTerminal(deps, 'echo ok', true);
    expect(r).toEqual({ ok: true, terminalId: 'b', name: 'Terminal 2', drawer: false, run: true });
    expect(sendShell).toHaveBeenCalledWith('b', 'echo ok', true);
    expect(openTerminal).not.toHaveBeenCalled();
  });
  it('the drawer has its own name', async () => {
    const { deps } = setup({ drawer: 'd', front: 'd' });
    expect(await sendToTerminal(deps, 'ls', false)).toMatchObject({ ok: true, name: C.drawerName, drawer: true, run: false });
  });
  it('with no usable shell it opens a new Terminal tab, waits for its prompt, then sends', async () => {
    const { deps, openTerminal, whenReady, sendShell } = setup({ tabs: [] });
    const r = await sendToTerminal(deps, 'echo ok', true);
    expect(openTerminal).toHaveBeenCalledTimes(1);
    expect(whenReady).toHaveBeenCalledWith('new1', RUN_SHELL.terminalReadyMs);
    expect(sendShell).toHaveBeenCalledWith('new1', 'echo ok', true);
    expect(r).toMatchObject({ ok: true, terminalId: 'new1', name: 'Terminal 1' });
  });
  it('a new terminal that never prints a prompt sends nothing and says so; a slow shell keeps its tab, a tab that never mounted is taken away', async () => {
    const slow = setup({ tabs: [], ready: false, mounted: ['new1'] });
    expect(await sendToTerminal(slow.deps, 'echo ok', true)).toEqual({ ok: false, message: C.noShell });
    expect(slow.sendShell).not.toHaveBeenCalled();
    expect(slow.closeTerminal).not.toHaveBeenCalled();
    const gone = setup({ tabs: [], ready: false, mounted: [] });
    expect(await sendToTerminal(gone.deps, 'echo ok', true)).toEqual({ ok: false, message: C.noShell });
    expect(gone.closeTerminal).toHaveBeenCalledWith('p1', 'new1');
  });
  it('several lines into a shell without bracketed paste say why nothing was sent', async () => {
    const { deps } = setup({ tabs: ['a'], front: 'a', send: 'no-bracketed' });
    expect(await sendToTerminal(deps, 'a\nb', true)).toEqual({ ok: false, message: C.noBracketed });
  });
  it('no project folder: nothing is opened', async () => {
    const { deps, openTerminal } = setup({ path: '' });
    expect(await sendToTerminal(deps, 'ls', true)).toEqual({ ok: false, message: C.noProject });
    expect(openTerminal).not.toHaveBeenCalled();
  });
});
