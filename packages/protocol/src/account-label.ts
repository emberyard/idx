/**
 * IDX-1402: the one short name of an account, for every place that names the account beside a model or an agent (the composer chip, the
 * model picker, the chat header, Details "Agents in this chat", the reply's model line, the limits list). Three Claude accounts named
 * "Main Claude Sub", "Second Claude Sub" and "Claude Dubmate" read "Main", "Second" and "Dubmate": the agent's own name and the filler
 * words are already said by the mark next to it, so they are dropped, never the word that tells the accounts apart.
 *
 * Pure and dependency-free: the desktop renderer, the phone and the host can all use it. Case is never changed.
 */

/** Words that never tell two accounts apart (case does not matter). */
export const ACCOUNT_LABEL = {
  filler: ['sub', 'subs', 'subscription', 'account', 'acct', 'login', 'sign-in', 'signin', 'profile', 'the', 'my'],
} as const;

/** Joining marks left at either end once a word is dropped ("Claude · Work" -> "Work"). Brackets are handled as a pair, never alone. */
const EDGE = /^[\s·•\-–—|/:,]+|[\s·•\-–—|/:,]+$/g;
/** What separates words when the agent's name is looked for ("Claude-Work", "Claude/Work", "Claude · Work"). */
const SEP = /[\s·•\-–—|/:,]+/;

const fold = (s: string): string => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
const tidy = (s: string): string => {
  let t = s.replace(EDGE, '').trim();
  // A name wrapped whole in brackets loses them: "(Work)" -> "Work"; "Personal (Work)" stays as it is.
  const wrapped = /^[([](.*)[)\]]$/.exec(t);
  if (wrapped && !/[()[\]]/.test(wrapped[1]!)) t = wrapped[1]!.replace(EDGE, '').trim();
  return t;
};

/** The label without the agent's own name, matched as the whole phrase ("Claude Dubmate" -> "Dubmate"; "Test Harness" keeps "Harness"). */
function withoutAgent(label: string, agentName: string): string {
  const agent = agentName.split(SEP).map(fold).filter(Boolean);
  if (agent.length === 0) return label;
  // Split keeping the separators, so the words left keep their own joins.
  const parts = label.split(/([\s·•\-–—|/:,]+)/);
  const words = parts.map((p, i) => ({ p, i, word: i % 2 === 0 && p !== '' }));
  const idx = words.filter((w) => w.word);
  for (let start = 0; start + agent.length <= idx.length; start++) {
    if (agent.every((a, k) => fold(tidy(idx[start + k]!.p)) === a)) {
      const from = idx[start]!.i;
      const to = idx[start + agent.length - 1]!.i;
      return tidy([...parts.slice(0, from), ' ', ...parts.slice(to + 1)].join(''));
    }
  }
  return label;
}

/**
 * One account's short name. Drops the agent's name and filler words; a name left with only a number keeps its noun ("Claude account 2" ->
 * "account 2") or, with no noun to keep, stays whole ("Claude 2"); a label that is nothing but those words stays whole ("Claude", "Personal").
 */
export function accountShortName(label: string, agentName: string): string {
  const full = label.trim().replace(/\s+/g, ' ');
  if (full === '') return full;
  const noAgent = withoutAgent(full, agentName);
  const filler = new Set<string>(ACCOUNT_LABEL.filler);
  const kept = noAgent.split(' ').filter((w) => w !== '' && !filler.has(fold(tidy(w))));
  const short = tidy(kept.join(' '));
  const numberOnly = (s: string): boolean => /^[\d#.\s]+$/.test(s);
  if (short === '' || numberOnly(short)) return noAgent !== '' && !numberOnly(noAgent) ? noAgent : full;
  return short;
}

/**
 * The short names of one agent's accounts, by id. Two accounts whose short names would match (case and spaces do not matter) keep their full
 * labels; full labels that still match get " (2)", " (3)" in list order, so the names always tell the accounts apart.
 */
export function accountShortNames(accounts: ReadonlyArray<{ id: string; label: string }>, agentName: string): Record<string, string> {
  const key = (s: string): string => fold(s).replace(/\s+/g, ' ').trim();
  const short = accounts.map((a) => ({ id: a.id, full: a.label.trim().replace(/\s+/g, ' '), short: accountShortName(a.label, agentName) }));
  const count = new Map<string, number>();
  for (const s of short) count.set(key(s.short), (count.get(key(s.short)) ?? 0) + 1);
  const named = short.map((s) => ({ id: s.id, name: (count.get(key(s.short)) ?? 0) > 1 ? s.full : s.short }));
  const seen = new Map<string, number>();
  return Object.fromEntries(named.map((n) => {
    const k = key(n.name);
    const at = (seen.get(k) ?? 0) + 1;
    seen.set(k, at);
    return [n.id, at > 1 ? `${n.name} (${at})` : n.name];
  }));
}
