import { z } from 'zod';
import { MODEL_PICKS } from '../model-picks.js';

/** IDX-2057: the host-owned starred models and uncensored marks. Params are strict: nothing unnamed rides along. */
export const PickAgent = z.enum(MODEL_PICKS.agents);
export const PickModelId = z.string().min(1).max(MODEL_PICKS.modelMaxChars).regex(/^[^\u0000-\u001f\u007f]+$/);
export const ModelPicks = z.object({ starred: z.record(z.string(), z.array(z.string())), marks: z.record(z.string(), z.boolean()), imported: z.boolean() });
export const ModelPicksSetStar = z.strictObject({ agent: PickAgent, model: PickModelId, on: z.boolean() });
export const ModelPicksSetMark = z.strictObject({ agent: PickAgent, model: PickModelId, mark: z.boolean().nullable() });
/** A Mac window's older local copy, handed over once. Cleaned entry by entry by the host (`cleanPicks`). */
export const ModelPicksImport = z.strictObject({ starred: z.record(z.string(), z.array(z.string())), marks: z.record(z.string(), z.boolean()) });
