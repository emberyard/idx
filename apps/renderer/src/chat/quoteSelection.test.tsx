import { act, fireEvent, screen } from '@testing-library/react';
import { useRef } from 'react';
import { describe, expect, it } from 'vitest';
import { QUOTE } from '#config';
import { Composer } from '../composer/Composer';
import { insertQuote } from '../composer/quote';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { QuoteSelection } from './QuoteSelection';

/** ticket 1879: quote the selected words of a reply into the message box, above the caret. */

describe('insertQuote', () => {
  it('goes above the caret line and keeps what is typed and where the caret was in it', () => {
    expect(insertQuote('a\nb', '', 0)).toEqual({ text: '> a\n> b\n\n', caret: 9 });
    const typed = 'first\nwhat about this';
    const r = insertQuote('one\n\ntwo', typed, typed.length);
    expect(r.text).toBe('first\n\n> one\n>\n> two\n\nwhat about this');
    expect(r.caret).toBe(r.text.length);
  });
});

const state = {
  activeProjectId: 'p1', view: 'chat' as const,
  projects: { p1: makeProject({ id: 'p1', kind: 'repo' }) },
  activeSessionByProject: { p1: 's1' },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1' }) },
};

function Page() {
  const scroller = useRef<HTMLDivElement>(null);
  return (
    <>
      <div ref={scroller}>
        <div data-quote-source><p data-testid="reply">The exact sentence.</p></div>
        <p data-testid="mine">my own words</p>
      </div>
      <QuoteSelection scroller={scroller} sessionId="s1" focused />
      <Composer />
    </>
  );
}
const select = (el: HTMLElement) => act(() => {
  const range = document.createRange();
  range.selectNodeContents(el);
  window.getSelection()!.removeAllRanges();
  window.getSelection()!.addRange(range);
  document.dispatchEvent(new Event('selectionchange'));
});
const frame = () => act(async () => { await new Promise((r) => requestAnimationFrame(() => r(null))); });

describe('QuoteSelection', () => {
  it('the button appears by a selection in a reply, does not take focus, and quotes above what is typed', async () => {
    const { user } = renderWithIdx(<Page />, { state });
    const box = screen.getByRole('textbox', { name: 'Message' });
    await user.type(box, 'why?');
    expect(screen.queryByTestId('quote-button')).toBeNull();
    select(screen.getByTestId('reply'));
    const button = screen.getByTestId('quote-button');
    expect(document.activeElement).toBe(box);
    expect(fireEvent.mouseDown(button)).toBe(false);
    fireEvent.click(button);
    await frame();
    expect(box).toHaveValue('> The exact sentence.\n\nwhy?');
    expect(document.activeElement).toBe(box);
    expect(screen.queryByTestId('quote-button')).toBeNull();
  });

  it('nothing for a selection outside a reply', () => {
    renderWithIdx(<Page />, { state });
    select(screen.getByTestId('mine'));
    expect(screen.queryByTestId('quote-button')).toBeNull();
  });

  it('works by key, and from the right-click menu', async () => {
    renderWithIdx(<Page />, { state });
    const box = screen.getByRole('textbox', { name: 'Message' });
    select(screen.getByTestId('reply'));
    fireEvent.keyDown(window, { key: "'", code: 'Quote', metaKey: true });
    await frame();
    expect(box).toHaveValue('> The exact sentence.\n\n');
    select(screen.getByTestId('reply'));
    expect(fireEvent.contextMenu(screen.getByTestId('reply'))).toBe(false);
    fireEvent.click(await screen.findByRole('menuitem', { name: new RegExp(QUOTE.menuQuote) }));
    await frame();
    expect((box as HTMLTextAreaElement).value.match(/> The exact sentence\./g)).toHaveLength(2);
  });
});
