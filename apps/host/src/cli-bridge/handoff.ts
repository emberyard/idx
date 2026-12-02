import { stat } from 'node:fs/promises';
import { basename } from 'node:path';
import { CURSOR_CLI } from '@idx/protocol/config';
import { MASTER_HANDOFF as H } from '@idx/protocol/config-master';
import type { Message, ModelInfo } from '@idx/protocol/schemas';

/**
 * IDX-1587 (hand-off): the pure parts of passing a coordinator chat's attachments on and of checking the model a coordinator chose.
 * Nothing here reads a path from a model: an attachment is named by an id the host derives again, each time, from the caller's OWN stored
 * messages (a picture is an `image` part of a user message; any other file is the trailing `@path` line the composer adds to the text).
 */

export type AttachmentKind = 'picture' | 'file';
export interface AttachmentCandidate { id: string; name: string; kind: AttachmentKind; path: string; at: number }
export interface AttachmentRow extends AttachmentCandidate { size: number | null; present: boolean }
export type StatFn = (path: string) => Promise<{ size: number; file: boolean } | null>;

export const defaultStat: StatFn = async (path) => {
  try { const s = await stat(path); return { size: s.size, file: s.isFile() }; } catch { return null; }
};

/** The composer's own mention: one `@path` per line, `@` inside a path encoded, CR and LF removed (apps/renderer `session.send`). */
export const mentionOf = (path: string): string => `@${path.replace(/[\r\n]/g, '').replace(/@/g, '%40')}`;
export const mentionsText = (paths: readonly string[]): string => paths.map(mentionOf).join('\n');

/** The trailing block of `@/absolute/path` lines of a user message's text, decoded. Mentions typed inside a sentence are not attachments. */
export function trailingMentions(text: string): string[] {
  const lines = text.replace(/\s+$/, '').split('\n');
  const out: string[] = [];
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!;
    if (!line.startsWith('@/')) break;
    out.unshift(line.slice(1).replace(/%40/g, '@'));
  }
  return out;
}

/** Every attachment of the user messages in `messages` (oldest first), newest last. Ids are `<message id>:p<n>` (picture) and `<message id>:f<n>` (file). */
export function attachmentCandidates(messages: readonly Message[]): AttachmentCandidate[] {
  const out: AttachmentCandidate[] = [];
  for (const m of messages) {
    if (m.role !== 'user') continue;
    let p = 0;
    for (const part of m.parts) if (part.type === 'image') { out.push({ id: `${m.id}:p${p}`, name: basename(part.path), kind: 'picture', path: part.path, at: m.ts }); p += 1; }
    const text = m.parts.flatMap((x) => (x.type === 'text' ? [x.text] : [])).join('\n');
    let f = 0;
    for (const path of trailingMentions(text)) { out.push({ id: `${m.id}:f${f}`, name: basename(path), kind: 'file', path, at: m.ts }); f += 1; }
  }
  return out;
}

export async function withFacts(list: readonly AttachmentCandidate[], stater: StatFn): Promise<AttachmentRow[]> {
  return Promise.all(list.map(async (c) => {
    const s = await stater(c.path);
    return { ...c, size: s?.file ? s.size : null, present: s?.file === true };
  }));
}

/** Does this model of Cursor bill per token? (Included = the patterns of `CURSOR_CLI`; the router row is never included.) */
export function cursorBilled(model: Pick<ModelInfo, 'value' | 'displayName'>): boolean {
  if (CURSOR_CLI.routerModelIds.includes(model.value)) return true;
  return !CURSOR_CLI.includedModelPatterns.some((p) => new RegExp(p, 'i').test(model.value) || new RegExp(p, 'i').test(model.displayName));
}

export const takesNoPictures = (cli: string): boolean => H.attachments.noPictures.includes(cli);
