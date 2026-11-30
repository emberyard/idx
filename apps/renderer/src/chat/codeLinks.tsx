import { CHAT_LINKS } from '#config';
import { type MouseEvent, type RefObject, useContext, useEffect, useState } from 'react';
import { preload } from '../host/preload';
import { pathWithLine, splitTarget } from '../files/openFile';
import { onLinkClick, useLinkMenuEntries } from '../links/LinkParts';
import { DropdownMenu } from '../ui';
import { KnownPathsContext, pathLinkMenu, type ResolvedPath, useChatLinks } from './ChatLinks';
import { findLinksInText, wholeSpanPath } from './linkDetect';
import { fileHref } from './links';

/*
 * ticket 634: links inside a code block of an answer. Each highlighted line is read on its own; a URL, or a path main says is a
 * readable file or folder, is wrapped in an <a> after Shiki has painted (the longest real path wins, so a line that is one
 * path with spaces is one link). Clicks are handled once on the block: the same gestures as every other chat link.
 */

/** ticket 1331: the one link look, in a code block too: the link colour, an underline only on hover. */
const LINK_CLASS = 'code-link cursor-pointer text-accent-text no-underline underline-offset-2 hover:underline [&_*]:text-accent-text';
/** The HTML each block was linked for: React keeps the inner HTML while it is unchanged, so linking runs once per paint. */
const linkedFor = new WeakMap<Element, string>();

interface Cand { line: number; start: number; end: number; kind: 'web' | 'file'; value: string }

/** A DOM range over [start, end) of an element's text. */
function textRange(el: Element, start: number, end: number): Range | null {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  let at = 0;
  let began = false;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const len = n.textContent?.length ?? 0;
    if (!began && start <= at + len) { range.setStart(n, start - at); began = true; }
    if (began && end <= at + len) { range.setEnd(n, end - at); return range; }
    at += len;
  }
  return null;
}

export function codeCandidates(lines: readonly string[]): Cand[] {
  const out: Cand[] = [];
  lines.forEach((text, line) => {
    const whole = wholeSpanPath(text);
    if (whole !== null) {
      const lead = text.length - text.trimStart().length;
      out.push({ line, start: lead, end: lead + text.trim().length, kind: 'file', value: whole });
    }
    for (const h of findLinksInText(text, 'code')) out.push({ line, start: h.start, end: h.end, kind: h.kind, value: h.value });
  });
  return out.slice(0, CHAT_LINKS.maxCodeBlockCandidates);
}

/** Longest first, never overlapping on a line. */
export function pickLinks<T extends Cand>(found: readonly T[]): T[] {
  const chosen: T[] = [];
  for (const c of [...found].sort((a, b) => (b.end - b.start) - (a.end - a.start))) {
    if (!chosen.some((x) => x.line === c.line && c.start < x.end && c.end > x.start)) chosen.push(c);
  }
  return chosen;
}

type Menu = { anchor: HTMLAnchorElement; kind: 'web' | 'file' | 'dir'; value: string };

export function useCodeLinks(body: RefObject<HTMLDivElement | null>, html: string | null, enabled: boolean) {
  const links = useChatLinks();
  const known = useContext(KnownPathsContext);
  const [menu, setMenu] = useState<Menu | null>(null);
  useEffect(() => {
    const root = body.current;
    if (!enabled || !links || !root || html === null || linkedFor.get(root) === html) return;
    let live = true;
    const lineEls = [...root.querySelectorAll('.line')];
    const cands = codeCandidates(lineEls.map((l) => l.textContent ?? ''));
    if (cands.length === 0) { linkedFor.set(root, html); return; }
    void Promise.all(cands.map((c) => (c.kind === 'web' ? Promise.resolve(null) : links.resolve(c.value, known).catch(() => null)))).then((rs) => {
      if (!live || body.current !== root || linkedFor.get(root) === html) return;
      const real = cands.map((c, i) => ({ ...c, r: rs[i] ?? null })).filter((c) => c.kind === 'web' || c.r !== null);
      // Wrap from the end of each line backwards, so earlier offsets stay true.
      for (const c of pickLinks(real).sort((a, b) => a.line - b.line || b.start - a.start)) {
        const el = lineEls[c.line];
        const range = el ? textRange(el, c.start, c.end) : null;
        if (!range) continue;
        const a = document.createElement('a');
        a.className = LINK_CLASS;
        a.dataset['codeLink'] = '';
        if (c.kind === 'web') { a.href = c.value; a.dataset['webLink'] = ''; a.dataset['url'] = c.value; a.title = c.value; }
        else {
          const r = c.r as ResolvedPath;
          a.href = fileHref(r.abs);
          a.dataset['fileLink'] = r.abs;
          a.dataset['linkKind'] = r.kind;
          a.dataset['target'] = pathWithLine(r);
          a.title = r.abs;
        }
        a.append(range.extractContents());
        range.insertNode(a);
      }
      linkedFor.set(root, html);
    });
    return () => { live = false; };
  }, [body, html, enabled, links, known]);

  const anchorOf = (e: MouseEvent): HTMLAnchorElement | null => (e.target instanceof Element ? e.target.closest<HTMLAnchorElement>('a[data-code-link]') : null);
  const bodyProps = links && enabled ? {
    onClick: (e: MouseEvent<HTMLDivElement>) => {
      const a = anchorOf(e);
      if (!a) return;
      e.preventDefault();
      const url = a.dataset['url'];
      if (url !== undefined) { onLinkClick(url, links.openInPanel)(e as unknown as MouseEvent<HTMLAnchorElement>); return; }
      if (a.dataset['linkKind'] === 'dir') { links.openFolder(a.dataset['fileLink'] ?? '', { outside: e.metaKey }); return; }
      links.openFile(a.dataset['target'] ?? '', { other: e.metaKey, by: e.detail === 0 ? 'keyboard' : 'mouse' });
    },
    onContextMenu: (e: MouseEvent<HTMLDivElement>) => {
      const a = anchorOf(e);
      if (!a) return;
      e.preventDefault();
      const url = a.dataset['url'];
      setMenu(url !== undefined ? { anchor: a, kind: 'web', value: url } : { anchor: a, kind: a.dataset['linkKind'] === 'dir' ? 'dir' : 'file', value: a.dataset['target'] ?? '' });
    },
  } : {};
  const menuEl = menu ? <CodeLinkMenu menu={menu} onClose={() => setMenu(null)} /> : null;
  return { bodyProps, menuEl };
}

function CodeLinkMenu({ menu, onClose }: { menu: Menu; onClose: () => void }) {
  const links = useChatLinks();
  const web = useLinkMenuEntries(menu.kind === 'web' ? menu.value : '', links?.openInPanel);
  const abs = splitTarget(menu.value).abs;
  const entries = menu.kind === 'web' ? web : !links ? [] : menu.kind === 'dir' ? links.folderMenu(menu.value)
    : pathLinkMenu(abs, () => { links.openFile(menu.value, { way: 'idx' }); }, () => { links.openFile(menu.value, { way: 'editor' }); }, menu.value);
  const anchorRef = { current: menu.anchor };
  return <DropdownMenu label={menu.anchor.title || menu.value} entries={entries} anchorRef={anchorRef} open onOpenChange={(o) => { if (!o) onClose(); }} />;
}
