import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_PREFS, sanitizePrefs, usePrefs } from '../theme/prefs';
import { renderWithIdx } from '../test/render';
import { NoticeRow, replySummary } from './AgentActivity';
import type { NoticePart } from './timeline';

vi.mock('shiki', () => ({ createCssVariablesTheme: () => ({}), codeToHtml: async (c: string) => `<pre>${c}</pre>` }));

// ticket 926: a background helper's reply is a reply: open, rendered markdown, full height; never a raw monospace box or a cut line.
const reply = '**Cross-cutting**\n\nAll six primary ids exist on the HF API (checked 2026-11-04). The response shapes come from the cards.\n\n- `Qwen/Qwen3.8-27B`: ok\n- **perplexity-ai/pplx-decider-flash-v1.2**: ok';
const part = (detail: string): NoticePart => ({ type: 'notice', kind: 'task_done', title: 'Background task finished', detail, tone: 'info' });

describe('ticket 926: background task reply', () => {
  it('starts open as markdown (no ** or backticks on screen, no monospace box)', async () => {
    usePrefs.getState().update({ openBackgroundReplies: true });
    const { container } = renderWithIdx(<NoticeRow id="n1" part={part(reply)} />);
    const body = await waitFor(() => { const el = container.querySelector('[data-background-reply]'); expect(el).not.toBeNull(); return el!; });
    await waitFor(() => expect(body.querySelector('strong')).not.toBeNull(), { timeout: 5000 });
    expect(body.textContent).not.toContain('**');
    expect(body.querySelector('pre')).toBeNull();
    expect(screen.getByRole('button', { name: /Background task finished/ })).toHaveAttribute('aria-expanded', 'true');
  });

  it('with the switch Off it starts folded to a plain first sentence, and the title is never squeezed', () => {
    usePrefs.getState().update({ openBackgroundReplies: false });
    const { container } = renderWithIdx(<NoticeRow id="n2" part={part(reply)} />);
    expect(container.querySelector('[data-background-reply]')).toBeNull();
    expect(container.querySelector('[data-reply-summary]')!.textContent).toBe('· Cross-cutting');
    fireEvent.click(screen.getByRole('button', { name: /Background task finished/ }));
    expect(container.querySelector('[data-background-reply]')).not.toBeNull();
    usePrefs.getState().update({ openBackgroundReplies: true });
  });

  it('IDX-1247: IDX-1593: a background reply starts open by default; an explicit Off stays Off', () => {
    expect(DEFAULT_PREFS.openBackgroundReplies).toBe(true);
    expect(sanitizePrefs({}).openBackgroundReplies).toBe(true);
    expect(sanitizePrefs({ openBackgroundReplies: false, prefsChosen: ['openBackgroundReplies'] }).openBackgroundReplies).toBe(false);
    expect(sanitizePrefs({ openBackgroundReplies: true }).openBackgroundReplies).toBe(true);
  });

  it('a short status line stays inline and folded (it is a log line, not a reply)', () => {
    const { container } = renderWithIdx(<NoticeRow id="n3" part={part('Background command "sleep 4" completed (exit code 0)')} />);
    expect(container.querySelector('[data-background-reply]')).toBeNull();
    expect(container.querySelector('[data-reply-summary]')!.textContent).toContain('exit code 0');
  });

  it('is titled by the task it answers when the chat has the task', () => {
    const task = { id: 't', sessionId: 's1', role: 'system' as const, ts: 1, parts: [{ type: 'task' as const, taskId: 'bt1', toolUseId: 'x', taskType: 'local_agent', description: 'Check model cards one to three', status: 'completed' as const, background: true, startedAt: 0 }] };
    renderWithIdx(<NoticeRow id="n4" sessionId="s1" part={{ ...part(reply), taskId: 'bt1' }} />, { state: { messages: { s1: [task] } } as never });
    expect(screen.getByRole('button', { name: /Finished: Check model cards one to three/ })).toBeInTheDocument();
  });

  it('replySummary takes the first plain sentence', () => {
    expect(replySummary('## Result\n\n**All six** ids exist. More here.')).toBe('Result');
    expect(replySummary('- `a` works. b too.')).toBe('a works.');
  });
});

describe('ticket 926: no bare "Worked" row', () => {
  it('a finished run with no steps, time or files renders no Worked line', async () => {
    const { TranscriptRow } = await import('./TranscriptRow');
    const { container } = renderWithIdx(<TranscriptRow sessionId="s1" latest={false} item={{ kind: 'work', id: 'w', durationMs: null, startedAt: 0, entries: [], live: false }} />);
    expect(container.textContent).not.toContain('Worked');
  });
});
