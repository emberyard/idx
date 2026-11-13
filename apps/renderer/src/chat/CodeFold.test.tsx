import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CODE_FOLD } from '#config';
import { foldMemory } from '../store/foldMemory';
import { FoldScopeContext } from '../ui/Fold';

vi.mock('shiki', () => ({
  createCssVariablesTheme: () => ({ name: 'idx' }),
  codeToHtml: vi.fn(async (code: string) => `<pre class="shiki"><code>${code.split('\n').map((l) => `<span class="line">${l}</span>`).join('')}</code></pre>`),
}));
const { Markdown } = await import('./Markdown');
const { DetailLevelContext, foldIdsOf, setAllFolds } = await import('./detailLevel');
const { codeFoldId, fencedCodeIds } = await import('./codeFold');

const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i + 1}`).join('\n');
const fenced = (n: number) => `Here:\n\n\`\`\`ts\n${lines(n)}\n\`\`\`\n`;
const shownLines = () => document.querySelectorAll('[data-testid=code-block] .line').length;

describe('diff gutter (IDX-1191)', () => {
  it('lifts the sign into a gutter and does not repeat it', async () => {
    const { withDiffGutter } = await import('./CodeBlock');
    const html = '<pre><code><span class="line diff-add"><span style="color:red">+added</span></span><span class="line diff-del"><span>-gone</span></span><span class="line">ctx</span></code></pre>';
    const out = withDiffGutter(html);
    expect(out).toContain('data-diff-gutter>+');
    expect(out).toContain('data-diff-gutter>−');
    expect(out).toContain('>added</span>');
    expect(out).toContain('>gone</span>');
    expect(out).not.toContain('+added');
    expect(out).not.toContain('-gone');
    expect(out).toContain('<span class="line">ctx</span>');
  });
});

beforeEach(() => { localStorage.clear(); foldMemory.clear('chat-1'); });

describe('IDX-253: long code blocks fold to a preview', () => {
  it('a short block never folds', async () => {
    render(<Markdown text={fenced(CODE_FOLD.minLines)} />);
    await waitFor(() => expect(shownLines()).toBe(CODE_FOLD.minLines));
    expect(document.querySelector('[data-code-fold]')).toBeNull();
  });

  it('a long block shows its first lines and "Show all N lines"; the header says how long it is', async () => {
    render(<Markdown text={fenced(87)} />);
    await waitFor(() => expect(shownLines()).toBe(CODE_FOLD.previewLines));
    const more = screen.getByRole('button', { name: 'Show all 87 lines' });
    expect(more).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByTestId('code-block')).toHaveTextContent('ts · 87 lines');
    expect(screen.getByTestId('code-block')).toHaveAttribute('data-folded');
  });

  it('Show all opens every line, Show fewer folds it again, and the footer keeps one tab stop', async () => {
    const user = userEvent.setup();
    render(<Markdown text={fenced(87)} />);
    await user.click(await screen.findByRole('button', { name: 'Show all 87 lines' }));
    await waitFor(() => expect(shownLines()).toBe(87));
    const fewer = screen.getByRole('button', { name: CODE_FOLD.copy.showFewer });
    expect(fewer).toHaveAttribute('aria-expanded', 'true');
    await user.click(fewer);
    await waitFor(() => expect(shownLines()).toBe(CODE_FOLD.previewLines));
  });

  it('Copy always copies the whole block, folded or not', async () => {
    const user = userEvent.setup();
    const write = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: write, readText: async () => '' }, configurable: true });
    render(<Markdown text={fenced(87)} />);
    await screen.findByRole('button', { name: 'Show all 87 lines' });
    await user.click(screen.getByRole('button', { name: 'Copy code' }));
    expect(write).toHaveBeenCalledWith(lines(87));
  });

  it('the choice is remembered with the chat, and survives the block being drawn again', async () => {
    const user = userEvent.setup();
    const tree = (
      <FoldScopeContext.Provider value="chat-1"><Markdown text={fenced(40)} /></FoldScopeContext.Provider>
    );
    const first = render(tree);
    await user.click(await screen.findByRole('button', { name: 'Show all 40 lines' }));
    expect(foldMemory.get('chat-1', codeFoldId(lines(40)))).toBe(true);
    first.unmount();
    render(tree);
    await waitFor(() => expect(shownLines()).toBe(40));
  });

  it('Detail level: Everything opens long blocks, Summary and Normal keep the preview; a click still wins', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<DetailLevelContext.Provider value="everything"><Markdown text={fenced(50)} /></DetailLevelContext.Provider>);
    await waitFor(() => expect(shownLines()).toBe(50));
    unmount();
    for (const level of ['normal', 'summary'] as const) {
      const r = render(<DetailLevelContext.Provider value={level}><Markdown text={fenced(50)} /></DetailLevelContext.Provider>);
      await waitFor(() => expect(shownLines()).toBe(CODE_FOLD.previewLines));
      r.unmount();
    }
    render(<DetailLevelContext.Provider value="everything"><Markdown text={fenced(50)} /></DetailLevelContext.Provider>);
    await user.click(await screen.findByRole('button', { name: CODE_FOLD.copy.showFewer }));
    await waitFor(() => expect(shownLines()).toBe(CODE_FOLD.previewLines));
  });

  it('Expand all / Collapse all reach long blocks: they are in the chat\'s fold ids', () => {
    const items = [{ kind: 'text', id: 't1', text: `${fenced(60)}\n${fenced(5)}`, streaming: false }] as never;
    expect(fencedCodeIds(`${fenced(60)}\n${fenced(5)}`)).toEqual([codeFoldId(lines(60))]);
    expect(foldIdsOf(items)).toEqual([codeFoldId(lines(60))]);
    setAllFolds('chat-1', items, true);
    expect(foldMemory.get('chat-1', codeFoldId(lines(60)))).toBe(true);
    setAllFolds('chat-1', items, false);
    expect(foldMemory.get('chat-1', codeFoldId(lines(60)))).toBe(false);
  });
});
