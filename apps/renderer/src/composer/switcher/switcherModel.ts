import { COMPOSER_PICKERS } from '@idx/protocol/config-pickers';
import { accountSignedOut, limitReadingExpired } from '@idx/protocol/limit-view';
import { veniceIdOf } from '@idx/protocol/config-venice';
import { limitBar, limitLeft, limitUsed, limitWindowShort } from '@idx/protocol/limit-view';
import { LIMIT_VIEW } from '@idx/protocol/config-limits';
import {
  ACCOUNTS, AGENT_CHOICE_LABEL, modelScopeOf, agentAccountName, CHAT_FORK, LIMIT_REACHED, CHAT_OPTIONS, DEFAULT_PERMISSION_MODE, DSH_CLI, MODELS, MODEL_SWITCHER, PERMISSION_MODES,
  agyPermissionModes, codexPermissionModes, cursorPermissionModes, geminiPermissionModes, grokPermissionModes, kimiPermissionModes,
  opencodePermissionModes, permissionModeInfo, type AgentChoice,
} from '#config';
import type { AccountStatus, AccountUsage, Message, ModelInfo, PermissionMode, Profile, Session } from '../../host/rpc';
import { capabilitiesOf } from '../../accounts/capabilities';
import { costOf, namedUncensored, placeOf, uncensoredSource } from './places';
import { isLocalRow } from './pickerScope';
import { formatTokens } from '../../lib/format';
import { chatReach, modelOfWindow, reachFromMessages, reachFromUsage, type LimitReach } from '../../accounts/limit';
import { isReached, topWindow } from '../../accounts/meta';
import { chatCli, type ChatCli } from '../../chat/cliFeatures';
import { isAntigravity, isAntigravityAgent, isMetered, kindInfo } from '../../store/profiles';
import { effortControl } from '../ChatOptionsPickers';
import { buildModelMenu, earlyFor, isAutoChoice, isUnresolvedModelId, modelChipLabel, modelLabel, splitLatest, type ModelMenu, type ModelProvider, type ModelRow } from '../models';
import { modelSections, type ModelSort, type ModelStat } from '../modelUse';
import { rankModels, type ModelRankInput } from '@idx/protocol/model-search';
import { accountShortNames } from '@idx/protocol/account-label';

/*
 * ticket 1266: the pure half of the one model picker. Everything the tray draws is computed here from plain data (accounts, their usage
 * readings, each account's model list, the chat in front), so the rules are unit-tested without a DOM: limit state per account, the
 * rows per account and across every agent for a search, favourites, the ⌘1–⌘9 rows, the options of the highlighted model, what a pick
 * does (in place, another account, carry the chat to another agent, or refused with the reason) and the mode a carried chat starts in.
 */

const C = MODEL_SWITCHER.copy;
/** The rail's order: the agents people use most first. */
export const AGENT_ORDER: readonly AgentChoice[] = ['claude', 'codex', 'gemini', 'antigravity', 'grok', 'cursor', 'kimi', 'opencode', 'dsh'];

// ---------- limits ----------

export type LimitTone = 'ok' | 'near' | 'limited' | 'pay' | 'none';
export interface LimitState { tone: LimitTone; text: string; percentUsed?: number; /** The window and what is left, with no reset ("Week 61% left"). */ words?: string; /** ticket 1340: a plan account with no usage reading yet (never shown as room). */ unread?: boolean }

/** The refusal in the one way every surface says it ("5-hour: limit reached"); undefined when the agent did not say which window. */
export function reachSaid(r: LimitReach): string | undefined {
  const id = r.windowId ?? Object.keys(LIMIT_REACHED.windowName).find((k) => LIMIT_REACHED.windowName[k] === r.name);
  return id === undefined ? undefined : LIMIT_VIEW.copy.named(limitWindowShort(id), LIMIT_VIEW.copy.reached);
}

/**
 * One account's limit state at a glance, from its last usage reading. Never guessed: no reading says nothing. A plan account shows the
 * tightest window (the one closest to its limit) and when it resets; at or past the warning line it is "near"; a reached window is "limited".
 */
export function limitState(account: Pick<Profile, 'kind' | 'provider'>, usage: AccountUsage | undefined, now: number, when: (at: number) => string, known?: LimitReach | null): LimitState {
  // ticket 1340: the caller may pass the reach the limit bar sees (usage plus the chat's own limit notice), so a row never shows room the bar denies.
  // ticket 1672: a cap on one model (reach.model) is not the account's limit: the row keeps the all-models figure; the cap is a quiet note beside it.
  const reach = known === undefined ? reachFromUsage(usage, now) : known;
  if (reach && !reach.model) return { tone: 'limited', text: C.limit.limited(reach.resetsAt !== undefined ? when(reach.resetsAt) : null, reachSaid(reach)), percentUsed: 100 };
  const caps = capabilitiesOf(account);
  if (caps.billing === 'per-token') return { tone: 'pay', text: C.limit.payPerUse };
  if (caps.usageStyle !== 'plan-windows') return { tone: 'none', text: '' };
  // ticket 1672: the all-models figure: a per-model window (Fable's own weekly) never stands for the account.
  const top = topWindow(usage && { ...usage, windows: usage.windows.filter((w) => modelScopeOf(w.id) === undefined) }, now);
  if (!top || top.percent === undefined) return { tone: 'none', text: '', unread: true };
  const used = limitUsed(top.percent)!;
  const short = limitWindowShort(top.id, top.resetsAt);
  const text = C.limit.left(limitLeft(used)!, short, top.resetsAt !== undefined ? when(top.resetsAt) : null);
  return { tone: limitBar({ percent: used, warning: top.status === 'allowed_warning' }).state === 'ok' ? 'ok' : 'near', text, words: LIMIT_VIEW.copy.named(short, LIMIT_VIEW.copy.figure(used)), percentUsed: used };
}

// ---------- agents and accounts ----------

export interface SwitchAccount {
  id: string; label: string; agent: AgentChoice; cliName: string; provider: ModelProvider; cli: ChatCli | null;
  profile: Profile; limit: LimitState; metered: boolean; mark?: string;
  /** ticket 1864: signed out, refused, its last check failed, or only an old reading with no reset time: never suggested. */
  unfit?: boolean;
  /** Ticket 1402: the account's short name among its agent's accounts ("Dubmate"); set by agentGroups. */
  short?: string;
}
export interface AgentGroup { agent: AgentChoice; name: string; accounts: SwitchAccount[]; ready: boolean; acpId?: string; mark?: string }

export const providerOf = (p: Pick<Profile, 'provider'>): ModelProvider =>
  (p.provider in MODELS.providerLabel ? p.provider : 'claude') as ModelProvider;

export function switchAccount(p: Profile, usage: AccountUsage | undefined, now: number, when: (at: number) => string, known?: LimitReach | null, status?: AccountStatus): SwitchAccount {
  const agent = kindInfo(p).agent;
  const added = agent === 'acp';
  const unfit = accountSignedOut(status, usage) || usage?.check?.ok === false || limitReadingExpired(usage, now);
  return {
    ...(unfit ? { unfit } : {}),
    id: p.id, label: p.label, agent, cliName: added ? (p.config?.acpName ?? p.label) : AGENT_CHOICE_LABEL[agent], provider: providerOf(p), cli: chatCli(p.provider, isAntigravityAgent(p)),
    profile: p, limit: limitState(p, usage, now, when, known), metered: isMetered(p),
    ...(p.config?.acpMark ? { mark: p.config.acpMark } : {}),
  };
}

/**
 * Ticket 1384: the accounts the picker offers. An account whose agent the host found missing or broken on this Mac is left out (the chat
 * in front keeps its own, so its chip still names it); `missing` is those agents once each, in rail order, for the one quiet "Add an agent".
 */
export function pickerProfiles(profiles: readonly Profile[], currentId: string | null): { shown: Profile[]; missing: AgentChoice[] } {
  const shown = profiles.filter((p) => p.available !== false || p.id === currentId);
  const have = new Set(shown.map((p) => kindInfo(p).agent));
  const gone = new Set(profiles.filter((p) => p.available === false && p.off !== true && !have.has(kindInfo(p).agent)).map((p) => kindInfo(p).agent));
  return { shown, missing: AGENT_ORDER.filter((a) => gone.has(a)) };
}

/** Ticket 1402: each account of one agent gets its short name, unique among them ("Main", "Second", "Dubmate"). */
const withShort = (list: SwitchAccount[], agentName: string, all: readonly Profile[] = []): SwitchAccount[] => {
  // Named among EVERY account of the agent (not only the ones offered here), so the picker and the chip always say the same name.
  const acp = list[0]?.agent === 'acp' ? (list[0].profile.config?.acpAgentId ?? null) : null;
  const same = all.filter((p) => kindInfo(p).agent === list[0]?.agent && (list[0]?.agent !== 'acp' || (p.config?.acpAgentId ?? p.id) === (acp ?? list[0]?.id)));
  const names = accountShortNames([...list, ...same.filter((p) => !list.some((a) => a.id === p.id))], agentName);
  return list.map((a) => ({ ...a, short: names[a.id] ?? a.label }));
};

/** Every agent with at least one account, in rail order; agents that are not set up on this Mac go last. */
export function agentGroups(profiles: readonly Profile[], usage: Record<string, AccountUsage | undefined>, notReady: readonly string[], now: number, when: (at: number) => string, reaches?: Readonly<Record<string, LimitReach | null>>, allProfiles: readonly Profile[] = profiles): AgentGroup[] {
  const groups: AgentGroup[] = [];
  const known = (id: string): LimitReach | null | undefined => (reaches && id in reaches ? reaches[id] : undefined);
  for (const agent of AGENT_ORDER) {
    const list = profiles.filter((p) => kindInfo(p).agent === agent);
    if (list.length === 0) continue;
    groups.push({ agent, name: AGENT_CHOICE_LABEL[agent], accounts: withShort(list.map((p) => switchAccount(p, usage[p.id], now, when, known(p.id))), AGENT_CHOICE_LABEL[agent], allProfiles), ready: !notReady.includes(agent) });
  }
  const added = new Map<string, Profile[]>();
  for (const p of profiles) {
    if (kindInfo(p).agent !== 'acp') continue;
    const id = p.config?.acpAgentId ?? p.id;
    added.set(id, [...(added.get(id) ?? []), p]);
  }
  for (const [acpId, list] of added) {
    const first = list[0]!;
    const mark = first.config?.acpMark;
    groups.push({
      agent: 'acp', acpId, name: first.config?.acpName ?? first.label,
      ...(mark ? { mark } : {}),
      accounts: withShort(list.map((p) => switchAccount(p, usage[p.id], now, when, known(p.id))), first.config?.acpName ?? first.label, allProfiles),
      ready: !notReady.includes('acp'),
    });
  }
  return [...groups.filter((g) => g.ready), ...groups.filter((g) => !g.ready)];
}

// ---------- rows ----------

export interface PickRow {
  /** Unique across every account: `<account>:<model>`. */
  key: string; accountId: string; agent: AgentChoice; cliName: string; accountLabel: string;
  /** Ticket 1402: the account's short name, for headings and tooltips (search still reads the whole label). */
  accountShort?: string;
  value: string; label: string; description?: string; tags: string[]; auto: boolean; custom: boolean; billed: boolean;
  mark?: string;
  /** ticket 2057: the person's own uncensored mark; the model runs on this Mac; its provider says it is free. */
  marked?: boolean; local?: boolean; free?: boolean; /** The name of the place it runs, as its heading says it. */ home?: string;
  /** ticket 1370: the quiet second line (size, quantisation, context, local), from the agent's own list. */
  facts?: string;
  /** Ticket 1700: Venice's own facts for a `venice/*` row (absent = not reported). */
  venice?: NonNullable<ModelInfo['venice']>;
  /** a provider line of a long list (not a model): picking it opens or closes the provider's models. */
  header?: { provider: string; count: number; open: boolean; /** ticket 2057: "Show all N" of one place of OpenCode's list. */ place?: string };
}
export interface RowSection { id: string; label: string; rows: PickRow[]; /** Ticket 1573: only the newest few of a long list are drawn; "All N models" opens the rest. */ compact?: boolean; /** Ticket 1752: a group of one provider's models: its rows show the model name only; the provider is the heading. */ provider?: string }

/** Ticket 1700: the privacy tier and the Uncensored mark of a Venice row, in the words of `COMPOSER_PICKERS.venice`. */
export const veniceTags = (v: PickRow['venice']): string[] => (v === undefined ? [] : [v.privacy ? COMPOSER_PICKERS.venice.privacy[v.privacy] : '', v.uncensored === true ? COMPOSER_PICKERS.venice.uncensoredTag : ''].filter((t) => t !== ''));
/** The right-hand price of a Venice row; null for any other row. A price Venice did not report says so (never $0). */
export const venicePrice = (r: { value: string; venice?: PickRow['venice'] | undefined }): string | null => {
  if (veniceIdOf(r.value) === null || r.venice === undefined) return null;
  const V = COMPOSER_PICKERS.venice;
  return r.venice.inputPerM !== undefined && r.venice.outputPerM !== undefined ? V.price(r.venice.inputPerM, r.venice.outputPerM) : V.priceNotReported;
};
/** The hover lines of a Venice row: tier, price, and the uncensored note; one line saying nothing was reported when Venice's list was not read. */
export const veniceHover = (r: { value: string; venice?: PickRow['venice'] | undefined }): string[] => {
  if (veniceIdOf(r.value) === null) return [];
  const V = COMPOSER_PICKERS.venice;
  if (r.venice === undefined) return [V.notReported];
  return [r.venice.privacy ? V.privacyHover[r.venice.privacy] : '', V.priceHover(r.venice.inputPerM ?? null, r.venice.outputPerM ?? null), r.venice.uncensored === true ? V.uncensoredHover : ''].filter((t) => t !== '');
};
/** ticket 2057: an uncensored model (the person's mark, else Venice's flag, else its own words). */
export const isUncensoredRow = (r: Pick<PickRow, 'value' | 'auto'> & { header?: PickRow['header'] | undefined; venice?: PickRow['venice'] | undefined; label?: string; marked?: boolean | undefined }): boolean => r.header === undefined && !r.auto && uncensoredSource({ ...r, label: r.label ?? '' }) !== null;

/** A row with the person's mark, where it runs and its known cost, and the Uncensored tag said once (not where its own name already says it). */
export function describedRow(r: PickRow, marked: boolean | undefined, account: Pick<SwitchAccount, 'agent' | 'profile'> | undefined, custom?: ReadonlyMap<string, string>): PickRow {
  if (r.auto) return r;
  const place = account?.agent === 'opencode' ? placeOf(r, custom) : undefined;
  const row: PickRow = { ...r, ...(marked !== undefined ? { marked } : {}), ...(place?.kind === 'mac' || isLocalRow(r, account) ? { local: true } : {}), ...(place && costOf(r, place) === 'free' ? { free: true } : {}), ...(place ? { home: place.label } : {}) };
  const source = uncensoredSource(row);
  const tag = COMPOSER_PICKERS.venice.uncensoredTag;
  const tags = row.tags.filter((t) => t !== tag);
  return { ...row, tags: source === null || (source === 'name' && namedUncensored({ value: '', label: row.label })) ? tags : [...tags, tag] };
}

const toRow = (a: Pick<SwitchAccount, 'id' | 'agent' | 'cliName' | 'label' | 'mark' | 'short'>, menu: ModelMenu, r: ModelRow, auto: boolean): PickRow => ({
  key: `${a.id}:${r.value}`, accountId: a.id, agent: a.agent, cliName: a.cliName, accountLabel: a.label, accountShort: a.short ?? a.label, value: r.value, label: r.label,
  ...(r.description && !r.unsourced ? { description: r.description } : {}),
  tags: [r.early ? MODELS.early.tag : '', menu.provider === 'cursor' && r.billing !== undefined && r.billing !== 'included' ? MODELS.cursorGroups.billedTag : '', ...veniceTags(r.venice)].filter((t) => t !== '') as string[],
  auto, custom: r.custom === true, billed: menu.provider === 'cursor' && r.billing !== undefined && r.billing !== 'included',
  ...(a.mark ? { mark: a.mark } : {}),
  ...(r.facts ? { facts: r.facts } : {}),
  ...(r.venice ? { venice: r.venice } : {}),
});

/** The model menu of one account. An added agent uses only the models that account reported, under its own name. */
export const menuFor = (a: Pick<SwitchAccount, 'provider'> & { agent?: string | null | undefined; cliName?: string | undefined }, models: readonly ModelInfo[], custom: readonly string[] = []): ModelMenu => {
  if (a.agent === 'acp') {
    const name = a.cliName ?? AGENT_CHOICE_LABEL.acp;
    const rest = models.filter((m) => m.isDefault !== true && m.value !== MODELS.defaultAlias && m.value !== MODELS.autoAlias);
    return {
      provider: 'dsh',
      providerLabel: name,
      auto: { value: MODELS.autoAlias, label: MODELS.autoLabel, description: `${name} picks its own model.` },
      rows: rest.map((m) => ({ value: m.value, label: m.displayName || m.value, ...(m.description ? { description: m.description } : {}) })),
    };
  }
  return buildModelMenu(models, a.provider, custom, earlyFor(a.provider, a.agent), a.agent);
};

/** Every row of one account, Auto first. */
export function rowsOf(a: SwitchAccount, menu: ModelMenu): PickRow[] {
  return [toRow(a, menu, menu.auto, true), ...menu.rows.map((r) => toRow(a, menu, r, false))];
}

/** One account's list in sections (Auto, Favourites, Recent, Latest, the rest), from the composer's own section rules. */
export function sectionsOf(a: SwitchAccount, menu: ModelMenu, o: { latestFirst: boolean; stats: Map<string, ModelStat>; sort: ModelSort; pinned: readonly string[]; recent: readonly string[] }): RowSection[] {
  const split = o.latestFirst ? splitLatest(menu) : null;
  const ordered = split ? [...split.latest, ...split.more, ...menu.rows.filter((r) => r.custom)] : menu.rows;
  const out: RowSection[] = [{ id: 'auto', label: '', rows: [toRow(a, menu, menu.auto, true)] }];
  // Ticket 1370: a local server's models sit under Installed, never under the agent's maker ("Claude" over Ollama models).
  const heading = a.profile.config?.endpointMode === 'local' ? MODELS.installedHeading : menu.providerLabel;
  for (const s of modelSections(ordered, heading, o.stats, o.sort, o.pinned, o.recent, split?.latest ?? [])) {
    out.push({ id: s.id, label: s.label, rows: s.rows.map((r) => toRow(a, menu, r, false)) });
  }
  return out;
}

/** What search reads of a row. An agent's Default row is found by its own name or the agent's, never by words in its explanation ("picks Pro or Flash"). */
export const searchInput = (r: PickRow): ModelRankInput => (r.auto
  ? { id: r.label, name: r.label, extra: `${r.cliName} ${r.accountLabel}` }
  : { id: r.value, name: r.label, extra: [r.cliName, r.accountLabel, r.description ?? '', r.facts ?? '', ...r.tags, isUncensoredRow(r) ? 'uncensored' : '', r.local ? 'local' : '', r.free ? 'free' : '', r.home ?? ''].join(' ') });

/**
 * ticket 1370: search across every agent with the one model matcher (`@idx/protocol/model-search`): case and separators do not matter, a
 * typo is forgiven, and the order is exact, prefix, word start, substring, fuzzy, typo. `prefer` lifts pinned (2) and recent (1) models
 * inside their tier; within a rank the agents keep their rail order.
 */
export function searchRows(all: readonly PickRow[], query: string, prefer?: (r: PickRow) => number): PickRow[] {
  return rankModels(all, query, searchInput, prefer);
}

/** Search results grouped under their agent (and account when the agent has more than one), in result order. */
export function groupResults(rows: readonly PickRow[], multi: (agent: AgentChoice) => boolean): RowSection[] {
  const out: RowSection[] = [];
  for (const r of rows) {
    const id = r.agent === 'acp' ? `acp:${r.accountId}` : multi(r.agent) ? `${r.agent}:${r.accountId}` : r.agent;
    let s = out.find((x) => x.id === id);
    if (!s) { s = { id, label: r.agent === 'acp' || multi(r.agent) ? agentAccountName(r.cliName, r.accountShort ?? r.accountLabel, ' · ') : r.cliName, rows: [] }; out.push(s); }
    s.rows.push(r);
  }
  return out;
}

/**
 * Ticket 1402 (owner: "duplicate models are shown when we have multiple accounts"): one row per model per agent. For an agent with several
 * accounts, the row of the account in view (`viewOf`) stands for the model; another account's row stays only when the account in view does
 * not list that model. Order is kept.
 */
export function oneRowPerModel(rows: readonly PickRow[], groupOf: (r: PickRow) => { group: string; view: string | null } | null): PickRow[] {
  // Run it AFTER the filters: a model whose row of the account in view was filtered out keeps the first row that is left (never none).
  const keyOf = (r: PickRow, g: { group: string }): string => `${g.group}|${r.auto ? '\u0000auto' : r.value}`;
  const inView = new Set<string>();
  for (const r of rows) { const g = groupOf(r); if (g && g.view === r.accountId) inView.add(keyOf(r, g)); }
  const taken = new Set<string>();
  return rows.filter((r) => {
    const g = groupOf(r);
    if (!g) return true;
    const k = keyOf(r, g);
    if (inView.has(k)) return g.view === r.accountId;
    if (taken.has(k)) return false;
    taken.add(k);
    return true;
  });
}

/**
 * Favourites of one CLI (ticket 1698): the starred ids of each group's own CLI, each under the account in front for it (the chat's own
 * account when it is that agent's, else the agent's first account). Another CLI's stars never show here.
 */
export function favouriteRows(byAccount: ReadonlyMap<string, readonly PickRow[]>, groups: readonly AgentGroup[], starred: Readonly<Record<string, readonly string[]>>, currentAccountId: string | null): PickRow[] {
  const out: PickRow[] = [];
  for (const g of groups) {
    const acc = g.accounts.find((a) => a.id === currentAccountId) ?? g.accounts[0];
    if (!acc) continue;
    for (const id of starred[g.agent] ?? []) {
      const row = byAccount.get(acc.id)?.find((r) => r.value === id && !r.auto);
      if (row && !out.some((o) => o.key === row.key)) out.push(row);
    }
  }
  return out;
}

/**
 * the provider of a model of an agent that names it in the model's name ("Venice/DeepSeek V4.1" or the id "venice/deepseek-v4"), with the
 * name that is left. The agent's own prefix ("OpenCode/Beam Free") is the agent, not a provider, and is left as the agent's own models.
 */
export function providerSplit(row: Pick<PickRow, 'label' | 'value' | 'cliName'>): { provider: string; name: string } | null {
  const m = /^([^/]{1,40}?)\s*\/\s*(.+)$/.exec(row.label) ?? /^([^/]{1,40}?)\/(.+)$/.exec(row.value);
  if (!m) return null;
  const provider = m[1]!.trim();
  return provider === '' ? null : { provider, name: m[2]!.trim() };
}

/**
 * one agent's rows by provider (a long list such as OpenCode's: provider, then model). Each provider is a header row followed by its models
 * when `isOpen(provider)`; models with no provider sit first under the agent's own name, then the provider `first` (the one holding the model in use), then the rest A to Z. Fewer than two providers, or no more models than `min`,
 * returns the rows as they are (null), so a short list never grows a layer.
 */
export function providerRows(rows: readonly PickRow[], agentKey: string, agentName: string, accountId: string, min: number, isOpen: (provider: string) => boolean, first: string | null = null): PickRow[] | null {
  const models = rows.filter((r) => !r.auto);
  if (models.length <= min) return null;
  const by = new Map<string, PickRow[]>();
  for (const r of models) {
    const p = providerSplit(r)?.provider ?? agentName;
    by.set(p, [...(by.get(p) ?? []), r]);
  }
  if (by.size < 2) return null;
  const out: PickRow[] = rows.filter((r) => r.auto);
  const head = (provider: string, list: PickRow[], open: boolean): PickRow => ({
    key: `provider:${agentKey}:${provider}`, accountId, agent: list[0]!.agent, cliName: list[0]!.cliName, accountLabel: list[0]!.accountLabel, value: '', label: provider,
    tags: [], auto: false, custom: false, billed: false, header: { provider, count: list.length, open },
  });
  for (const [provider, list] of [...by].sort((a, b) => (a[0] === agentName ? -1 : b[0] === agentName ? 1 : a[0] === first ? -1 : b[0] === first ? 1 : a[0].localeCompare(b[0])))) {
    const open = isOpen(provider);
    out.push(head(provider, list, open), ...(open ? list : []));
  }
  return out;
}

/**
 * Ticket 1752: the provider a row names in its own name ("Venice/Dolphin Mistral" with the id `venice/dolphin-mistral`); null when it names none.
 * Stricter than `providerSplit`: the id must carry the same provider, so "Claude Opus 4.5 / thinking" is not a provider "Claude Opus 4.5".
 */
export function namedProvider(row: Pick<PickRow, 'label' | 'value' | 'cliName' | 'auto' | 'header'>): { provider: string; name: string } | null {
  if (row.auto || row.header !== undefined) return null;
  const ps = providerSplit(row);
  if (!ps || ps.provider.toLowerCase() === row.cliName.toLowerCase()) return null;
  const slug = ps.provider.toLowerCase().replace(/\s+/g, '-');
  return row.value.toLowerCase().startsWith(`${slug}/`) ? ps : null;
}

/**
 * Ticket 1752: one heading per provider instead of the provider repeated on every row. A section whose rows name a provider is cut into one
 * section per provider (rows of the same provider together, in the order they were listed); rows that name none stay in the section's own
 * first part, which keeps the section's id (the agent's action sits on it). A section of provider lines (`header` rows) is left as it is.
 */
export function splitByProvider(sections: readonly RowSection[], skip: (r: PickRow) => boolean = () => false): RowSection[] {
  const named = (r: PickRow) => (skip(r) ? null : namedProvider(r));
  const out: RowSection[] = [];
  for (const sec of sections) {
    if (sec.id === 'starred' || sec.id === 'recent' || sec.rows.some((r) => r.header !== undefined) || !sec.rows.some((r) => named(r) !== null)) { out.push(sec); continue; }
    const plain = sec.rows.filter((r) => named(r) === null);
    const by = new Map<string, PickRow[]>();
    for (const r of sec.rows) { const p = named(r)?.provider; if (p !== undefined) by.set(p, [...(by.get(p) ?? []), r]); }
    const head = (p: string) => (sec.label ? `${sec.label} \u00b7 ${p}` : p);
    let first = true;
    if (plain.length > 0) { out.push({ ...sec, rows: plain }); first = false; }
    for (const [p, rows] of by) {
      out.push({ id: first ? sec.id : `${sec.id}:provider:${p}`, label: head(p), rows, provider: p, ...(sec.compact ? { compact: true } : {}) });
      first = false;
    }
  }
  return out;
}

/** The ⌘1–⌘9 label of a visible row (its place in the drawn list), or null past nine. */
export const shortcutOf = (index: number): string | null => (index >= 0 && index < MODEL_SWITCHER.shortcutsMax ? `⌘${index + 1}` : null);

/** Moves the highlight by `step` through the visible rows, stopping at the ends. */
export const moveHighlight = (rows: readonly PickRow[], key: string | null, step: number): string | null => {
  if (rows.length === 0) return null;
  const at = key === null ? -1 : rows.findIndex((r) => r.key === key);
  if (at === -1) return rows[step > 0 ? 0 : rows.length - 1]!.key;
  return rows[Math.min(rows.length - 1, Math.max(0, at + step))]!.key;
};

// ---------- options of the highlighted model ----------

export type ModelOptions =
  | { kind: 'effort'; levels: ReadonlyArray<{ id: string; label: string; help?: string }> }
  | { kind: 'none' }
  | { kind: 'unavailable'; reason: string };

/**
 * The options the HIGHLIGHTED model really supports, read from that model's own entry in its agent's list (never the chat's current
 * model): an agent or model without effort shows nothing, and one still loading says so rather than showing stale levels.
 */
export function optionsFor(cli: ChatCli | null, model: ModelInfo | undefined, loaded: boolean): ModelOptions {
  const c = effortControl(cli, model, loaded);
  if (c.kind === 'menu') return { kind: 'effort', levels: c.levels };
  if (c.kind === 'dimmed') return { kind: 'unavailable', reason: c.reason };
  return { kind: 'none' };
}

/** The ModelInfo behind a row; Auto resolves to the agent's default model (what Auto runs), as the effort chip always did. */
export function modelInfoOf(row: PickRow | undefined, models: readonly ModelInfo[]): ModelInfo | undefined {
  if (!row) return undefined;
  const exact = models.find((m) => m.value === row.value);
  if (exact) return exact;
  return row.auto ? models.find((m) => m.isDefault === true || m.value === MODELS.defaultAlias || m.value === MODELS.autoAlias) ?? models.find((m) => m.cliDefault === true) : undefined;
}

/** The effort the chat runs for this model: its saved level when the model lists it, else Default (what the agent runs). */
export const effortShown = (opts: ModelOptions, saved: string | null | undefined): string | undefined =>
  opts.kind === 'effort' && saved && opts.levels.some((l) => l.id === saved) ? saved : undefined;

export const effortWord = (id: string | undefined): string => (id === undefined ? C.effortDefault : CHAT_OPTIONS.effortLevels.find((l) => l.id === id)?.label ?? id);

// ---------- what a pick does ----------

export type SwitchPlan =
  | { kind: 'draft' }
  | { kind: 'same' }
  | { kind: 'account' }
  | { kind: 'carry' }
  | { kind: 'blocked'; reason: string };

/**
 * What picking a model of `target` does from where the person is. A new chat (no chat yet) just changes its picks. In a chat: the same
 * account changes the model in place; another account of the same agent moves the chat (the existing account move, whole history);
 * another agent continues the chat there with the carried conversation, unless that agent cannot take one (said here, not later).
 */
export function planSwitch(a: { hasChat: boolean; currentAccountId: string | null; currentAgent: AgentChoice | null; currentAcpId?: string | null; target: SwitchAccount; ready: boolean; hasMessages: boolean }): SwitchPlan {
  if (!a.hasChat) return a.ready ? { kind: 'draft' } : { kind: 'blocked', reason: C.cannot.notReady(a.target.cliName) };
  if (a.target.id === a.currentAccountId) return { kind: 'same' };
  if (a.target.agent === a.currentAgent) {
    const next = a.target.profile.config?.acpAgentId ?? null;
    if (a.target.agent !== 'acp' || a.currentAcpId === undefined || a.currentAcpId === next) return { kind: 'account' };
  }
  if (!a.ready) return { kind: 'blocked', reason: C.cannot.notReady(a.target.cliName) };
  // An Antigravity account that runs agy in a terminal has no message box to put a carried chat in.
  if (isAntigravity(a.target.profile)) return { kind: 'blocked', reason: C.cannot.terminalOnly(a.target.cliName) };
  if (!a.hasMessages) return { kind: 'blocked', reason: C.cannot.nothingYet };
  return { kind: 'carry' };
}

/** The modes an agent offers (the composer's mode menu lists the same). */
export function modesOf(agent: AgentChoice): readonly string[] {
  switch (agent) {
    case 'dsh': return DSH_CLI.modes;
    case 'codex': return codexPermissionModes();
    case 'antigravity': return agyPermissionModes();
    case 'kimi': return kimiPermissionModes();
    case 'opencode': return opencodePermissionModes();
    case 'grok': return grokPermissionModes();
    case 'cursor': return cursorPermissionModes(undefined);
    case 'gemini': return geminiPermissionModes(undefined);
    default: return PERMISSION_MODES.map((m) => m.id);
  }
}

/**
 * The mode a carried chat starts in: the target agent's own remembered (or default) mode for this project, never the old chat's.
 * A mode the agent does not offer falls back to the default; a dangerous mode the project never confirmed is never started silently.
 */
export function carryMode(a: { resolved: PermissionMode; offered: readonly string[]; confirmed: boolean }): PermissionMode {
  const fallback = a.offered.includes(DEFAULT_PERMISSION_MODE) ? DEFAULT_PERMISSION_MODE : (a.offered[0] as PermissionMode | undefined) ?? DEFAULT_PERMISSION_MODE;
  const m = a.offered.includes(a.resolved) ? a.resolved : fallback;
  return permissionModeInfo(m).dangerous && !a.confirmed ? fallback : m;
}

/** "9k" from the pack's characters (the same estimate the budget uses). */
export const tokensText = (chars: number): string => formatTokens(Math.round(chars / CHAT_FORK.charsPerToken));

/**
 * The explicit row an agent's default really runs (what answered last, else what its default resolves to), or null when the list does not
 * name it. The tick then sits on that row, so the model in use is never "Default model" beside a chip that names a model.
 */
export function autoResolvedValue(menu: ModelMenu, models: readonly ModelInfo[], answered?: string | null): string | null {
  const rowFor = (id: string | null | undefined): string | null => {
    if (!id) return null;
    const direct = menu.rows.find((r) => r.value === id);
    if (direct) return direct.value;
    return menu.rows.find((r) => models.find((m) => m.value === r.value)?.resolvedModel === id)?.value ?? null;
  };
  const def = models.find((m) => m.isDefault === true || m.value === MODELS.defaultAlias);
  const started = models.find((m) => m.cliDefault === true && m.isDefault !== true);
  return rowFor(answered) ?? (def?.resolvedModel && def.resolvedModel !== def.value ? rowFor(def.resolvedModel) : null) ?? rowFor(menu.autoTarget) ?? rowFor(started?.value);
}

/** `resolved` (see autoResolvedValue): when the chat is on the agent's default and its real model is a row, that row is the one in use. */
export const isCurrentRow = (row: PickRow, currentAccountId: string | null, current: string, menu: ModelMenu | undefined, resolved?: string | null): boolean => {
  if (row.accountId !== currentAccountId) return false;
  const onAuto = !!menu && isAutoChoice(current, menu);
  if (row.auto) return onAuto && !resolved;
  return onAuto ? !!resolved && row.value === resolved : row.value === current;
};

/**
 * ticket 1266: a model by the name a person knows, never "Default model" or a raw id: what really answered last when known, else the
 * picked model, else what the agent's default resolves to (its default row's model, the one Auto runs, the one the agent started on),
 * else the agent's own name.
 */
/** The chip's words when the plain label would be "Default model": the real model's name, else the agent's name. */
export function concreteChipLabel(current: string | null | undefined, menu: ModelMenu, models: readonly ModelInfo[], answered?: string | null): string {
  const name = concreteModelLabel(current, menu, models, answered);
  return name === MODELS.autoLabel ? menu.providerLabel : name;
}

export function concreteModelLabel(current: string | null | undefined, menu: ModelMenu, models: readonly ModelInfo[], answered?: string | null): string {
  if (answered) return modelLabel(answered, models);
  if (current && !isAutoChoice(current, menu)) return modelLabel(current, models);
  const def = models.find((m) => m.isDefault === true || m.value === MODELS.defaultAlias);
  if (def?.resolvedModel && def.resolvedModel !== def.value) return modelLabel(def.resolvedModel, models);
  if (menu.autoTarget) return modelLabel(menu.autoTarget, models);
  const started = models.find((m) => m.cliDefault === true && m.isDefault !== true);
  if (started) return modelLabel(started.value, models);
  return menu.providerLabel;
}

/**
 * v5: the words of the model chip. Always a name a person knows, never blank and never a raw id: the model the chat runs (what answered last,
 * or its pick), else the name the agent's default resolves to, else the agent's own name.
 */
export function chipNameOf(a: { current: string | null | undefined; menu: ModelMenu; models: readonly ModelInfo[]; answered?: string | null; agentName: string; /** The agent ran another model than the one asked for: the chip names the one it ran. */ ran?: string | undefined }): string {
  const { current, menu, models, answered, agentName } = a;
  if (a.ran && a.ran.trim() !== '') return a.ran;
  const plain = modelChipLabel(current, menu, models);
  let label = plain;
  if (isAutoChoice(current, menu) || plain === MODELS.autoLabel) label = concreteChipLabel(current, menu, models, answered);
  else if (isUnresolvedModelId(current, models)) label = answered ? modelLabel(answered, models) : concreteChipLabel(null, menu, models, null);
  const text = label.trim();
  // ticket 1804: the agent's default with no name read yet says a quiet neutral word: the toolbar already names the agent, so it is never repeated here.
  if (text === '' || text === MODELS.unknownLabel || text === MODELS.autoLabel || text === menu.providerLabel || text === agentName) return COMPOSER_PICKERS.copy.modelUnreadWord;
  return text;
}

/** v5: an agent's limit in the short form for its row ("Week 22% left", "pay per use"); amber (`hot`) below `amberUnderLeft`. No reading, no text. */
export function limitShort(l: LimitState): { text: string; hot: boolean } {
  if (l.tone === 'pay') return { text: C.short.pay, hot: false };
  // ticket 1820: a reached row keeps its reset time (or says none was reported).
  if (l.tone === 'limited') return { text: l.text !== '' ? l.text : C.short.limited, hot: true };
  // ticket 1350: no reading, no words. "usage not reported" under every account said nothing (the row keeps its 40 px either way).
  if (l.percentUsed === undefined) return { text: '', hot: false };
  const left = limitLeft(limitUsed(l.percentUsed))!;
  return { text: l.words ?? C.short.left(left), hot: left < MODEL_SWITCHER.amberUnderLeft };
}

/**
 * v5: the few models an agent's panel opens on: the newest of each family, in the agent's own order. An agent whose list has no families
 * (or none read yet) opens on its first rows, Default first. The model in use is always among them.
 */
export function compactRows(all: readonly PickRow[], menu: ModelMenu, inUse: (r: PickRow) => boolean, max = 6): PickRow[] {
  const latest = splitLatest(menu).latest.flatMap((m) => all.filter((r) => !r.auto && r.value === m.value));
  const base = latest.length > 0 ? latest : all.slice(0, max);
  // Ticket 1699: every provider the list holds shows a few of its own models, so a provider the person set up (Venice under OpenCode) is not hidden behind "All N models".
  const seen = new Set(base.map((r) => providerSplit(r)?.provider).filter((p): p is string => p !== undefined));
  const taken = new Map<string, number>();
  const extra = all.filter((r) => {
    const p = r.auto || r.header ? undefined : providerSplit(r)?.provider;
    if (p === undefined || seen.has(p)) return false;
    const n = taken.get(p) ?? 0;
    if (n >= MODEL_SWITCHER.compactPerProvider) return false;
    taken.set(p, n + 1);
    return true;
  });
  const rows = [...base, ...extra];
  const cur = all.find(inUse);
  return cur && !rows.includes(cur) ? [cur, ...rows] : rows;
}

// ---------- ticket 1340: one limit truth per account, and the account to suggest at a limit ----------

/**
 * Each account's reached limit as the limit bar sees it: the account's own usage report, settled by and joined with the newest limit notice
 * of the chats that run on it (the chat in front with its own model). An account no chat and no report speaks for is absent (the picker
 * then reads its usage alone).
 */
export function accountReaches(
  profiles: readonly Pick<Profile, 'id'>[], usage: Record<string, AccountUsage | undefined>,
  chats: readonly { id: string; profileId: string; messages: readonly Message[]; model?: string | null | undefined }[], now: number, front?: string | null,
): Record<string, LimitReach | null> {
  return reachesAndCaps(profiles, usage, chats, now, front).reaches;
}

/** ticket 1672: an account's cap on ONE model ("Fable"), from the same source as `accountReaches`; the account's other models still answer. */
export function accountModelCaps(
  profiles: readonly Pick<Profile, 'id'>[], usage: Record<string, AccountUsage | undefined>,
  chats: readonly { id: string; profileId: string; messages: readonly Message[]; model?: string | null | undefined }[], now: number, front?: string | null,
): Record<string, LimitReach | null> {
  return reachesAndCaps(profiles, usage, chats, now, front).caps;
}

function modelReachFromUsage(u: AccountUsage | undefined, now: number): LimitReach | null {
  for (const w of u?.windows ?? []) {
    const scope = modelScopeOf(w.id);
    const model = modelOfWindow(w.id);
    if (scope !== undefined && model && isReached(w, now, scope)) return { windowId: w.id, name: model, resetsAt: w.resetsAt, model };
  }
  return null;
}

function reachesAndCaps(
  profiles: readonly Pick<Profile, 'id'>[], usage: Record<string, AccountUsage | undefined>,
  chats: readonly { id: string; profileId: string; messages: readonly Message[]; model?: string | null | undefined }[], now: number, front?: string | null,
): { reaches: Record<string, LimitReach | null>; caps: Record<string, LimitReach | null> } {
  const reaches: Record<string, LimitReach | null> = {};
  const caps: Record<string, LimitReach | null> = {};
  for (const p of profiles) {
    const u = usage[p.id];
    // The chat in front first: it is the one whose limit bar the person is looking at.
    const mine = chats.filter((c) => c.profileId === p.id).sort((a, b) => Number(b.id === front) - Number(a.id === front));
    let reach: LimitReach | null = reachFromUsage(u, now);
    // The account's own report of a per-model window at its cap: a model-only reach, not the account's.
    if (!reach) reach = modelReachFromUsage(u, now);
    for (const c of mine) {
      if (reach && !reach.model) break;
      const r = c.id === front ? chatReach(u, c.messages, now, c.model ?? null, p.id) : reachFromMessages(c.messages, now, u, c.model ?? null, p.id);
      if (r && !r.model) reach = r;
      else if (r && !reach) reach = r;
    }
    if (reach?.model) { caps[p.id] = reach; reaches[p.id] = null; } else { reaches[p.id] = reach; caps[p.id] = null; }
  }
  return { reaches, caps };
}

/** The chats a picker reads limits from: every loaded chat that has an account. */
export function chatsForReach(sessions: Record<string, Pick<Session, 'profileId' | 'model'> | undefined>, messages: Record<string, readonly Message[] | undefined>): { id: string; profileId: string; messages: readonly Message[]; model?: string | null }[] {
  const out: { id: string; profileId: string; messages: readonly Message[]; model?: string | null }[] = [];
  for (const [id, s] of Object.entries(sessions)) {
    const list = messages[id];
    if (!s?.profileId || !list || list.length === 0) continue;
    out.push({ id, profileId: s.profileId, messages: list, model: s.model ?? null });
  }
  return out;
}

/**
 * Another account of the chat's own agent that has room: not this one, not limited, not pay per use, a sign-in. The one with the most room
 * first (an unknown reading after every known one). Null when there is none.
 */
export function roomyAccount(accounts: readonly SwitchAccount[], current: Pick<SwitchAccount, 'id' | 'agent'> | null | undefined): SwitchAccount | null {
  if (!current) return null;
  const pool = accounts.filter((a) => a.id !== current.id && a.agent === current.agent && a.agent !== 'acp' && !a.metered && !a.unfit && a.limit.tone !== 'limited' && a.limit.tone !== 'pay' && (a.limit.percentUsed ?? 0) < 100 && kindInfo(a.profile).signIn);
  const left = (a: SwitchAccount): number => limitLeft(limitUsed(a.limit.percentUsed)) ?? -1;
  return [...pool].sort((x, y) => left(y) - left(x))[0] ?? null;
}

/** "Claude · Work · Week 61% left": the suggested account's row. */
export const suggestedLabel = (a: SwitchAccount): string => C.suggested(agentAccountName(a.cliName, a.short ?? a.label, ' · '), limitShort(a.limit).text);
