import { STEP_ROWS } from '#config';

/**
 * ticket 1656: what an OPEN running command step shows. A CLI that streams a tool's output while it runs (see `STEP_ROWS.liveOutput.streams`)
 * shows the newest lines of what it printed; every other CLI delivers the output only with the result, so the open step says so plainly.
 * An unknown CLI is treated as one that does not stream: the step never claims output that may never arrive.
 */
export const streamsOutput = (kind: string | undefined): boolean => kind !== undefined && STEP_ROWS.liveOutput.streams[kind] === true;

/** The newest lines of a running command's output, capped in lines and characters (from the end). */
export function outputTail(text: string): string {
  const lines = text.replace(/\s+$/, '').split('\n');
  const tail = lines.slice(-STEP_ROWS.liveOutput.tailLines).join('\n');
  return tail.length > STEP_ROWS.liveOutput.tailMaxChars ? tail.slice(-STEP_ROWS.liveOutput.tailMaxChars) : tail;
}

/** The one plain line for a running command with nothing to show yet. */
export const liveOutputNote = (kind: string | undefined): string => (streamsOutput(kind) ? STEP_ROWS.liveOutput.noneYet : STEP_ROWS.liveOutput.waiting);
