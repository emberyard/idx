import { CONTEXT_RING } from '#config';
import { claudeContextMap } from '@idx/protocol/context-map';
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeMessage, makeSession } from '../test/fixtures';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { Composer } from './Composer';
import { contextRingRows, ContextRing } from './ContextRing';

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

  it('sits beside Send, stays calm under the warn level, and opens a used/limit popover', async () => {
    const map = claudeContextMap(captured(), 's1', 1)!;
    const client = createFakeHost({ 'session.contextMap': () => map } as never);
    const { user } = renderWithIdx(<Composer />, { state: chat('claude', 40_000, 1_000_000), client });
    const ring = screen.getByTestId('context-ring');
    const send = screen.getByRole('button', { name: 'Send' });
    expect(ring.closest('[data-actions]')).toBe(send.closest('[data-actions]'));
    expect(ring.compareDocumentPosition(send) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(ring).toHaveAttribute('title', CONTEXT_RING.tooltip('40k', '1M'));
    expect(ring).toHaveAttribute('data-tone', 'calm');
    expect(ring.className).not.toMatch(/transition|animate/);
    expect(client.calls.some((c) => c.method === 'session.contextMap')).toBe(false);
    await user.click(ring);
    expect(screen.getByRole('dialog', { name: 'Context 40k/1M' })).toBeInTheDocument();
    const list = await screen.findByTestId('context-ring-rows');
    expect(list).toHaveTextContent('Free space');
    expect(list).toHaveTextContent('Autocompact buffer');
    expect(list).toHaveTextContent('89.5%');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Context 40k/1M' })).toBeNull();
  });

  it('steps aside once the header meter is the readout', () => {
    renderWithIdx(<Composer />, { state: chat('claude', 720_000, 1_000_000) });
    expect(screen.queryByTestId('context-ring')).toBeNull();
  });

  it('turns amber only near the limit', () => {
    renderWithIdx(<ContextRing sessionId="s1" />, { state: chat('claude', 720_000, 1_000_000) });
    expect(screen.getByTestId('context-ring')).toHaveAttribute('data-tone', 'near');
    expect(screen.getByTestId('context-ring').className).toContain('text-status-approval');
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

  it('stays hidden until the CLI reports a window', () => {
    renderWithIdx(<ContextRing sessionId="s1" />, { state: { sessions: { s1: makeSession({ id: 's1' }) }, messages: { s1: [] } } });
    expect(screen.queryByTestId('context-ring')).toBeNull();
  });
});
