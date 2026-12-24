import { agentAccountName, CLI_READINESS, ACCOUNTS, CAPABILITY_COPY, MODE_MEMORY, AGENT_CHOICE_LABEL, DSH_CLI, ANTIGRAVITY, CLI_CHIP, TERMINAL_START_CLIS, DEFAULT_PERMISSION_MODE, MODELS, MODE_MENU, MODE_JUDGE, TRUST, PERMISSION_MODES, MODEL_MENU, MODE_RISK, CHAT_OPTIONS, geminiPermissionModes, cursorPermissionModes, kimiPermissionModes, codexPermissionModes, opencodePermissionModes, grokPermissionModes, agyPermissionModes, AGY_MODES, permissionModeInfo, permissionModeDescription, unavailableModes , AGENT_FEATURES, APPROVAL_CONTROL, CLI_FEATURES } from '#config';
import { BYPASS_HELD, bypassAsksSentence } from '@idx/protocol/config-bypass';
import { CHAT_SURFACE } from '@idx/protocol/config-chatstd';
import { brandIconForAgent } from '@idx/protocol/brand-icons';
import { BrandIcon } from '../ui/BrandIcon';
import { ChevronDown, Ellipsis, Lock, Plus, Shield, ShieldAlert, UserRound } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { PermissionMode, Profile } from '../host/rpc';
import type { AgentChoice } from '#config';
import { MeteredConfirm } from '../accounts/parts';
import { autoLabel, planOf, useAccountMeta } from '../accounts/meta';
import { glanceEntries } from '../accounts/info';
import { useCliReadiness } from '../home/cliReadinessStore';
import { chatCli, consentedIn, isAntigravity, isMetered, kindInfo, setProjectDefaultAccount } from '../store/profiles';
import { useSwitchFlow } from '../accounts/SwitchAccount';
import { switchTargets } from '../accounts/limit';
import { cn } from '../lib/cn';
import { joinSentences, relativeAge } from '../lib/format';
import { useHostSettings } from '../settings/row';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { confirmBypass, resolveMode } from '../store/modes';
import { useClaudeDefaults } from '../store/claudeDefaults';
import { usePrefs } from '../theme/prefs';
import { toggleStar } from './switcher/stars';
import { useChatSessionId } from '../store/chatScope';
import { Button, DropdownMenu, TextLink, Tooltip, type MenuEntry } from '../ui';
import { BilledModelConfirm } from './BilledModelConfirm';
import { confirmBilledModel, needsBilledConfirm } from './billedModel';
import { CustomModelDialog, nextCustomList } from './CustomModelDialog';
import { useUsedModelEntries } from '../chat/usedModels';
import { effortControl, effortLabel, useChatOptionsState } from './ChatOptionsPickers';
import { buildModelMenu, earlyFor, chipModel, isAutoChoice, modelChipLabel, splitLatest, useChatAgent, useChatModels, type ModelMenu, type ModelRow } from './models';
import { modelSections, quietCount, tallyModelUse, type ModelStat } from './modelUse';
import { modeIcon } from './modeIcons';


const chip = 'gap-1.5 border-0 bg-transparent px-0 text-foreground shadow-none';
/**
 * The chips shrink in a fixed order when the toolbar runs out of room: profile first, then model, then
 * (after the queue hint has gone, see toolbarFit.ts) mode last. Steep shrink ratios make that sequential;
 * `!` beats the Button base `shrink-0` (cn does not merge). Labels keep `picker-label-min` (via --picker-min), so an ellipsis stays
 * (full name in the chip's title); on a compact slab (`LAYOUT.composerCompactMaxWidth`) model and profile show only their icon.
 */
const SHRINK = { profile: 'shrink-1000000!', model: 'shrink-1000!', mode: 'shrink-0!' } as const;
type PickerRole = keyof typeof SHRINK;
// `--picker-min` (icon + chevron + min(label, picker-label-min)) is measured and set by toolbarFit.ts.
const chipFor = (role: PickerRole) => `${chip} ${SHRINK[role]} min-w-(--picker-min)`;
const ChipLabel = ({ children }: { children: string }) => <span data-picker-label className="truncate">{children}</span>;

/**
 * Model picker (ticket 76): one flat list, no nested levels. A section label names the chat agent's provider; the
 * first row is Auto (the agent picks, explained in one line), then every other model with a short description.
 * The list comes from `useChatModels()` (the one seam), already scoped to the chat's agent and account.
 */
const NO_STARS: readonly string[] = [];

export function ModelPicker({ compact = false }: { compact?: boolean } = {}) {
  const actions = useActions();
  const chatId = useChatSessionId();
  const current = useIdx((s) => chipModel(s, chatId));
  const { models, provider, status, freshness, account, custom } = useChatModels();
  const { antigravity } = useChatAgent();
  const menu = useMemo(() => buildModelMenu(models, provider, custom, earlyFor(provider, antigravity ? 'antigravity' : null), antigravity ? 'antigravity' : null), [models, provider, custom, antigravity]);
  const projectId = useIdx((s) => s.activeProjectId);
  // ticket 472: a Cursor model that bills per token asks once per project; Auto and included models never ask.
  const [askBilled, setAskBilled] = useState<string | null>(null);
  const apply = (value: string) => { remember(value); void actions.setModel(value); };
  const pick = (value: string) => {
    if (needsBilledConfirm(menu, value, projectId)) { setAskBilled(value); return; }
    apply(value);
  };
  const label = modelChipLabel(current, menu, models);
  const [customOpen, setCustomOpen] = useState(false);
  const store = useIdxStore();
  const hasSession = chatId !== null;
  const usedEntries = useUsedModelEntries(chatId);
  // ticket 98: a new chat keeps only a model its agent offers: after a switch (Claude ↔ Gemini, or another account) a pick
  // the new list lacks falls back to Auto. Never for a live chat (its model is the session's).
  useEffect(() => {
    if (hasSession || status !== 'ready' || models.length === 0 || isAutoChoice(current, menu)) return;
    if (!menu.rows.some((r) => r.value === current)) store.setState((s) => ({ draft: { ...s.draft, model: null } }));
    // ticket 472: a billed model that came back from memory (another project's pick, the last one used) is not used silently: Auto until this project says yes.
    else if (needsBilledConfirm(menu, current, projectId)) store.setState((s) => ({ draft: { ...s.draft, model: null } }));
  }, [hasSession, status, models, current, menu, store, projectId]);
  // ticket 97: typing an id the CLI does not list is offered on Gemini accounts only.
  const customAccount = provider === 'gemini' && account?.provider === 'gemini' ? account : undefined;
  const latestFirst = usePrefs((p) => p.latestModelsFirst);
  const sort = usePrefs((p) => p.modelListSort);
  // ticket 1698: stars belong to the CLI of this account.
  const starAgent: string = account ? kindInfo(account).agent : provider;
  const pinned = usePrefs((p) => p.starredModels[starAgent]) ?? NO_STARS;
  const recentExtra = usePrefs((p) => p.recentModelIds);
  const sessions = useIdx((s) => s.sessions);
  const messages = useIdx((s) => s.messages);
  const stats = useMemo(() => tallyModelUse(sessions, messages, projectId), [sessions, messages, projectId]);
  const pin = (id: string) => toggleStar(starAgent, id);
  const remember = (id: string) => {
    const cur = usePrefs.getState().recentModelIds.filter((x) => x !== id);
    usePrefs.getState().update({ recentModelIds: [id, ...cur].slice(0, MODEL_MENU.copy.recentMax) });
  };
  const { cli, model: effortModel, options, loaded } = useChatOptionsState();
  const effort = effortControl(cli, effortModel, loaded);

  const entries: MenuEntry[] = [
    { kind: 'label', id: 'session', label: MODEL_MENU.copy.sessionCaption },
    {
      kind: 'item', id: `auto:${menu.auto.value}`, label: menu.auto.label, checked: isAutoChoice(current, menu),
      ...(menu.auto.description ? { description: menu.auto.description } : {}),
      onSelect: () => pick(menu.auto.value),
    },
    ...sectionEntries(menu, current, pick, latestFirst, stats, sort, pinned, recentExtra, pin, customAccount ? (id) => { void actions.saveCustomModels(customAccount.id, nextCustomList(custom, { remove: id })); } : undefined),
  ];
  if (models.length === 0) {
    // ticket 98: only with nothing known at all; a cached list is shown while the host refreshes it.
    entries.push(status === 'loading'
      ? { kind: 'label', id: 'none', label: MODELS.loadingLabel, busy: true }
      // ticket 532: a probe that failed says why (not signed in, CLI missing); "No models listed" only when the CLI really lists none.
      : { kind: 'label', id: 'none', label: status === 'error' ? MODELS.errorLabel : freshness.detail ?? MODELS.emptyLabel });
  } else if (freshness.refreshing) {
    // ticket 532: a remembered list is shown at once while the host asks the CLI again in the background.
    entries.push({ kind: 'label', id: 'refreshing', label: MODELS.refreshingLabel, busy: true });
  } else if (freshness.stale && freshness.at !== undefined) {
    entries.push({ kind: 'label', id: 'stale', label: MODELS.staleLabel(relativeAge(Math.max(0, Date.now() - freshness.at))) });
  }
  if (customAccount) {
    entries.push({ kind: 'item', id: 'custom:add', label: MODELS.custom.menuItem, icon: Plus, onSelect: () => setCustomOpen(true) });
  }
  entries.push(...usedEntries);
  if (effort.kind === 'menu') {
    const shown = effort.levels.some((l) => l.id === options.effort) ? options.effort : undefined;
    const C = MODEL_MENU.copy;
    const effortValue = shown ? effortLabel(shown) : CHAT_OPTIONS.effortDefault;
    entries.push({
      kind: 'item', id: 'effort', pin: 'end', label: C.effortRow,
      trailing: <span className="shrink-0 text-muted-foreground">{effortValue}</span>,
      submenu: [
        { kind: 'item', id: 'default', label: CHAT_OPTIONS.effortDefault, description: CHAT_OPTIONS.effortDefaultHelp, checked: shown === undefined, onSelect: () => void actions.setChatOptions({ effort: null }) },
        ...effort.levels.map((l): MenuEntry => ({ kind: 'item', id: l.id, label: l.label, description: l.help, checked: shown === l.id, onSelect: () => void actions.setChatOptions({ effort: l.id }) })),
      ],
      onSelect: () => undefined,
    });
  }
  const C = MODEL_MENU.copy;
  // Change 18: no search until there are more than 8 models. Sort tabs stay on the longer lists (UX-04).
  const search = models.length > 8
    ? {
        label: C.searchLabel, placeholder: C.searchPlaceholder, empty: C.searchEmpty, rank: 'model' as const,
        ...(models.length < MODEL_MENU.sortMinModels ? {} : { sort: { value: sort, set: (modelListSort: typeof sort) => usePrefs.getState().update({ modelListSort }), labels: { recent: C.sortRecent, most: C.sortMost, az: C.sortAz, group: C.sortLabel } } }),
      }
    : null;
  return (
    <>
    <DropdownMenu label="Model" side="top" entries={entries} {...(search ? { search } : {})} shape="model"
      // ticket 97: the host drops a typed id Gemini rejected; opening the menu picks that up.
      onOpenChange={(o) => { if (o && customAccount) void actions.refreshProfile(customAccount.id); }}
      trigger={(p) => {
        const name = label === MODELS.unknownLabel ? label : `Model: ${label}`;
        // ticket 470: the chip says "Auto"; the hover title says what Auto means right now.
        // ticket 504: an explicit model also carries the CLI's own words about it (Grok: "Fast variant. 2x the price."), quoted from its list.
        const row = menu.rows.find((m) => m.value === current);
        const said = isAutoChoice(current, menu) ? menu.auto.description : row?.description?.trim();
        const early = row !== undefined && 'early' in row && row.early === true;
        const billed = row !== undefined && 'billing' in row && row.billing !== 'included' && row.billing !== undefined;
        const mark = !isAutoChoice(current, menu) && row
          ? (early ? MODELS.early.tag : menu.provider === 'cursor' && billed ? MODELS.cursorGroups.billedTag : null)
          : null;
        const shownEffort = effort.kind === 'menu' && effort.levels.some((l) => l.id === options.effort) ? options.effort : undefined;
        // ticket 1162: the chip names the real model and, when one is set, its effort.
        const chipText = effort.kind === 'menu' ? `${label} ${effortLabel(shownEffort)}` : label;
        const title = joinSentences([name, shownEffort ? C.effort(effortLabel(shownEffort)) : null, mark, said]);
        return (
          <Tooltip label={title} className="min-w-0 max-w-full shrink">
          <Button {...p} aria-label={name} {...(title !== name ? { 'aria-description': title } : {})} variant="ghost" size="sm" look="text" data-picker="model" className={chipFor('model')}>
            {compact ? null : <ChipLabel>{chipText}</ChipLabel>}{mark && !compact ? <span data-capability className="rounded-full bg-muted px-1.5 text-foreground">{mark}</span> : null}<ChevronDown />
          </Button>
          </Tooltip>
        );
      }} />
    <BilledModelConfirm model={askBilled === null ? null : menu.rows.find((r) => r.value === askBilled)?.label ?? askBilled} onCancel={() => setAskBilled(null)}
      onConfirm={() => { const v = askBilled; setAskBilled(null); if (v !== null) { confirmBilledModel(projectId, v); apply(v); } }} />
    {customAccount ? (
      <CustomModelDialog open={customOpen} account={customAccount} saved={custom} listed={models.map((m) => m.value)}
        onClose={() => setCustomOpen(false)}
        onSave={async (list, use) => {
          const same = list.length === custom.length && list.every((id, i) => id === custom[i]);
          if (!same && !(await actions.saveCustomModels(customAccount.id, list))) throw new Error(MODELS.custom.errors.save);
          if (use !== undefined) pick(use);
        }} />
    ) : null}
    </>
  );
}

/**
 * Ticket 812: one scrolling list. With "Latest models first" the newest of each family come first and the rest follow
 * in the same list (search finds them; nothing is one level down). The chat's older model stays tagged Older.
 */
function sectionEntries(
  menu: ModelMenu, current: string, pick: (value: string) => void, latestFirst: boolean,
  stats: Map<string, ModelStat>, sort: 'recent' | 'most' | 'az', pinned: readonly string[], recentExtra: readonly string[],
  pin: (id: string) => void, removeCustom?: (id: string) => void,
): MenuEntry[] {
  const split = latestFirst ? splitLatest(menu) : null;
  const rows = split ? [...split.latest, ...split.more, ...menu.rows.filter((r) => r.custom)] : menu.rows;
  const sections = modelSections(rows, menu.providerLabel, stats, sort, pinned, recentExtra, split?.latest ?? []);
  const out: MenuEntry[] = [];
  for (const sec of sections) {
    out.push({ kind: 'label', id: sec.id, label: sec.label });
    const older = split?.more.find((r) => r.value === current);
    for (const r of sec.rows) {
      const stat = stats.get(r.value);
      out.push(modelItem(menu, r, current, pick, {
        id: `${sec.id}:${r.value}`,
        ...(older && r.value === older.value ? { extraTag: MODEL_MENU.copy.olderTag } : {}),
        ...(stat ? { stat } : {}),
        pinned: pinned.includes(r.value),
        onPin: () => pin(r.value),
        ...(r.custom && removeCustom ? { onRemove: () => removeCustom(r.value), removeLabel: `${MODELS.custom.remove} ${r.value}` } : {}),
      }));
    }
  }
  return out;
}

function modelItem(menu: ModelMenu, r: ModelRow, current: string, pick: (value: string) => void, extra?: { id?: string; extraTag?: string; stat?: ModelStat; pinned?: boolean; onPin?: () => void; onRemove?: () => void; removeLabel?: string }): MenuEntry {
  const tags = [r.early ? MODELS.early.tag : null, menu.provider === 'cursor' && r.billing !== 'included' ? MODELS.cursorGroups.billedTag : null, extra?.extraTag ?? null].filter(Boolean);
  const when = extra?.stat && extra.stat.lastAt > 0 ? MODEL_MENU.copy.lastUsed(relativeAge(Math.max(0, Date.now() - extra.stat.lastAt))) : undefined;
  const caps = [r.early ? MODELS.early.tag : '', menu.providerLabel, r.billing ?? ''].filter(Boolean).join(' ');
  const quiet = quietCount(extra?.stat);
  // ticket 1370: the server's facts (Local · 32B · Q5_K_M · 18 GB) join the quiet line, and search reads them too.
  const said = [r.description && !r.unsourced ? r.description : null, r.facts ?? null].filter(Boolean).join(MODELS.facts.separator);
  return {
    kind: 'item', id: extra?.id ?? r.value, label: r.label, code: r.value, searchExtra: `${caps} ${r.facts ?? ''}`, checked: r.value === current && !isAutoChoice(current, menu),
    ...(said ? { description: said } : {}),
    ...(quiet ? { quiet } : {}),
    ...(when ? { tooltip: when } : {}),
    ...(tags.length > 0 ? { tag: tags.join(' · ') } : {}),
    ...(extra?.pinned ? { pinned: true } : {}),
    ...(extra?.onPin ? { onPin: extra.onPin } : {}),
    ...(extra?.onRemove ? { onRemove: extra.onRemove, ...(extra.removeLabel ? { removeLabel: extra.removeLabel } : {}) } : {}),
    onSelect: () => pick(r.value),
  };
}

export const FROM_CLAUDE_SETTINGS = 'from Claude Code settings';

/** ticket 98: a Gemini chat offers only the modes its CLI really has (from its own availableModes when known); ticket 504: the Chat settings popover lists the same modes. */
export function useAllowedModes(): readonly string[] {
  const { gemini, grok, cursor, codex, kimi, opencode, dsh, antigravity } = useChatAgent();
  const agentModes = useIdx((s) => s.agentModes);
  return useMemo(() => (dsh ? DSH_CLI.modes : codex ? codexPermissionModes(agentModes ?? undefined) : antigravity ? agyPermissionModes() : kimi ? kimiPermissionModes() : opencode ? opencodePermissionModes() : grok ? grokPermissionModes() : cursor ? cursorPermissionModes(agentModes ?? undefined) : gemini ? geminiPermissionModes(agentModes ?? undefined) : PERMISSION_MODES.map((m) => m.id)), [gemini, grok, cursor, codex, kimi, opencode, dsh, antigravity, agentModes]);
}

/** Modes in which the app's approval card is meant to see every risky command. */
const ASKING_MODES: readonly string[] = ['ask', 'accept-edits', 'plan', 'bypass'];

/**
 * The mode menu's plain line where a mode that asks does not cover every command: a Claude chat whose own allow rules still run without
 * a card, or an agent not yet proven to ask (APPROVAL_CONTROL). Empty where the app's card sees every risky command.
 */
export function askGapRows(agent: string, mode: string, claudeAllowRules: number): MenuEntry[] {
  if (!ASKING_MODES.includes(mode)) return [];
  const row = (label: string): MenuEntry[] => [{ kind: 'separator', id: 'ask-gap-sep' }, { kind: 'label', id: 'ask-gap', label }];
  // ticket 1406: the Claude allow-rules line only where a card can come up for a command (Ask first, Edits only).
  if (agent === 'claude') return claudeAllowRules > 0 && (mode === 'ask' || mode === 'accept-edits') ? row(AGENT_FEATURES.copy.claudeAllowRules(claudeAllowRules)) : [];
  const c = (APPROVAL_CONTROL as Readonly<Record<string, { state: string }>>)[agent];
  if (!c || c.state === 'controlled') return [];
  const name = (CLI_FEATURES.names as Readonly<Record<string, string>>)[agent] ?? agent;
  return row(c.state === 'unverified' ? AGENT_FEATURES.copy.askUnchecked(name) : AGENT_FEATURES.copy.askNot(name));
}

/** Order, labels and one-line descriptions come from config (sourced from the SDK's PermissionMode docs). */
export function ModePicker() {
  const actions = useActions();
  const projectId = useIdx((s) => s.activeProjectId);
  const chatId = useChatSessionId();
  const mode = useIdx((s) => (chatId ? s.sessions[chatId]?.permissionMode : null) ?? s.draft.mode);
  const hasChat = chatId !== null;
  // ticket 63: a chat not started yet begins in Claude Code's own default mode (like the terminal); say where it came from.
  const claudeMode = useClaudeDefaults((d) => d.defaults?.permissionMode ?? null);
  const claudeAllowRules = useClaudeDefaults((d) => d.defaults?.allowRuleCount ?? 0);
  const alwaysBypass = usePrefs((p) => p.alwaysBypass);
  const { agent: memoryAgent, antigravity, codex } = useChatAgent();
  // ticket 734: Antigravity has its own mode wording and list, and no mode memory (a new Antigravity chat starts at Ask first). ticket 1167: Codex dims what its gate does not allow, with the reason.
  const chatAgent = antigravity ? 'antigravity' as const : codex ? 'codex' as const : memoryAgent;
  const agent = memoryAgent; // ticket 471: every CLI has its own mode memory (Cursor no longer shares Gemini's)
  const rememberOn = usePrefs((p) => p.rememberModeChoice);
  // ticket 330: where a blank composer's mode came from (read when the mode or the memory changes).
  const source = !hasChat && !antigravity ? resolveMode(projectId, agent).source : null;
  const fromSettings = !hasChat && !alwaysBypass && source === 'claude-settings' ? claudeMode : null;
  const seen = usePrefs((p) => p.runWithoutAskingSeen);
  const moreInMenu = usePrefs((p) => p.moreModesInMenu);
  const [arm, setArm] = useState(false);
  const held = useHostSettings().data?.approvalBypassHeld ?? BYPASS_HELD.defaultHeld;
  const describe = (id: PermissionMode) => permissionModeDescription(id, chatAgent, held);
  const allowed = useAllowedModes();
  const agentModes = useIdx((s) => s.agentModes);
  const store = useIdxStore();
  useEffect(() => {
    if (!hasChat && !allowed.includes(mode)) store.setState((s) => ({ draft: { ...s.draft, mode: DEFAULT_PERMISSION_MODE } }));
  }, [hasChat, allowed, mode, store]);
  const info = { ...permissionModeInfo(mode), description: describe(mode) };
  const memo = source === 'project' || source === 'last' ? ` (${MODE_MEMORY.from[source]})` : '';
  const title = `Permission mode: ${info.label}. ${info.description}${fromSettings === mode ? ` (${FROM_CLAUDE_SETTINGS})` : memo}${info.dangerous && memo ? ` ${MODE_MEMORY.bypassInherited}` : ''}`;
  // The first time this install turns the mode on, the confirm stays inside this menu. After that it applies at once.
  const choose = (next: PermissionMode) => {
    if (next !== 'bypass') setArm(false);
    if (next === 'bypass' && next !== mode && !usePrefs.getState().runWithoutAskingSeen && !usePrefs.getState().alwaysBypass) { setArm(true); return; }
    void actions.setMode(next);
  };
  const turnOn = () => {
    usePrefs.getState().update({ runWithoutAskingSeen: true });
    if (projectId) confirmBypass(projectId);
    setArm(false);
    void actions.setMode('bypass');
  };
  // ticket 1406: one short line under every mode (Antigravity keeps its own words; Run without asking with kinds held names them). No tooltip
  // repeats it, and no "Choose what to hold" link: holding is an opt-in in Settings ▸ Data and about.
  const isExtra = (id: string) => (MODE_MENU.extra as readonly string[]).includes(id);
  // Other CLIs keep their own true words for a mode (Cursor's Smart Auto, Gemini's default); Claude reads the short table.
  const lineOf = (id: PermissionMode): string => {
    if (antigravity) return describe(id);
    if (id === 'bypass') return held.length > 0 ? bypassAsksSentence(held) : MODE_MENU.lines.bypass;
    return chatAgent === 'claude' ? MODE_MENU.lines[id] : describe(id);
  };
  const modeRow = (m: (typeof PERMISSION_MODES)[number]): MenuEntry => ({
    kind: 'item', id: m.id, label: m.label, icon: modeIcon(m.icon), description: m.id === fromSettings ? `${lineOf(m.id)} · ${MODE_MENU.fromClaude}` : lineOf(m.id),
    ...(m.id === 'bypass' && !seen && !alwaysBypass && m.id !== mode ? { keepOpen: true } : {}),
    // ticket 1406: a chat on a mode the menu no longer lists says where it lives, as a link that opens that switch.
    ...(!moreInMenu && isExtra(m.id) && !antigravity ? { extra: <TextLink data-testid="mode-advanced-link" onClick={(e) => { e.stopPropagation(); actions.openSettings('permissions', { reveal: { key: 'moreModesInMenu' } }); }}>{MODE_MENU.advancedNote}</TextLink> } : {}),
    ...(MODE_RISK.caution.includes(m.id) ? { tag: antigravity ? `${MODE_RISK.cautionTag} · ${AGY_MODES.autoTag}` : MODE_RISK.cautionTag } : {}),
    checked: m.id === mode, onSelect: () => choose(m.id),
  });
  const offered = (id: string) => allowed.includes(id) || id === mode;
  // ticket 1406: Auto and Don't ask are in the menu only with the Advanced switch on; a chat already on one shows that row, checked, with the note.
  const isSecond = (id: string) => (MODE_MENU.second as readonly string[]).includes(id);
  const extra = PERMISSION_MODES.filter((m) => (isSecond(m.id) || (moreInMenu && isExtra(m.id))) && offered(m.id)).map(modeRow);
  const current = !moreInMenu && isExtra(mode) ? PERMISSION_MODES.filter((m) => m.id === mode).map(modeRow) : [];
  return (
    <>
      <DropdownMenu label="Permissions · this chat" side="top"
        entries={[
          ...(arm ? [
            { kind: 'item', id: 'bypass-confirm', label: CHAT_SURFACE.bypass.confirm, wrap: true, keepOpen: true, rest: true, onSelect: () => undefined } as MenuEntry,
            { kind: 'item', id: 'bypass-on', label: CHAT_SURFACE.bypass.turnOn, onSelect: turnOn } as MenuEntry,
            { kind: 'item', id: 'bypass-cancel', label: CHAT_SURFACE.bypass.cancel, onSelect: () => setArm(false) } as MenuEntry,
            { kind: 'separator', id: 'bypass-sep' } as MenuEntry,
          ] : []),
          { kind: 'label', id: 'perm-title', label: 'Permissions · this chat' },
          ...PERMISSION_MODES.filter((m) => (MODE_MENU.primary as readonly string[]).includes(m.id) && offered(m.id)).map(modeRow),
          ...current,
          ...(extra.length > 0 ? [{ kind: 'item', id: 'more-modes', label: MODE_MENU.more, icon: Ellipsis, submenu: extra, onSelect: () => undefined } as MenuEntry] : []),
          // ticket 562 / ticket 711: a mode this CLI cannot do stays in the list, dimmed, with the reason (never faked, never hidden).
          ...unavailableModes(chatAgent, allowed, agentModes ?? undefined).filter((u) => u.id !== mode && (moreInMenu || !isExtra(u.id))).map((u): MenuEntry => ({
            kind: 'item', id: u.id, label: permissionModeInfo(u.id).label, description: u.reason, disabled: true, onSelect: () => undefined,
          })),
          // Where the app's mode does not cover every command, the menu says so plainly (never a silent gap).
          ...askGapRows(chatAgent, mode, claudeAllowRules),
          // ticket 793, 1953: whether new chats in this project start in the mode picked here.
          ...(projectId && !alwaysBypass && !antigravity ? [{ kind: 'separator', id: 'remember-sep' } as MenuEntry, { kind: 'item', id: 'remember', label: TRUST.rememberChoice, checked: rememberOn, onSelect: () => usePrefs.getState().update({ rememberModeChoice: !rememberOn }) } as MenuEntry] : []),
          // ticket 734: agy reads its mode flag at launch, so a running terminal keeps its mode until the next start or resume.
          ...(antigravity && hasChat ? [{ kind: 'separator', id: 'applies-sep' } as MenuEntry, { kind: 'label', id: 'applies-next', label: AGY_MODES.appliesNext } as MenuEntry] : []),
        ]}
        trigger={(p) => (
          <Tooltip label={title} className="min-w-0 max-w-full shrink">
          <Button {...p} aria-label={`Mode: ${info.label}`} aria-description={title} variant="ghost" size="sm" look="text" data-picker="mode" data-mode-caution={mode === 'bypass' || undefined} className={chipFor('mode')}>
            {/* v5: a shield for every mode; Run without asking wears the alert shield (ink, never amber or red: the colour rule), and its sentence is the tooltip. */}
            {mode === 'bypass' ? <ShieldAlert aria-hidden data-mode-caution-glyph /> : <Shield aria-hidden data-mode-glyph />}
            <ChipLabel>{info.label}</ChipLabel>
          </Button>
          </Tooltip>
        )} />
    </>
  );
}

/**
 * ticket 472 CLI chip, first in the toolbar (CLI, Model, Effort, Mode). It is named by the CLI ("Claude", "Grok", "Cursor"...);
 * the account shows after the name only when that CLI has more than one ("Claude · Work"). Its menu lists each CLI with its accounts
 * (ticket 68: metered ones are marked and ask once per project before they are used). Picking before the first send is
 * `setDraftProfile` (what carries over is that action's job). Once the chat exists the CLI is fixed: the chip is informational with
 * the reason on hover, and its menu only moves the chat to another account of the same CLI (ticket 288, always by hand).
 * `terminalStart` is the ⌥⌘T Start card: a CLI that cannot start as a terminal chat yet (TERMINAL_START_CLIS) is listed with
 * "Chat view only" and cannot be picked, so the card never turns into a chat silently.
 */
export function CliPicker({ compact = false, terminalStart = false, hideWhenFixed = false }: { compact?: boolean; terminalStart?: boolean; hideWhenFixed?: boolean } = {}) {
  const actions = useActions();
  const profiles = useIdx((s) => s.profiles);
  const projectId = useIdx((s) => s.activeProjectId);
  const consentFor = useIdx((s) => s.draft.consentFor ?? null);
  const chatId = useChatSessionId();
  const locked = chatId !== null;
  const session = useIdx((s) => (chatId ? s.sessions[chatId] : undefined));
  const draftProfileId = useIdx((s) => s.draft.profileId);
  const [confirming, setConfirming] = useState<Profile | null>(null);
  // ticket 1157: a started chat names its own CLI (`session.kind`), never a default.
  const { profile: current, cli } = chatCli(profiles, session, draftProfileId);
  const cliName = AGENT_CHOICE_LABEL[cli];
  const sameCli = profiles.filter((p) => kindInfo(p).agent === cli);
  const metaDetails = useAccountMeta((s) => s.details);
  const plan = current ? planOf(metaDetails[current.id]) : undefined;
  // The account name rides along only when this CLI has a second account to tell it from.
  const label = current || locked ? agentAccountName(cliName, current && sameCli.length > 1 ? current.label : '', ' \u00b7 ') : 'No agent';
  const choose = (p: Profile) => {
    if (isMetered(p) && !consentedIn(p, projectId) && consentFor !== p.id) { setConfirming(p); return; }
    actions.setDraftProfile(p.id);
  };
  const entries: MenuEntry[] = [];
  const storeNotSetUp = useCliReadiness((r) => r.notSetUp);
  // ticket 1183 (UX-03): a chat or project page never ran the New chat page's checks, so it offered CLIs that are not installed as if they worked.
  // When the menu opens, ask the host which of the other CLIs it cannot find; those join the not-ready ones, in their own group.
  const client = useClient();
  const [missing, setMissing] = useState<readonly string[]>([]);
  const providersKey = locked ? '' : [...new Set(profiles.map((p) => kindInfo(p).agent))].filter((a) => a !== current?.provider && ['gemini', 'grok', 'cursor', 'opencode'].includes(a)).join(',');
  const checkMissing = () => {
    if (providersKey === '') return;
    const one = (a: string): Promise<string | null> => {
      const done = (r: { found?: boolean } | undefined): string | null => (r?.found === false ? a : null);
      const call = a === 'gemini' ? client.call('gemini.check', {}) : a === 'grok' ? client.call('grok.check', {}) : a === 'cursor' ? client.call('cursor.check', {}) : client.call('opencode.check', {});
      return call.then(done, () => null);
    };
    void Promise.all(providersKey.split(',').map(one)).then((list) => setMissing(list.filter((x): x is string => x !== null)));
  };
  const notSetUp = useMemo(() => [...new Set([...storeNotSetUp, ...missing])], [storeNotSetUp, missing]);
  const defaultHere = usePrefs((s) => (projectId ? s.defaultAccountByProject[projectId] : undefined));
  const flow = useSwitchFlow(chatId);
  const canSwitch = locked && switchTargets(profiles, current).length > 0;
  // R2-10: a subtitle only when it adds facts: "Gemini (your setup)" under "Gemini" says nothing, so that part is dropped.
  const detail = (p: Profile): string => [...(metaDetails[p.id] ? autoLabel(p, metaDetails[p.id]) : '').split(' · ').filter((x) => x !== '' && !/\(your setup\)$/.test(x)), isMetered(p) ? ACCOUNTS.copy.meteredBadge : ''].filter(Boolean).join(' · ');
  if (locked) {
    // ticket 288: a started chat can move to another account of the same CLI, after a warning. Always by hand.
    entries.push({ kind: 'label', id: 'switch-head', label: CAPABILITY_COPY.switch.heading });
    for (const p of switchTargets(profiles, current)) {
      entries.push({ kind: 'item', id: p.id, label: p.label, ...(detail(p) ? { description: detail(p), oneLine: true, tooltip: detail(p) } : {}), onSelect: () => flow.ask(p) });
    }
  } else {
    const later: Array<{ provider: AgentChoice; name: string; list: Profile[]; missing: boolean }> = [];
    for (const provider of ['claude', 'gemini', 'antigravity', 'grok', 'cursor', 'kimi', 'opencode', 'dsh'] as const) {
      const list = profiles.filter((p) => kindInfo(p).agent === provider);
      // DeepSeek Harness (preview) is in the profile list only while its Settings switch is on, so no check is needed here.
      if (list.length === 0) continue;
      const name = AGENT_CHOICE_LABEL[provider];
      const blocked = terminalStart && !TERMINAL_START_CLIS[provider];
      // One account: the row is the CLI itself. Several: the CLI is a heading and each account a row under it.
      if (list.length > 1) entries.push({ kind: 'label', id: `head-${provider}`, label: name, glyph: <BrandIcon id={provider} size="icon" /> });
      // ticket 1183 (UX-03): a CLI that is not ready is not a choice: it goes to its own group below, where a row opens setup.
      // Ticket 1384: the host found this agent missing or broken on this Mac: the same group as a failed check.
      const gone = list.every((p) => p.available === false) && !list.some((p) => p.id === current?.id);
      if (gone || ((notSetUp as readonly string[]).includes(provider) && !list.some((p) => p.id === current?.id))) { later.push({ provider, name, list, missing: gone || missing.includes(provider) }); continue; }
      for (const p of list) {
        const note = [
          p.label !== name && list.length === 1 ? p.label : null,
          provider === 'dsh' ? null : detail(p),
          defaultHere === p.id ? 'Default here' : null,
          provider === 'antigravity' ? (isAntigravity(p) ? 'Opens in a terminal' : 'Opens in the chat view') : null,
          provider === 'dsh' ? 'May change between versions' : null,
        ].filter(Boolean).join(' · ');
        const tip = [note, provider === 'antigravity' ? ANTIGRAVITY.copy.explain : null, provider === 'dsh' ? DSH_CLI.previewWarning : null].filter(Boolean).join(' — ');
        entries.push({
          kind: 'item', id: p.id, label: list.length === 1 ? name : p.label, glyph: <BrandIcon id={provider} size="icon" />, checked: p.id === current?.id,
          ...(provider === 'dsh' ? { tag: DSH_CLI.previewLabel } : (notSetUp as readonly string[]).includes(provider) && p.id !== current?.id ? { tag: CLI_READINESS.notSetUpTag } : {}),
          ...(blocked ? { disabled: true, tag: CLI_CHIP.chatViewOnlyTag, description: CLI_CHIP.chatViewOnly(name), oneLine: true, tooltip: CLI_CHIP.chatViewOnly(name) } : { ...(note ? { description: note, oneLine: true } : {}), ...(tip ? { tooltip: tip } : {}) }),
          onSelect: () => choose(p),
        });
      }
    }
    const openSetUp = () => (projectId ? actions.openSettings('profiles') : useCliReadiness.getState().requestCards());
    if (later.length > 0 && !terminalStart) {
      entries.push({ kind: 'separator', id: 'not-ready-sep' });
      const allMissing = later.every((g) => g.missing);
      entries.push({ kind: 'label', id: 'not-ready', label: allMissing ? CLI_READINESS.notInstalledGroup : CLI_READINESS.notSetUpGroup });
      for (const g of later) {
        entries.push({ kind: 'item', id: `not-ready:${g.provider}`, label: g.name, glyph: g.provider === 'acp' ? <span aria-hidden className="inline-flex size-4 items-center justify-center type-caption">Aa</span> : <BrandIcon id={g.provider} size="icon" />, tooltip: g.missing ? CLI_READINESS.notInstalledRowHint(g.name) : CLI_READINESS.notSetUpRowHint(g.name), onSelect: openSetUp });
      }
    }
    // One group action. The group title already says these are not installed, so the rows do not repeat it.
    if ((later.length > 0 || notSetUp.length > 0) && !terminalStart) {
      if (later.length === 0) entries.push({ kind: 'separator', id: 'not-set-up-sep' });
      entries.push({ kind: 'item', id: 'not-set-up-open', label: CLI_READINESS.setUp, rest: true, tooltip: CLI_READINESS.setUp, onSelect: openSetUp });
    }
    // ticket 288: pin the chosen account as this project's default for new chats (never a pay-per-token one).
    if (projectId && current && !terminalStart) {
      entries.push({ kind: 'separator', id: 'default-sep' });
      const isDefault = defaultHere === current.id;
      entries.push(isMetered(current)
        ? { kind: 'item', id: 'project-default', label: CAPABILITY_COPY.projectDefault.meteredNo, disabled: true, onSelect: () => undefined }
        : { kind: 'item', id: 'project-default', label: isDefault ? CAPABILITY_COPY.projectDefault.isDefault(current.label) : CAPABILITY_COPY.projectDefault.make(current.label), tooltip: CAPABILITY_COPY.projectDefault.hint, checked: isDefault,
            onSelect: () => setProjectDefaultAccount(projectId, isDefault ? null : current.id) });
    }
  }
  const metered = current ? isMetered(current) : false;
  const agyNote = cli === 'antigravity' ? ` ${ANTIGRAVITY.copy.explain} ${ANTIGRAVITY.copy.boundary}` : '';
  // ticket 282: the same facts as the strip in Settings: billing, headroom, shared usage.
  const metaUsage = useAccountMeta((s) => s.usage);
  const glance = current ? glanceEntries({ accounts: profiles, details: metaDetails, usage: metaUsage, defaultId: null, now: Date.now(), metered: isMetered }).find((e) => e.id === current.id) : undefined;
  const glanceBits = glance ? [glance.billing !== CAPABILITY_COPY.billing.varies ? glance.billing : undefined, glance.headroom !== ACCOUNTS.info.glance.notReported ? glance.headroom : undefined, glance.sharesWith ? ACCOUNTS.info.glance.sharesWith(glance.sharesWith) : undefined].filter(Boolean) : [];
  const accountBit = current ? `${current.label}${plan ? ` · ${plan}` : ''}${glanceBits.length ? ` · ${glanceBits.join(' · ')}` : ''}` : '';
  // ticket 1162: in a started chat whose CLI cannot change, the chip is gone (the header names the CLI). One that can move to another account stays.
  if (hideWhenFixed && locked && !canSwitch) return <>{flow.dialogs}</>;
  const title = joinSentences([`${cliName}${accountBit ? ` (${accountBit})` : ''}${agyNote}${metered ? ` (${ACCOUNTS.copy.meteredBadge.toLowerCase()})` : ''}`, locked ? `${CLI_CHIP.fixed(cliName)} ${canSwitch ? CLI_CHIP.fixedMovable : CLI_CHIP.fixedNoAccounts}` : null]);
  return (
    <>
      <DropdownMenu label={CLI_CHIP.menuLabel} side="top" entries={entries} onOpenChange={(o) => { if (o) checkMissing(); }}
        trigger={(p) => (
          <Tooltip label={title} className="min-w-0 max-w-full shrink">
          <Button {...p} disabled={locked && !canSwitch} aria-description={title}
            aria-label={`${CLI_CHIP.ariaPrefix}: ${label}`} variant="ghost" size="sm" look="text" data-picker="profile" data-cli={cli} data-metered={metered || undefined} data-locked={locked || undefined}
            // ticket 1157: a fixed CLI is read at full strength (the disabled fade failed contrast) with a lock, not grey text.
            className={cn(chipFor('profile'), locked && !canSwitch && 'disabled:opacity-100', metered && 'text-foreground [&_svg]:text-foreground')}>
            {/* ticket 813: the account chip carries that account's company mark (ticket 793 kept a terminal glyph here, which hid the mark). A compact slab drops the name; a started chat keeps it. */}
            {current ? (cli === 'acp' ? <span aria-hidden data-agent-mark={current.config?.acpMark || 'Aa'} className="inline-flex size-4 shrink-0 items-center justify-center type-caption">{(current.config?.acpMark || 'Aa').slice(0, 2)}</span> : <BrandIcon id={cli} size="icon" tone={metered ? 'mono' : 'auto'} className={cn(metered && 'text-foreground')} />) : <UserRound />}
            {compact ? null : <ChipLabel>{label}</ChipLabel>}{locked && !canSwitch ? <Lock data-testid="cli-locked-icon" aria-hidden /> : <ChevronDown />}
          </Button>
          </Tooltip>
        )} />
      {flow.dialogs}
      <MeteredConfirm account={confirming} open={confirming !== null} onCancel={() => setConfirming(null)}
        onConfirm={() => {
          const p = confirming;
          setConfirming(null);
          if (p) void actions.confirmMetered(p.id).then((ok) => { if (ok) actions.setDraftProfile(p.id); });
        }} />
    </>
  );
}

/** Kept for the surfaces and tests that still import the old name (ticket 472 renamed the control). */
export const ProfilePicker = CliPicker;
