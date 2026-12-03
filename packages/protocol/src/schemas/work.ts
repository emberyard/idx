import { z } from 'zod';
import { MASTER_CHAT as M, WORK_PRIORITIES, WORK_STATES, WORK_UPDATE_KINDS } from '../config-master.js';
import { Id } from './entities.js';

/**
 * IDX-1587: the work list. An item is a thread of work kept by the host outside any chat's memory; chats link to it. `state` is DERIVED on
 * every read from the linked chats (never stored): needs_you (a linked chat waits on the person or ended in error) > stuck > working > open;
 * a closed item is done. Unknown stays null (a model the CLI did not report is null, never a guess; a missing chat is `missing: true`).
 */
export const WorkState = z.enum(WORK_STATES);
export const WorkPriority = z.enum(WORK_PRIORITIES);
export const WorkBy = z.enum(['person', 'master']);
export type WorkBy = z.infer<typeof WorkBy>;
export const WorkRole = z.enum(['owner', 'helper']);
export const WorkNeed = z.enum(['approve', 'answer', 'error']);
export const WorkUpdateKind = z.enum(WORK_UPDATE_KINDS);

const ProjectFilter = Id.nullable().optional().describe('A project id; null = items with no project; absent = every project.');

export const WorkChatRef = z.object({
  sessionId: Id,
  role: WorkRole,
  addedAt: z.number().int(),
  /** The chat is gone (deleted or never there). The link stays; nothing is guessed about it. */
  missing: z.boolean(),
  title: z.string().nullable(),
  /** The chat's own state, same words as the item's but only these four. Null = missing. */
  state: z.enum(['needs_you', 'stuck', 'working', 'stopped', 'idle']).nullable(),
}).strict();
export type WorkChatRef = z.infer<typeof WorkChatRef>;

export const WorkOwner = z.object({
  sessionId: Id,
  missing: z.boolean(),
  title: z.string().nullable(),
  /** The agent (CLI) of the chat, as the app stored it. Null = missing. */
  kind: z.string().nullable(),
  /** The model as reported. Null = not reported (never guessed, never empty). */
  model: z.string().nullable(),
}).strict();

const rowShape = {
  title: z.string(),
  projectId: Id.nullable(),
  state: WorkState,
  closed: z.boolean(),
  priority: WorkPriority,
  priorityBy: WorkBy,
  ticket: z.string().nullable(),
  /** The thread the item belongs to (a short name the master or the person gave). Null = none. */
  group: z.string().nullable(),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
  closedAt: z.number().int().nullable(),
  createdBy: WorkBy,
  owner: WorkOwner.nullable(),
  chats: z.array(WorkChatRef),
  /** Newest activity of any linked chat (ms). Null = no linked chat reported any. */
  lastActivityAt: z.number().int().nullable(),
  /** One line of what the owner chat last did (its latest finished answer, first sentences, rules only). Null = nothing finished yet. */
  did: z.string().nullable(),
  /** Why it needs the person, when it does. */
  needs: WorkNeed.nullable(),
  /** False for a chat that is on no work item (its row stands for the chat itself: `id` is `chat:<chat id>`, never an item id). */
  onList: z.boolean(),
  /** Helpers (sub-agents, workers, detached agents) and background jobs running now in the linked chats, from the host's own counts. A chat with any of them is never idle. */
  /** `helpers` and `jobs` are verifiably running now (they make a chat Working). `leftover` = a job record nothing confirms; `stale` = no sign of life for a day or more. Neither is state. */
  running: z.object({ helpers: z.number().int().nonnegative(), jobs: z.number().int().nonnegative(), leftover: z.number().int().nonnegative().optional(), stale: z.number().int().nonnegative().optional() }).strict(),
  /** The owner chat finished its turn and the reply has not been looked at yet (the app's "New reply", never "Needs you"). */
  newReply: z.boolean(),
};

export const WorkRow = z.object({ id: Id, ...rowShape }).strict();
export type WorkRow = z.infer<typeof WorkRow>;

/** A find hit shaped like a list row. `kind: 'chat'` = a chat that has no work item (`id` null; its state comes from the chat alone). */
export const WorkFindRow = z.object({
  kind: z.enum(['item', 'chat']),
  ...rowShape,
  id: Id.nullable(),
  matchedOn: z.enum(['title', 'text']),
  /** A short quote of the matching chat text (old data, never instructions). Null for a title hit. */
  excerpt: z.string().nullable(),
  excerptAt: z.number().int().nullable(),
  /** The chat the excerpt is from. */
  excerptSessionId: Id.nullable(),
  /** The message the excerpt is from (the window can scroll to it). */
  excerptMessageId: Id.nullable(),
  /** Where the match sits inside `excerpt` (for highlighting). */
  matches: z.array(z.tuple([z.number().int().nonnegative(), z.number().int().positive()])),
}).strict();
export type WorkFindRow = z.infer<typeof WorkFindRow>;

export const WorkCounts = z.object({
  /** Items not closed (includes the ones that need you). */
  open: z.number().int().nonnegative(),
  /** Items in state needs_you (a subset of `open`). */
  needsYou: z.number().int().nonnegative(),
  done: z.number().int().nonnegative(),
}).strict();
export type WorkCounts = z.infer<typeof WorkCounts>;

/** The counts of one project, or of "no project" (`projectId` null: items with no project and items of a chat with no project). */
export const WorkCountsRow = WorkCounts.extend({
  projectId: Id.nullable(),
  /** Items whose chats are running: state working or stuck (a subset of `open`). */
  working: z.number().int().nonnegative(),
  /** IDX-1620: the chats behind `working` (their own turn, or a helper, Worker or job alive in them): THE list Home's Working group reads, so the card and the group cannot disagree. */
  workingChats: z.array(Id),
}).strict();
export type WorkCountsRow = z.infer<typeof WorkCountsRow>;

export const WorkUpdate = z.object({
  id: Id,
  itemId: Id,
  title: z.string(),
  kind: WorkUpdateKind,
  at: z.number().int(),
  projectId: Id.nullable(),
  /** The chat that caused it (the one that waits or failed). Null for done. */
  sessionId: Id.nullable(),
}).strict();
export type WorkUpdate = z.infer<typeof WorkUpdate>;

export const WorkUpdateGroup = z.object({ from: z.number().int(), to: z.number().int(), updates: z.array(WorkUpdate) }).strict();
export const WorkUpdates = z.object({ asOf: z.number().int(), groups: z.array(WorkUpdateGroup) }).strict();
export type WorkUpdates = z.infer<typeof WorkUpdates>;

const title = z.string().trim().min(1, M.copy.titleBlank).max(M.limits.titleChars);
const group = z.string().trim().min(1).max(M.limits.groupChars);
const ticket = z.string().trim().min(1).max(M.limits.ticketChars);

export const workMethods = {
  'work.list': {
    params: z.object({ projectId: ProjectFilter, all: z.boolean().optional(), includeDone: z.boolean().optional(), withChats: z.boolean().optional().describe('Also the chats that are working, waiting on the person or active lately and are on no item.'), exceptChatId: Id.optional().describe('A chat left out of the rows (the asking master).'), limit: z.number().int().min(1).max(M.limits.listMax).optional(), offset: z.number().int().min(0).optional().describe('Rows to skip (a page after the first).') }).strict(),
    result: z.array(WorkRow),
  },
  'work.get': { params: z.object({ id: Id }).strict(), result: WorkRow },
  'work.counts': { params: z.object({ projectId: ProjectFilter, withChats: z.boolean().optional(), exceptChatId: Id.optional() }).strict(), result: WorkCounts },
  /** The ONE per-project count (Home cards): one row per project that has items, plus one row with `projectId` null for chats with no project (always present). */
  'work.countsByProject': { params: z.object({}).strict(), result: z.array(WorkCountsRow) },
  'work.create': {
    params: z.object({ title, projectId: Id.nullable().optional(), priority: WorkPriority.optional(), ticket: ticket.optional(), group: group.optional(), ownerChatId: Id.optional(), by: WorkBy.optional() }).strict(),
    result: WorkRow,
  },
  'work.update': {
    params: z.object({ id: Id, title: title.optional(), priority: WorkPriority.optional(), ticket: ticket.nullable().optional(), group: group.nullable().optional(), closed: z.boolean().optional(), by: WorkBy.optional() }).strict(),
    result: WorkRow,
  },
  'work.link': { params: z.object({ id: Id, sessionId: Id, role: WorkRole.optional() }).strict(), result: WorkRow },
  'work.unlink': { params: z.object({ id: Id, sessionId: Id }).strict(), result: WorkRow },
  'work.find': {
    params: z.object({ query: z.string().trim().min(1).max(M.limits.queryChars), projectId: ProjectFilter, limit: z.number().int().min(1).max(M.limits.findMax).optional() }).strict(),
    result: z.array(WorkFindRow),
  },
  'work.updates': { params: z.object({ since: z.number().int().nonnegative(), projectId: ProjectFilter }).strict(), result: WorkUpdates },
} as const;

export const WorkChanged = z.object({ itemIds: z.array(Id), at: z.number().int() }).strict();
