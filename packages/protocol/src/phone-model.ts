import { CURSOR_CLI, PHONE_REMOTE } from './config.js';

/**
 * IDX-1689: which models a phone may switch a started chat to. ONE function for the Mac's guard (before the call) and the phone apps (to
 * decide what to offer), so the two can never disagree. It reads only the CLI's own remembered list, never a typed id.
 */
export interface PhoneModelRow { value: string; description?: string | undefined }

/** Cursor marks each model in its description: "Included in your plan" or "Billed per token". No badge = not known to be included, so billed. */
export function cursorModelBilled(description: string | undefined): boolean {
  const d = (description ?? '').trim();
  const badge = CURSOR_CLI.copy.includedBadge;
  return !(d === badge || d.endsWith(` · ${badge}`));
}

/** Models of this CLI a phone may offer for a started chat: a billed Cursor model is never one. */
export function phoneModelChoices<T extends PhoneModelRow>(provider: string, models: readonly T[]): T[] {
  return models.filter((m) => provider !== 'cursor' || !cursorModelBilled(m.description));
}

export interface PhoneModelFacts {
  /** The chat's CLI kind. */
  kind: string;
  /** The chat is open as a terminal (handed off): nothing is sent to it from here. */
  terminal: boolean;
  /** The chat's own account (null = unknown). */
  account: { provider: string; kind?: string | undefined; metered?: boolean | undefined } | null;
  /** The CLI's own remembered model list for that account (empty = nothing known). */
  models: readonly PhoneModelRow[];
  model: string;
}

export type PhoneModelWhy = 'kind' | 'terminal' | 'account' | 'antigravity' | 'metered' | 'unlisted' | 'billed';

/** Why a phone may not switch this chat to this model, or null when it may. */
export function phoneModelRefusal(f: PhoneModelFacts): PhoneModelWhy | null {
  if (!(PHONE_REMOTE.kinds as readonly string[]).includes(f.kind)) return 'kind';
  if (f.terminal) return 'terminal';
  if (!f.account) return 'account';
  if (String(f.account.kind ?? '').startsWith('antigravity')) return 'antigravity';
  if (f.account.metered) return 'metered';
  const row = f.models.find((m) => m.value === f.model);
  if (!row) return 'unlisted';
  if (f.account.provider === 'cursor' && cursorModelBilled(row.description)) return 'billed';
  return null;
}
