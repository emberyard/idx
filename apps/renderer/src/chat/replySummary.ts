import { stripInlineMarkdown } from './inlineMarkdown';

/** The folded row's one line: the reply's first sentence as plain words (markdown marks and list bullets off). */
export function replySummary(text: string): string {
  const first = text.split('\n').map((l) => l.replace(/^\s*(?:#{1,6}\s+|[-*+]\s+|\d+[.)]\s+|>\s*)/, '').trim()).find((l) => l !== '' && !/^(\x60{3}|~{3}|\|)/.test(l)) ?? '';
  const plain = stripInlineMarkdown(first);
  return /^(.+?[.!?])(\s|$)/.exec(plain)?.[1] ?? plain;
}
