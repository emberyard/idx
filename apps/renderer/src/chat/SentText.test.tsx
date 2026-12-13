import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { COMPOSER, PASTE_CHIP } from '#config';
import { composeMessage } from '../composer/paste';
import { makeMessage, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { transcriptMarkdown } from './transcriptMarkdown';
import { Transcript } from './Transcript';
import { SentText } from './SentText';

const code = Array.from({ length: 40 }, (_, i) => `    const v${i} = ${i}; // keep   spacing`).join('\n');

describe('IDX-346 a sent message with a pasted block', () => {
  it('shows a Pasted text chip, not the raw text; opens in place; copies the full text', async () => {
    const { user } = renderWithIdx(<SentText text={composeMessage('why does this fail?', [{ text: code }])} />);
    expect(screen.getByText('why does this fail?')).toBeInTheDocument();
    expect(screen.getByText(PASTE_CHIP.label(40))).toBeInTheDocument();
    expect(screen.queryByText(/const v7/)).toBeNull();
    const chip = screen.getByRole('button', { name: /Pasted text, Pasted text · 40 lines: Show text/ });
    expect(chip).toHaveAttribute('aria-expanded', 'false');
    await user.click(chip);
    expect(chip).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByLabelText('Pasted text text').textContent).toBe(code);
    await user.click(screen.getByRole('button', { name: PASTE_CHIP.copy }));
    expect(await navigator.clipboard.readText()).toBe(code);
  });
  it('files sent with the message (@/path lines after the text) are file chips, not a path string', () => {
    renderWithIdx(<SentText text={`${composeMessage('read', [{ text: code }])}\n\n@/Users/r/notes for review.pdf`} />);
    expect(screen.getByRole('list', { name: 'Attached files' })).toHaveTextContent('notes for review.pdf');
    expect(document.body.textContent).not.toContain('@/Users');
  });
  it('two pasted blocks are two numbered chips', () => {
    renderWithIdx(<SentText text={composeMessage('', [{ text: 'a\nb' }, { text: 'c' }])} />);
    expect(screen.getByText(PASTE_CHIP.label(2))).toBeInTheDocument();
    expect(screen.getByText(PASTE_CHIP.label(1))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Pasted text 2,/ })).toBeInTheDocument();
  });
  it('a long prompt read back from a terminal chat folds, and Show all opens it', async () => {
    const long = Array.from({ length: 60 }, (_, i) => `log line ${i}`).join('\n');
    const { user } = renderWithIdx(<SentText text={long} />);
    expect(screen.getByText(/log line 30/)).not.toBeVisible(); // kept in the page, hidden, so find can count and open it (ticket 1713)
    await user.click(screen.getByRole('button', { name: PASTE_CHIP.showAll(60) }));
    expect(document.body.textContent).toContain('log line 59');
    await user.click(screen.getByRole('button', { name: PASTE_CHIP.copy }));
    expect(await navigator.clipboard.readText()).toBe(long);
  });
  it('a short message is the plain paragraph it was', () => {
    renderWithIdx(<SentText text="hello there" />);
    expect(screen.getByText('hello there').tagName).toBe('P');
    expect(screen.queryByRole('button')).toBeNull();
  });
  it('in the thread: the bubble holds the chip, and Copy session as Markdown still has every line', () => {
    const text = composeMessage('fix it', [{ text: code }]);
    const messages = [
      makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart(text)], ts: 1 }),
      makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', parts: [textPart('Done.')], ts: 2 }),
    ];
    renderWithIdx(<Transcript sessionId="s1" />, { state: { activeProjectId: 'p1', sessions: { s1: makeSession({ id: 's1', projectId: 'p1' }) }, messages: { s1: messages }, messagesLoad: { s1: { status: 'ready', error: null } } } });
    const bubble = document.querySelector('[data-bubble]') as HTMLElement;
    expect(within(bubble).getByText(PASTE_CHIP.label(40))).toBeInTheDocument();
    expect(bubble.textContent).not.toContain('const v7');
    expect(transcriptMarkdown('T', messages)).toContain('const v39 = 39;');
  });
});

describe('IDX-1183 UX-33: attached files in a plain message', () => {
  it('a message with only text and an attached file shows a chip with the file name, never the absolute path', () => {
    renderWithIdx(<SentText text={'check this one\n\n@/private/tmp/scratch/projects/checkout-app/README.md'} />);
    expect(screen.getByText('check this one')).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Attached files' })).toHaveTextContent('README.md');
    expect(document.body.textContent).not.toContain('/private/tmp');
  });
  it('a path-like line that is not an attachment is left alone', () => {
    renderWithIdx(<SentText text={'mail me at a@b.com about @team'} />);
    expect(screen.queryByRole('list', { name: 'Attached files' })).toBeNull();
    expect(screen.getByText('mail me at a@b.com about @team')).toBeInTheDocument();
  });
});

describe('a long paragraph folds by the lines it is drawn in', () => {
  const para = 'word '.repeat(900).trim();
  const fakeHeights = (scroll: number, client: number) => {
    const s = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollHeight');
    const c = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');
    Object.defineProperty(HTMLElement.prototype, 'scrollHeight', { configurable: true, get: () => scroll });
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => client });
    return () => {
      if (s) Object.defineProperty(HTMLElement.prototype, 'scrollHeight', s); else delete (HTMLElement.prototype as { scrollHeight?: number }).scrollHeight;
      if (c) Object.defineProperty(HTMLElement.prototype, 'clientHeight', c); else delete (HTMLElement.prototype as { clientHeight?: number }).clientHeight;
    };
  };
  it('clamps to the fold line count and offers Show all when the drawn text is taller; Show all opens it', async () => {
    const restore = fakeHeights(600, 160);
    try {
      const { user } = renderWithIdx(<SentText text={para} />);
      const p = screen.getByText(/^word word/);
      expect(p.style.webkitLineClamp || p.style.getPropertyValue('-webkit-line-clamp')).toBe(String(COMPOSER.userFoldLines));
      const more = screen.getByRole('button', { name: PASTE_CHIP.showMore });
      await user.click(more);
      expect(p.style.getPropertyValue('-webkit-line-clamp')).toBe('');
      expect(screen.getByRole('button', { name: PASTE_CHIP.showLess })).toBeInTheDocument();
    } finally { restore(); }
  });
  it('a short message has no Show all', () => {
    renderWithIdx(<SentText text="Push the branch." />);
    expect(screen.queryByRole('button', { name: PASTE_CHIP.showMore })).toBeNull();
  });
});
