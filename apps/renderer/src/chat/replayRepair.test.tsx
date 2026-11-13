import { TRANSCRIPT_REPAIR } from '#config';
import { act, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Message } from '../host/rpc';
import { makeMessage, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { repairReplays, useRawTranscript } from './replayRepair';
import { buildTimeline } from './timeline';
import live from './fixtures/gemini-replay-4nov.json';

vi.mock('shiki', () => ({ createCssVariablesTheme: () => ({}), codeToHtml: async (c: string) => `<pre>${c}</pre>` }));
const { Transcript } = await import('./Transcript');

/** The live Gemini chat of 4 Nov 2026 (IDX 0.1.74), redacted word by word: real ids, roles, part types, order and times. */
const LIVE = (live as unknown as { messages: Message[] }).messages;
const MARKER = /\[(Thought|Function Call|Function Response)/;
const textOf = (m: Message) => m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n');

describe('repair view of a chat a CLI replay wrote twice (live Gemini chat, 4 Nov 2026)', () => {
  it('the stored chat really is corrupted the way Rahul saw it', () => {
    expect(LIVE.filter((m) => m.parts.some((p) => p.type === 'synced'))).toHaveLength(5);
    expect(LIVE.some((m) => m.role === 'assistant' && MARKER.test(textOf(m)))).toBe(true);
    const items = buildTimeline(LIVE, false, undefined, true);
    expect(items.filter((i) => i.kind === 'synced')).toHaveLength(5);
    expect(items.filter((i) => i.kind === 'work').length).toBeGreaterThan(100); // the "Worked · 1 step" rows
  });

  it('shows each prompt once, every reply once, no part markers, no "Updated from terminal" dividers for IDX\'s own turns', () => {
    const { messages, hidden } = repairReplays(LIVE);
    expect(hidden).toBeGreaterThan(100);
    const prompts = messages.filter((m) => m.role === 'user').map(textOf);
    // The four prompts Rahul sent after the corruption began (one he sent twice himself) stay, each once per send.
    expect(prompts).toHaveLength(LIVE.filter((m) => m.role === 'user' && !m.id.startsWith('gemini-file:')).length);
    expect(messages.some((m) => m.id.startsWith('gemini-file:'))).toBe(false);
    expect(messages.some((m) => m.parts.some((p) => p.type === 'synced'))).toBe(false);
    expect(messages.some((m) => m.role === 'assistant' && MARKER.test(textOf(m)))).toBe(false);
    const tools = messages.flatMap((m) => (m.role === 'assistant' ? m.parts.flatMap((p) => (p.type === 'tool_use' ? [p.id] : [])) : []));
    expect(new Set(tools).size).toBe(tools.length);
    const answers = messages.flatMap((m) => (m.role === 'assistant' ? m.parts.flatMap((p) => (p.type === 'text' && p.text.length >= TRANSCRIPT_REPAIR.minRepeatChars ? [p.text] : [])) : []));
    expect(new Set(answers).size).toBe(answers.length);
    // The two real answers (turns 2 and 3) are still there, in their own turns.
    expect(answers).toHaveLength(3);
    const items = buildTimeline(LIVE, false);
    expect(items.filter((i) => i.kind === 'synced')).toHaveLength(0);
    expect(items.filter((i) => i.kind === 'repaired')).toHaveLength(1);
    expect(items.filter((i) => i.kind === 'work').length).toBeLessThan(8);
  });

  it('a chat with no sign of a replay is the same array (nothing copied, the turn memo holds)', () => {
    const clean = LIVE.slice(0, 120);
    expect(repairReplays(clean).messages).toBe(clean);
    const timeline = buildTimeline(clean, false);
    expect(timeline.some((i) => i.kind === 'repaired')).toBe(false);
  });

  it('a short reply repeated in a normal turn ("ok", "Done.") is never hidden', () => {
    const m = (id: string, role: 'user' | 'assistant', text: string, ts: number) => makeMessage({ id, sessionId: 's1', role, parts: [textPart(text)], ts });
    const chat = [m('u1', 'user', 'one', 1), m('a1', 'assistant', 'ok', 2), m('u2', 'user', 'two', 3), m('a2', 'assistant', 'ok', 4)];
    expect(repairReplays(chat).messages).toBe(chat);
  });

  it('the chat view shows the repaired transcript with one calm divider; Show raw transcript brings back the rows as stored', async () => {
    const messages = LIVE.map((x) => ({ ...x, sessionId: 's1' }));
    const { user } = renderWithIdx(<Transcript sessionId="s1" />, {
      state: { activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'idle', kind: 'gemini' }) }, messages: { s1: messages }, messagesLoad: { s1: { status: 'ready' as const, error: null } } },
    });
    expect(screen.queryByText(/Updated from terminal/)).toBeNull();
    expect(screen.queryByText(MARKER)).toBeNull();
    const divider = screen.getByRole('separator', { name: /Replayed rows hidden/ });
    const repaired = divider.closest('[data-repaired]') as HTMLElement;
    expect(within(repaired).queryByText(TRANSCRIPT_REPAIR.copy.detail)).toBeNull();
    await user.click(within(repaired).getByRole('button', { name: 'Details' }));
    expect(within(repaired).getByText(TRANSCRIPT_REPAIR.copy.detail)).toBeInTheDocument();
    expect(screen.getByText(TRANSCRIPT_REPAIR.copy.unanswered(4))).toBeInTheDocument();
    expect(divider).toBeInTheDocument();
    const mounted = () => document.querySelectorAll('[data-row-id]').length;
    const before = mounted();
    await user.click(screen.getByRole('button', { name: TRANSCRIPT_REPAIR.copy.showRaw }));
    // Show raw switches the model. It does not mount the stored history. Show earlier adds one page.
    expect(mounted()).toBeLessThan(before + 80);
    await user.click(screen.getByRole('button', { name: /Show earlier/ }));
    expect(mounted()).toBeGreaterThan(before);
    expect(mounted()).toBeLessThan(400);
    act(() => useRawTranscript.setState({ raw: {} }));
  });
});
