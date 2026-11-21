import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { layout, size } from '@idx/tokens';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ChatLinksProvider, clearExistsCache } from '../chat/ChatLinks';
import { clearPathLookupCache } from '../chat/pathLookup';
import type { PathInfo } from '../host/preload';
import { createFakeHost } from '../test/fakeHost';
import { getPreloadMock as pm } from '../test/preloadMock';
import { renderWithIdx } from '../test/render';
import { DEFAULT_PREFS, usePrefs } from '../theme/prefs';
import { placeFloating } from '../ui/floating';
import { LINK_TIP_GAP, linkActionsAlign, linkActionsClearance } from './LinkParts';

vi.mock('shiki', () => ({
  createCssVariablesTheme: () => ({ name: 'lab' }),
  codeToHtml: vi.fn(async (code: string) => `<pre class="shiki"><code>${code}</code></pre>`),
}));
const { Markdown } = await import('../chat/Markdown');

const CSS = readFileSync(join(process.cwd(), 'src/styles.css'), 'utf8');
const CHAT_LINKS = readFileSync(join(process.cwd(), 'src/chat/ChatLinks.tsx'), 'utf8');
const RUN_VIEW = readFileSync(join(process.cwd(), 'src/agentruns/RunView.tsx'), 'utf8');
const FILE = '/tmp/link-actions/src/links/LinkParts.tsx';

const box = (left: number, right: number, top = 40, height = 22): DOMRect => ({
  x: left, y: top, left, right, top, bottom: top + height, width: right - left, height, toJSON: () => ({}),
});

const renderReply = (text: string) => renderWithIdx(
  <div data-transcript-scroller>
    <ChatLinksProvider projectId="p1" root="/tmp/link-actions"><Markdown text={text} /></ChatLinksProvider>
  </div>,
  { client: createFakeHost() },
);

beforeEach(() => {
  usePrefs.getState().update({ ...DEFAULT_PREFS, linkMode: 'panel' });
  clearExistsCache();
  clearPathLookupCache();
  pm().pathInfo = vi.fn(async (paths: string[]) => paths.map((abs): PathInfo => ({ abs, kind: 'file' })));
});

describe('link action placement', () => {
  it('places a mid-line chip at the start, a line-end chip at the end, and a wrapped link back at the start', () => {
    expect(linkActionsAlign({ left: 200, right: 280 }, 64, { left: 0, right: 600 })).toBe('start');
    expect(linkActionsAlign({ left: 560, right: 600 }, 64, { left: 0, right: 600 })).toBe('end');
    expect(linkActionsAlign({ left: 0, right: 600 }, 64, { left: 0, right: 600 })).toBe('start');
    expect(linkActionsAlign({ left: 0, right: 40 }, 100, { left: 0, right: 50 })).toBe('start');
    expect(linkActionsAlign({ left: 0, right: 0 }, 0, { left: 0, right: 0 })).toBe('start');
  });

  it('lifts the path tip clear of the action bar', () => {
    const clearance = linkActionsClearance();
    const px = (value: string) => Number.parseFloat(value);
    expect(clearance).toBe(px(size['control-xs']) + px(size.spacing) + px(size.hairline) * 2 + px(size['focus-ring']) + px(size['focus-offset']) + px(size.spacing));
    expect(LINK_TIP_GAP).toBe(clearance + layout.floatOffset);
    expect(CHAT_LINKS).toContain('gap={LINK_TIP_GAP}');
    const anchor = { left: 200, top: 240, width: 120, height: 22 };
    const tip = { width: 180, height: 28 };
    const placed = placeFloating(anchor, tip, { side: 'top', align: 'center', viewport: { width: 1200, height: 800 }, gap: LINK_TIP_GAP });
    expect(placed.side).toBe('top');
    expect(placed.top + tip.height).toBe(anchor.top - LINK_TIP_GAP);
    expect(anchor.top - (placed.top + tip.height)).toBeGreaterThan(clearance);
  });

  it('the rendered bar follows that measure, and the stylesheet keeps it above the line', () => {
    renderReply('See https://github.com/emberyard/idx/pull/1129 once the reply continues.');
    const group = document.querySelector('[class~="group/link"]') as HTMLElement;
    const bar = group.querySelector('[data-link-actions]') as HTMLElement;
    const frame = group.closest('[data-transcript-scroller]') as HTMLElement;
    const place = (chip: DOMRect, barBox: DOMRect, frameBox: DOMRect) => {
      vi.spyOn(group, 'getBoundingClientRect').mockReturnValue(chip);
      vi.spyOn(bar, 'getBoundingClientRect').mockReturnValue(barBox);
      vi.spyOn(frame, 'getBoundingClientRect').mockReturnValue(frameBox);
      act(() => { window.dispatchEvent(new Event('resize')); });
    };
    place(box(560, 600), box(560, 624, 0, 32), box(0, 600, 0, 400));
    expect(bar).toHaveAttribute('data-align', 'end');
    place(box(200, 280), box(200, 264, 0, 32), box(0, 600, 0, 400));
    expect(bar).toHaveAttribute('data-align', 'start');
    place(box(0, 600), box(0, 64, 0, 32), box(0, 600, 0, 400));
    expect(bar).toHaveAttribute('data-align', 'start');

    expect(bar.className.split(/\s+/)).not.toContain('absolute');
    expect(bar.className.split(/\s+/)).not.toContain('left-full');
    expect(bar.textContent ?? '').not.toMatch(/once the/i);
    expect(group.nextSibling?.textContent ?? '').toMatch(/once the reply continues/);
    const rule = CSS.slice(CSS.indexOf('[data-link-actions]'));
    expect(rule).toContain('position: absolute');
    expect(rule).toContain('inset-block-end: calc(100% + var(--link-actions-gap))');
    expect(rule).toContain("inset-inline-end: 0");
    expect(rule).not.toMatch(/left:\s*100%|left-full|flip-block/);
  });

  it('keyboard reaches open and copy after the link, on every smart chip', async () => {
    const { user } = renderReply([
      'See https://github.com/emberyard/idx/pull/1129',
      'and https://github.com/emberyard/idx/issues/38',
      'and https://github.com/emberyard/idx/commit/abcdef1234567',
      'and https://github.com/emberyard/idx/tree/dev',
      'and https://github.com/emberyard/idx/blob/dev/apps/renderer/src/links/LinkParts.tsx#L29',
      'and https://github.com/emberyard/idx',
      'and https://acme.atlassian.net/browse/ACME-12',
      'and [the notes](https://example.com/docs) once the reply continues.',
    ].join(' '));
    const kinds = ['pr', 'issue', 'commit', 'branch', 'code', 'repo', 'ticket'];
    for (const kind of kinds) {
      const link = document.querySelector(`[data-smart-link="${kind}"]`);
      expect(link, kind).not.toBeNull();
      expect(link!.className.split(/\s+/), kind).toContain('focus-ring-inset');
      expect(link!.className.split(/\s+/), kind).not.toContain('focus-ring');
      expect(link!.closest('[class~="group/link"]')?.querySelector('[data-link-actions]'), kind).not.toBeNull();
    }
    const plain = screen.getByRole('link', { name: 'the notes' });
    const group = plain.closest('[class~="group/link"]');
    expect(plain.className.split(/\s+/)).toContain('focus-ring');
    expect(group?.querySelector('[data-link-actions]')).not.toBeNull();
    plain.focus();
    await user.tab();
    expect(group?.querySelector('[data-other-way]')).toHaveFocus();
    await user.tab();
    expect(group?.querySelector('[data-copy-link]')).toHaveFocus();
  });

  it('a resolved file path does not grow an action cluster over the words after it', async () => {
    renderReply(`Open ${FILE} once the notes are in.`);
    const file = await screen.findByRole('link', { name: FILE });
    expect(file).toHaveAttribute('data-file-link', FILE);
    expect(file.closest('[data-link-actions]')).toBeNull();
    expect(file.parentElement?.querySelector('[data-link-actions]')).toBeNull();
    expect(document.body.textContent).toMatch(/once the notes are in/);
  });

  it('a run result uses the same message body as the thread', () => {
    expect(RUN_VIEW).toContain('LazyMarkdown as Markdown');
    expect(RUN_VIEW).toContain('<Markdown text={result} />');
  });

  it('the other-way button still opens, including after the bar is measured', async () => {
    const { user } = renderReply('[doc](https://example.com/docs)');
    await waitFor(() => expect(screen.getByRole('button', { name: /^Open in my browser/ })).toBeInTheDocument());
    fireEvent(window, new Event('resize'));
    await user.click(screen.getByRole('button', { name: /^Open in my browser/ }));
    expect(pm().openExternal).toHaveBeenCalledWith('https://example.com/docs');
  });
});
