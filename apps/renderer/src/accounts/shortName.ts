import { AGENT_CHOICE_LABEL } from '#config';
import { accountShortNames } from '@idx/protocol/account-label';
import type { Profile } from '../host/rpc';
import { kindInfo } from '../store/profiles';

/**
 * ticket 1402: the account names the app shows beside a model. One rule everywhere (composer chip, model picker, chat header, Details
 * "Agents in this chat", the reply's model line, the limits list): an agent with one account needs no account name; an agent with several
 * names each by its short name ("Main", "Second", "Dubmate"), unique among that agent's accounts.
 */

type P = Pick<Profile, 'id' | 'label' | 'kind' | 'provider' | 'config'>;

/** The agent's own name for an account (an added ACP agent by its own name). */
export const agentNameOf = (p: P): string => {
  const agent = kindInfo(p).agent;
  return agent === 'acp' ? (p.config?.acpName ?? p.label) : AGENT_CHOICE_LABEL[agent];
};

/** The accounts that share an agent with `p` (an added ACP agent: the accounts of that same agent). */
export const siblingsOf = <T extends P>(p: P, profiles: readonly T[]): T[] => {
  const agent = kindInfo(p).agent;
  const acp = agent === 'acp' ? (p.config?.acpAgentId ?? p.id) : null;
  return profiles.filter((x) => kindInfo(x).agent === agent && (acp === null || (x.config?.acpAgentId ?? x.id) === acp));
};

/** The short name of `p` among its agent's accounts (always a name, even when the agent has one account). */
export function accountShortLabel(p: P, profiles: readonly P[]): string {
  const sib = siblingsOf(p, profiles);
  const list = sib.some((x) => x.id === p.id) ? sib : [...sib, p];
  return accountShortNames(list, agentNameOf(p))[p.id] ?? p.label;
}

/** The account name to show beside a model, or null when the agent has only this account. */
export function accountTag(p: P | null | undefined, profiles: readonly P[]): string | null {
  if (!p) return null;
  if (siblingsOf(p, profiles).filter((x) => x.id !== p.id).length === 0) return null;
  const name = accountShortLabel(p, profiles).trim();
  return name === '' ? null : name;
}

/** "Claude Opus 5.5 · Dubmate": a line with its account tag, or the line alone (no tag). */
export const withAccount = (line: string, tag: string | null | undefined): string => (tag ? `${line} · ${tag}` : line);
