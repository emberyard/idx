import { findPathsInText } from './links';

/*
 * ticket 152: a remark plugin that turns file paths in prose into link nodes marked `data-path`, so Markdown renders them
 * as FileLink (which checks the file exists before it becomes clickable). Text inside links, code and HTML is left alone.
 */

interface MdNode { type: string; value?: string; url?: string; children?: MdNode[]; data?: { hProperties?: Record<string, unknown> } }

const SKIP = new Set(['link', 'linkReference', 'inlineCode', 'code', 'html', 'definition', 'image', 'imageReference']);

function split(node: MdNode): MdNode[] {
  const text = node.value ?? '';
  const hits = findPathsInText(text);
  if (hits.length === 0) return [node];
  const out: MdNode[] = [];
  let at = 0;
  for (const h of hits) {
    if (h.start > at) out.push({ type: 'text', value: text.slice(at, h.start) });
    out.push({ type: 'link', url: h.path, data: { hProperties: { dataPath: h.path } }, children: [{ type: 'text', value: h.path }] });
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
