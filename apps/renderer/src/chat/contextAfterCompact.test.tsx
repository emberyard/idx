import { CONTEXT_METER } from '#config';
import { CHAT_INFO, CONTEXT_RING } from '#config';
import { claudeContextMap } from '@idx/protocol/context-map';
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ContextRing } from '../composer/ContextRing';
import { ChatInfo } from '../info/ChatInfoView';
import { createFakeHost } from '../test/fakeHost';
import type { Message } from '../host/rpc';
import { makeMessage, makeProfile, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { contextUpdating, latestContext } from './timeline';

const live = () => claudeContextMap({
  categories: [
    { name: 'Messages', tokens: 58_000, kind: 'used' },
    { name: 'Free space', tokens: 411_000, kind: 'free' },
  ],
  totalTokens: 161_600, maxTokens: 600_000, model: 'claude-x',
}, 's1', 1)!;

const reading = (used: number) => makeMessage({ id: `context:${used}`, sessionId: 's1', role: 'system', parts: [{ type: 'context', usedTokens: used, maxTokens: 600_000, percentage: (used / 600_000) * 100 }] });
const compact = makeMessage({ id: 'compact:1', sessionId: 's1', role: 'system', parts: [{ type: 'notice', kind: 'compact', title: 'Conversation compacted', preTokens: 569_800, postTokens: 31_200 }] as never });

const state = (messages: Message[]) => ({
  activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', name: 'Repo', path: '/r' }) },
  profiles: [makeProfile({ id: 'a', label: 'Personal', provider: 'claude', kind: 'claude-subscription' })],
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', profileId: 'a', kind: 'claude', status: 'idle' }) },
  activeSessionByProject: { p1: 's1' },
  messages: { s1: messages },
});
const host = () => createFakeHost({ 'session.contextMap': () => live(), 'mcp.status': () => ({ sessionId: null, servers: [] }) } as never);

describe('the context figure after a compaction', () => {
  it('a compaction with no new reading leaves no old figure and says updating', () => {
    const msgs = [reading(565_100), compact];
    expect(latestContext(msgs)).toBeNull();
    expect(contextUpdating(msgs)).toBe(true);
    // The first reading after it is the one that counts again.
    expect(latestContext([...msgs, reading(31_200)])?.usedTokens).toBe(31_200);
    expect(contextUpdating([...msgs, reading(31_200)])).toBe(false);
  });

  it('the chip, its popup and the Details column agree: no old number anywhere, the same updating state', async () => {
    const msgs = [reading(565_100), compact];
    const { user } = renderWithIdx(<ContextRing sessionId="s1" />, { state: state(msgs), client: host() });
    const ring = screen.getByTestId('context-ring');
    expect(ring).toHaveAttribute('data-tone', 'updating');
    expect(ring).toHaveAccessibleName(CONTEXT_RING.updatingTip);
    expect(ring).not.toHaveTextContent('%');
    await user.click(ring);
    expect(screen.getByTestId('context-ring-updating')).toBeInTheDocument();
    expect(screen.queryByTestId('context-ring-rows')).toBeNull();
    expect(screen.queryByText(/565/)).toBeNull();
    expect(screen.queryByText(/Limit reached|Near/)).toBeNull();
  });

  it('Details shows updating, not the live breakdown (161.6k) nor the old 565k', async () => {
    const { user } = renderWithIdx(<ChatInfo sessionId="s1" />, { state: state([reading(565_100), compact]), client: host() });
    await user.click(screen.getByRole('tab', { name: 'Context' }));
    expect(await screen.findByTestId('info-context-empty')).toHaveTextContent(CHAT_INFO.context.updating);
    expect(screen.queryByTestId('info-context')).toBeNull();
    expect(document.body).not.toHaveTextContent(/161\.6k|565/);
  });

  it('one word for one state, never a plan-limit word: 90% is "Close to full" (amber), 96% is "Almost full" (red)', async () => {
    const first = renderWithIdx(<ContextRing sessionId="s1" />, { state: state([reading(540_000)]), client: host() });
    expect(screen.getByTestId('context-ring')).toHaveAttribute('data-tone', 'near');
    await first.user.click(screen.getByTestId('context-ring'));
    expect(screen.getByRole('dialog')).toHaveTextContent(CONTEXT_METER.copy.nearShort);
    expect(screen.getByRole('dialog')).not.toHaveTextContent(/Limit reached|Near limit|Running low/);
    first.unmount();
    const { user } = renderWithIdx(<ContextRing sessionId="s1" />, { state: state([reading(576_000)]), client: host() });
    const ring = screen.getByTestId('context-ring');
    expect(ring).toHaveAttribute('data-tone', 'reached');
    await user.click(ring);
    expect(screen.getByRole('dialog')).toHaveTextContent(CONTEXT_METER.copy.fullShort);
    expect(screen.getByRole('dialog')).not.toHaveTextContent(/Limit reached|Near limit|Close to full/);
  });
});
