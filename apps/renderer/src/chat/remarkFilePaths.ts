import { findLinksInText } from './linkDetect';

/*
 * ticket 152 / ticket 634: a remark plugin that turns paths and URLs in prose into link nodes. A path is marked `data-path`, so
 * Markdown renders it as FileLink (a link only once main says the file or folder is there); a URL is a plain web link.
 * Text inside links, HTML and code is left alone here (inline code and code blocks are linked by Markdown / CodeBlock).
 */

interface MdNode { type: string; value?: string; url?: string; children?: MdNode[]; data?: { hProperties?: Record<string, unknown> } }

const SKIP = new Set(['link', 'linkReference', 'inlineCode', 'code', 'html', 'definition', 'image', 'imageReference']);

function split(node: MdNode): MdNode[] {
  const text = node.value ?? '';
  const hits = findLinksInText(text, 'prose');
  if (hits.length === 0) return [node];
  const out: MdNode[] = [];
  let at = 0;
  for (const h of hits) {
    if (h.start > at) out.push({ type: 'text', value: text.slice(at, h.start) });
    const shown = text.slice(h.start, h.end);
    out.push(h.kind === 'web'
      ? { type: 'link', url: h.value, children: [{ type: 'text', value: shown }] }
      : { type: 'link', url: '', data: { hProperties: { dataPath: h.value } }, children: [{ type: 'text', value: shown }] });
    at = h.end;
  }
  if (at < text.length) out.push({ type: 'text', value: text.slice(at) });
  return out;
}

function walk(node: MdNode): void {
  if (!node.children || SKIP.has(node.type)) return;
  node.children = node.children.flatMap((c) => (c.type === 'text' ? split(c) : (walk(c), [c])));
}

export function remarkFilePaths() {
  return (tree: unknown) => { walk(tree as MdNode); };
}
