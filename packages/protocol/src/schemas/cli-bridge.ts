import { z } from 'zod';
import { CLI_BRIDGE } from '../config.js';
import { CONTROL_ERROR_CODES, CONTROL_GROUP_IDS, CONTROL_LIMITS } from '../config-control.js';

/** Ticket 831: what the CLI server asks the host (`mcp.call`) and what Settings reads (`mcp.state`). The host decides; the server forwards. */
export const CliBridgeCallParams = z.object({
  tool: z.string().min(1).max(CLI_BRIDGE.idMaxChars),
  args: z.record(z.string(), z.unknown()),
  /** IDX-932: the chat the CLI says it runs in (its `IDX_CHAT_ID`), for the change log and the "not on itself" rule. A claim, never a permission. */
  caller: z.string().min(1).max(CONTROL_LIMITS.callerChars).optional(),
  /** IDX-1271: the token the app gave that chat (`IDX_CHAT_TOKEN`). With it the caller is verified; without it, unknown. */
  callerToken: z.string().min(1).max(CONTROL_LIMITS.tokenChars).optional(),
}).strict();
export type CliBridgeCallParams = z.infer<typeof CliBridgeCallParams>;

export const CliBridgeCallResult = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), data: z.unknown() }).strict(),
  z.object({
    ok: z.literal(false),
    error: z.string(),
    /** IDX-932: a stable word an agent can branch on (absent from an older host). */
    code: z.enum(CONTROL_ERROR_CODES).optional(),
    /** IDX-932: rate limit: when to try again. */
    retryAfterMs: z.number().int().nonnegative().optional(),
  }).strict(),
]);
export type CliBridgeCallResult = z.infer<typeof CliBridgeCallResult>;

const Value = z.json();

/** One change a CLI made. Settings rows carry key/from/to; IDX-932 adds chat and alert changes, described in `what`. */
export const CliBridgeChange = z.object({
  id: z.string(),
  at: z.number(),
  /** The setting, or for other changes the tool name. */
  key: z.string(),
  from: Value.optional(),
  to: Value.optional(),
  /** Set once undone. */
  undoneAt: z.number().optional(),
  /** IDX-932: the tool, a plain sentence, the chat the CLI said it ran in, the switch it needed, and how to undo it (absent = cannot be undone). */
  tool: z.string().optional(),
  what: z.string().optional(),
  caller: z.string().optional(),
  group: z.enum(CONTROL_GROUP_IDS as [string, ...string[]]).optional(),
  undo: z.object({ kind: z.enum(['setting', 'unarchive', 'archive', 'rename', 'chat', 'chatSettings', 'alerts', 'work', 'ask', 'decision', 'pin', 'putAway', 'projectPin', 'projectRename', 'projectOrder']), target: z.string(), data: Value.optional() }).strict().optional(),
}).strict();
export type CliBridgeChange = z.infer<typeof CliBridgeChange>;

export const CliBridgeState = z.object({
  /** The Labs switch. */
  on: z.boolean(),
  readTools: z.boolean(),
  writeSettings: z.boolean(),
  readChats: z.boolean(),
  /** IDX-1127: project memory switch (absent on an older host). */
  projectMemory: z.boolean().optional(),
  /** IDX-932: every group switch, on or off, and whether it is at its default. */
  groups: z.array(z.object({ id: z.string(), setting: z.string(), label: z.string(), help: z.string(), on: z.boolean(), isDefault: z.boolean() }).strict()).optional(),
  /** The exact line to run in a terminal to register the server with Claude Code. */
  command: z.string(),
  tools: z.array(z.object({ name: z.string(), kind: z.enum(['read', 'write']), help: z.string(), group: z.string().optional(), title: z.string().optional() }).strict()),
  later: z.array(z.string()),
  allowed: z.array(z.object({ key: z.string(), help: z.string() }).strict()),
  changes: z.array(CliBridgeChange),
  /** IDX-1271: every agent call, newest first (absent on an older host). */
  audit: z.array(z.lazy(() => McpAuditRow)).optional(),
  /** IDX-1271: memory suggestions waiting for the person. */
  memoryPending: z.array(z.lazy(() => MemoryItem)).optional(),
}).strict();
export type CliBridgeState = z.infer<typeof CliBridgeState>;

export const CliBridgeUndoParams = z.object({ id: z.string().min(1).max(CLI_BRIDGE.idMaxChars) }).strict();

/** IDX-1271: one agent call to the app. Never the text it sent; a short target (chat or worker id) only. */
export const McpAuditRow = z.object({
  id: z.number().int(),
  at: z.number(),
  tool: z.string(),
  group: z.string(),
  caller: z.string().nullable(),
  /** Phase 2: the calling chat's title and agent, filled in for Settings (absent when the chat is gone or unknown). */
  callerTitle: z.string().optional(),
  callerCli: z.string().optional(),
  verified: z.boolean(),
  outcome: z.string(),
  ms: z.number().int().nonnegative(),
  target: z.string().nullable(),
  /** Reads of the same tool by the same caller within the sample window are folded into one row. */
  count: z.number().int().positive(),
}).strict();
export type McpAuditRow = z.infer<typeof McpAuditRow>;

/** IDX-1271: one memory item the app owns. Agents only suggest (`pending`); the person keeps or dismisses. */
export const MemoryItem = z.object({
  id: z.string(),
  scope: z.enum(['user', 'project']),
  projectId: z.string().nullable(),
  project: z.string().nullable().optional(),
  text: z.string(),
  why: z.string().nullable(),
  state: z.enum(['pending', 'kept', 'dismissed']),
  caller: z.string().nullable(),
  cli: z.string().nullable(),
  createdAt: z.number(),
  decidedAt: z.number().nullable(),
  expiresAt: z.number().nullable(),
}).strict();
export type MemoryItem = z.infer<typeof MemoryItem>;

export const MemoryDecideParams = z.object({ id: z.string().min(1).max(CLI_BRIDGE.idMaxChars), decision: z.enum(['keep', 'dismiss']) }).strict();
