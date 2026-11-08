import { GLOSSARY, ACCOUNTS, CAPABILITY_COPY, MODE_MEMORY, AGENT_CHOICE_LABEL, DSH_CLI, ANTIGRAVITY, CLI_CHIP, TERMINAL_START_CLIS, DEFAULT_PERMISSION_MODE, MODELS, MODE_MENU, MODE_JUDGE, PERMISSION_MODES, MODEL_MENU, MODE_RISK, CHAT_OPTIONS, geminiPermissionModes, cursorPermissionModes, kimiPermissionModes, opencodePermissionModes, grokPermissionModes, agyPermissionModes, AGY_MODES, permissionModeInfo, permissionModeDescription, unavailableModes } from '#config';
import { brandIconForAgent } from '@idx/protocol/brand-icons';
import { BrandIcon } from '../ui/BrandIcon';
import { ChevronDown, Plus, UserRound } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { PermissionMode, Profile } from '../host/rpc';
import type { AgentChoice } from '#config';
import { MeteredConfirm } from '../accounts/parts';
import { autoLabel, planOf, useAccountMeta } from '../accounts/meta';
import { glanceEntries } from '../accounts/info';
import { consentedIn, isMetered, kindInfo, setProjectDefaultAccount } from '../store/profiles';
import { useSwitchFlow } from '../accounts/SwitchAccount';
import { switchTargets } from '../accounts/limit';
import { cn } from '../lib/cn';
import { relativeAge } from '../lib/format';
import { useActions, useIdx, useIdxStore } from '../store/context';
import { bypassConfirmed, confirmBypass, resolveMode } from '../store/modes';
import { useClaudeDefaults } from '../store/claudeDefaults';
import { usePrefs } from '../theme/prefs';
import { useChatSessionId } from '../store/chatScope';
import { Button, DropdownMenu, type MenuEntry } from '../ui';
import { BypassConfirm } from './BypassConfirm';
import { BilledModelConfirm } from './BilledModelConfirm';
import { confirmBilledModel, needsBilledConfirm } from './billedModel';
import { CustomModelDialog, nextCustomList } from './CustomModelDialog';
import { useUsedModelEntries } from '../chat/usedModels';
import { effortControl, effortLabel, useChatOptionsState } from './ChatOptionsPickers';
import { buildModelMenu, chipModel, isAutoChoice, modelChipLabel, opencodeProviderGroups, splitLatest, useChatAgent, useChatModels, type ModelMenu, type ModelRow } from './models';
import { modeIcon } from './modeIcons';


const chip = 'h-control-sm gap-1 px-2 text-muted-foreground';
/**
 * The chips shrink in a fixed order when the toolbar runs out of room: profile first, then model, then
 * (after the queue hint has gone, see toolbarFit.ts) mode last. Steep shrink ratios make that sequential;
 * `!` beats the Button base `shrink-0` (cn does not merge). Labels keep `picker-label-min` (via --picker-min), so an ellipsis stays
 * (full name in the chip's title); on a compact slab (`LAYOUT.composerCompactMaxWidth`) model and profile show only their icon.
 */
const SHRINK = { profile: 'shrink-1000000!', model: 'shrink-1000!', mode: 'shrink!' } as const;
type PickerRole = keyof typeof SHRINK;
// `--picker-min` (icon + chevron + min(label, picker-label-min)) is measured and set by toolbarFit.ts.
const chipFor = (role: PickerRole) => `${chip} ${SHRINK[role]} min-w-(--picker-min)`;
const ChipLabel = ({ children }: { children: string }) => <span data-picker-label className="truncate">{children}</span>;

/**
 * Model picker (ticket 76): one flat list, no nested levels. A section label names the chat agent's provider; the
 * first row is Auto (the agent picks, explained in one line), then every other model with a short description.
 * The list comes from `useChatModels()` (the one seam), already scoped to the chat's agent and account.
 */
export function ModelPicker({ compact = false }: { compact?: boolean } = {}) {
  const actions = useActions();
  const chatId = useChatSessionId();
  const current = useIdx((s) => chipModel(s, chatId));
  const { models, provider, status, freshness, account, custom } = useChatModels();
  const menu = useMemo(() => buildModelMenu(models, provider, custom), [models, provider, custom]);
  const projectId = useIdx((s) => s.activeProjectId);
  // ticket 472: a Cursor model that bills per token asks once per project; Auto and included models never ask.
  const [askBilled, setAskBilled] = useState<string | null>(null);
  const apply = (value: string) => { void actions.setModel(value); };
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
  const { cli, model: effortModel, options, loaded } = useChatOptionsState();
  const effort = effortControl(cli, effortModel, loaded);

  const entries: MenuEntry[] = [
    { kind: 'label', id: 'provider', label: menu.providerLabel, ...(brandIconForAgent(provider) ? { glyph: <BrandIcon id={brandIconForAgent(provider)!} size="icon-sm" /> } : {}) },
    {
      kind: 'item', id: `auto:${menu.auto.value}`, label: menu.auto.label, checked: isAutoChoice(current, menu),
      ...(menu.auto.description ? { description: menu.auto.description } : {}),
      onSelect: () => pick(menu.auto.value),
    },
    ...orderedModelEntries(menu, current, pick, latestFirst),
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
  const customRows = menu.rows.filter((r) => r.custom);
  if (customAccount) {
    entries.push({ kind: 'separator', id: 'sep-custom' });
    if (customRows.length > 0) entries.push({ kind: 'label', id: 'custom-head', label: MODELS.custom.menuLabel });
    for (const r of customRows) {
      entries.push({ kind: 'item', id: `custom:${r.value}`, label: r.label, checked: r.value === current, ...(r.description ? { description: r.description } : {}), onSelect: () => pick(r.value),
        // ticket 153: each custom entry can be removed right here; the list is saved on the account.
        onRemove: () => { void actions.saveCustomModels(customAccount.id, nextCustomList(custom, { remove: r.value })); }, removeLabel: `${MODELS.custom.remove} ${r.value}` });
    }
    entries.push({ kind: 'item', id: 'custom:add', label: MODELS.custom.menuItem, icon: Plus, onSelect: () => setCustomOpen(true) });
  }
  entries.push(...usedEntries);
  if (effort.kind === 'menu') {
    const shown = effort.levels.some((l) => l.id === options.effort) ? options.effort : undefined;
    const C = MODEL_MENU.copy;
    entries.push({
      kind: 'item', id: 'effort', pin: 'end', label: C.effort(effortLabel(shown)),
      submenu: [
        { kind: 'item', id: 'default', label: CHAT_OPTIONS.effortDefault, description: CHAT_OPTIONS.effortDefaultHelp, checked: shown === undefined, onSelect: () => void actions.setChatOptions({ effort: null }) },
        ...effort.levels.map((l): MenuEntry => ({ kind: 'item', id: l.id, label: l.label, description: l.help, checked: shown === l.id, onSelect: () => void actions.setChatOptions({ effort: l.id }) })),
      ],
      onSelect: () => undefined,
    });
  }
  const search = { label: MODEL_MENU.copy.searchLabel, placeholder: MODEL_MENU.copy.searchPlaceholder, empty: MODEL_MENU.copy.searchEmpty };
  return (
    <>
    <DropdownMenu label="Model" side="top" entries={entries} search={search}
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
        const title = [name, mark, said].filter(Boolean).join('. ');
        return (
          <Button {...p} aria-label={name} title={title} variant="ghost" data-picker="model" className={chipFor('model')}>
            {compact ? null : <ChipLabel>{label}</ChipLabel>}{mark && !compact ? <span data-capability className="rounded-full bg-muted px-1.5 text-foreground">{mark}</span> : null}<ChevronDown />
          </Button>
        );
      }} />
    <BilledModelConfirm model={askBilled === null ? null : menu.rows.find((r) => r.value === askBilled)?.label ?? askBilled} onCancel={() => setAskBilled(null)}
      onConfirm={() => { const v = askBilled; setAskBilled(null); if (v !== null) { confirmBilledModel(projectId, v); apply(v); } }} />
    {customAccount ? (
      <CustomModelDialog open={customOpen} account={customAccount} saved={custom} listed={models.map((m) => m.value)}
        onClose={() => setCustomOpen(false)}
        onSave={async (list, use) => {
          const same = list.length === custom.length && list.every((id, i) => id === custom[i]);
          if (!same && !(await actions.saveCustomModels(customAccount.id, list))) return;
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
function orderedModelEntries(menu: ModelMenu, current: string, pick: (value: string) => void, latestFirst: boolean): MenuEntry[] {
  if (menu.provider === 'opencode') {
    return opencodeProviderGroups(menu.rows).flatMap((g): MenuEntry[] => [
      { kind: 'label', id: `oc-${g.id}`, label: g.label },
      ...g.rows.map((r) => modelItem(menu, r, current, pick)),
    ]);
  }
  if (!latestFirst) return modelRowEntries(menu, current, pick);
  const { latest, more } = splitLatest(menu);
  if (more.length === 0) return modelRowEntries(menu, current, pick);
  const auto = isAutoChoice(current, menu);
  const older = auto ? undefined : more.find((r) => r.value === current);
  const rest = older ? [older, ...more.filter((r) => r !== older)] : more;
  return [
    { kind: 'label', id: 'group-latest', label: MODEL_MENU.copy.latest },
    ...latest.map((r) => modelItem(menu, r, current, pick)),
    ...modelRowEntries({ ...menu, rows: rest }, current, pick, older ? { [older.value]: MODEL_MENU.copy.olderTag } : {}),
  ];
}

function modelItem(menu: ModelMenu, r: ModelRow, current: string, pick: (value: string) => void, extraTag?: string): MenuEntry {
  const tags = [r.early ? MODELS.early.tag : null, menu.provider === 'cursor' && r.billing !== 'included' ? MODELS.cursorGroups.billedTag : null, extraTag ?? null].filter(Boolean);
  return {
    kind: 'item', id: r.value, label: r.label, checked: r.value === current && !isAutoChoice(current, menu),
    ...(r.description ? { description: r.description, ...(r.unsourced ? { quietDescription: true } : {}) } : {}),
    ...(tags.length > 0 ? { tag: tags.join(' · ') } : {}),
    onSelect: () => pick(r.value),
  };
}

/**
 * ticket 470: the rows under Auto. Cursor splits into two groups (included in the plan, then billed per token with a tag);
 * every other CLI stays one flat list. Custom rows are added by the caller.
 */
function modelRowEntries(menu: ReturnType<typeof buildModelMenu>, current: string, pick: (value: string) => void, extraTags: Readonly<Record<string, string>> = {}): MenuEntry[] {
  const rows = menu.rows.filter((r) => !r.custom);
  const item = (r: ModelRow) => modelItem(menu, r, current, pick, extraTags[r.value]);
  if (menu.provider !== 'cursor') return rows.map(item);
  const G = MODELS.cursorGroups;
  const included = rows.filter((r) => r.billing === 'included');
  const billed = rows.filter((r) => r.billing !== 'included');
  return [
    ...(included.length > 0 ? [{ kind: 'label', id: 'group-included', label: G.included } as MenuEntry, ...included.map(item)] : []),
    ...(billed.length > 0 ? [{ kind: 'label', id: 'group-billed', label: G.billed } as MenuEntry, ...billed.map(item)] : []),
  ];
}

export const FROM_CLAUDE_SETTINGS = 'from Claude Code settings';

/** ticket 98: a Gemini chat offers only the modes its CLI really has (from its own availableModes when known); ticket 504: the Chat settings popover lists the same modes. */
export function useAllowedModes(): readonly string[] {
  const { gemini, grok, cursor, kimi, opencode, dsh, antigravity } = useChatAgent();
  const agentModes = useIdx((s) => s.agentModes);
  return useMemo(() => (dsh ? DSH_CLI.modes : antigravity ? agyPermissionModes() : kimi ? kimiPermissionModes() : opencode ? opencodePermissionModes() : grok ? grokPermissionModes() : cursor ? cursorPermissionModes(agentModes ?? undefined) : gemini ? geminiPermissionModes(agentModes ?? undefined) : PERMISSION_MODES.map((m) => m.id)), [gemini, grok, cursor, kimi, opencode, dsh, antigravity, agentModes]);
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
  const alwaysBypass = usePrefs((p) => p.alwaysBypass);
  const { agent: memoryAgent, antigravity } = useChatAgent();
  // ticket 734: Antigravity has its own mode wording and list, and no mode memory (a new Antigravity chat starts at Ask first).
  const chatAgent = antigravity ? 'antigravity' as const : memoryAgent;
  const agent = memoryAgent; // ticket 471: every CLI has its own mode memory (Cursor no longer shares Gemini's)
  const rememberOn = usePrefs((p) => p.rememberModeChoice);
  // ticket 330: where a blank composer's mode came from (read when the mode or the memory changes).
  const source = !hasChat && !antigravity ? resolveMode(projectId, agent).source : null;
  void rememberOn;
  const fromSettings = !hasChat && !alwaysBypass && source === 'claude-settings' ? claudeMode : null;
  const [confirming, setConfirming] = useState(false);
  const allowed = useAllowedModes();
  const agentModes = useIdx((s) => s.agentModes);
  const store = useIdxStore();
  useEffect(() => {
    if (!hasChat && !allowed.includes(mode)) store.setState((s) => ({ draft: { ...s.draft, mode: DEFAULT_PERMISSION_MODE } }));
  }, [hasChat, allowed, mode, store]);
  const info = { ...permissionModeInfo(mode), description: permissionModeDescription(mode, chatAgent) };
  const ModeIcon = modeIcon(info.icon);
  const memo = source === 'project' || source === 'last' ? ` (${MODE_MEMORY.from[source]})` : '';
  const title = `Permission mode: ${info.label}. ${info.description}${fromSettings === mode ? ` (${FROM_CLAUDE_SETTINGS})` : memo}${info.dangerous && memo ? ` ${MODE_MEMORY.bypassInherited}` : ''}`;
  // Bypass has no keyboard shortcut and asks once per project before it applies.
  const choose = (next: PermissionMode) => {
    if (next === 'bypass' && next !== mode && !bypassConfirmed(projectId)) { setConfirming(true); return; }
    void actions.setMode(next);
  };
  const modeRow = (m: (typeof PERMISSION_MODES)[number]): MenuEntry => ({
    kind: 'item', id: m.id, label: m.label, icon: modeIcon(m.icon),
    description: m.id === fromSettings ? `${permissionModeDescription(m.id, chatAgent)} · ${FROM_CLAUDE_SETTINGS}` : permissionModeDescription(m.id, chatAgent),
    ...(MODE_RISK.caution.includes(m.id) ? { tag: antigravity ? `${MODE_RISK.cautionTag} · ${AGY_MODES.autoTag}` : MODE_RISK.cautionTag } : {}),
    checked: m.id === mode, caution: m.dangerous, onSelect: () => choose(m.id),
  });
  const offered = (id: string) => allowed.includes(id) || id === mode;
  const extra = PERMISSION_MODES.filter((m) => (MODE_MENU.extra as readonly string[]).includes(m.id) && offered(m.id)).map(modeRow);
  return (
    <>
      <DropdownMenu label="Permission mode" side="top"
        entries={[
          ...PERMISSION_MODES.filter((m) => (MODE_MENU.primary as readonly string[]).includes(m.id) && offered(m.id)).map(modeRow),
          ...(extra.length > 0 ? [{ kind: 'item', id: 'more-modes', label: MODE_MENU.more, submenu: extra, onSelect: () => undefined } as MenuEntry] : []),
          { kind: 'separator', id: 'judge-sep' },
          { kind: 'item', id: MODE_JUDGE.id, label: MODE_JUDGE.label, icon: modeIcon(MODE_JUDGE.icon), description: MODE_JUDGE.description, onSelect: () => actions.openSettings('permissions') },
          // ticket 562 / ticket 711: a mode this CLI cannot do stays in the list, dimmed, with the reason (never faked, never hidden).
          ...unavailableModes(chatAgent, allowed, agentModes ?? undefined).filter((u) => u.id !== mode).map((u): MenuEntry => ({
            kind: 'item', id: u.id, label: permissionModeInfo(u.id).label, description: u.reason, disabled: true, onSelect: () => undefined,
          })),
          // ticket 734: agy reads its mode flag at launch, so a running terminal keeps its mode until the next start or resume.
          ...(antigravity && hasChat ? [{ kind: 'separator', id: 'applies-sep' } as MenuEntry, { kind: 'label', id: 'applies-next', label: AGY_MODES.appliesNext } as MenuEntry] : []),
        ]}
        trigger={(p) => (
          <Button {...p} aria-label={`Mode: ${info.label}`} title={title} variant="ghost" data-picker="mode" className={cn(chipFor('mode'), info.dangerous && 'text-warning-foreground [&_svg]:text-warning-foreground')}>
            <ModeIcon /><ChipLabel>{GLOSSARY.chip.mode(info.label, mode)}</ChipLabel><ChevronDown />
          </Button>
        )} />
      <BypassConfirm open={confirming} scope="thisProject" onCancel={() => setConfirming(false)}
        onConfirm={() => { setConfirming(false); if (projectId) confirmBypass(projectId); void actions.setMode('bypass'); }} />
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
export function CliPicker({ compact = false, terminalStart = false }: { compact?: boolean; terminalStart?: boolean } = {}) {
  const actions = useActions();
  const profiles = useIdx((s) => s.profiles);
  const projectId = useIdx((s) => s.activeProjectId);
  const consentFor = useIdx((s) => s.draft.consentFor ?? null);
  const chatId = useChatSessionId();
  const locked = chatId !== null;
  const profileId = useIdx((s) => (chatId ? s.sessions[chatId]?.profileId : null) ?? s.draft.profileId);
  const [confirming, setConfirming] = useState<Profile | null>(null);
  const current = profiles.find((p) => p.id === profileId);
  const cli: AgentChoice = current ? kindInfo(current).agent : 'claude';
  const cliName = AGENT_CHOICE_LABEL[cli];
  const sameCli = profiles.filter((p) => kindInfo(p).agent === cli);
  const metaDetails = useAccountMeta((s) => s.details);
  const plan = current ? planOf(metaDetails[current.id]) : undefined;
  // The account name rides along only when this CLI has a second account to tell it from.
  const label = current ? CLI_CHIP.label(cliName, sameCli.length > 1 ? current.label : undefined) : 'No CLI';
  const choose = (p: Profile) => {
    if (isMetered(p) && !consentedIn(p, projectId) && consentFor !== p.id) { setConfirming(p); return; }
    actions.setDraftProfile(p.id);
  };
  const entries: MenuEntry[] = [];
  const defaultHere = usePrefs((s) => (projectId ? s.defaultAccountByProject[projectId] : undefined));
  const flow = useSwitchFlow(chatId);
  const canSwitch = locked && switchTargets(profiles, current).length > 0;
  const detail = (p: Profile): string => `${metaDetails[p.id] ? autoLabel(p, metaDetails[p.id]) : kindInfo(p).label}${isMetered(p) ? ` · ${ACCOUNTS.copy.meteredBadge}` : ''}`;
  if (locked) {
    // ticket 288: a started chat can move to another account of the same CLI, after a warning. Always by hand.
    entries.push({ kind: 'label', id: 'switch-head', label: CAPABILITY_COPY.switch.heading });
    for (const p of switchTargets(profiles, current)) {
      entries.push({ kind: 'item', id: p.id, label: p.label, description: detail(p), onSelect: () => flow.ask(p) });
    }
  } else {
    for (const provider of ['claude', 'gemini', 'antigravity', 'grok', 'cursor', 'kimi', 'opencode', 'dsh'] as const) {
      const list = profiles.filter((p) => kindInfo(p).agent === provider);
      // DeepSeek Harness (preview) is in the profile list only while its Settings switch is on, so no check is needed here.
      if (list.length === 0) continue;
      if (entries.length > 0) entries.push({ kind: 'separator', id: `sep-${provider}` });
      const name = AGENT_CHOICE_LABEL[provider];
      const blocked = terminalStart && !TERMINAL_START_CLIS[provider];
      // One account: the row is the CLI itself. Several: the CLI is a heading and each account a row under it.
      if (list.length > 1) entries.push({ kind: 'label', id: `head-${provider}`, label: name, glyph: <BrandIcon id={provider} size="icon-sm" /> });
      for (const p of list) {
        const rest = [
          p.label !== name && list.length === 1 ? p.label : null,
          provider === 'dsh' ? null : detail(p),
          defaultHere === p.id ? 'Default here' : null,
          provider === 'antigravity' ? ANTIGRAVITY.copy.explain : null,
          provider === 'dsh' ? DSH_CLI.previewWarning : null,
        ].filter(Boolean).join(' · ');
        entries.push({
          kind: 'item', id: p.id, label: list.length === 1 ? name : p.label, glyph: <BrandIcon id={provider} size="icon-sm" />, checked: p.id === profileId,
          ...(provider === 'dsh' ? { tag: DSH_CLI.previewLabel } : {}),
          ...(blocked ? { disabled: true, tag: CLI_CHIP.chatViewOnlyTag, description: CLI_CHIP.chatViewOnly(name) } : { description: rest }),
          onSelect: () => choose(p),
        });
      }
    }
    // ticket 288: pin the chosen account as this project's default for new chats (never a pay-per-token one).
    if (projectId && current && !terminalStart) {
      entries.push({ kind: 'separator', id: 'default-sep' });
      const isDefault = defaultHere === current.id;
      entries.push(isMetered(current)
        ? { kind: 'item', id: 'project-default', label: CAPABILITY_COPY.projectDefault.meteredNo, disabled: true, onSelect: () => undefined }
        : { kind: 'item', id: 'project-default', label: isDefault ? CAPABILITY_COPY.projectDefault.isDefault(current.label) : CAPABILITY_COPY.projectDefault.make(current.label), description: CAPABILITY_COPY.projectDefault.hint, checked: isDefault,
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
  const title = `${cliName}${accountBit ? ` (${accountBit})` : ''}${agyNote}${metered ? ` (${ACCOUNTS.copy.meteredBadge.toLowerCase()})` : ''}${locked ? `. ${CLI_CHIP.fixed(cliName)} ${canSwitch ? CLI_CHIP.fixedMovable : CLI_CHIP.fixedNoAccounts}` : ''}`;
  return (
    <>
      <DropdownMenu label={CLI_CHIP.menuLabel} side="top" entries={entries}
        trigger={(p) => (
          <Button {...p} disabled={locked && !canSwitch} title={title}
            aria-label={`${CLI_CHIP.ariaPrefix}: ${label}`} variant="ghost" data-picker="profile" data-cli={cli} data-metered={metered || undefined} data-locked={locked || undefined}
            className={cn(chipFor('profile'), metered && 'text-warning-foreground [&_svg]:text-warning-foreground')}>
            {/* ticket 813: the account chip carries that account's company mark (ticket 793 kept a terminal glyph here, which hid the mark). A compact slab drops the name; a started chat keeps it. */}
            {current ? <BrandIcon id={cli} size="icon-sm" tone={metered ? 'mono' : 'auto'} className={cn(metered && 'text-warning-foreground')} /> : <UserRound />}
            {compact ? null : <ChipLabel>{label}</ChipLabel>}{locked && !canSwitch ? null : <ChevronDown />}
          </Button>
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
