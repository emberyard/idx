import { MASTER_ASKS as A, MASTER_DECISIONS as D, MASTER_FRESH as F } from '@idx/protocol/config-master-memory';
import { MASTER_CHAT } from '@idx/protocol/config-master';
import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FreshStartRow } from '../chat/FreshStartRow';
import type { AskRow, WorkRow } from '../host/rpc';
import { createFakeHost } from '../test/fakeHost';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { useLabsStore } from '../store/labs';
import { useToasts } from '../ui/Toast';
import { AsksGroup, askLine } from './AsksGroup';
import { MasterWorkPanel } from './MasterWorkPanel';
import { WorkMenu } from './WorkMenu';

/** ticket 1591 / ticket 1608: the asks group and the Work menu in the coordinator's Work column, and the fresh-start divider. */

const P = 'p1';
const lab = (on: boolean) => ({ features: [{ id: MASTER_CHAT.labId, name: 'Work list', what: 'w', writes: 'w', since: '0.1.90', ships: 'on' as const, limited: { kind: 'projects' as const }, state: on ? ('on' as const) : ('off' as const), projects: [], cap: null }] }) as never;
const project = makeProject({ id: P, name: 'site', kind: 'repo', path: '/code/site' });
const master = makeSession({ id: 'm1', projectId: P, title: 'Team Lead', role: 'master', providerSessionId: 'prov-m1' });
const worker = makeSession({ id: 'w1', projectId: P, title: 'Pricing page chat', providerSessionId: 'prov-w1' });
const state = () => ({ activeProjectId: P, windowProjectIds: [P], projects: { [P]: project }, sessions: { m1: master, w1: worker }, sessionsLoad: { [P]: { status: 'ready' as const, error: null } } }) as never;

const NOW = Date.now();
const ask = (o: Partial<AskRow> & Pick<AskRow, 'id' | 'text'>): AskRow => ({
  sessionId: 'm1', projectId: P, messageId: `um-${o.id}`, state: 'open', createdAt: NOW - 3 * 3_600_000, updatedAt: NOW - 3 * 3_600_000, lastAskedAt: NOW - 3 * 3_600_000, repeatCount: 1,
  handed: null, linked: null, answered: null, jump: { kind: 'asked', chatId: 'm1', messageId: `um-${o.id}` }, ...o,
});
const list = (rows: AskRow[], answeredCount = rows.filter((r) => r.state === 'answered').length) => ({ rows, answeredCount, droppedCount: 0 });

beforeEach(() => { useLabsStore.setState({ snapshot: lab(true), load: 'ready' }); useToasts.setState({ items: [] }); });
afterEach(() => { useLabsStore.setState({ snapshot: null, load: 'loading' }); });

describe('askLine', () => {
  it('says the state, how long ago, a repeat count only over 1, and where the item stands now', () => {
    expect(askLine(ask({ id: 'a', text: 't' }), NOW)).toBe('Open · 3 h ago');
    expect(askLine(ask({ id: 'a', text: 't', repeatCount: 3, state: 'handed', linked: 'review' }), NOW)).toBe('Handed over · 3 h ago · asked 3 times · Ready for review');
    expect(askLine(ask({ id: 'a', text: 't', state: 'handed', linked: 'done' }), NOW)).toContain('Done');
    expect(askLine(ask({ id: 'a', text: 't', state: 'handed', linked: 'working' }), NOW)).not.toMatch(/Working/);
  });
});

describe('Your asks', () => {
  const rows = [
    ask({ id: 'a1', text: 'Ship the pricing page', state: 'handed', repeatCount: 2, linked: 'review', handed: { itemId: 'i1', itemTitle: 'Pricing page', chatId: 'w1' }, jump: { kind: 'handed', chatId: 'w1', messageId: null } }),
    ask({ id: 'a2', text: 'Rename the repo' }),
    ask({ id: 'a3', text: 'Fix the login bug', state: 'answered', answered: { chatId: 'm1', messageId: 'am3' }, jump: { kind: 'answered', chatId: 'm1', messageId: 'am3' } }),
  ];

  it('lists open and handed asks above everything, one line each; answered ones wait behind "Show answered (N)"', async () => {
    const client = createFakeHost({ 'asks.list': () => list(rows) });
    const { user } = renderWithIdx(<AsksGroup sessionId="m1" projectId={P} enabled />, { client, state: state() });
    await screen.findByText('Ship the pricing page');
    expect(screen.getByText('Rename the repo')).toBeTruthy();
    expect(screen.getByText('Handed over · 3 h ago · asked 2 times · Ready for review')).toBeTruthy();
    expect(document.querySelector('[data-ask="a1"]')?.getAttribute('data-ask-linked')).toBe('review');
    expect(screen.queryByText('Fix the login bug')).toBeNull();
    await user.click(screen.getByRole('button', { name: A.copy.showAnswered(1) }));
    expect(screen.getByText('Fix the login bug')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: A.copy.hideAnswered }));
    expect(screen.queryByText('Fix the login bug')).toBeNull();
  });

  it('a click jumps: to the Worker chat it was handed to, to the message that answered it', async () => {
    const client = createFakeHost({ 'asks.list': () => list(rows), 'session.messages': () => ({ messages: [], pendingPermissions: [] }) });
    const { user, store } = renderWithIdx(<AsksGroup sessionId="m1" projectId={P} enabled />, { client, state: state() });
    await user.click(await screen.findByRole('button', { name: /Ship the pricing page/ }));
    await waitFor(() => expect(store.getState().activeSessionByProject[P]).toBe('w1'));
    await user.click(screen.getByRole('button', { name: A.copy.showAnswered(1) }));
    await user.click(screen.getByRole('button', { name: /Fix the login bug/ }));
    await waitFor(() => expect(store.getState().activeSessionByProject[P]).toBe('m1'));
  });

  it('draws nothing when there is nothing to show, while the switch is Off, and makes no call then', async () => {
    const empty = createFakeHost({ 'asks.list': () => list([]) });
    const a = renderWithIdx(<AsksGroup sessionId="m1" projectId={P} enabled />, { client: empty, state: state() });
    await waitFor(() => expect(empty.calls.some((c) => c.method === 'asks.list')).toBe(true));
    expect(document.querySelector('[data-asks-group]')).toBeNull();
    a.unmount();
    const off = createFakeHost({ 'asks.list': () => list(rows) });
    renderWithIdx(<AsksGroup sessionId="m1" projectId={P} enabled={false} />, { client: off, state: state() });
    await act(async () => { await Promise.resolve(); });
    expect(off.calls.some((c) => c.method === 'asks.list')).toBe(false);
  });

  it('reads again when the host says work changed', async () => {
    let now = [rows[1]!];
    const client = createFakeHost({ 'asks.list': () => list(now) });
    renderWithIdx(<AsksGroup sessionId="m1" projectId={P} enabled />, { client, state: state() });
    await screen.findByText('Rename the repo');
    now = [rows[1]!, rows[0]!];
    act(() => { client.emit('work.changed', { itemIds: [], at: 2 }); });
    await screen.findByText('Ship the pricing page');
  });

  it('sits above the work rows in the Team Lead\'s Work column', async () => {
    const work = { id: 'i1', title: 'Pricing page', projectId: P, state: 'working', closed: false, priority: 'normal', priorityBy: 'person', ticket: null, group: null, onList: true, running: { helpers: 0, jobs: 0 }, newReply: false, createdAt: 1, updatedAt: 1, closedAt: null, createdBy: 'master', owner: null, chats: [], lastActivityAt: 1, did: null, needs: null } as unknown as WorkRow;
    const client = createFakeHost({ 'asks.list': () => list(rows), 'work.list': () => [work], 'work.counts': () => ({ open: 1, needsYou: 0, done: 0 }), 'decisions.list': () => ({ project: [], all: [], projectName: null }) });
    renderWithIdx(<MasterWorkPanel projectId={P} />, { client, state: state() });
    await screen.findByText('Ship the pricing page');
    await screen.findByText('Pricing page');
    const group = document.querySelector('[data-asks-group]')!;
    const first = document.querySelector('[data-work-group]')!;
    expect(group.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('the Work menu', () => {
  it('Start fresh now asks the host; the host\'s reason is shown when it refuses', async () => {
    let answer: { started: boolean; why?: 'turn' } = { started: false, why: 'turn' };
    const client = createFakeHost({ 'master.fresh': () => answer, 'decisions.list': () => ({ project: [], all: [], projectName: null }) });
    const { user } = renderWithIdx(<WorkMenu sessionId="m1" />, { client, state: state() });
    await user.click(await screen.findByRole('button', { name: F.copy.menu }));
    await user.click(await screen.findByRole('menuitem', { name: new RegExp(F.copy.menu) }));
    await waitFor(() => expect(useToasts.getState().items.map((t) => t.title)).toContain(F.copy.blocked.turn));
    expect(client.calls.filter((c) => c.method === 'master.fresh')).toHaveLength(1);
    answer = { started: true };
    await user.click(screen.getByRole('button', { name: F.copy.menu }));
    await user.click(await screen.findByRole('menuitem', { name: new RegExp(F.copy.menu) }));
    await waitFor(() => expect(useToasts.getState().items.map((t) => t.title)).toContain(F.copy.done));
  });

  it('lists the decisions for this project and for all projects, says who said them, and choosing one removes it', async () => {
    const dec = (id: string, text: string, who: 'person_said' | 'inferred', scope: string) => ({ id, text, who, scope, messageId: null, sessionId: 'm1', createdAt: 1 });
    const client = createFakeHost({
      'decisions.list': () => ({ project: [dec('d1', 'Never deploy on Fridays', 'person_said', P), dec('d2', 'Likes tables', 'inferred', P)], all: [dec('d3', 'Reply in English', 'person_said', '*')], projectName: 'site' }),
      'decisions.remove': () => ({ removed: null }),
    });
    const { user } = renderWithIdx(<WorkMenu sessionId="m1" />, { client, state: state() });
    await user.click(await screen.findByRole('button', { name: F.copy.menu }));
    const menu = await screen.findByRole('menu');
    expect(within(menu).getByText('Never deploy on Fridays')).toBeTruthy();
    expect(within(menu).getByText(D.copy.scopeAll)).toBeTruthy();
    expect(within(menu).getByText(`${D.copy.inferred} · ${D.copy.removeHint}`)).toBeTruthy();
    await user.click(within(menu).getByText('Reply in English'));
    await waitFor(() => expect(client.calls.find((c) => c.method === 'decisions.remove')?.params).toEqual({ id: 'd3' }));
  });

  it('is dimmed with the reason for an agent that cannot start fresh inside a chat', async () => {
    const gem = makeSession({ id: 'g1', projectId: P, title: 'Team Lead', role: 'master', kind: 'gemini' });
    const client = createFakeHost({ 'decisions.list': () => ({ project: [], all: [], projectName: null }) });
    const { user } = renderWithIdx(<WorkMenu sessionId="g1" />, { client, state: { ...(state() as object), sessions: { g1: gem } } as never });
    await user.click(await screen.findByRole('button', { name: F.copy.menu }));
    const item = await screen.findByRole('menuitem', { name: new RegExp(F.copy.menu) });
    expect(item.getAttribute('aria-disabled') === 'true' || (item as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(F.copy.blocked.agent)).toBeTruthy();
  });
});

describe('the fresh-start divider', () => {
  const part = { type: 'notice' as const, kind: 'info' as const, title: F.copy.dividerTitle, detail: 'Fresh start. Today: 2026-12-03.\n\nOwner: Ship the pricing page', tone: 'info' as const, fresh: { reason: 'share' as const, at: 1, delivered: true } };

  it('is one quiet line; it opens to exactly the brief that was handed over', async () => {
    const { user } = renderWithIdx(<FreshStartRow part={part} id="fresh:1-notice" />, { client: createFakeHost({}), state: state() });
    expect(screen.getByText(F.copy.dividerTitle)).toBeTruthy();
    expect(document.querySelector('[data-fresh-brief]')).toBeNull();
    await user.click(screen.getByRole('button', { name: new RegExp(F.copy.show) }));
    const pre = document.querySelector('[data-fresh-brief] pre')!;
    expect(pre.textContent).toBe(part.detail);
    expect(document.querySelector('[data-fresh-why]')?.textContent).toBe(F.copy.dividerReason.share);
    await user.click(screen.getByRole('button', { name: new RegExp(F.copy.hide) }));
    expect(document.querySelector('[data-fresh-brief]')).toBeNull();
  });
});
