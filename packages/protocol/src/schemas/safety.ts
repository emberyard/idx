import { z } from 'zod';
import { SAFETY_PREFS, TRUST_LEVEL_IDS } from '../config.js';
import { PermissionMode } from './entities.js';

const BypassHeldKind = z.enum(['publish', 'secret', 'spend', 'force-push', 'delete-outside', 'remote-delete', 'system', 'guardrail', 'write-outside', 'pipe-to-shell', 'download', 'app-data']);

/** IDX-412: the safety prefs the host holds. `defaultMode` null = never chosen (the app default applies). */
const SafetyKey = z.string().min(1).max(SAFETY_PREFS.idMaxChars);
const SafetyMap = <T extends z.ZodTypeAny>(v: T) => z.record(SafetyKey, v).refine((m) => Object.keys(m).length <= SAFETY_PREFS.maxEntries, 'too many entries');
export const SafetyPrefsSnapshot = z.object({
  trustByProject: SafetyMap(z.enum(TRUST_LEVEL_IDS)),
  bypassConfirmed: SafetyMap(z.literal(true)),
  alwaysBypass: z.boolean(),
  alwaysBypassIntroduced: z.boolean(),
  defaultMode: PermissionMode.nullable(),
  /** The one-time localStorage import is done. */
  imported: z.boolean(),
  /** Kinds set to Hold and ask, copied from settings on `safety.get` so a phone can say what Bypass asks for. Absent on older hosts. */
  bypassHeld: z.array(BypassHeldKind).max(12).optional(),
}).strict();
export type SafetyPrefsSnapshot = z.infer<typeof SafetyPrefsSnapshot>;
/** A change merged key by key: a map entry of `null` / `false` removes that key; a missing field is left alone. */
export const SafetyPrefsPatch = z.object({
  trustByProject: SafetyMap(z.enum(TRUST_LEVEL_IDS).nullable()).optional(),
  bypassConfirmed: SafetyMap(z.boolean()).optional(),
  alwaysBypass: z.boolean().optional(),
  alwaysBypassIntroduced: z.boolean().optional(),
  defaultMode: PermissionMode.nullable().optional(),
}).strict();
export type SafetyPrefsPatch = z.infer<typeof SafetyPrefsPatch>;
/** What an older build kept in localStorage (already sanitised by the renderer, checked again here). */
export const SafetyPrefsLegacy = z.object({
  trustByProject: SafetyMap(z.enum(TRUST_LEVEL_IDS)).optional(),
  bypassConfirmed: SafetyMap(z.literal(true)).optional(),
  alwaysBypass: z.boolean().optional(),
  alwaysBypassIntroduced: z.boolean().optional(),
  defaultMode: PermissionMode.nullable().optional(),
}).strict();
export type SafetyPrefsLegacy = z.infer<typeof SafetyPrefsLegacy>;
/** The patch as the host service takes it (same shape, named for the import). */
export type SafetyPatchInput = SafetyPrefsPatch;
