/**
 * IDX-114 Pick projects from Yantra: wire types. TEMPORARY (see `YANTRA_IMPORT` in config.ts): deleted with the
 * picker once Rahul is fully off Yantra. Spread into `methods` from one line.
 */
import { z } from 'zod';
import { YANTRA_IMPORT } from '../config.js';
import { Project, ProjectId, Timestamp } from './entities.js';

export const YantraProject = z.object({
  path: z.string(),
  /** Rahul's Yantra label for it (his custom name, else the folder name). */
  name: z.string(),
  /** The label differs from the folder name (a name he gave it). */
  customName: z.boolean(),
  sandbox: z.boolean(),
  lastOpenedAt: Timestamp.optional(),
  /** The folder no longer exists: shown, never selectable. */
  missing: z.boolean(),
  /** Already an IDX project (matched by path). */
  inIdx: ProjectId.optional(),
});
export type YantraProject = z.infer<typeof YantraProject>;

export const yantraImportMethods = {
  /** Whether Yantra's project list exists here (entry points show only when it does). Cheap: one stat. */
  'yantra.detect': { params: z.object({}), result: z.object({ found: z.boolean() }) },
  /** Yantra's project list, most recently opened first. `found: false` = no readable Yantra data. */
  'yantra.projects': { params: z.object({}), result: z.object({ found: z.boolean(), projects: z.array(YantraProject) }) },
  /** Adds the picked folders as IDX projects named with their Yantra labels, linked in place. */
  'yantra.add': {
    params: z.object({ paths: z.array(z.string().min(1)).min(1).max(YANTRA_IMPORT.maxAdd) }),
    result: z.object({
      added: z.array(Project),
      already: z.array(Project),
      skipped: z.array(z.object({ path: z.string(), reason: z.string() })),
    }),
  },
} as const;
