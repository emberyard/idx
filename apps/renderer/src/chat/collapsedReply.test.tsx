import { screen, waitFor } from '@testing-library/react';
import { filesViewOf, paneKey } from '../panes/paneStore';
import { useRef } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { detailsMemory, resetDetailsMemoryForTests } from '../details/detailsMemory';
import { foldMemory } from '../store/foldMemory';
import { renderWithIdx } from '../test/render';
import { usePrefs } from '../theme/prefs';
import { NoticeRow } from './AgentActivity';
import { FindBar } from './FindBar';
import type { NoticePart } from './timeline';

vi.mock('shiki', () => ({ createCssVariablesTheme: () => ({}), codeToHtml: async (c: string) => `<pre>${c}</pre>` }));

// ticket 1724: a finished sub-agent's report is one line in the thread; the full text is read in Details or opened in place with the chevron.
const report = '## Independence and coupling\n\nThe modules are independent. The zebra finding is in the second table.\n\n| a | b |\n| - | - |\n| 1 | 2 |';
const part = (o: Partial<NoticePart> = {}): NoticePart => ({ type: 'notice', kind: 'task_done', title: 'Background task finished', detail: report, tone: 'info', ...o });
const state = { activeProjectId: 'p1', messages: { s1: [{ id: 't', sessionId: 's1', role: 'system', ts: 1, parts: [{ type: 'task', taskId: 'bt1', toolUseId: 'x', taskType: 'local_agent', description: 'Research: independence and coupling', status: 'completed', background: true, startedAt: 0 }] }] } } as never;

beforeEach(() => { resetDetailsMemoryForTests(); foldMemory.clear('s1'); usePrefs.getState().update({ openBackgroundReplies: false }); });

describe('ticket 1724: finished sub-agent results are collapsed', () => {
  it('renders collapsed by default: the title and one line, no body', () => {
    const { container } = renderWithIdx(<NoticeRow id="m1-notice" sessionId="s1" part={part({ taskId: 'bt1' })} />, { state });
    expect(screen.getByRole('button', { name: /Finished: Research: independence and coupling/ })).toBeInTheDocument();
    expect(container.querySelector('[data-background-reply]')).toBeNull();
    expect(container.querySelector('[data-reply-summary]')).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Show reply' })).toHaveAttribute('aria-expanded', 'false');
  });

  it('a click on the row opens the report in Details and does not move focus', async () => {
    const { user, store, container } = renderWithIdx(<><input data-testid="composer" /><NoticeRow id="m1-notice" sessionId="s1" part={part({ taskId: 'bt1' })} /></>, { state });
    screen.getByTestId('composer').focus();
    const focusBefore = store.getState().composerFocus;
    const row = container.querySelector('[data-reply-open]') as HTMLElement;
    await user.pointer({ target: row, keys: '[MouseLeft]' });
    expect(detailsMemory.get('s1').active).toEqual({ kind: 'reply', id: 'm1-notice' });
    expect(store.getState().rightPanel).toEqual({ open: true, tab: 'files' }); // ticket 1930: Opened is a view inside Files
    expect(filesViewOf(paneKey(store.getState()))).toBe('opened');
    expect(store.getState().composerFocus).toBe(focusBefore);
    expect(container.querySelector('[data-background-reply]')).toBeNull();
  });

  it('the chevron opens the report in the thread', async () => {
    const { user, container } = renderWithIdx(<NoticeRow id="m1-notice" sessionId="s1" part={part({ taskId: 'bt1' })} />, { state });
    await user.click(screen.getByRole('button', { name: 'Show reply' }));
    await waitFor(() => expect(container.querySelector('[data-background-reply]')).not.toBeNull());
    expect(detailsMemory.get('s1').active).toBeNull();
  });

  it('a failed report stays collapsed and keeps its failure glyph', () => {
    const { container } = renderWithIdx(<NoticeRow id="m2-notice" sessionId="s1" part={part({ tone: 'error', title: 'Background task failed' })} />, { state });
    expect(container.querySelector('[data-background-reply]')).toBeNull();
    expect(container.querySelector('.lucide-circle-alert')).not.toBeNull();
  });

  it('find counts a match inside the collapsed body', async () => {
    function Harness() {
      const ref = useRef<HTMLDivElement>(null);
      return (<><div ref={ref} role="log"><NoticeRow id="m1-notice" sessionId="s1" part={part({ taskId: 'bt1' })} /></div><FindBar scope={ref} version={0} onClose={() => {}} /></>);
    }
    const { user, container } = renderWithIdx(<Harness />, { state });
    await user.type(screen.getByRole('searchbox', { name: 'Find in transcript' }), 'second table');
    expect(screen.getByRole('status')).toHaveTextContent('1 of 1');
    await waitFor(() => expect(container.querySelector('[data-background-reply]')).not.toBeNull());
  });
});
