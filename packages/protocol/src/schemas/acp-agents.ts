import { z } from 'zod';

/** One agent the person added. The command is stored; nothing is downloaded when the row is made. */
export const AcpAgentRow = z.object({
  id: z.string(),
  name: z.string(),
  command: z.string(),
  altCommand: z.string().optional(),
  args: z.array(z.string()),
  env: z.record(z.string(), z.string()),
  mark: z.string(),
  catalogId: z.string().optional(),
  homeEnv: z.string().optional(),
  version: z.string().optional(),
  note: z.string().optional(),
  profileId: z.string(),
  installedWhy: z.string(),
}).strict();
export type AcpAgentRow = z.infer<typeof AcpAgentRow>;

/** A row from the public registry, plus whether it is already added and whether its runner is on PATH. */
export const AcpCatalogRow = z.object({
  id: z.string(),
  name: z.string(),
  version: z.string(),
  runner: z.enum(['npx', 'uvx', 'path']),
  command: z.string(),
  args: z.array(z.string()),
  mark: z.string(),
  note: z.string(),
  added: z.boolean(),
  installedWhy: z.string(),
}).strict();
export type AcpCatalogRow = z.infer<typeof AcpCatalogRow>;

export const AcpAgentsAddParams = z.object({
  catalogId: z.string().max(80).optional(),
  name: z.string().max(80).optional(),
  command: z.string().max(200).optional(),
  args: z.string().max(2000).optional(),
  env: z.string().max(4000).optional(),
  homeEnv: z.string().max(64).optional(),
}).strict();
export type AcpAgentsAddParams = z.infer<typeof AcpAgentsAddParams>;

export const AcpAgentsRemoveParams = z.object({ id: z.string().min(1).max(80) }).strict();

/** Installed version against the newest one, for every agent the settings page lists. */
export const AgentInventoryRow = z.object({
  id: z.string(),
  name: z.string(),
  installed: z.string().nullable(),
  latest: z.string().nullable(),
  state: z.enum(['current', 'behind', 'unknown']),
  canUpdate: z.boolean(),
  command: z.string().optional(),
  why: z.string().optional(),
}).strict();
export type AgentInventoryRow = z.infer<typeof AgentInventoryRow>;
