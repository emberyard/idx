import { type AgentChoice, cursorBuildIsOld } from '#config';
import type { ClaudeCheck, CodexCheck, CursorCheck, DshCheck, GeminiCheck, GrokCheck, KimiCheck, OpenCodeCheck } from '@idx/protocol/schemas';

/** ticket 517: what the first-run card says about one CLI. `unknown` = the check itself failed (never read as "not installed"). */
export type FirstRunState = 'ok' | 'missing' | 'signed-out' | 'old-build' | 'unknown';
export interface FirstRunChecks {
  claude: ClaudeCheck | null; codex?: CodexCheck | null | undefined; gemini: GeminiCheck | null; grok: GrokCheck | null; cursor: CursorCheck | null;
  kimi: KimiCheck | null; opencode: OpenCodeCheck | null; dsh: DshCheck | null;
}
export interface FirstRunCli { id: AgentChoice; state: FirstRunState; version?: string | undefined }

/** A null check = the host could not answer: `unknown`, never `missing`. Reads only what the checks already report; nothing is run here. */
export function cliStates(c: FirstRunChecks): FirstRunCli[] {
  const out: FirstRunCli[] = [];
  out.push(c.claude ? { id: 'claude', state: !c.claude.found ? 'missing' : c.claude.signedIn === false ? 'signed-out' : c.claude.signedIn === true ? 'ok' : 'unknown', version: c.claude.version ?? undefined } : { id: 'claude', state: 'unknown' });
  // ticket 1438: Codex was listed in FIRST_RUN.clis but never read, so a signed-in Codex was missing from "Your agents".
  out.push(c.codex ? { id: 'codex', state: !c.codex.found ? 'missing' : c.codex.tooOld ? 'old-build' : c.codex.signedIn === false ? 'signed-out' : c.codex.signedIn === true ? 'ok' : 'unknown', version: c.codex.version ?? undefined } : { id: 'codex', state: 'unknown' });
  out.push(c.gemini ? { id: 'gemini', state: !c.gemini.found ? 'missing' : c.gemini.auth === 'none' ? 'signed-out' : 'ok', version: c.gemini.version ?? undefined } : { id: 'gemini', state: 'unknown' });
  // Antigravity is terminal-only: the app reads whether it is installed (and the sign-in it reports), nothing else.
  const agy = c.gemini?.agy;
  out.push(!c.gemini ? { id: 'antigravity', state: 'unknown' } : !c.gemini.agyFound ? { id: 'antigravity', state: 'missing' } : { id: 'antigravity', state: agy?.signedIn === false ? 'signed-out' : agy?.signedIn === true ? 'ok' : 'unknown', version: agy?.version ?? undefined });
  out.push(c.grok ? { id: 'grok', state: !c.grok.found ? 'missing' : c.grok.auth === 'none' ? 'signed-out' : 'ok', version: c.grok.version ?? undefined } : { id: 'grok', state: 'unknown' });
  out.push(c.cursor ? { id: 'cursor', state: !c.cursor.found ? 'missing' : cursorBuildIsOld(c.cursor.version) ? 'old-build' : c.cursor.signedIn === false ? 'signed-out' : c.cursor.signedIn === true ? 'ok' : 'unknown', version: c.cursor.version ?? undefined } : { id: 'cursor', state: 'unknown' });
  const signed = (found: boolean, signedIn: boolean | null | undefined): FirstRunState => (!found ? 'missing' : signedIn === false ? 'signed-out' : signedIn === true ? 'ok' : 'unknown');
  out.push(c.kimi ? { id: 'kimi', state: signed(c.kimi.found, c.kimi.signedIn), version: c.kimi.version ?? undefined } : { id: 'kimi', state: 'unknown' });
  out.push(c.opencode ? { id: 'opencode', state: c.opencode.found ? 'ok' : 'missing', version: c.opencode.version ?? undefined } : { id: 'opencode', state: 'unknown' });
  out.push(c.dsh ? { id: 'dsh', state: !c.dsh.found ? 'missing' : c.dsh.keyFound ? 'ok' : 'signed-out', version: c.dsh.version ?? undefined } : { id: 'dsh', state: 'unknown' });
  return out;
}

/** The CLIs a person can pick as the default: only the ready ones. */
export const readyClis = (list: readonly FirstRunCli[]): AgentChoice[] => list.filter((c) => c.state === 'ok').map((c) => c.id);

/** A brand-new data folder: no project and no chat yet. Anything else is an existing install and never sees the card. */
export const isFreshInstall = (projects: number, sessions: number): boolean => projects === 0 && sessions === 0;
