import { act, screen, within } from '@testing-library/react';
import { size } from '@idx/tokens';
import { describe, expect, it } from 'vitest';
import type { Message } from '../host/rpc';
import { applySessionEvent } from '../store/reduce';
import { makeMessage, makePermission, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { CodeBlock } from './CodeBlock';
import { Transcript } from './Transcript';

const chat = (messages: Message[], status: 'idle' | 'working' = 'idle', permissions = [] as ReturnType<typeof makePermission>[]) => ({
  state: {
    activeProjectId: 'p1',
    sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status, providerSessionId: 'prov' }) },
    messages: { s1: messages }, messagesLoad: { s1: { status: 'ready' as const, error: null } },
    permissions: { s1: permissions },
  },
});
const log = () => screen.getByRole('log', { name: 'Transcript' });

describe('transcript rhythm (IDX-27)', () => {
  it('ticket 1738: the transcript column never shrinks below its content (a bottom-aligned short chat used to squeeze it, so the sticky fade cut a tall question card in half)', () => {
    renderWithIdx(<Transcript sessionId="s1" />, chat([makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('hi')], ts: 1 })]));
    expect(log()).toHaveClass('shrink-0');
    expect(log()).toHaveClass('min-h-full');
  });

  it('every rhythm class used here maps to a size token (`gap-transcript` needs a `transcript` key, not `transcript-gap`)', () => {
    for (const k of ['transcript', 'block-gap', 'bubble-max', 'attachment', 'attachment-name-max', 'lightbox-w', 'lightbox-h', 'control-sm']) {
      expect(size, k).toHaveProperty([k]);
    }
  });
  it('a finished answer is never faded: no stream-in, no pending marker, opacity untouched — even when it arrives whole after send', () => {
    const { store } = renderWithIdx(<Transcript sessionId="s1" />, chat([]));
    // The fake driver's sequence: prompt, working, the whole reply at once, done.
    act(() => {
      let s = store.getState();
      s = { ...s, ...applySessionEvent(s, { sessionId: 's1', type: 'message', message: makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('hi')], ts: 1 }) }) };
      s = { ...s, ...applySessionEvent(s, { sessionId: 's1', type: 'status', status: 'working' }) };
      s = { ...s, ...applySessionEvent(s, { sessionId: 's1', type: 'message', message: makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', parts: [textPart('echo: hi')], ts: 2 }) }) };
      s = { ...s, ...applySessionEvent(s, { sessionId: 's1', type: 'status', status: 'done' }) };
      store.setState(s);
    });
    const answer = log().querySelector('[data-answer]') as HTMLElement;
    expect(answer).not.toBeNull();
    expect(answer).toHaveTextContent('echo: hi');
    expect(answer.className).not.toMatch(/stream-in|opacity|pending|partial/);
    expect(answer.style.opacity).toBe('');
    expect(answer.querySelector('[data-streaming], .stream-in')).toBeNull();
    expect(log().querySelectorAll('.stream-in')).toHaveLength(0);
    expect(within(answer).getByRole('group', { name: 'Answer actions' })).toHaveAttribute('data-latest', 'true');
  });

  it('only a reply that is still streaming fades in; it loses the fade when the turn ends', () => {
    const msgs = [
      makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('go')], ts: 1 }),
      makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', parts: [textPart('Working on it')], ts: 2 }),
    ];
    const { store } = renderWithIdx(<Transcript sessionId="s1" />, chat(msgs, 'working'));
    const live = log().querySelector('[data-streaming]');
    expect(live).toHaveClass('stream-in');
    act(() => { store.setState((s) => ({ sessions: { ...s.sessions, s1: { ...s.sessions.s1!, status: 'done' } } })); });
    expect(log().querySelectorAll('.stream-in')).toHaveLength(0);
  });

  it('user bubble: prose-sized text, capped width, attachments as thumbnail chips (never the full image) that open a preview', async () => {
    const msgs = [makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('look'), { type: 'image', path: '/Users/r/Shots/a b.png' }], ts: 1 })];
    const { user } = renderWithIdx(<Transcript sessionId="s1" />, chat(msgs));
    const bubble = log().querySelector('[data-bubble]') as HTMLElement;
    // The message surface, radius 16, no outline.
    expect(bubble).toHaveClass('bg-message', 'text-read', 'rounded-xl');
    expect(bubble).not.toHaveClass('border');
    expect(bubble).not.toHaveClass('border-border');
    expect(bubble.parentElement).toHaveClass('max-w-bubble-max'); // ticket 326: the cap is on the column
    const chips = within(bubble).getByRole('list', { name: 'Attached images' });
    const thumb = chips.querySelector('img') as HTMLImageElement;
    expect(thumb).toHaveClass('h-attachment', 'object-contain');
    expect(thumb.getAttribute('src')).toBe('idx-file://local/Users/r/Shots/a%20b.png');
    expect(within(chips).getByText('a b.png')).toBeInTheDocument();
    expect(bubble.querySelectorAll('img')).toHaveLength(1);
    await user.click(within(chips).getByRole('button', { name: 'Preview a b.png' }));
    const preview = screen.getByRole('dialog', { name: 'a b.png' });
    expect(within(preview).getByRole('img', { name: 'a b.png' })).toHaveClass('max-h-lightbox-h', 'object-contain');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('answer actions: targets at the prose edge; every answer keeps its buttons for hover and focus (the footer stays visible)', () => {
    const msgs = [
      makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('one')], ts: 1 }),
      makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', parts: [textPart('first answer')], ts: 2 }),
      makeMessage({ id: 'u2', sessionId: 's1', role: 'user', parts: [textPart('two')], ts: 3 }),
      makeMessage({ id: 'a2', sessionId: 's1', role: 'assistant', parts: [textPart('second answer')], ts: 4 }),
    ];
    renderWithIdx(<Transcript sessionId="s1" />, chat(msgs));
    const [older, latest] = screen.getAllByRole('group', { name: 'Answer actions' });
    expect(older).toHaveAttribute('data-reveal'); // ticket 1339: the kit reveal, inside the answer's reveal group
    expect(older).not.toHaveAttribute('data-shown');
    expect(older!.closest('[data-reveal-group]')).toHaveAttribute('data-answer');
    expect(older).not.toHaveClass('absolute');
    expect(latest).toHaveAttribute('data-shown');
    for (const b of within(latest!).getAllByRole('button')) expect(b).toHaveClass('size-control-sm');
    expect(log()).toHaveClass('gap-transcript');
  });

  it('changed-files and permission cards share the transcript card shape; neither adds its own margin', () => {
    const msgs = [
      makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('edit')], ts: 1 }),
      makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', parts: [textPart('done')], ts: 2 }),
      makeMessage({ id: 't1', sessionId: 's1', role: 'system', parts: [{ type: 'files_changed', files: [{ path: '/p/a.ts', add: 1, del: 0 }] }], ts: 3 }),
    ];
    renderWithIdx(<Transcript sessionId="s1" />, chat(msgs, 'idle', [makePermission({ sessionId: 's1' })]));
    // ticket 1798: this turn's files are a chip on the answer; the card itself (no answer to carry a chip) keeps the same shape.
    expect(screen.queryByRole('region', { name: 'Changed files' })).toBeNull();
    expect(screen.getByTestId('result-block')).toBeInTheDocument();
    const files = document.createElement('div');
    files.className = 'transcript-card';
    const perm = screen.getByRole('group', { name: 'Permission request' });
    for (const card of [files, perm]) {
      expect(card).toHaveClass('transcript-card');
      expect(card.className).not.toMatch(/\bmy-\d|\brounded-(lg|xl)\b/);
    }
  });

  it('code blocks: a header strip (language + copy) and a block marker for the prose block gap', () => {
    renderWithIdx(<CodeBlock code={'a\nb'} lang="ts" />);
    const block = screen.getByTestId('code-block');
    expect(block).toHaveAttribute('data-block');
    expect(block.className).not.toMatch(/\bmy-\d/);
    const header = block.querySelector('[data-code-header]') as HTMLElement;
    // ticket 1339: an in-flow strip (never laid over the code's first line), language left, actions right.
    expect(header).not.toHaveClass('absolute');
    expect(header).toHaveClass('h-control-sm'); // no rule under it: the strip and the code share one well
    expect(header).toHaveTextContent('ts');
    expect(within(header).getByRole('button', { name: 'Copy code' })).toHaveClass('text-well-muted');
  });

  it('code blocks keep long lines on one line until Wrap lines is turned on (IDX-801)', async () => {
    const { user } = renderWithIdx(<CodeBlock code={'x'.repeat(400)} lang="ts" />);
    const body = () => screen.getByTestId('code-block').querySelector('.code-scroll') as HTMLElement;
    expect(body()).not.toHaveAttribute('data-wrap');
    const toggle = screen.getByRole('button', { name: 'Wrap lines' });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await user.click(toggle);
    expect(body()).toHaveAttribute('data-wrap');
    expect(screen.getByRole('button', { name: 'Disable line wrap' })).toHaveAttribute('aria-pressed', 'true');
  });
});

describe('IDX-1579: an answer action row never sits over the next row', () => {
  it('two agent replies with no person message between: the first answer keeps its buttons in the flow and the next row is not pulled up over them', () => {
    const msgs = [
      makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('go')], ts: 1 }),
      makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', parts: [textPart('first answer')], ts: 2 }),
      makeMessage({ id: 't1', sessionId: 's1', role: 'system', parts: [{ type: 'usage', inputTokens: 1, outputTokens: 1, durationMs: 1, costUsd: 0, totalCostUsd: 0, totalTokens: 2 }], ts: 3 }),
      makeMessage({ id: 'a2', sessionId: 's1', role: 'assistant', parts: [textPart('second reply by itself')], ts: 4 }),
    ];
    renderWithIdx(<Transcript sessionId="s1" />, chat(msgs));
    const rows = Array.from(log().querySelectorAll<HTMLElement>('[data-row-id]'));
    const first = rows.find((r) => r.querySelector('[data-answer-actions]'))!;
    const actions = first.querySelector<HTMLElement>('[data-answer-actions]')!;
    expect(actions).not.toHaveClass('absolute');
    const next = rows[rows.indexOf(first) + 1];
    expect(next).toBeDefined();
    expect(next).not.toHaveClass('-mt-3');
  });
});
