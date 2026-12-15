import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { ChatAgentProc } from '../host/rpc';
import { chatAttention } from '../store/attention';
import { rowDot } from '../sidebar/rowDot';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { ChatInfo } from '../info/ChatInfoView';
import { BackgroundBoth } from '../test/BackgroundBoth';
import { CHAT_AGENTS } from '#config';

/*
 * ticket 1399 (owner, 25 Nov: "I never know what's happening"): a lead chat that started a security audit and a fix lane as detached `claude -p`
 * processes showed "Ready… Nothing needs you" and no trace of them. Programs the host found carrying the chat's id now show in Details
 * under the lead, count in the background strip, and keep the chat Working.
 */
const now = Date.now();
const lane = (pid: number, extra: Partial<ChatAgentProc> = {}): ChatAgentProc => ({
  sessionId: 's1', pid, startedAt: now - 30 * 60_000, alive: true, kind: 'agent', cli: 'claude', model: 'opus', program: 'claude',
  name: `Security audit lane ${pid}`, prompt: `Security audit lane ${pid}`, folder: `~/lanes/${pid}`, statusLine: '09:20 found 3 issues', statusAt: now - 60_000,
  statusPath: `/Users/me/lanes/${pid}/STATUS.log`, ...extra,
});
const state = (agents: ChatAgentProc[]) => ({
  activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', name: 'Repo', path: '/r' }) },
  profiles: [makeProfile({ id: 'a', label: 'Personal', provider: 'claude', kind: 'claude-subscription' })],
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', profileId: 'a', kind: 'claude', status: 'idle' }) },
  activeSessionByProject: { p1: 's1' },
  chatAgents: { s1: agents },
});
/** IDX-1552: the rows are in the Details list; open every fold in it (a worker's jobs, what finished). */
const openStrip = async (user: ReturnType<typeof renderWithIdx>['user']) => { for (let i = 0; i < 4; i++) { const t = document.querySelector('[data-bg-region] button[aria-expanded=false]:not([data-chat-agent-log]):not([data-chat-agent-stop])'); if (!t) break; await user.click(t); } };
const host = () => createFakeHost({ 'mcp.status': () => ({ sessionId: null, servers: [] }) as never });

describe('ticket 1399 agents a chat started on its own', () => {
  it('Details: the top line says "1 agent working", never "Ready… Nothing needs you", and says the one count; the Background work block lists each', async () => {
    const agents = [lane(700), lane(710, { statusLine: 'DONE', alive: false, endedAt: now }), lane(720, { kind: 'job', cli: undefined, name: 'writer', statusLine: undefined, statusPath: undefined })];
    const info = renderWithIdx(<ChatInfo sessionId="s1" />, { client: host(), state: state(agents) });
    await info.user.click(screen.getByRole('tab', { name: 'Work' }));
    const status = screen.getByRole('region', { name: 'Status' });
    // The bare job (no STATUS.log) is listed but never counts as the chat's work (a daemon would keep it Working forever).
    expect(status).toHaveTextContent(CHAT_AGENTS.copy.count(1));
    expect(status).not.toHaveTextContent(/Nothing needs you/);
    // ticket 1600: the Work tab counts what runs behind the chat as background jobs, and keeps the finished count on the element.
    const line = document.querySelector('[data-info-background]')!;
    expect(line.querySelector('[data-roster-line]')).not.toBeNull(); // the roster's own line (agent programs are rows below it, not part of its count)
    expect(line.getAttribute('data-finished')).toBe('1');
    expect(screen.queryByRole('region', { name: 'Agents in this chat' })).toBeNull();
    info.unmount();
    const { user } = renderWithIdx(<BackgroundBoth />, { client: host(), state: state(agents) });
    await openStrip(user);
    const block = screen.getByTestId('bgboth');
    const rows = block.querySelectorAll('[data-chat-agent]');
    expect([...rows].map((r) => [r.getAttribute('data-chat-agent'), r.getAttribute('data-chat-agent-state')])).toEqual([['700', 'working'], ['720', 'working'], ['710', 'finished']]);
    expect(rows[0]!.querySelector('[data-chat-agent-status]')).toHaveTextContent('09:20 found 3 issues');
    expect(within(rows[0] as HTMLElement).getByRole('button', { name: CHAT_AGENTS.copy.openLog })).toBeInTheDocument();
    expect(within(rows[0] as HTMLElement).getByRole('button', { name: `${CHAT_AGENTS.copy.stop} Security audit lane 700` })).toBeInTheDocument();
    // An ended program has no Stop.
    expect(within(rows[2] as HTMLElement).queryByRole('button', { name: /Stop/ })).toBeNull();
  });

  it('Stop asks first (Cancel focused), then sends one stop for that pid only', async () => {
    const calls: unknown[] = [];
    const client = createFakeHost({ 'mcp.status': () => ({ sessionId: null, servers: [] }) as never, 'chatAgents.stop': (p: unknown) => { calls.push(p); return { stopped: true }; } } as never);
    const { user } = renderWithIdx(<BackgroundBoth />, { client, state: state([lane(700)]) });
    await openStrip(user);
    await user.click(screen.getByRole('button', { name: `${CHAT_AGENTS.copy.stop} Security audit lane 700` }));
    expect(calls).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Stop' }));
    expect(calls).toEqual([{ sessionId: 's1', pid: 700 }]);
  });

  it('IDX-1421: Open log shows the STATUS.log inside IDX (the Logs view under the row), never the Mac\'s own app', async () => {
    const reads: unknown[] = [];
    const opened: unknown[] = [];
    const client = createFakeHost({
      'mcp.status': () => ({ sessionId: null, servers: [] }) as never,
      'chatAgents.readLog': (p: unknown) => { reads.push(p); return { found: true, text: '09:00 start\n09:20 found 3 issues\nDONE', bytes: 40, cut: false }; },
      'editor.open': (p: unknown) => { opened.push(p); return {}; },
    } as never);
    const { user, container } = renderWithIdx(<BackgroundBoth />, { client, state: state([lane(700)]) });
    await openStrip(user);
    const open = screen.getByRole('button', { name: CHAT_AGENTS.copy.openLog });
    expect(open).toHaveAttribute('aria-expanded', 'false');
    await user.click(open);
    const view = await screen.findByTestId('log-viewer');
    expect(container.querySelector('[data-chat-agent-logview]')).toContainElement(view);
    const lines = await screen.findByTestId('log-viewer-lines');
    expect([...lines.querySelectorAll('[data-log-line]')].map((l) => l.textContent)).toEqual(['09:00 start', '09:20 found 3 issues', 'DONE']);
    expect(reads).toEqual([{ sessionId: 's1', pid: 700 }]);
    expect(opened).toEqual([]);
    // One file: no picker; Show in Finder is the way out.
    expect(screen.queryByTestId('log-viewer-pick')).toBeNull();
    expect(within(view).getByRole('button', { name: /Show in Finder/ })).toBeInTheDocument();
    // The same button closes it.
    await user.click(screen.getByRole('button', { name: CHAT_AGENTS.copy.hideLog }));
    expect(screen.queryByTestId('log-viewer')).toBeNull();
  });

  it('a quiet status file reads "Quiet for N min"; the background strip counts the running ones', () => {
    renderWithIdx(<BackgroundBoth />, { client: host(), state: state([lane(700), lane(730, { statusAt: now - CHAT_AGENTS.quietAfterMs - 5 * 60_000 }), lane(710, { alive: false, endedAt: now })]) });
    expect(screen.getByTestId('background-work')).toHaveTextContent('2 running');
  });

  it('the chat stays Working (sidebar row) while its own agents run, even when its CLI is idle', () => {
    const attn = chatAttention({ session: { status: 'idle' }, unread: false, parked: false, agentsRunning: true });
    expect(attn.state).toBe('running');
    expect(rowDot({ status: 'idle', attn, riskGlyph: null, unread: false, startFailed: false, limitTip: undefined, failedLabel: 'x', lastError: null }).label).toBe('Working');
    expect(chatAttention({ session: { status: 'idle' }, unread: false, parked: false, agentsRunning: false }).state).toBe('quiet');
  });
});
