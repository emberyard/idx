import { chatHref, chatIdFromHref, chatTextParts, mayNameAChat } from '#config';

/*
 * ticket 1884: a remark plugin for answers: a chat named as a bare `idx://chat/<id>` address or a bare id becomes a link node, so it is
 * drawn as the same chip a Markdown chat link gets, and an id written again right after its link is dropped (one chip, not two names).
 * A bare id is marked `data-bare`: it is a chip only if it is a chat known here. Code is left alone.
 */

interface MdNode { type: string; value?: string; url?: string; children?: MdNode[]; data?: { hProperties?: Record<string, unknown> } }

const SKIP = new Set(['link', 'linkReference', 'inlineCode', 'code', 'html', 'definition', 'image', 'imageReference']);

function split(node: MdNode): MdNode[] {
  const text = node.value ?? '';
  if (!mayNameAChat(text)) return [node];
  return chatTextParts(text, () => true).map((p): MdNode => (p.kind === 'text'
    ? { type: 'text', value: p.raw }
    : { type: 'link', url: chatHref(p.id)!, ...(p.bare ? { data: { hProperties: { dataBare: true } } } : {}), children: [{ type: 'text', value: p.bare ? p.raw : p.label ?? chatHref(p.id)! }] }));
}

/** The text after a chat link without the same id written again (a space or one line break between them). */
function dropRepeat(link: MdNode | undefined, next: MdNode): MdNode {
  const id = link?.type === 'link' && !link.data ? chatIdFromHref(link.url) : null;
  if (id === null || next.type !== 'text') return next;
  const again = new RegExp(`^\\s+${id}(?![A-Za-z0-9_\\-\\/])`, 'i');
  return { ...next, value: (next.value ?? '').replace(again, '') };
}

function walk(node: MdNode): void {
  if (!node.children || SKIP.has(node.type)) return;
  const kids = node.children;
  node.children = kids.map((c, i) => dropRepeat(kids[i - 1], c)).flatMap((c) => (c.type === 'text' ? split(c) : (walk(c), [c])));
}

export function remarkChatRefs() {
  return (tree: unknown) => { walk(tree as MdNode); };
}
