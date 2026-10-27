import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { ContextMap } from '../host/rpc';
import { createFakeHost } from '../test/fakeHost';
import { makeMessage, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { ContextMeter } from './ChatStatus';

const breakdown: ContextMap = {
  sessionId: 's1', cli: 'claude', level: 'breakdown', model: 'claude-x', usedTokens: 40_000, maxTokens: 200_000, takenAt: 1, deferredTokens: 9000,
  slices: [
    { key: 'system', tokens: 3000 }, { key: 'tools', tokens: 12_000 },
    { key: 'mcp', tokens: 5000, items: [{ name: 'github', tokens: 4000 }, { name: 'figma', tokens: 1000 }], more: 2 },
    { key: 'other', label: 'Plugin docs', tokens: 500 },
    { key: 'rules', tokens: 2500, items: [{ name: '/p/CLAUDE.md', tokens: 2500 }] }, { key: 'messages', tokens: 17_000 },
    { key: 'buffer', tokens: 33_000 }, { key: 'free', tokens: 127_000 },
  ],
};
// ticket 632: the header chip shows from the warn level (70%) up, so these chats are past it.
const state = (kind: string) => ({
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' },
  projects: { p1: makeProject({ id: 'p1', name: 'site', kind: 'repo', path: '/Users/r/site' }) },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'done', kind: kind as never, providerSessionId: 'prov' }) },
  messages: { s1: [makeMessage({ id: 'context:r', sessionId: 's1', role: 'system', parts: [{ type: 'context', usedTokens: 150_000, maxTokens: 200_000, percentage: 75 }], ts: 1 })] },
  messagesLoad: { s1: { status: 'ready' as const, error: null } },
});
const open = async (kind: string, map: ContextMap | (() => never)) => {
  const client = createFakeHost({ 'session.contextMap': typeof map === 'function' ? map : () => map } as never);
  const r = renderWithIdx(<ContextMeter sessionId="s1" />, { state: state(kind), client });
  await r.user.click(screen.getByTestId('context-meter'));
  await r.user.click(screen.getByTestId('context-map-toggle'));
  return { ...r, client };
};

describe('IDX-537: context map in the context meter', () => {
  it('Claude: one row per kind with tokens and share, items under their row, deferred note, nothing asked until opened', async () => {
    const client = createFakeHost({ 'session.contextMap': () => breakdown } as never);
    const { user } = renderWithIdx(<ContextMeter sessionId="s1" />, { state: state('claude'), client });
    await user.click(screen.getByTestId('context-meter'));
    expect(client.calls.some((c) => c.method === 'session.contextMap')).toBe(false);
    await user.click(screen.getByTestId('context-map-toggle'));
    const map = await screen.findByTestId('context-map');
    expect(client.calls.filter((c) => c.method === 'session.contextMap').map((c) => c.params)).toEqual([{ sessionId: 's1' }]);
    expect(map).toHaveTextContent('40k of 200k tokens in context (20%)');
    const rows = [...map.querySelectorAll('[data-slice]')].map((r) => r.getAttribute('data-slice'));
    expect(rows).toEqual(['system', 'tools', 'mcp', 'other', 'rules', 'messages', 'buffer', 'free']);
    const mcp = map.querySelector('[data-slice=mcp]') as HTMLElement;
    expect(mcp).toHaveTextContent('MCP tools');
    expect(within(mcp).getByText('github')).toBeInTheDocument();
    expect(mcp).toHaveTextContent('and 2 more');
    expect(map.querySelector('[data-slice=other]')).toHaveTextContent('Plugin docs');
    expect(map.querySelector('[data-slice=rules]')).toHaveTextContent('Rule and memory files');
    expect(map.querySelector('[data-slice=free]')).toHaveTextContent('Free space');
    expect(map).toHaveTextContent('tool descriptions Claude loads only when needed');
  });
  it('Grok: says what it reports (the total) and that it gives no breakdown, and draws no rows', async () => {
    await open('grok', { sessionId: 's1', cli: 'grok', level: 'total', slices: [], takenAt: 1 });
    const map = await screen.findByTestId('context-map');
    expect(map).toHaveAttribute('data-level', 'total');
    expect(map).toHaveTextContent('Grok has a /context command, but IDX has not captured what it prints');
    expect(map).toHaveTextContent('Grok does not report a breakdown.');
    expect(map.querySelectorAll('[data-slice]')).toHaveLength(0);
  });
  it('a Claude chat that is not running says to send a message, not an empty chart', async () => {
    await open('claude', { sessionId: 's1', cli: 'claude', level: 'breakdown', waiting: true, slices: [], takenAt: 1 });
    expect(await screen.findByTestId('context-map')).toHaveTextContent('Send a message to start it');
  });
  it('a failing read is a calm warning with the reason', async () => {
    await open('claude', () => { throw new Error('boom'); });
    expect(await screen.findByRole('alert')).toHaveTextContent('Claude Code did not answer. Try again in a moment. boom');
  });
});
