/**
 * IDX-1402: the one short name of an account, for every place that names the account beside a model or an agent (the composer chip, the
 * model picker, the chat header, Details "Agents in this chat", the reply's model line, the limits list). Three Claude accounts named
 * "Main Claude Sub", "Second Claude Sub" and "Claude Dubmate" read "Main", "Second" and "Dubmate": the agent's own name and the filler
 * words are already said by the mark next to it, so they are dropped, never the word that tells the accounts apart.
 *
 * Pure and dependency-free: the desktop renderer, the phone and the host can all use it.
 */

/** Words that never tell two accounts apart (case does not matter). */
export const ACCOUNT_LABEL = {
  filler: ['sub', 'subs', 'subscription', 'account', 'acct', 'login', 'sign-in', 'signin', 'profile', 'the', 'my'],
  /** Joining marks left at either end after a word is dropped ("Claude · Work" -> "Work"). */
  edge: /^[\s·•\-–—|/:,()[\]]+|[\s·•\-–—|/:,()[\]]+$/g,
} as const;

const fold = (s: string): string => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');

/** The label without the agent's own name ("Claude Dubmate" -> "Dubmate"). Empty when the label is only the agent's name. */
function withoutAgent(label: string, agentName: string): string {
  const agentWords = new Set(agentName.split(/\s+/).map(fold).filter(Boolean));
  return label.split(/\s+/).filter((w) => !agentWords.has(fold(w.replace(ACCOUNT_LABEL.edge, '')))).join(' ').replace(ACCOUNT_LABEL.edge, '').trim();
}

/**
 * One account's short name. Drops the agent's name and filler words; a name left with only a number keeps its noun ("Claude account 2" ->
 * "Account 2"); a label that is nothing but those words stays whole ("Claude", "Personal").
 */
export function accountShortName(label: string, agentName: string): string {
  const full = label.trim().replace(/\s+/g, ' ');
  if (full === '') return full;
  const noAgent = withoutAgent(full, agentName);
  const filler = new Set<string>(ACCOUNT_LABEL.filler);
  const kept = noAgent.split(' ').filter((w) => w !== '' && !filler.has(fold(w.replace(ACCOUNT_LABEL.edge, ''))));
  const short = kept.join(' ').replace(ACCOUNT_LABEL.edge, '').trim();
  if (short === '') return noAgent !== '' ? capitalise(noAgent) : full;
  if (/^[\d#.\s]+$/.test(short)) return noAgent !== '' ? capitalise(noAgent) : full;
  return short;
}

const capitalise = (s: string): string => (s === '' ? s : s[0]!.toUpperCase() + s.slice(1));

/**
 * The short names of one agent's accounts, by id. Two accounts whose short names would match (case-insensitive) keep their full labels,
 * so the short names always tell them apart.
 */
export function accountShortNames(accounts: ReadonlyArray<{ id: string; label: string }>, agentName: string): Record<string, string> {
  const short = accounts.map((a) => ({ id: a.id, label: a.label, short: accountShortName(a.label, agentName) }));
  const count = new Map<string, number>();
  for (const s of short) count.set(fold(s.short), (count.get(fold(s.short)) ?? 0) + 1);
  return Object.fromEntries(short.map((s) => [s.id, (count.get(fold(s.short)) ?? 0) > 1 ? s.label.trim() : s.short]));
}
