import { act, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { HISTORY } from '#config';
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';

vi.mock('shiki', () => ({ createCssVariablesTheme: () => ({}), codeToHtml: async (c: string) => `<pre>${c}</pre>` }));
const { preloadMarkdown } = await import('../chat/LazyMarkdown');
await preloadMarkdown();
const { ChatView } = await import('./ChatView');

/**
 * Polish A perf regression guards: the structural causes of the budgets in PERF.budgets (config.ts). Timings are measured
 * on a real build (docs/perf/perf-report.md, pass 2); these keep the shapes that make them hold from regressing.
 */
const N = 2000;
const long = Array.from({ length: N }, (_, i) => makeMessage({ id: `m${i}`, sessionId: 's1', ts: i + 1, role: i % 2 ? 'assistant' : 'user', parts: [textPart(`message ${i}`)] }));
const state = (messages = long.slice(-HISTORY.pageSize)) => ({
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' },
  projects: { p1: makeProject({ id: 'p1' }) },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'working' as const }) },
  messages: { s1: messages },
  messagesLoad: { s1: { status: 'ready' as const, error: null } },
  history: { s1: { hasMore: true, loadingOlder: false } },
});

function watch(el: Element) {
  const seen: MutationRecord[] = [];
  const mo = new MutationObserver((m) => seen.push(...m));
  mo.observe(el, { subtree: true, childList: true, characterData: true, attributes: true });
  return { count: () => { seen.push(...mo.takeRecords()); return seen.length; }, stop: () => mo.disconnect() };
}

describe('perf budgets (structural)', () => {
  it('a long chat mounts one page of rows, not its whole history', () => {
    renderWithIdx(<ChatView />, { state: state() });
    const rows = screen.getByRole('log', { name: 'Transcript' }).children.length;
    // One page of messages, plus the sr-only heading, the live work row of the running turn and (ticket 347) the live status line.
    expect(rows).toBeLessThanOrEqual(HISTORY.pageSize + 3);
  });

  it('typing in the composer never changes the transcript DOM (keystrokes stay cheap on long chats)', async () => {
    const { user } = renderWithIdx(<ChatView />, { state: state() });
    const log = watch(screen.getByRole('log', { name: 'Transcript' }));
    await user.type(screen.getByRole('textbox', { name: 'Message' }), 'twenty characters!!!');
    expect(log.count()).toBe(0);
    log.stop();
  });

  it('a streaming reply never re-creates or changes finished rows (no remount, no drift above the live row)', () => {
    const streaming = makeMessage({ id: 'live', sessionId: 's1', ts: N + 5, role: 'assistant', parts: [textPart('Start')] });
    const { store } = renderWithIdx(<ChatView />, { state: state([...long.slice(-HISTORY.pageSize), streaming]) });
    const logEl = screen.getByRole('log', { name: 'Transcript' });
    const finished = [...logEl.children].slice(1, 20).map((r) => watch(r));
    for (let i = 0; i < 30; i++) {
      act(() => store.setState((s) => ({ messages: { s1: [...(s.messages.s1 ?? []).slice(0, -1), { ...streaming, parts: [textPart(`Start ${'word '.repeat(i)}`)] }] } })));
    }
    expect(finished.reduce((n, w) => n + w.count(), 0)).toBe(0);
    for (const w of finished) w.stop();
  });
});
