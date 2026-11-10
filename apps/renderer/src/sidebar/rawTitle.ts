import { asksOf } from './aboutLine';
import type { Message, Session } from '../host/rpc';

/**
 * ticket 1176 (SB11): a chat from a CLI that never named it carries its worktree or branch id as the title ('idx/1b050a5dd503 · unsaved').
 * The row shows the first words of what was asked instead; with nothing asked yet it shows the id cut in the middle ('idx/1b05…d503').
 * The full id stays in the row's hover text.
 */
const RAW_ID = /^[\w.-]+\/[0-9a-f]{8,}(?:\s*·.*)?$/i;
export const isRawId = (title: string): boolean => RAW_ID.test(title.trim());

/** First `n` words, never cut inside a word. */
export const firstWords = (text: string, n = 6): string => {
  const w = text.split(/\s+/).filter(Boolean);
  return w.length <= n ? w.join(' ') : `${w.slice(0, n).join(' ')}…`;
};

/** Middle ellipsis for an id: the head and the last four characters. */
export const middleCut = (id: string, head = 8, tail = 4): string => (id.length <= head + tail + 1 ? id : `${id.slice(0, head)}…${id.slice(-tail)}`);

export function rowTitleFor(session: Pick<Session, 'preview' | 'titleFull'>, named: string, messages: readonly Message[] | undefined): string {
  if (!isRawId(named)) return named;
  const ask = asksOf(session, messages)[0];
  return ask ? firstWords(ask) : middleCut(named.split(/\s*·/)[0]!.trim());
}
