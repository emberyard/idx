/**
 * Thinking text is markdown: Gemini opens each thought with a `**Subject**` heading. Chats saved before ticket 154 (and any
 * driver that still glues chunks) hold "...summary.**Heading**" on one line; put such a heading in its own paragraph.
 * Only a bold run that is a whole short line (heading-shaped) is moved.
 */
const HEADING = '\\*\\*[^*\\n]{1,120}\\*\\*(?=[ \\t]*(?:\\n|$))';
const GLUED = new RegExp(`([.!?:)"'])(${HEADING})`, 'g');
const SINGLE_BREAK = new RegExp(`([^\\n])\\n(${HEADING})`, 'g');

export function thinkingMarkdown(text: string): string {
  return text.replace(GLUED, '$1\n\n$2').replace(SINGLE_BREAK, '$1\n\n$2');
}
