import type { Message } from '../host/rpc';
import { buildTimeline } from './timeline';

/** The conversation as markdown: prompts (with image paths) and answers; tool work is left out. */
export function transcriptMarkdown(title: string, messages: readonly Message[], assistant = 'Claude'): string {
  const blocks: string[] = [`# ${title}`];
  let speaker: 'user' | 'assistant' | null = null;
  for (const item of buildTimeline(messages, false)) {
    if (item.kind === 'user') {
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
