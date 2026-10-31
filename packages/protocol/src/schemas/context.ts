import { z } from 'zod';
import { CHAT_MEMORY } from '../config.js';
import { Id, ProjectId } from './entities.js';

/*
 * IDX-460 A1/A2: the chat memory record. The interface IDX-625 hands to later work (hand-off A3, labels, orchestration):
 * `context.read(chatId | projectId)` and `context.append(chatId, entry)`. Nothing CLI-specific crosses it.
 * Every entry names its source; an entry without one cannot be built (the schema requires it).
 */

export const ContextKind = z.enum(CHAT_MEMORY.kinds);
export type ContextKind = z.infer<typeof ContextKind>;
export const ContextOrigin = z.enum(CHAT_MEMORY.origins);
export type ContextOrigin = z.infer<typeof ContextOrigin>;
export const ContextSourceKind = z.enum(CHAT_MEMORY.sourceKinds);

/** Where an entry came from. `messageId` is the chat message to jump to (absent for a git label or a line the person typed). */
export const ContextSource = z.object({
  kind: ContextSourceKind,
  /** The id of the source row: a message id, a tool call id, a permission id, a label name (`branch`), or `you`. */
  id: z.string().min(1).max(400),
  messageId: z.string().min(1).max(400).optional(),
  /** user / assistant / tool / system: who wrote the source message. */
  role: z.string().max(20).optional(),
  /** When the source was written (the message's or the approval's time). */
  ts: z.number().int(),
}).strict();
export type ContextSource = z.infer<typeof ContextSource>;

/** Small facts beside the text (file counts, a command's outcome, an open item's status). */
export const ContextDetail = z.object({
  path: z.string().max(2_000).optional(),
  add: z.number().int().nonnegative().optional(),
  del: z.number().int().nonnegative().optional(),
  outcome: z.enum(['ok', 'failed', 'none']).optional(),
  status: z.string().max(40).optional(),
  url: z.string().max(400).optional(),
}).strict();
export type ContextDetail = z.infer<typeof ContextDetail>;

export const ContextEntry = z.object({
  id: Id,
  sessionId: Id,
  projectId: ProjectId,
  kind: ContextKind,
  text: z.string().min(1).max(CHAT_MEMORY.appendMaxChars),
  detail: ContextDetail.optional(),
  source: ContextSource,
  origin: ContextOrigin,
  pinned: z.boolean(),
  /** When IDX (or the person) last wrote this line. */
  writtenAt: z.number().int(),
}).strict();
export type ContextEntry = z.infer<typeof ContextEntry>;

/** One chat's record, or a project's roll-up (the union of its chats' records, newest first, open items once per source). */
export const ContextRecord = z.object({
  scope: z.enum(['chat', 'project']),
  id: Id,
  entries: z.array(ContextEntry),
  /** Newest write in the record; null = nothing recorded yet. */
  updatedAt: z.number().int().nullable(),
  /** Project scope: the chats the entries come from (id and title), so each line can name its chat. */
  chats: z.array(z.object({ sessionId: Id, title: z.string() }).strict()).optional(),
}).strict();
export type ContextRecord = z.infer<typeof ContextRecord>;

export const ContextReadParams = z.union([
  z.object({ chatId: Id }).strict(),
  z.object({ projectId: ProjectId }).strict(),
]);
export type ContextReadParams = z.infer<typeof ContextReadParams>;

/** A line the person (or a later feature) adds. `messageId` ties it to a message of that chat (e.g. "this was a decision"). */
export const ContextAppendParams = z.object({
  chatId: Id,
  entry: z.object({
    kind: ContextKind,
    text: z.string().trim().min(1).max(CHAT_MEMORY.appendMaxChars),
    messageId: z.string().min(1).max(400).optional(),
    pinned: z.boolean().optional(),
  }).strict(),
}).strict();
export type ContextAppendParams = z.infer<typeof ContextAppendParams>;

export const ContextUpdateParams = z.object({
  entryId: Id,
  text: z.string().trim().min(1).max(CHAT_MEMORY.appendMaxChars).optional(),
  pinned: z.boolean().optional(),
}).strict();
export type ContextUpdateParams = z.infer<typeof ContextUpdateParams>;

export const ContextChanged = z.object({ sessionId: Id, projectId: ProjectId }).strict();
export type ContextChanged = z.infer<typeof ContextChanged>;

/** IDX-460 A3: the hand-off pack for "Fork to another CLI". Quotes only; `chars` never exceeds `budget`. */
export const ForkPack = z.object({
  chatId: Id,
  text: z.string(),
  chars: z.number().int().nonnegative(),
  budget: z.number().int().positive(),
  /** Record lines and verbatim turns that made it in, and the turns left out to fit. */
  entries: z.number().int().nonnegative(),
  turns: z.number().int().nonnegative(),
  omittedTurns: z.number().int().nonnegative(),
  transcriptPath: z.string().nullable(),
}).strict();
export type ForkPack = z.infer<typeof ForkPack>;

const ForkPeer = z.object({ sessionId: Id, title: z.string(), kind: z.string(), at: z.number().int() }).strict();
/** A chat's fork links: the chat it was forked from (if any) and the chats forked from it, newest first. */
export const ForkLinks = z.object({ parent: ForkPeer.nullable(), children: z.array(ForkPeer) }).strict();
export type ForkLinks = z.infer<typeof ForkLinks>;
