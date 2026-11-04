import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { localImageUrl } from '../chat/markdownBase';
import { getPreloadMock as pm } from '../test/preloadMock';
import { renderWithIdx } from '../test/render';
import { MarkdownPage } from './MarkdownPage';

// The markdown renderer is a lazy chunk: load it first so a cold import never races findBy's timeout.
const { preloadMarkdown } = await import('../chat/LazyMarkdown');
await preloadMarkdown();

const HOSTILE = [
  '# Title',
  '<script>window.__pwned = 1</script>',
  '<img src=x onerror="window.__pwned = 2">',
  '<iframe src="https://evil.example"></iframe>',
  '[click me](javascript:alert(1))',
  '[data link](data:text/html;base64,PHNjcmlwdD4=)',
  '[tab trick](java\tscript:alert(1))',
  '[web](https://example.com/x)',
  '![local](./pics/a%20b.png)',
  '![remote](https://evil.example/t.png)',
].join('\n\n');

describe('IDX-917: a markdown file is shown as a sanitised page', () => {
  it('renders structure: headings, lists, tables, code', async () => {
    renderWithIdx(<MarkdownPage path="/n/a.md" text={'# Top\n\n- one\n- two\n\n| h | v |\n|---|---|\n| 1 | 2 |\n\n```ts\nconst x = 1;\n```\n'} />);
    expect(await screen.findByRole('heading', { name: 'Top' })).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(screen.getByTestId('markdown-preview')).toHaveClass('prose-page');
  });
  it('never builds script, iframe or event handlers from the file; hostile tags show as text', async () => {
    const { container } = renderWithIdx(<MarkdownPage path="/n/a.md" text={HOSTILE} />);
    await screen.findByRole('heading', { name: 'Title' });
    expect(container.querySelector('script, iframe, object, embed')).toBeNull();
    expect(container.querySelector('[onerror], [onclick], [onload]')).toBeNull();
    expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined();
  });
  it('drops javascript: and data: links (no anchor, no href); web links keep a plain https href', async () => {
    const { container } = renderWithIdx(<MarkdownPage path="/n/a.md" text={HOSTILE} />);
    await screen.findByRole('heading', { name: 'Title' });
    const hrefs = [...container.querySelectorAll('a')].map((a) => a.getAttribute('href') ?? '');
    expect(hrefs.some((h) => /^\s*(javascript|data|vbscript):/i.test(h.replace(/[\u0000- ]/g, '')))).toBe(false);
    expect(hrefs).toContain('https://example.com/x');
    expect(screen.getByText('click me').closest('a')).toBeNull();
  });
  it('a web link does not navigate the window: the click is cancelled and the default browser is asked to open it', async () => {
    const { user } = renderWithIdx(<MarkdownPage path="/n/a.md" text="[web](https://example.com/x)" />);
    const a = await screen.findByRole('link', { name: 'web' });
    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    a.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    void user;
    expect(pm().openExternal).toHaveBeenCalledWith('https://example.com/x');
  });
  it('a relative picture is looked up beside the file; a remote picture is not loaded', async () => {
    const { container } = renderWithIdx(<MarkdownPage path="/Users/r/notes/a.md" text={HOSTILE} />);
    await screen.findByRole('heading', { name: 'Title' });
    const srcs = [...container.querySelectorAll('img')].map((i) => i.getAttribute('src'));
    expect(srcs).toEqual([expect.stringMatching(/^idx-file:\/\/local\/Users\/r\/notes\/pics\/a%20b\.png$/)]);
  });
});

describe('IDX-917 localImageUrl', () => {
  it.each([
    ['./pics/a.png', 'idx-file://local/n/d/pics/a.png'],
    ['../a.png', 'idx-file://local/n/a.png'],
    ['../../../../a.png', 'idx-file://local/a.png'],
    ['/abs/x y.png', 'idx-file://local/abs/x%20y.png'],
    ['pics/a%20b.png?raw=1#x', 'idx-file://local/n/d/pics/a%20b.png'],
  ])('%s', (src, url) => { expect(localImageUrl('/n/d', src)).toBe(url); });
  it.each(['https://x/a.png', 'http://x/a.png', 'data:image/png;base64,AA', '//x/a.png', 'javascript:alert(1)', '', undefined])('%s is not local', (src) => {
    expect(localImageUrl('/n/d', src)).toBeNull();
  });
});
