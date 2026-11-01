import type { UsageReadResult } from './types.js';

/**
 * cursor-agent 2026.10.22 help (31 Oct 2026): `status` and `about` report sign-in and the plan name.
 * Neither reports how much of the plan is used. IDX does not call Cursor's dashboard with the saved sign-in.
 */
export async function read(): Promise<UsageReadResult> {
  return { error: 'Cursor CLI does not report how much of the plan is used. Run: cursor-agent status' };
}
