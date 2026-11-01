import type { UsageReadResult } from './types.js';

/**
 * grok 1.0.x help (31 Oct 2026): `grok usage` prints token and cost totals for one session id.
 * No command reports the plan window (weekly pool, reset, percent). IDX does not call billing HTTP
 * with the saved sign-in. The Settings switch stays off until the CLI reports a plan window.
 */
export async function read(): Promise<UsageReadResult> {
  return { error: 'Grok CLI does not report a plan window. Run: grok usage <session id>' };
}
