import { z } from 'zod';
import { CLI_BRIDGE } from '../config.js';
import { CONTROL_ERROR_CODES, CONTROL_GROUP_IDS, CONTROL_LIMITS } from '../config-control.js';

/** Ticket 831: what the CLI server asks the host (`mcp.call`) and what Settings reads (`mcp.state`). The host decides; the server forwards. */
export const CliBridgeCallParams = z.object({
  tool: z.string().min(1).max(CLI_BRIDGE.idMaxChars),
  args: z.record(z.string(), z.unknown()),
  /** IDX-932: the chat the CLI says it runs in (its `IDX_CHAT_ID`), for the change log and the "not on itself" rule. A claim, never a permission. */
  caller: z.string().min(1).max(CONTROL_LIMITS.callerChars).optional(),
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
  undo: z.object({ kind: z.enum(['setting', 'unarchive', 'archive', 'rename', 'chat', 'alerts']), target: z.string(), data: Value.optional() }).strict().optional(),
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
}).strict();
export type CliBridgeState = z.infer<typeof CliBridgeState>;

export const CliBridgeUndoParams = z.object({ id: z.string().min(1).max(CLI_BRIDGE.idMaxChars) }).strict();
