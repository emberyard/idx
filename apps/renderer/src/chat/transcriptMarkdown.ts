import { SESSION_COPY } from '#config';
import type { Message } from '../host/rpc';
import { buildTimeline, type TimelineItem, type WorkEntry } from './timeline';
import { hideSecrets, hideSecretsIn } from '@idx/protocol/secret-mask';

export interface MarkdownOptions {
  /** Include the commands run, files edited and their results (long ones cut). Default: the conversation only. */
  tools?: boolean;
  /** Only the last N turns (a prompt and everything the agent did until the next prompt). */
  lastTurns?: number;
}

const cut = (s: string, max: number): string => (s.length <= max ? s : `${s.slice(0, max)}${SESSION_COPY.copy.cut(s.length - max)}`);
const fence = (s: string): string => {
  const longest = Math.max(2, ...[...s.matchAll(/`+/g)].map((m) => m[0].length));
  const f = '`'.repeat(longest + 1);
  return `${f}\n${s}\n${f}`;
};
/** Ticket 1909: hidden before the cut; older rows still hold what was typed. */
const inputText = (v: unknown): string => { const h = hideSecretsIn(v); return typeof h === 'string' ? h : JSON.stringify(h, null, 2) ?? ''; };

function toolBlock(e: WorkEntry): string | null {
  if (e.kind !== 'tool') return null;
  const c = e.call;
  const parts = [`**${c.name}**${c.isError ? ' (failed)' : ''}`];
  const input = inputText(c.input);
  if (input && input !== '{}') parts.push(fence(cut(input, SESSION_COPY.toolInputMaxChars)));
  if (c.output) parts.push(fence(cut(hideSecrets(c.output), SESSION_COPY.toolOutputMaxChars)));
  return parts.join('\n\n');
}

function toolItems(item: TimelineItem): string[] {
  const entries: WorkEntry[] = item.kind === 'work' ? item.entries : item.kind === 'agent' ? [{ kind: 'tool', call: item.call }, ...item.steps] : [];
  return entries.map(toolBlock).filter((b): b is string => b !== null);
}

/**
 * The conversation as markdown: prompts (with image paths) and answers. Tool work is left out unless `tools` is on
 * (inputs and outputs cut to SESSION_COPY limits). `lastTurns` keeps only the newest N turns.
 */
export function transcriptMarkdown(title: string, messages: readonly Message[], assistant = 'Claude', opts: MarkdownOptions = {}): string {
  const blocks: string[] = [`# ${title}`];
  let speaker: 'user' | 'assistant' | null = null;
  let items = buildTimeline(messages, false);
  if (opts.lastTurns !== undefined) {
    const prompts = items.flatMap((it, i) => (it.kind === 'user' && !it.queued ? [i] : []));
    const from = prompts[Math.max(0, prompts.length - Math.max(1, opts.lastTurns))];
    if (from !== undefined) items = items.slice(from);
  }
  for (const item of items) {
    if (item.kind === 'user' && !item.queued) {
      blocks.push('## You');
      if (item.text.trim()) blocks.push(item.text.trim());
      for (const p of item.images) blocks.push(`![screenshot](${p})`);
      speaker = 'user';
    } else if (item.kind === 'shell') {
      // ticket 357: a command the person ran themselves is part of the conversation they had, tools on or off.
      blocks.push('## You ran', fence(cut(`$ ${item.part.command}${item.part.output ? `\n${item.part.output.replace(/\n$/, '')}` : ''}`, SESSION_COPY.toolOutputMaxChars)));
      speaker = 'user';
    } else if (item.kind === 'text') {
      if (speaker !== 'assistant') blocks.push(`## ${assistant}`);
      blocks.push(item.text.trim());
      speaker = 'assistant';
    } else if (opts.tools === true && (item.kind === 'work' || item.kind === 'agent')) {
      const tools = toolItems(item);
      if (tools.length === 0) continue;
      if (speaker !== 'assistant') blocks.push(`## ${assistant}`);
      blocks.push(...tools);
      speaker = 'assistant';
    }
  }
  return `${hideSecrets(blocks.join('\n\n'))}\n`;
}

/** The newest finished answer as markdown, or null while none exists. */
export function lastAnswerMarkdown(messages: readonly Message[]): string | null {
  const item = buildTimeline(messages, false).findLast((i) => i.kind === 'text' && i.answer);
  return item?.kind === 'text' && item.answer ? item.answer.markdown : null;
}
