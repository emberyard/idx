import { z } from 'zod';
import { CLI_BRIDGE } from '../config.js';

/** Ticket 831: what the CLI server asks the host (`mcp.call`) and what Settings reads (`mcp.state`). The host decides; the server forwards. */
export const CliBridgeCallParams = z.object({
  tool: z.string().min(1).max(CLI_BRIDGE.idMaxChars),
  args: z.record(z.string(), z.unknown()),
}).strict();
export type CliBridgeCallParams = z.infer<typeof CliBridgeCallParams>;

export const CliBridgeCallResult = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), data: z.unknown() }).strict(),
  z.object({ ok: z.literal(false), error: z.string() }).strict(),
]);
export type CliBridgeCallResult = z.infer<typeof CliBridgeCallResult>;

export const CliBridgeChange = z.object({
  id: z.string(),
  at: z.number(),
  key: z.string(),
  from: z.union([z.boolean(), z.number()]),
  to: z.union([z.boolean(), z.number()]),
  /** Set once undone. */
  undoneAt: z.number().optional(),
}).strict();
export type CliBridgeChange = z.infer<typeof CliBridgeChange>;

export const CliBridgeState = z.object({
  /** The Labs switch. */
  on: z.boolean(),
  readTools: z.boolean(),
  writeSettings: z.boolean(),
  readChats: z.boolean(),
  /** The exact line to run in a terminal to register the server with Claude Code. */
  command: z.string(),
  tools: z.array(z.object({ name: z.string(), kind: z.enum(['read', 'write']), help: z.string() }).strict()),
  later: z.array(z.string()),
  allowed: z.array(z.object({ key: z.string(), help: z.string() }).strict()),
  changes: z.array(CliBridgeChange),
}).strict();
export type CliBridgeState = z.infer<typeof CliBridgeState>;

export const CliBridgeUndoParams = z.object({ id: z.string().min(1).max(CLI_BRIDGE.idMaxChars) }).strict();
