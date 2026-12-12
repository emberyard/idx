import { z } from 'zod';
import { AGENT_UPDATES } from '../config.js';

/**
 * IDX-1113: the update centre's agent side. One row per agent whose newer version IDX found. IDX runs the agent's OWN update command
 * (never with elevated rights, never interactively); a row it must not run says why and shows the command for the person to run.
 *
 * mode: `auto` = IDX can run it; `manual` = shown only (`command` is what to run, `why` is in plain words).
 * status: `ready` (waiting for Update) · `updating` · `updated` · `failed` (`error` says why) · `blocked` (a chat is using it, tried again later).
 */
export const AgentUpdateRow = z.object({
  id: z.string(),
  name: z.string(),
  installed: z.string(),
  available: z.string(),
  mode: z.enum(['auto', 'manual']),
  status: z.enum(['ready', 'updating', 'updated', 'failed', 'blocked']),
  command: z.string().optional(),
  why: z.string().optional(),
  error: z.string().optional(),
  /** IDX-1706: a new major version (marked in the list; the old program and settings are copied aside before it runs). */
  major: z.boolean().optional(),
  /** IDX-1706: a copy of the old program is kept, so Undo can put it back. */
  undoable: z.boolean().optional(),
}).strict();
export type AgentUpdateRow = z.infer<typeof AgentUpdateRow>;

export const AgentUpdatesState = z.object({
  rows: z.array(AgentUpdateRow),
  /** An update run is going on. */
  running: z.boolean(),
  /** Of the agents in the current run: how many finished (updated or failed) and how many there are. */
  done: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
  /** The agent being updated now. */
  current: z.string().nullable(),
  /** When the versions were last looked up (ms), or null before the first look. */
  checkedAt: z.number().nullable(),
}).strict();
export type AgentUpdatesState = z.infer<typeof AgentUpdatesState>;

export const AgentUpdatesGetParams = z.object({ fresh: z.boolean().optional() }).strict();
export const AgentUpdatesRunParams = z.object({ ids: z.array(z.string()).max(20).optional() }).strict();

export const AgentUpdatesUndoParams = z.object({ id: z.enum(AGENT_UPDATES.ids) }).strict();
