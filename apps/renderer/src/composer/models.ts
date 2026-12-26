import { ACCOUNTS, CHAT_IDENTITY, CURSOR_CLI, MODELS, MODEL_MENU, OPENCODE_CLI, parseModelIds, type EarlyModel } from '#config';
import { effortParenToDot } from '@idx/protocol/config-chatstd';
import { geminiModelName, isAutoModel, type GeminiName } from '@idx/protocol/model-names';
import type { ModelInfo, Profile } from '../host/rpc';
import { useEffect, useMemo, useRef, useState } from 'react';
import { create } from 'zustand';
import { useAsync } from '../lib/useAsync';
import { formatBytes, formatTokens } from '../lib/format';
import { useClient, useIdx, useIdxOr, useIdxStore } from '../store/context';
import { useChatSessionId } from '../store/chatScope';
import { rememberGrokModels } from '../store/grokStart';
import { isAntigravityAgent } from '../store/profiles';

/**
 * Model catalogue shaping. Everything derives from the list the CLI reports at runtime
 * (`supportedModels()`, cached by the host). No model id, family name or version is written here:
 * a "family" is whatever an id looks like with its trailing version numbers removed.
 */

interface Parsed { family: string; version: number[] | null }

const idOf = (m: ModelInfo): string => m.resolvedModel ?? m.value;

/** `x-y-5-5` → family `x-y`, version [5, 5]. A trailing 8-digit date stamp and `[...]` tags are ignored. */
export function parseModelId(id: string): Parsed {
  const clean = id.toLowerCase().replace(/\[[^\]]*\]$/, '').replace(/-\d{8}$/, '');
  const m = /^(.*?[a-z][a-z0-9]*?)((?:[-.]\d+)+)$/.exec(clean);
  if (m && m[1] !== undefined && m[2] !== undefined) return { family: m[1], version: m[2].slice(1).split(/[-.]/).map(Number) };
  // Version in the middle (`x-2.5-pro`): the family is the id without it (`x-pro`).
  const mid = /^(.*?[a-z][a-z0-9]*?)[-.](\d+(?:[-.]\d+)*)([-.].*[a-z].*)$/.exec(clean);
  if (mid && mid[1] !== undefined && mid[2] !== undefined && mid[3] !== undefined) {
    return { family: `${mid[1]}${mid[3]}`, version: mid[2].split(/[-.]/).map(Number) };
  }
  return { family: clean, version: null };
}

function compareVersions(a: number[] | null, b: number[] | null): number {
  if (!a || !b) return 0;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (b[i] ?? 0) - (a[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/**
 * ticket 176: the value the model chip shows. A STARTED chat shows its own model, or its agent's own "pick for me" alias when it
 * has none (a Gemini chat on Auto has no model of its own): never the draft's, which may hold the other agent's remembered pick
 * (a Gemini chat showing Claude's "sonnet"). Only a chat that does not exist yet reads the draft.
 */
export function chipModel(s: { sessions: Record<string, { model?: string | null | undefined; kind?: string } | undefined>; draft: { model: string | null }; activeProjectId: string | null; activeSessionByProject: Record<string, string | null> }, chatId?: string | null): string {
  // ticket 217: a chat column passes its own chat (null = its draft); without one the focused chat is read, as before.
  const id = chatId !== undefined ? chatId : s.activeProjectId ? s.activeSessionByProject[s.activeProjectId] ?? null : null;
  const session = id ? s.sessions[id] : undefined;
  if (session) return session.model ?? (session.kind === 'gemini' || session.kind === 'grok' ? MODELS.autoAlias : MODELS.defaultAlias);
  return s.draft.model ?? MODELS.defaultAlias;
}

/** An id without its `[1m]`-style tag and 8-digit date stamp, lower case: `claude-opus-4-5-20251101[1m]` and `claude-opus-4-5` compare equal. */
const bareId = (id: string): string => id.toLowerCase().replace(/\[[^\]]*\]$/, '').replace(/-\d{8}$/, '');

/**
 * ticket 1826: the ONE lookup from a chat's model string to the CLI's row. The chip, the model picker's label and the effort list all use it, so they
 * agree. In order: the exact value; a non-default row it resolves to; the default alias (the CLI's default row); the same id without its tag or date
 * stamp; a bare family word (`opus`) matching exactly one family, newest version first. Undefined only when the list really has no such model.
 */
export function findModel(models: readonly ModelInfo[], current: string | null | undefined): ModelInfo | undefined {
  if (!current) return undefined;
  const exact = models.find((m) => m.value === current);
  if (exact) return exact;
  const byResolved = models.find((m) => !isDefaultModel(m) && m.resolvedModel === current);
  if (byResolved) return byResolved;
  if (current === MODELS.defaultAlias || current === MODELS.autoAlias) return models.find(isDefaultModel) ?? models.find((m) => m.cliDefault === true);
  const want = bareId(current);
  const real = models.filter((m) => !isDefaultModel(m));
  const byBare = real.find((m) => bareId(m.value) === want || (m.resolvedModel !== undefined && bareId(m.resolvedModel) === want));
  if (byBare) return byBare;
  if (/^[a-z]+$/.test(want)) {
    const hits = real.filter((m) => bareId(idOf(m)).split('-').includes(want));
    if (hits.length === 0) return undefined;
    const sorted = [...hits].sort((a, b) => compareVersions(parseModelId(idOf(a)).version, parseModelId(idOf(b)).version));
    // Two rows of the same (or an unreadable) version: ambiguous, so no guess.
    if (sorted.length > 1 && compareVersions(parseModelId(idOf(sorted[0]!)).version, parseModelId(idOf(sorted[1]!)).version) === 0) return undefined;
    return sorted[0];
  }
  return undefined;
}

/** The agent's own "pick for me" row: Claude Code's `default` alias, or the Gemini CLI's `auto`. */
export const isDefaultModel = (m: ModelInfo): boolean => m.isDefault === true || m.value === MODELS.defaultAlias || m.value === MODELS.autoAlias;

export type ModelProvider = keyof typeof MODELS.providerLabel;

export interface ModelRow { value: string; label: string; description?: string; /** Ticket 812: the CLI list gave no description, so `description` is the muted "no description from …" line. */ unsourced?: boolean; /** ticket 710: the id its family and version are read from (the resolved model when the CLI gives one). */ familyId?: string; /** ticket 97: typed by the user, saved on the account. */ custom?: boolean; /** ticket 153: built-in early model (shows the Early tag). */ early?: boolean; /** ticket 470, Cursor: the model draws on the plan (`included`) or bills per token (`billed`); unset on other CLIs. */ billing?: 'included' | 'billed'; /** ticket 1370: the quiet facts line (Local · 32B · Q5_K_M · 18 GB · 128k context), when the server reported them. */ facts?: string; /** Ticket 1700: Venice's own price, privacy tier and uncensored flag for a `venice/*` model (absent = not reported). */ venice?: NonNullable<ModelInfo['venice']> }

/** Ticket 812: the CLI's own words, cut to the cap, or the muted line. Never a hint invented from the id. */
function cliDescription(provider: ModelProvider, text: string | null | undefined): { description: string; unsourced?: boolean } {
  const said = text?.trim();
  if (said) return { description: truncate(said, MODELS.descriptionMaxChars) };
  return { description: MODELS.noCliDescription(MODELS.providerLabel[provider]), unsourced: true };
}
/**
 * The model picker, flat: the auto row (always), then every other model. ticket 470: Cursor rows carry `billing`, and `autoTarget`
 * is the included model its Auto row resolves to (undefined = none listed, so the row reads plain "Auto").
 */
export interface ModelMenu { provider: ModelProvider; providerLabel: string; auto: ModelRow; rows: ModelRow[]; autoTarget?: string }

/** ticket 470: the adapter marks a Cursor model's description with the plan / per-token badge; strip it (the menu groups say it). */
const cursorBilling = (description: string): { billing: 'included' | 'billed'; rest: string } => {
  const sep = ' · ';
  for (const [badge, billing] of [[CURSOR_CLI.copy.includedBadge, 'included'], [CURSOR_CLI.copy.meteredBadge, 'billed']] as const) {
    if (description === badge) return { billing, rest: '' };
    if (description.endsWith(`${sep}${badge}`)) return { billing, rest: description.slice(0, -(sep.length + badge.length)) };
  }
  return { billing: 'billed', rest: description }; // no badge = not known to be included: never presented as free
};

/**
 * ticket 470: the included model Cursor's Auto resolves to, same preference as the adapter (`CURSOR_CLI.includedModelPatterns`
 * in order; the plain model before its `-fast` twin). Undefined when the list holds none.
 */
export function cursorAutoTarget(models: readonly ModelInfo[]): string | undefined {
  const rows = models.filter((m) => !CURSOR_CLI.routerModelIds.includes(m.value.toLowerCase()) && cursorBilling(m.description ?? '').billing === 'included');
  for (const p of CURSOR_CLI.includedModelPatterns) {
    const re = new RegExp(p, 'i');
    const hits = rows.filter((m) => re.test(m.value) || re.test(m.displayName));
    const hit = hits.find((m) => !m.value.replace(/\[.*\]$/, '').endsWith(CURSOR_CLI.fastSuffix) && !/[[,]fast=true[\],]/.test(m.value)) ?? hits[0]; // ticket 515: `-fast` suffix (2026.01.23) or `fast=true` option (2026.10.22)
    if (hit) return hit.value;
  }
  return undefined;
}

/** ticket 710: the family id only when it is not the value itself (the resolved model behind an alias such as `opus`). */
const fam = (m: ModelInfo): { familyId?: string } => (idOf(m) !== m.value ? { familyId: idOf(m) } : {});

function truncate(text: string, max: number): string {
  const t = text.replace(/\s+/g, ' ').trim();
  return t.length <= max ? t : `${t.slice(0, max - 1).trimEnd()}…`;
}

/** A generic hint from tier words in the id (`MODELS.tierHints`), plus "Preview"; null when none applies. */
export function tierHint(id: string): string | null {
  const words = id.toLowerCase().split(/[^a-z0-9]+/);
  const tier = MODELS.tierHints.find(([w]) => words.includes(w))?.[1] ?? null;
  const preview = words.includes(MODELS.previewWord) ? MODELS.previewLabel : null;
  return [tier, preview].filter(Boolean).join(' · ') || null;
}

// ticket 155: the Gemini name shape moved to the protocol package so the host names models the same way.
export { geminiModelName, type GeminiName } from '@idx/protocol/model-names';

/** The one name a model has: the picker's row, the reply header, and a switch line. An effort in parentheses matches the dotted form. */
export function displayNameOf(m: Pick<ModelInfo, 'value' | 'displayName'>): string {
  const raw = m.displayName !== '' && m.displayName !== m.value ? m.displayName : (geminiModelName(m.value)?.label ?? m.value);
  return effortParenToDot(raw);
}

/**
 * ticket 92: Gemini menu order. Known shapes by tier (strongest first), newest version first (numeric: 3.8 > 3.5 > 3.1 > 3 >
 * 2.5), a release before its preview; ids of any other shape follow in the CLI's order.
 */
function orderGemini(list: readonly ModelInfo[]): Array<{ m: ModelInfo; name: GeminiName | null }> {
  const order = MODELS.gemini.tierOrder;
  const rank = (t: string): number => (order.includes(t) ? order.indexOf(t) : order.length);
  const rows = list.map((m, i) => ({ m, i, name: geminiModelName(m.value) }));
  const known = rows.filter((r) => r.name !== null).sort((a, b) =>
    rank(a.name!.tier) - rank(b.name!.tier) || compareVersions(a.name!.version, b.name!.version) || Number(a.name!.preview) - Number(b.name!.preview) || a.i - b.i);
  return [...known, ...rows.filter((r) => r.name === null)];
}

/** Families keep the CLI's order (first appearance); inside a family, newest version first. */
function orderModels(list: readonly ModelInfo[]): ModelInfo[] {
  const families = new Map<string, ModelInfo[]>();
  for (const m of list) {
    const key = parseModelId(idOf(m)).family;
    families.set(key, [...(families.get(key) ?? []), m]);
  }
  // Stable sort keeps CLI order for equal or unparseable versions.
  return [...families.values()].flatMap((items) => [...items].sort((a, b) => compareVersions(parseModelId(idOf(a)).version, parseModelId(idOf(b)).version)));
}

/**
 * The flat model menu for one agent. The list is already scoped to the chat's agent and account by the host
 * (`session.models`); nothing about models is written here except the aliases and copy in config.
 */
/**
 * The built-in "early" rows are written for the Gemini agent on an API key. An account that reports its own list (Antigravity: `agy models`) offers
 * only what it reports: no config row is added to it.
 */
export const earlyFor = (provider: ModelProvider, agent?: string | null): readonly EarlyModel[] => (agent === 'antigravity' ? [] : MODELS.early[provider]);

export function buildModelMenu(models: readonly ModelInfo[], provider: ModelProvider, custom: readonly string[] = [], early: readonly EarlyModel[] = MODELS.early[provider], agent?: string | null): ModelMenu {
  const def = models.find(isDefaultModel);
  const now = provider === 'claude' ? defaultName(models) : null;
  // ticket 470: ONE name for "the CLI picks": Auto. Cursor reads "Auto · included" only while an included model really exists to resolve to.
  const autoTarget = provider === 'cursor' ? cursorAutoTarget(models) : undefined;
  const cursorNow = autoTarget ? models.find((m) => m.value === autoTarget)?.displayName ?? autoTarget : null;
  const auto: ModelRow = {
    value: def?.value ?? (provider !== 'claude' ? MODELS.autoAlias : MODELS.defaultAlias), // an agent's own alias, never the other agent's
    label: provider === 'cursor' && autoTarget ? MODELS.cursorAutoLabel : MODELS.autoLabel,
    // Ticket 1370: each agent's Default row names that agent (Antigravity runs on the Gemini provider but is its own agent).
    description: agent === 'antigravity' ? MODELS.autoHint.antigravity() : provider === 'claude' ? MODELS.autoHint.claude(now) : provider === 'cursor' ? (autoTarget ? MODELS.autoHint.cursor(cursorNow) : MODELS.cursorNoIncludedHint) : MODELS.autoHint[provider](),
  };
  const rest = models.filter((m) => m !== def);
  const rows = provider === 'gemini' ? geminiRows(rest) : orderModels(rest).map((m): ModelRow => {
    if (provider === 'cursor') {
      // ticket 470: the CLI's own name is the label; the raw id stays in the second line only when the name differs from it.
      const { billing, rest: text } = cursorBilling(m.description ?? '');
      const idBit = m.displayName === m.value ? null : `\`${m.value}\``;
      const said = cliDescription('cursor', text || null);
      const description = said.unsourced
        ? [idBit, said.description].filter(Boolean).join(MODELS.gemini.separator)
        : [said.description, idBit].filter(Boolean).join(MODELS.gemini.separator);
      return { value: m.value, label: effortParenToDot(m.displayName), ...fam(m), billing, description, ...(said.unsourced ? { unsourced: true } : {}) };
    }
    const said = cliDescription(provider, m.description);
    if (provider === 'opencode') {
      const idBit = `\`${m.value}\``;
      const description = said.unsourced ? idBit : [said.description, idBit].filter(Boolean).join(MODELS.gemini.separator);
      return { value: m.value, label: effortParenToDot(m.displayName), ...fam(m), description, ...(said.unsourced ? { unsourced: true } : {}), ...(m.venice ? { venice: m.venice } : {}) };
    }
    return { value: m.value, label: effortParenToDot(m.displayName), ...fam(m), description: said.description, ...(said.unsourced ? { unsourced: true } : {}) };
  });
  // ticket 1370: facts the model's own server reported (a local list) ride on the row's quiet second line.
  const byValue = new Map(models.map((m) => [m.value, m] as const));
  for (const r of rows) {
    const line = modelFactsLine(byValue.get(r.value)?.facts);
    if (line) r.facts = line;
  }
  // ticket 97: ids the user typed for this account that the CLI does not list (yet), after the listed ones.
  const listed = new Set(models.map((m) => m.value));
  const sep = MODELS.gemini.separator;
  // ticket 153: built-in early models the CLI does not list (same id → the CLI's row wins). They sit with the listed rows.
  for (const e of early) {
    if (listed.has(e.id) || e.id === auto.value) continue;
    listed.add(e.id);
    rows.push({ value: e.id, label: e.name, description: [e.note, `\`${e.id}\``].filter(Boolean).join(sep), early: true });
  }
  // A saved custom id that the CLI or the built-in list now carries is shown once, there (`listed`).
  for (const id of custom) {
    if (listed.has(id) || id === auto.value) continue;
    listed.add(id);
    rows.push({ value: id, label: effortParenToDot(geminiModelName(id)?.label ?? id), description: `${MODELS.custom.rowHint}${sep}\`${id}\``, custom: true });
  }
  return { provider, providerLabel: MODELS.providerLabel[provider], auto, rows, ...(autoTarget ? { autoTarget } : {}) };
}

/**
 * ticket 1370: the short form a chip shows: a path-like name (`hf.co/acme-labs/orchid-coder-32b-GGUF:Q5_K_M`) without its org path
 * (`orchid-coder-32b-GGUF:Q5_K_M`); any other name as it is. The chip's hover always has the whole name.
 */
export function shortModelName(name: string): string {
  const slash = name.lastIndexOf('/');
  if (slash > 0 && slash < name.length - 1 && !/\s/.test(name)) return name.slice(slash + 1);
  // ticket 1656: a spoken name behind a provider ("Venice/Dolphin 3.0 Uncensored") shows the model's own name; the provider is the part before the first slash, when it is one word.
  const first = name.indexOf('/');
  return first > 0 && first < name.length - 1 && !/\s/.test(name.slice(0, first)) ? name.slice(first + 1).trimStart() : name;
}

/** ticket 1370: "Local · 32B · Q5_K_M · 18 GB · 128k context" from what the server reported; null when it reported nothing. */
export function modelFactsLine(f: ModelInfo['facts']): string | null {
  if (!f) return null;
  const F = MODELS.facts;
  const bits = [
    f.local ? F.local : null,
    f.parameterSize ?? null,
    f.quantization ?? null,
    f.sizeBytes !== undefined && f.sizeBytes > 0 ? formatBytes(f.sizeBytes) : null,
    f.contextTokens !== undefined ? F.context(formatTokens(f.contextTokens)) : null,
  ].filter((b): b is string => b !== null && b !== '');
  return bits.length > 0 ? bits.join(F.separator) : null;
}

/**
 * ticket 92: Gemini rows. Friendly names from the id's shape. Ticket 812: the second line is the CLI's own description.
 * With none, the row shows the id and a muted "no description" line. Nothing is invented from the tier.
 */
function geminiRows(list: readonly ModelInfo[]): ModelRow[] {
  const G = MODELS.gemini;
  return orderGemini(list).map(({ m }): ModelRow => {
    const label = displayNameOf(m);
    const said = cliDescription('gemini', m.description);
    const idBit = label === m.value ? null : `\`${m.value}\``;
    const description = said.unsourced
      ? [idBit, said.description].filter(Boolean).join(G.separator)
      : [said.description, idBit].filter(Boolean).join(G.separator);
    return { value: m.value, label, ...fam(m), description, ...(said.unsourced ? { unsourced: true } : {}) };
  });
}

/**
 * ticket 710: an id's family and version for the Latest split: `MODEL_MENU.variantWords` (effort, fast, thinking, preview...) are dropped
 * (never the first word), then `parseModelId` reads the rest, so `claude-opus-4-8-thinking-high-fast` is family `claude-opus` 4.8 and
 * `gemini-3.1-pro-preview-customtools` is `gemini-pro` 3.1. Words only; no model id is known here.
 */
/** OpenCode ids are `provider/model`. Rows stay in the CLI's order, under one heading per provider. */
export function opencodeProviderGroups(rows: readonly ModelRow[]): Array<{ id: string; label: string; rows: ModelRow[] }> {
  const groups: Array<{ id: string; label: string; rows: ModelRow[] }> = [];
  for (const row of rows) {
    const slash = row.value.indexOf('/');
    const id = slash > 0 ? row.value.slice(0, slash) : 'other';
    const label = slash > 0 ? row.value.slice(0, slash) : OPENCODE_CLI.custom.otherGroup;
    const last = groups[groups.length - 1];
    if (last && last.id === id) last.rows.push(row);
    else groups.push({ id, label, rows: [row] });
  }
  return groups;
}

export function modelFamily(id: string): Parsed {
  const clean = id.toLowerCase().replace(/\[[^\]]*\]$/, '');
  const words = clean.split('-');
  const kept = words.filter((w, i) => i === 0 || !MODEL_MENU.variantWords.includes(w));
  return parseModelId(kept.join('-'));
}

/** ticket 710: the model menu split into Latest (newest of each featured family) and More (everything else, never dropped). */
export interface LatestSplit { latest: ModelRow[]; more: ModelRow[] }

/**
 * ticket 710: which listed rows sit under Latest. Only the newest version of each family qualifies (ties: the CLI's first row); a CLI whose
 * `MODEL_MENU.families` table names families keeps only those, in the table's order, else every family in the menu's order; at most
 * `maxLatest`. Custom ids are not part of the split (the caller keeps them in their own group). Pure: the rows come from the CLI.
 */
export function splitLatest(menu: Pick<ModelMenu, 'provider' | 'rows'>): LatestSplit {
  const rows = menu.rows.filter((r) => !r.custom);
  const info = rows.map((r) => modelFamily(r.familyId ?? r.value));
  const best = new Map<string, number>();
  info.forEach((f, i) => {
    const at = best.get(f.family);
    // compareVersions(a, b) < 0 when a is newer
    if (at === undefined || compareVersions(f.version, info[at]!.version) < 0) best.set(f.family, i);
  });
  const named = MODEL_MENU.families[menu.provider];
  const picked = named.length > 0
    ? named.flatMap((fam) => { const i = best.get(fam); return i === undefined ? [] : [i]; })
    : [...best.values()].sort((a, b) => a - b);
  const keep = new Set(picked.slice(0, MODEL_MENU.maxLatest[menu.provider]));
  return { latest: [...keep].map((i) => rows[i]!), more: rows.filter((_, i) => !keep.has(i)) };
}

/** True when `current` means "let the agent pick" (no explicit model). */
export const isAutoChoice = (current: string | null | undefined, menu: ModelMenu): boolean =>
  !current || current === MODELS.defaultAlias || current === MODELS.autoAlias || current === menu.auto.value
  // ticket 470: a started Cursor chat records the model its Auto resolved to; that is still Auto.
  || (menu.autoTarget !== undefined && current === menu.autoTarget);

/**
 * ticket 470: the chip's text. Every CLI says "Auto" for "the CLI picks", draft or started, before or after its list loads
 * (Grok's list is empty until the first send, so its draft chip used to read "Model: default"). A real pick shows its name.
 */
export function modelChipLabel(current: string | null | undefined, menu: ModelMenu, models: readonly ModelInfo[]): string {
  if (!isAutoChoice(current, menu)) return modelLabel(current, models);
  // The mode menu also has a row named Auto. The chip names the model this choice resolves to, or "Default model".
  if (menu.autoTarget) {
    const named = models.find((m) => m.value === menu.autoTarget)?.displayName;
    if (named) return effortParenToDot(named);
  }
  const resolved = defaultName(models);
  return resolved && resolved !== 'Auto' && resolved !== MODELS.autoLabel && !isBareDefault(resolved) ? resolved : menu.auto.label;
}

/** The real name behind the default row: the explicit row it resolves to, else its description. */
function defaultName(models: readonly ModelInfo[]): string | null {
  const def = models.find(isDefaultModel);
  if (!def) return null;
  if (def.value === MODELS.autoAlias) return effortParenToDot(def.displayName);
  const twin = def.resolvedModel ? models.find((m) => m !== def && m.resolvedModel === def.resolvedModel) : undefined;
  return effortParenToDot(twin?.displayName ?? (def.description || def.displayName));
}

/**
 * Display name of the model a session actually uses. `undefined`/the default alias → the CLI's
 * default (named from the list); an unknown cache → `MODELS.unknownLabel`; never a typed-in id.
 */
/** A cached id with no display name: "claude-opus-4-5" reads "Claude Opus 4.5", not a slug and not "4 5". */
function humanModelId(model: string): string {
  // A bare word ("sonnet") is a name. A hyphenated id with no version stays as typed ("not-in-list").
  if (!/\d/.test(model)) {
    if (/^[a-z]+$/.test(model)) return `${model[0]!.toUpperCase()}${model.slice(1)}`;
    return model;
  }
  const parts = model.split(/[-_]/).filter(Boolean);
  const out: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const w = parts[i]!;
    const next = parts[i + 1];
    if (/^\d+$/.test(w) && next && /^\d+$/.test(next)) {
      out.push(`${w}.${next}`);
      i += 1;
      continue;
    }
    out.push(/^[a-z]/.test(w) ? `${w[0]!.toUpperCase()}${w.slice(1)}` : w);
  }
  return out.join(' ');
}

/**
 * The short name on a chat row and the header chip. Nothing for a missing model, the default alias, or a label the app
 * does not know (never the word "default"). A custom id the list cannot name is the last part of the id, cut to CHAT_IDENTITY.quietMax.
 */
export function quietModelName(model: string | null | undefined, models: readonly ModelInfo[]): string | null {
  if (!model || model === MODELS.defaultAlias) return null;
  if (!isUnresolvedModelId(model, models)) {
    const label = modelLabel(model, models);
    if (!label || label === MODELS.unknownLabel) return null;
    return label.length > CHAT_IDENTITY.quietMax ? `${label.slice(0, CHAT_IDENTITY.quietMax - 1).trimEnd()}${CHAT_IDENTITY.ellipsis}` : label;
  }
  const tail = model.split('/').filter(Boolean).pop() ?? model;
  if (!tail || tail === MODELS.defaultAlias) return null;
  return tail.length > CHAT_IDENTITY.quietMax ? `${tail.slice(0, CHAT_IDENTITY.quietMax - 1)}${CHAT_IDENTITY.ellipsis}` : tail;
}

/** ticket 1157: a bare "Default" names no model; the chip says it is the model ("Default model"). */
const isBareDefault = (name: string): boolean => /^default(\s*\(.*\))?$/i.test(name.trim());

export function modelLabel(model: string | null | undefined, models: readonly ModelInfo[]): string {
  if (!model || model === MODELS.defaultAlias) { const n = defaultName(models); return n === null ? MODELS.unknownLabel : isBareDefault(n) ? MODELS.autoLabel : n; }
  // ticket 1826: exact matching only here: a label must never hide a real model swap (substitution, turn model text compare these labels).
  const hit = models.find((m) => m.value === model) ?? models.find((m) => !isDefaultModel(m) && m.resolvedModel === model);
  // ticket 92: a raw Gemini id reads as its friendly name; a custom id (ticket 97) too when it has that shape.
  if (hit) return isDefaultModel(hit) ? (isBareDefault(hit.displayName) ? MODELS.autoLabel : effortParenToDot(hit.displayName)) : displayNameOf(hit);
  // Gemini's Auto reads "Auto" even before its list has loaded; a bare alias never shows in lower case (ticket 176).
  if (model === MODELS.autoAlias) return MODELS.autoLabel;
  return effortParenToDot(geminiModelName(model)?.label ?? humanModelId(model));
}

/**
 * ticket 610: true while a model id has no friendly name yet: not the default or Auto alias, not in the cached list, not a Gemini id with a known
 * name, not a bare alias word. `modelLabel` can only echo such an id; a sidebar row shows no model text for it until the list arrives.
 */
export function isUnresolvedModelId(model: string | null | undefined, models: readonly ModelInfo[]): boolean {
  if (!model || model === MODELS.defaultAlias || model === MODELS.autoAlias) return false;
  if (models.some((m) => m.value === model || (!isDefaultModel(m) && m.resolvedModel === model))) return false;
  return geminiModelName(model) === null && !/^[a-z]+$/.test(model);
}

const NO_MODELS: readonly ModelInfo[] = [];
/**
 * ticket 155/166: the model a turn really ran on, by name; when the chat asked for something else it says so quietly:
 * "Auto → Gemini 3.8 Flash" (Gemini's Auto picks per turn), or "<asked for> → <ran on>" for a pick the CLI did not honour.
 * Claude's default alias is a steady choice, so it shows just the model. Undefined when the turn recorded no model.
 */
export function turnModelText(usage: { model?: string | undefined; requestedModel?: string | undefined } | undefined, models: readonly ModelInfo[], provider: ModelProvider): string | undefined {
  const real = usage?.model;
  if (!real) return undefined;
  const ran = modelLabel(real, models);
  const asked = usage.requestedModel;
  if (!asked || asked === real) return ran;
  if (isAutoModel(asked)) return provider === 'gemini' ? `${MODELS.autoLabel} → ${ran}` : ran;
  const was = modelLabel(asked, models);
  return was === ran ? ran : `${was} → ${ran}`;
}

/**
 * The model a Gemini-kind chat (Gemini, Antigravity) asked for and the one the agent really used, when they differ by name: the agent may not offer
 * what was picked. Claude's alias and its dated id are the same model and never count. null = nothing to say.
 */
export function substitution(usage: { model?: string | undefined; requestedModel?: string | undefined } | null | undefined, models: readonly ModelInfo[]): { asked: string; ran: string } | null {
  const real = usage?.model;
  const asked = usage?.requestedModel;
  if (!real || !asked || asked === real || isAutoModel(asked)) return null;
  const ran = modelLabel(real, models);
  const was = modelLabel(asked, models);
  return was === ran ? null : { asked: was, ran };
}

/**
 * ticket 1651: the chip names the model that really answered when the CLI reported another one than the chat asked for (a capped model falls
 * back; ticket 1661 handles the cap itself). Only the CLI's own report counts, never a guess, and only while the chat still asks for what that
 * reply asked for: a model picked after the reply is the chip's new word. Claude and Gemini only (the two whose CLI may serve another model).
 */
export function modelInUseSwap(kind: string | undefined, current: string | null | undefined, usage: { model?: string | undefined; requestedModel?: string | undefined } | null | undefined, models: readonly ModelInfo[]): { asked: string; ran: string } | null {
  if (kind !== 'gemini' && kind !== 'claude') return null;
  const swap = substitution(usage, models);
  if (!swap) return null;
  if (kind === 'claude' && current && modelLabel(current, models) !== swap.asked) return null;
  return swap;
}

export function useTurnModelLabel(usage: { model?: string | undefined; requestedModel?: string | undefined; profileId?: string | undefined } | undefined): string | undefined {
  const models = useIdxOr((s) => s.models, NO_MODELS);
  const provider = useIdxOr((s) => s.profiles.find((p) => p.id === usage?.profileId)?.provider, undefined);
  return turnModelText(usage, models, provider === 'gemini' || provider === 'grok' || provider === 'cursor' || provider === 'kimi' || provider === 'opencode' ? provider : 'claude');
}

/**
 * THE seam for "which models can this chat use" (ticket 76). Every picker reads its list from here, never from
 * `session.models` directly. Ticket 78: it asks the per-account model API (`account.models`) for the chat's account
 * (the live session's, else the draft's), so Claude subscriptions, API keys, cloud-provider ids, Gemini and custom
 * endpoints each show their own list. When that account has no list yet (`source: 'none'`, nothing cached) it falls
 * back to the host's `session.models` (live session, else the Gemini draft's profile), as before.
 */
/** ticket 97: the model ids a Gemini account saved from its model menu (its `models` field); none for other accounts. */
export const savedCustomModels = (account: Pick<Profile, 'provider' | 'config'> | undefined): string[] =>
  account?.provider === 'gemini' ? parseModelIds(account.config?.models, ACCOUNTS.custom.modelsMax) : [];

/** ticket 98: the chat's account (live session's, else the draft's) and whether its agent is Gemini. */
export function useChatAgent(): { accountId: string | null; gemini: boolean; grok: boolean; cursor: boolean; codex: boolean; kimi: boolean; opencode: boolean; dsh: boolean; acp: boolean; antigravity: boolean; agent: 'claude' | 'gemini' | 'grok' | 'cursor' | 'kimi' | 'opencode' | 'dsh' } {
  const id = useChatSessionId();
  const accountId = useIdx((s) => (id ? s.sessions[id]?.profileId : null) ?? s.draft.profileId ?? null);
  // Gemini parity: the list belongs to the chat's CLI. A Gemini chat/draft must not keep showing Claude's models.
  const gemini = useIdx((s) => (id ? s.sessions[id]?.kind === 'gemini' : s.profiles.find((p) => p.id === s.draft.profileId)?.provider === 'gemini'));
  // ticket 458: Grok is its own agent with its own model list and mode list.
  const grok = useIdx((s) => (id ? s.sessions[id]?.kind === 'grok' : s.profiles.find((p) => p.id === s.draft.profileId)?.provider === 'grok'));
  // Cursor is its own agent too (its own model list; the same four modes as Gemini).
  const cursor = useIdx((s) => (id ? s.sessions[id]?.kind === 'cursor' : s.profiles.find((p) => p.id === s.draft.profileId)?.provider === 'cursor'));
  // ticket 1167: Codex offers only the modes the host's gate allows now (Plan only and Ask first until a live check is recorded).
  const codex = useIdx((s) => (id ? s.sessions[id]?.kind === 'codex' : s.profiles.find((p) => p.id === s.draft.profileId)?.provider === 'codex'));
  // Kimi Code is its own agent (its own model list from `configOptions`, its own modes).
  const kimi = useIdx((s) => (id ? s.sessions[id]?.kind === 'kimi' : s.profiles.find((p) => p.id === s.draft.profileId)?.provider === 'kimi'));
  // OpenCode is its own agent (its own model list from `configOptions`, its own modes).
  const opencode = useIdx((s) => (id ? s.sessions[id]?.kind === 'opencode' : s.profiles.find((p) => p.id === s.draft.profileId)?.provider === 'opencode'));
  // DeepSeek Harness (preview) is its own agent: its own model list, and only the modes the app can do for it.
  const dsh = useIdx((s) => (id ? s.sessions[id]?.kind === 'dsh' : s.profiles.find((p) => p.id === s.draft.profileId)?.provider === 'dsh'));
  const acp = useIdx((s) => (id ? s.sessions[id]?.kind === 'acp' : s.profiles.find((p) => p.id === s.draft.profileId)?.provider === 'acp'));
  // ticket 734: Antigravity is a Gemini-kind chat on an Antigravity account; `agent` stays 'gemini' for the model lists and memory, `antigravity` picks its mode list.
  const antigravity = useIdx((s) => { const pid = (id ? s.sessions[id]?.profileId : null) ?? s.draft.profileId; return gemini && isAntigravityAgent(s.profiles.find((p) => p.id === pid)); });
  return { accountId, gemini, grok, cursor, codex, kimi, opencode, dsh, acp, antigravity, agent: kimi ? 'kimi' : opencode ? 'opencode' : dsh ? 'dsh' : cursor ? 'cursor' : grok ? 'grok' : gemini ? 'gemini' : 'claude' };
}

/** ticket 532: what the host said about a remembered Grok / Cursor list: when it was taken, whether it is old, a refresh running, why a probe failed. */
export interface ModelsFreshness { at?: number | undefined; stale: boolean; refreshing: boolean; detail?: string | undefined }
const NO_FRESHNESS: ModelsFreshness = { stale: false, refreshing: false };

export function useChatModels(): {
  models: readonly ModelInfo[]; provider: ModelProvider; status: 'loading' | 'ready' | 'error'; freshness: ModelsFreshness;
  /** The chat's account (live session's, else the draft's) and its saved custom ids (ticket 97). */
  account: Profile | undefined; custom: string[];
} {
  const client = useClient();
  const store = useIdxStore();
  const sessionId = useChatSessionId();
  const draftProfileId = useIdx((s) => s.draft.profileId);
  const { accountId, gemini: isGemini, grok, cursor, codex, kimi, opencode, dsh, acp, agent } = useChatAgent();
  // ticket 1872: the store holds ONE list, and every chat column loads into it. While it belongs to another account, keep this chat's last one.
  const shared = useIdx((s) => (s.modelsAccount === null || s.modelsAccount === accountId ? s.models : null));
  const kept = useRef<{ account: string | null; models: readonly ModelInfo[] }>({ account: null, models: [] });
  if (shared) kept.current = { account: accountId, models: shared };
  const models = shared ?? (kept.current.account === accountId ? kept.current.models : NO_MODELS);
  // ticket 1906: OpenCode was missing here: right after a start its picker showed Claude's models, and a pick there ran on OpenCode's default without a word.
  const gemini = isGemini || grok || cursor || codex || kimi || opencode || dsh || acp; // not Claude: the list comes from that CLI only, never Claude's cache
  const [freshness, setFreshness] = useState<ModelsFreshness>(NO_FRESHNESS);
  // Same account, another chat: a slow `session.models` for the chat you left must not overwrite the one you are on.
  const requestGen = useRef(0);
  const load = useAsync(async () => {
    const mine = ++requestGen.current;
    const stale = (): boolean => requestGen.current !== mine;
    // ticket 98: switching agent or account never shows the previous one's list, even for a moment.
    const prev = store.getState().modelsAccount;
    if (prev !== accountId) store.setState(prev === null ? { modelsAccount: accountId } : { models: [], agentModes: null, modelsAccount: accountId });
    let list: ModelInfo[] = [];
    let modes: string[] | null = null;
    if (accountId) {
      // The host answers from its per-account cache at once (refreshing a stale one in the background) and waits for
      // its no-turn probe only when nothing is known yet.
      const res = await client.call('account.models', { id: accountId }).catch(() => null);
      if (stale()) return list;
      list = res?.models ?? [];
      modes = res?.modes ?? null;
      if (store.getState().modelsAccount === accountId) setFreshness(res ? { at: res.at, stale: res.stale === true, refreshing: res.refreshing === true, detail: res.detail } : NO_FRESHNESS);
    } else setFreshness(NO_FRESHNESS);
    // A new chat on an added agent has no session yet. The account's own list is the only one; a session-less read would be another agent's.
    if (list.length === 0 && !(acp && !sessionId)) {
      list = await client.call('session.models', sessionId ? { sessionId } : gemini && draftProfileId ? { profileId: draftProfileId } : {});
    }
    // A late answer for an account, or a chat, the composer has since left is dropped.
    if (stale() || store.getState().modelsAccount !== accountId) return list;
    if (list.length > 0 || gemini) store.setState({ models: list, agentModes: modes });
    if (grok) rememberGrokModels(list); // ticket 499: Settings and the project menu offer the models Grok last listed
    return list;
  }, [sessionId, draftProfileId, accountId, gemini, acp]);
  // ticket 532: while the host refreshes a remembered list in the background, ask again until it has (bounded), so the menu swaps in the new list on its own.
  const polls = useRef(0);
  const { retry } = load;
  useEffect(() => {
    if (!freshness.refreshing) { polls.current = 0; return; }
    if (polls.current >= MODELS.refreshPollMax) return;
    const t = setTimeout(() => { polls.current += 1; retry(); }, MODELS.refreshPollMs);
    return () => clearTimeout(t);
  }, [freshness, retry]);
  const account = useIdx((s) => (accountId ? s.profiles.find((p) => p.id === accountId) : undefined));
  const custom = useMemo(() => savedCustomModels(account), [account]);
  const status = load.status === 'error' ? 'error' : load.status === 'ready' ? 'ready' : 'loading';
  // ticket 1266: the model tray reads this account's list state from here instead of loading it a second time.
  useEffect(() => { if (accountId) useModelsSeen.setState({ [accountId]: { status, freshness } }); }, [accountId, status, freshness]);
  return { models, provider: agent, status, freshness, account, custom };
}

/** ticket 1266: the last list state the composer saw per account (loading, ready, error; refreshing or old), shared with the model tray. */
export const useModelsSeen = create<Record<string, { status: 'loading' | 'ready' | 'error'; freshness: ModelsFreshness }>>(() => ({}));
