import type { Message } from '../host/rpc';
import { buildTimeline } from './timeline';

/** The conversation as markdown: prompts (with image paths) and answers; tool work is left out. */
export function transcriptMarkdown(title: string, messages: readonly Message[], assistant = 'Claude'): string {
  const blocks: string[] = [`# ${title}`];
  let speaker: 'user' | 'assistant' | null = null;
  for (const item of buildTimeline(messages, false)) {
    if (item.kind === 'user' && !item.queued) {
      blocks.push('## You');
      if (item.text.trim()) blocks.push(item.text.trim());
      for (const p of item.images) blocks.push(`![screenshot](${p})`);
      speaker = 'user';
    } else if (item.kind === 'text') {
      if (speaker !== 'assistant') blocks.push(`## ${assistant}`);
      blocks.push(item.text.trim());
      speaker = 'assistant';
    }
  }
  return `${blocks.join('\n\n')}\n`;
}

/** The newest finished answer as markdown, or null while none exists. */
export function lastAnswerMarkdown(messages: readonly Message[]): string | null {
  const item = buildTimeline(messages, false).findLast((i) => i.kind === 'text' && i.answer);
  return item?.kind === 'text' && item.answer ? item.answer.markdown : null;
}
