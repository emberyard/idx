import { type CliId, cursorBuildIsOld } from '#config';
import type { ClaudeCheck, CursorCheck, GeminiCheck, GrokCheck } from '../host/rpc';

/** ticket 517: what the first-run card says about one CLI. `unknown` = the check itself failed (never read as "not installed"). */
export type FirstRunState = 'ok' | 'missing' | 'signed-out' | 'old-build' | 'unknown';
export interface FirstRunChecks { claude: ClaudeCheck | null; gemini: GeminiCheck | null; grok: GrokCheck | null; cursor: CursorCheck | null }
export interface FirstRunCli { id: CliId; state: FirstRunState; version?: string | undefined }

/** A null check = the host could not answer: `unknown`, never `missing`. Reads only what the checks already report; nothing is run here. */
export function cliStates(c: FirstRunChecks): FirstRunCli[] {
  const out: FirstRunCli[] = [];
  out.push(c.claude ? { id: 'claude', state: !c.claude.found ? 'missing' : c.claude.signedIn === false ? 'signed-out' : c.claude.signedIn === true ? 'ok' : 'unknown', version: c.claude.version ?? undefined } : { id: 'claude', state: 'unknown' });
  out.push(c.gemini ? { id: 'gemini', state: !c.gemini.found ? 'missing' : c.gemini.auth === 'none' ? 'signed-out' : 'ok', version: c.gemini.version ?? undefined } : { id: 'gemini', state: 'unknown' });
  // Antigravity is terminal-only: the app reads whether it is installed (and the sign-in it reports), nothing else.
  const agy = c.gemini?.agy;
  out.push(!c.gemini ? { id: 'antigravity', state: 'unknown' } : !c.gemini.agyFound ? { id: 'antigravity', state: 'missing' } : { id: 'antigravity', state: agy?.signedIn === false ? 'signed-out' : agy?.signedIn === true ? 'ok' : 'unknown', version: agy?.version ?? undefined });
  out.push(c.grok ? { id: 'grok', state: !c.grok.found ? 'missing' : c.grok.auth === 'none' ? 'signed-out' : 'ok', version: c.grok.version ?? undefined } : { id: 'grok', state: 'unknown' });
  out.push(c.cursor ? { id: 'cursor', state: !c.cursor.found ? 'missing' : cursorBuildIsOld(c.cursor.version) ? 'old-build' : c.cursor.signedIn === false ? 'signed-out' : c.cursor.signedIn === true ? 'ok' : 'unknown', version: c.cursor.version ?? undefined } : { id: 'cursor', state: 'unknown' });
  return out;
}

/** The CLIs a person can pick as the default: only the ready ones. */
export const readyClis = (list: readonly FirstRunCli[]): CliId[] => list.filter((c) => c.state === 'ok').map((c) => c.id);

/** A brand-new data folder: no project and no chat yet. Anything else is an existing install and never sees the card. */
export const isFreshInstall = (projects: number, sessions: number): boolean => projects === 0 && sessions === 0;
