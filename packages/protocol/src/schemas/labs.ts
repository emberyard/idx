import { z } from 'zod';
import { LAB_STATES, LABS } from '../config.js';

/** IDX-708: one Labs switch as the host reports it: the registry row plus its stored position. */
export const LabStateSchema = z.enum(LAB_STATES);
const LabId = z.string().min(1).max(LABS.idMaxChars).regex(LABS.idPattern);
const LabLimitSchema = z.union([
  z.object({ kind: z.literal('projects') }).strict(),
  z.object({ kind: z.literal('cap'), unit: z.string(), default: z.number().int(), min: z.number().int(), max: z.number().int() }).strict(),
]);
export const LabRow = z.object({
  id: LabId,
  name: z.string().min(1),
  what: z.string(),
  writes: z.string(),
  since: z.string(),
  ships: LabStateSchema,
  limited: LabLimitSchema,
  retired: z.literal(true).optional(),
  /** The position now (the stored one, else `ships`). */
  state: LabStateSchema,
  /** Limited by projects: the chosen project ids (kept while Off or On, so switching back restores the choice). */
  projects: z.array(z.string().min(1).max(LABS.idMaxChars)).max(LABS.maxProjects),
  /** Limited by a cap: the chosen number, null = the feature's default. */
  cap: z.number().int().nullable(),
}).strict();
export type LabRow = z.infer<typeof LabRow>;
export const LabsSnapshot = z.object({ features: z.array(LabRow) }).strict();
export type LabsSnapshot = z.infer<typeof LabsSnapshot>;
/** A change to one switch; a missing field is left alone. `cap: null` = back to the feature's default. */
export const LabsSetParams = z.object({
  id: LabId,
  state: LabStateSchema.optional(),
  projects: z.array(z.string().min(1).max(LABS.idMaxChars)).max(LABS.maxProjects).optional(),
  cap: z.number().int().nullable().optional(),
}).strict();
export type LabsSetParams = z.infer<typeof LabsSetParams>;

/** IDX-708 rollback: what restoring a backup taken at `since` loses, counted from the live database (read only). */
export const RollbackLossesParams = z.object({ since: z.number().int().nonnegative() }).strict();
export const RollbackLosses = z.object({
  /** Chats created after the backup (gone after the restore). */
  chatsStarted: z.number().int().nonnegative(),
  /** Older chats that got messages after the backup (those messages are gone). */
  chatsWithNewMessages: z.number().int().nonnegative(),
  /** Up to ROLLBACK.lossTitlesMax titles, newest first, of the chats above. */
  titles: z.array(z.string()),
}).strict();
export type RollbackLosses = z.infer<typeof RollbackLosses>;
