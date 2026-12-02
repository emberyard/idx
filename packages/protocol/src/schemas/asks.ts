import { z } from 'zod';
import { ASK_STATES, DECISION_WHO, FRESH_BLOCKS, FRESH_REASONS, MASTER_ASKS as A, MASTER_DECISIONS as D } from '../config-master-memory.js';
import { Id } from './entities.js';

/**
 * IDX-1591: the asks list of a coordinator chat (the CEO or a Team Lead): what the person asked, whether it was handed to a Worker, whether it was
 * answered. IDX-1608: the decisions note and the fresh start. Every row is written by the coordinator through its tools (or by the person from the
 * window); the app parses nothing and makes no model call. The one text kept is the person's own words, clipped (their message is already stored in the chat).
 */
export const AskState = z.enum(ASK_STATES);
export const DecisionWho = z.enum(DECISION_WHO);
export const FreshReason = z.enum(FRESH_REASONS);
export const FreshBlock = z.enum(FRESH_BLOCKS);

/** Where a click goes: a chat and, when known, the message in it. */
export const AskJump = z.object({ kind: z.enum(['asked', 'handed', 'answered']), chatId: Id, messageId: Id.nullable() }).strict();

export const AskRow = z.object({
  id: Id,
  /** The coordinator chat that holds the list. */
  sessionId: Id,
  projectId: Id.nullable(),
  /** The person's message the ask came from (null = none was stored). */
  messageId: Id.nullable(),
  text: z.string(),
  state: AskState,
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
  lastAskedAt: z.number().int(),
  repeatCount: z.number().int().min(1),
  /** The work item and the chat it was handed to (any may be null). The item's own state is read live. */
  handed: z.object({ itemId: Id.nullable(), itemTitle: z.string().nullable(), chatId: Id.nullable() }).strict().nullable(),
  /** The state of the item it was handed to, derived on read: `review` = Ready for review (the owner finished), `done` = closed. Never marks the ask answered. */
  linked: z.enum(['needs_you', 'stuck', 'working', 'open', 'review', 'done']).nullable(),
  answered: z.object({ chatId: Id, messageId: Id.nullable() }).strict().nullable(),
  /** The click target for the row: where it was answered, else handed, else asked. */
  jump: AskJump.nullable(),
}).strict();
export type AskRow = z.infer<typeof AskRow>;

export const AsksList = z.object({ rows: z.array(AskRow), answeredCount: z.number().int().nonnegative(), droppedCount: z.number().int().nonnegative() }).strict();
export type AsksList = z.infer<typeof AsksList>;

export const DecisionRow = z.object({
  id: Id,
  /** A project id, or the all-projects key. */
  scope: z.string(),
  text: z.string(),
  who: DecisionWho,
  messageId: Id.nullable(),
  sessionId: Id.nullable(),
  createdAt: z.number().int(),
}).strict();
export type DecisionRow = z.infer<typeof DecisionRow>;

const sessionId = Id.describe('The coordinator chat.');

export const asksMethods = {
  'asks.list': { params: z.object({ sessionId, state: AskState.optional(), projectId: Id.nullable().optional(), limit: z.number().int().min(1).max(A.listMax).optional() }).strict(), result: AsksList },
  /** A new ask, or (with `sameAs`) the same ask again: the repeat count and last-asked move and no row is added. `text` empty = the first words of the person's latest message. */
  'asks.note': {
    params: z.object({ sessionId, text: z.string().trim().min(1, A.copy.textBlank).max(2000).optional(), sameAs: Id.optional(), projectId: Id.nullable().optional() }).strict(),
    result: z.object({ row: AskRow, repeated: z.boolean(), before: z.object({ repeatCount: z.number().int(), lastAskedAt: z.number().int() }).strict().nullable() }).strict(),
  },
  'asks.update': {
    params: z.object({
      id: Id, state: AskState.optional(), itemId: Id.nullable().optional(), chatId: Id.nullable().optional(),
      answeredChatId: Id.optional(), answeredMessageId: Id.optional(), by: z.enum(['person', 'master']).optional(),
    }).strict(),
    result: z.object({ row: AskRow, before: AskRow }).strict(),
  },
  /** Puts an ask back exactly as it was (Undo of a note or an update). */
  'asks.restore': { params: z.object({ before: AskRow, remove: z.boolean().optional() }).strict(), result: z.object({ ok: z.literal(true) }).strict() },
  'decisions.list': { params: z.object({ sessionId }).strict(), result: z.object({ project: z.array(DecisionRow), all: z.array(DecisionRow), projectName: z.string().nullable() }).strict() },
  'decisions.note': {
    params: z.object({ sessionId, text: z.string().trim().min(1, D.copy.textBlank).max(2000), who: DecisionWho, scope: z.enum(['project', 'all']).optional() }).strict(),
    result: DecisionRow,
  },
  'decisions.remove': { params: z.object({ id: Id }).strict(), result: z.object({ removed: DecisionRow.nullable() }).strict() },
  /** The person's "Start fresh now". Never in the middle of a turn, never while a question waits: then `started` is false with the reason. */
  'master.fresh': {
    params: z.object({ sessionId }).strict(),
    result: z.object({ started: z.boolean(), reason: FreshReason.optional(), why: FreshBlock.optional() }).strict(),
  },
} as const;
