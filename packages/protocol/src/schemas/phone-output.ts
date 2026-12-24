import { z } from 'zod';

const Id = z.string().min(1);

/** IDX-1899 (change 16): the whole output of one tool step, by chat, message and tool call (never by path). */
export const SessionToolOutputParams = z.object({ id: Id, messageId: Id, toolUseId: Id });
export type SessionToolOutputParams = z.infer<typeof SessionToolOutputParams>;
export const SessionToolOutputResult = z.object({
  /** The output, or its last `PHONE_OUTPUT.fullMaxChars` characters. */
  output: z.string(),
  /** How long the whole output is on the Mac. */
  chars: z.number().int().nonnegative(),
});
export type SessionToolOutputResult = z.infer<typeof SessionToolOutputResult>;

export const phoneOutputMethods = {
  /** Phone: the rest of an output the Mac sent only the end of. Read-only. */
  'session.toolOutput': { params: SessionToolOutputParams, result: SessionToolOutputResult },
} as const;
