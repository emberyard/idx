import { CONTEXT_MAP, CONTEXT_RING } from '#config';
import { claudeContextMap } from '@idx/protocol/context-map';
import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeMessage, makeSession } from '../test/fixtures';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { Composer } from './Composer';
import { contextFacts, contextRingRows, ContextRing } from './ContextRing';
import { tipOf } from '../test/tooltip';

/** Captured shape of getContextUsage({ detail: 'full' }) (Claude Code 2.1.295 / SDK categories behind /context). */
const captured = () => ({
  categories: [
    { name: 'System prompt', tokens: 3200, kind: 'used' },
    { name: 'System tools', tokens: 1100, kind: 'used' },
    { name: 'MCP tools', tokens: 800, kind: 'used' },
    { name: 'Custom agents', tokens: 400, kind: 'used' },
    { name: 'Memory files', tokens: 600, kind: 'used' },
    { name: 'Skills', tokens: 200, kind: 'used' },
    { name: 'Messages', tokens: 4200, kind: 'used' },
    { name: 'MCP tools (deferred)', tokens: 9000, kind: 'deferred' },
    { name: 'Free space', tokens: 895000, kind: 'free' },
    { name: 'Autocompact buffer', tokens: 33000, kind: 'buffer' },
  ],
  totalTokens: 72_000, maxTokens: 1_000_000, model: 'claude-x',
});

const chat = (kind: string, used = 72_000, max = 1_000_000) => ({
  activeProjectId: 'p1',
  activeSessionByProject: { p1: 's1' },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', kind: kind as 'claude', status: 'idle' }) },
  messages: { s1: [makeMessage({ id: 'context:r', sessionId: 's1', role: 'system', parts: [{ type: 'context', usedTokens: used, maxTokens: max, percentage: (used / max) * 100 }] })] },
});

describe('ticket 810: context ring', () => {
  it('maps the captured /context categories to percentage rows and leaves deferred out of the window', () => {
    const map = claudeContextMap(captured(), 's1', 1)!;
    const rows = contextRingRows(map);
    expect(rows.map((r) => r.label)).toEqual(['Free space', 'Autocompact buffer', 'Messages', 'System prompt', 'System tools', 'MCP tools', 'Memory files', 'Custom agents', 'Skills']);
    expect(rows.find((r) => r.label === 'Free space')!.share).toBe('89.5%');
    expect(rows.some((r) => /deferred/i.test(r.label))).toBe(false);
    expect(contextRingRows({ ...map, level: 'total', slices: [] })).toEqual([]);
    expect(contextRingRows({ ...map, level: 'none', slices: [{ key: 'messages', tokens: 10 }] })).toEqual([]);
  });

  it('the ring opens a used/limit popover and stays calm under the warn level', async () => {
    const map = claudeContextMap(captured(), 's1', 1)!;
    const client = createFakeHost({ 'session.contextMap': () => map } as never);
    const { user } = renderWithIdx(<ContextRing sessionId="s1" />, { state: chat('claude', 40_000, 1_000_000), client });
    const ring = screen.getByTestId('context-ring');
    expect(ring).toHaveAccessibleName(CONTEXT_RING.tooltip('40k', '1M'));
    expect(ring).not.toHaveAttribute('title'); // no browser tooltip (design v3)
    expect(ring).toHaveAttribute('data-tone', 'calm');
    expect(ring.className).not.toMatch(/transition|animate/);
    expect(client.calls.some((c) => c.method === 'session.contextMap')).toBe(false);
    await user.click(ring);
    expect(screen.getByRole('dialog', { name: 'Context 40k/1M' })).toBeInTheDocument();
    const list = await screen.findByTestId('context-ring-rows');
    expect(list).toHaveTextContent('Free space');
    expect(within(list).getByText('Free space')).not.toHaveAttribute('title');
    expect(within(list).getByText('Free space')).toHaveAttribute('data-kit', 'truncate');
    expect(list).toHaveTextContent('Autocompact buffer');
    expect(list).toHaveTextContent('89.5%');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Context 40k/1M' })).toBeNull();
  });

  it('ticket 1259 (owner issue 8): the ring stays beside Attach whether or not the header is shown, calm or near full', () => {
    renderWithIdx(<Composer />, { state: chat('claude', 40_000, 1_000_000) });
    expect(screen.getByTestId('context-ring')).toHaveAttribute('data-tone', 'calm');
    renderWithIdx(<Composer />, { state: chat('claude', 820_000, 1_000_000) });
    expect(screen.getAllByTestId('context-ring').at(-1)).toHaveAttribute('data-tone', 'near');
  });

  it('turns amber only near the limit', () => {
    renderWithIdx(<ContextRing sessionId="s1" />, { state: chat('claude', 820_000, 1_000_000) });
    expect(screen.getByTestId('context-ring')).toHaveAttribute('data-tone', 'near');
    expect(screen.getByTestId('context-ring').className).toContain('text-attn');
  });

  it('a CLI with no categories shows used and limit only', async () => {
    const client = createFakeHost();
    const { user } = renderWithIdx(<ContextRing sessionId="s1" />, { state: chat('grok', 26_000, 256_000), client });
    await user.click(screen.getByTestId('context-ring'));
    expect(screen.getByRole('dialog', { name: 'Context 26k/256k' })).toBeInTheDocument();
    expect(screen.getByTestId('context-ring-total')).toBeInTheDocument();
    expect(screen.queryByTestId('context-ring-rows')).toBeNull();
    expect(client.calls.some((c) => c.method === 'session.contextMap')).toBe(false);
  });

  it('owner 21 Nov: the ring is never hidden: empty it is the outline alone, with the plain reason as its name', () => {
    renderWithIdx(<ContextRing sessionId="s1" />, { state: { sessions: { s1: makeSession({ id: 's1', kind: 'claude' }) }, messages: { s1: [] } } });
    const ring = screen.getByTestId('context-ring');
    expect(ring).toHaveAttribute('data-tone', 'unknown');
    expect(ring).toHaveAccessibleName('No context used yet');
    expect(ring.querySelectorAll('circle')).toHaveLength(1);
    renderWithIdx(<ContextRing sessionId="s2" />, { state: { sessions: { s2: makeSession({ id: 's2', kind: 'gemini' as 'claude' }) }, messages: { s2: [] } } });
    expect(screen.getAllByTestId('context-ring').at(-1)).toHaveAccessibleName('This agent does not report context');
  });

  it('owner 21 Nov: a new chat with no id yet still shows the empty ring in the message box', () => {
    renderWithIdx(<Composer />, { state: { activeProjectId: null } as never });
    expect(screen.getByTestId('context-ring')).toHaveAttribute('data-tone', 'unknown');
  });

  it('ticket 1259: the popover lists what the chat itself shows: images sent and the last compaction', async () => {
    const state = chat('claude', 40_000, 1_000_000);
    state.messages.s1.unshift(
      makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [{ type: 'text', text: 'see' }, { type: 'image', path: '/tmp/a.png' }, { type: 'image', path: '/tmp/b.png' }] }),
      makeMessage({ id: 'n1', sessionId: 's1', role: 'system', parts: [{ type: 'notice', kind: 'compact', title: 'Context compacted', preTokens: 75_800, postTokens: 13_300 }] }),
    );
    const { user } = renderWithIdx(<ContextRing sessionId="s1" />, { state, client: createFakeHost({ 'session.contextMap': () => claudeContextMap(captured(), 's1', 1) } as never) });
    await user.click(screen.getByTestId('context-ring'));
    const facts = screen.getByTestId('context-ring-facts');
    expect(facts).toHaveTextContent(CONTEXT_RING.images(2));
    expect(facts).toHaveTextContent(CONTEXT_RING.compacted('75.8k', '13.3k'));
  });

  it('ticket 1259: contextFacts says "not compacted yet" for a fresh chat and "compacting now" while it runs', () => {
    expect(contextFacts([], false)).toEqual([CONTEXT_RING.neverCompacted]);
    expect(contextFacts([], true)).toEqual([CONTEXT_RING.compacting]);
  });
});
