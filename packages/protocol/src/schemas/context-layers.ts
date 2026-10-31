import { z } from 'zod';
import { CONTEXT_INTEL } from '../config.js';
import { Id, ProjectId } from './entities.js';

/** Ticket 757 slice 3: one dated piece of evidence in Details ▸ Layers. */
export const ContextLayerRow = z.object({
  id: z.string().min(1).max(80),
  source: z.enum(CONTEXT_INTEL.sources),
  claim: z.string().min(1).max(2_000),
  at: z.number().int().nullable(),
  ageMs: z.number().int().nonnegative().nullable(),
  stale: z.boolean(),
  ticket: z.string().max(40).nullable(),
  path: z.string().max(2_000).nullable(),
  conflict: z.boolean(),
  newest: z.boolean(),
}).strict();
export type ContextLayerRow = z.infer<typeof ContextLayerRow>;

export const ContextLayers = z.object({
  projectId: ProjectId,
  rows: z.array(ContextLayerRow).max(CONTEXT_INTEL.maxRows),
  /** No Confluence reader exists. Always this value. */
  confluence: z.literal('not-connected'),
  /** Why ticket status is absent. Sync check is the reader; this list never calls out. */
  jira: z.string().min(1).max(400),
}).strict();
export type ContextLayers = z.infer<typeof ContextLayers>;

export const ContextLayersParams = z.object({
  projectId: ProjectId,
  chatId: Id.optional(),
}).strict();
export type ContextLayersParams = z.infer<typeof ContextLayersParams>;
