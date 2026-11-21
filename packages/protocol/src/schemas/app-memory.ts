import { z } from 'zod';
import { APP_MEMORY, MEMORY_AGENTS } from '../config-memory.js';
import { Id, ProjectId, Timestamp } from './entities.js';

/** One note the app keeps and can hand to every agent. */
export const AppMemoryScope = z.enum(['you', 'project']);
export const AppMemoryKind = z.enum(['note', 'decision']);
export const AppMemoryOrigin = z.enum(['remember', 'suggestion', 'import', 'manual']);
export const AppMemoryAgentId = z.enum(MEMORY_AGENTS);
export const AppMemoryAgents = z.union([z.literal('all'), z.array(AppMemoryAgentId)]);

export const AppMemoryItem = z.object({
  id: Id,
  text: z.string(),
  scope: AppMemoryScope,
  projectId: ProjectId.nullable(),
  sourceSessionId: Id.nullable(),
  sourceMessageId: Id.nullable(),
  sourceTitle: z.string().nullable(),
  sourceAgent: z.string().nullable(),
  createdAt: Timestamp,
  updatedAt: Timestamp,
  enabled: z.boolean(),
  agents: AppMemoryAgents,
  origin: AppMemoryOrigin,
  kind: AppMemoryKind,
}).strict();
export type AppMemoryItem = z.infer<typeof AppMemoryItem>;

export const AppMemoryInstruction = z.object({
  scope: AppMemoryScope,
  path: z.string(),
  how: z.enum(['loaded-by-agent', 'preface', 'too-large', 'unreadable']),
  includedChars: z.number().int().nonnegative(),
}).strict();

export const AppMemoryGiven = z.object({
  at: Timestamp,
  channel: z.enum(['system-prompt', 'preface', 'none']),
  text: z.string(),
  itemIds: z.array(z.string()),
  instructions: z.array(AppMemoryInstruction),
  agent: z.string(),
}).strict();
export type AppMemoryGiven = z.infer<typeof AppMemoryGiven>;

export const AppMemorySuggestion = z.object({
  id: Id,
  text: z.string(),
  kind: AppMemoryKind,
}).strict();
export type AppMemorySuggestion = z.infer<typeof AppMemorySuggestion>;

export const AppMemoryFileRow = z.object({
  scope: AppMemoryScope,
  path: z.string(),
  bytes: z.number().int().nonnegative(),
  readable: z.boolean(),
  reason: z.string().nullable(),
}).strict();
export type AppMemoryFileRow = z.infer<typeof AppMemoryFileRow>;

export const AppMemoryImportRow = z.object({
  id: z.string(),
  agent: z.string(),
  scope: AppMemoryScope,
  path: z.string(),
  title: z.string(),
  bytes: z.number().int().nonnegative(),
  excerpt: z.string(),
}).strict();
export type AppMemoryImportRow = z.infer<typeof AppMemoryImportRow>;

export const AppMemoryPage = z.object({
  items: z.array(AppMemoryItem),
  instructions: z.array(AppMemoryFileRow),
  imports: z.array(AppMemoryImportRow),
  error: z.string().nullable(),
}).strict();
export type AppMemoryPage = z.infer<typeof AppMemoryPage>;

export const AppMemoryPending = z.object({
  suggestions: z.array(AppMemorySuggestion),
}).strict();

const ScopeParams = z.object({
  scope: AppMemoryScope,
  projectId: ProjectId.optional(),
  query: z.string().max(200).optional(),
}).strict();

export const memoryMethods = {
  /** The Memory page: notes, instruction files and the agents' own files. Read-only for those files. */
  'memory.page': { params: ScopeParams, result: AppMemoryPage },
  /** Save a note. A key is masked. A note that is only a key is refused. */
  'memory.save': {
    params: z.object({
      text: z.string().min(1).max(APP_MEMORY.textMax * 2),
      scope: AppMemoryScope,
      projectId: ProjectId.optional(),
      sessionId: Id.optional(),
      messageId: Id.optional(),
      title: z.string().max(200).optional(),
      agent: z.string().max(32).optional(),
      kind: AppMemoryKind.optional(),
      origin: AppMemoryOrigin.optional(),
    }).strict(),
    result: AppMemoryItem,
  },
  'memory.update': {
    params: z.object({
      id: Id,
      text: z.string().min(1).max(APP_MEMORY.textMax * 2).optional(),
      agents: AppMemoryAgents.optional(),
      kind: AppMemoryKind.optional(),
    }).strict(),
    result: AppMemoryItem,
  },
  'memory.remove': { params: z.object({ id: Id }).strict(), result: z.object({ ok: z.literal(true) }).strict() },
  'memory.setEnabled': { params: z.object({ id: Id, enabled: z.boolean() }).strict(), result: AppMemoryItem },
  /** Exactly what one chat was handed. Null when it has not been handed anything. */
  'memory.given': { params: z.object({ sessionId: Id }).strict(), result: AppMemoryGiven.nullable() },
  'memory.pending': { params: z.object({ sessionId: Id }).strict(), result: AppMemoryPending },
  /** The person keeps or skips the suggestions. Nothing else is saved. */
  'memory.decide': {
    params: z.object({
      sessionId: Id,
      accept: z.array(Id).max(APP_MEMORY.suggestMax),
      reject: z.array(Id).max(APP_MEMORY.suggestMax),
      scope: AppMemoryScope.optional(),
    }).strict(),
    result: AppMemoryPending,
  },
  /** Copy one listed file into a note. The file is read again. It is never written. */
  'memory.importCopy': {
    params: z.object({ id: z.string().min(1).max(80), scope: AppMemoryScope, projectId: ProjectId.optional() }).strict(),
    result: AppMemoryItem,
  },
} as const;
