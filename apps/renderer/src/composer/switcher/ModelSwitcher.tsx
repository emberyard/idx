import { ACCOUNTS, AGENT_CHOICE_LABEL, agentAccountName, AGENT_PRESENCE, SHORTCUTS, STRIP_SLOTS, CAPABILITY_COPY, CLI_CHIP, MODEL_MENU, MODEL_SWITCHER, MODELS, permissionModeInfo, type AgentChoice } from '#config';
import { formatShortcut, joinSentences, relativeAge } from '../../lib/format';
import { useUsedModelEntries } from '../../chat/usedModels';
import { CustomModelDialog, nextCustomList } from '../CustomModelDialog';
import { Check, ChevronDown, SlidersHorizontal, Star } from 'lucide-react';
import { type KeyboardEvent, type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { create } from 'zustand';
import type { ModelInfo, PermissionMode, Profile } from '../../host/rpc';
import { MeteredConfirm } from '../../accounts/parts';
import { useAccountMeta, whenText } from '../../accounts/meta';
import { useSwitchFlow } from '../../accounts/SwitchAccount';
import { accountTag } from '../../accounts/shortName';
import { useCliReadiness } from '../../home/cliReadinessStore';
import { cn } from '../../lib/cn';
import { errorMessage } from '../../lib/useAsync';
import { useActions, useClient, useIdx, useIdxStore } from '../../store/context';
import { useChatSessionId } from '../../store/chatScope';
import { agentOf, bypassConfirmed, resolveMode } from '../../store/modes';
import { chatCli, consentedIn, isAntigravityAgent, setProjectDefaultAccount } from '../../store/profiles';
import { usePrefs } from '../../theme/prefs';
import { BrandIcon } from '../../ui/BrandIcon';
import { ModelName } from '../../ui/ModelName';
import { useCmdHeld } from '../../shell/useCmdHeld';
import { Button, Chip, Dialog, IconButton, LimitMeter, limitDotTone, limitTextTone, Listbox, type ListboxOption, Loader, Popover as KitPopover, Row, SearchField, Segmented, Tooltip, toast } from '../../ui';
import { limitBar } from '@idx/protocol/limit-view';
import { BilledModelConfirm } from '../BilledModelConfirm';
import { confirmBilledModel, needsBilledConfirm } from '../billedModel';
import { chipModel, isAutoChoice, substitution, modelChipLabel, savedCustomModels, shortModelName, splitLatest, useChatModels, useModelsSeen } from '../models';
const EMPTY_MODELS: readonly ModelInfo[] = [];
import { tallyModelUse } from '../modelUse';
import { useChatOptionsState } from '../ChatOptionsPickers';
import { oneRowPerModel, autoResolvedValue, chipNameOf, compactRows, concreteModelLabel, limitShort, carryMode, effortShown, effortWord, favouriteRows, groupResults, isCurrentRow, menuFor, modelInfoOf, modesOf, moveHighlight, optionsFor, planSwitch, rowsOf, searchRows, sectionsOf, shortcutOf, tokensText, agentGroups, pickerProfiles, accountReaches, chatsForReach, suggestedLabel, type AgentGroup, type PickRow, type RowSection, type SwitchAccount, type SwitchPlan, type LimitState } from './switcherModel';
import { continueInAgent } from './carry';
import { accountKey, agentKey, applyScope, hasQuota, isLocalRow, LOCAL_KEY, onlyThese, parseTypedScope, passes, QUOTA_KEY, scopeWords, toggleKey, type ScopeState } from './pickerScope';
import { selectActiveSessionId } from '../../store/selectors';
import { latestUsage } from '../../chat/usage';
import { useLimitChip } from '../../usage/useLimitChip';

/*
 * ticket 1266: the one model picker. The status row shows ONE choice (agent mark, then model and effort); either half opens the tray
 * above the message box: agents and accounts with their limit state on the left, every model in the middle (search across all agents,
 * favourites, ⌘1–⌘9), the highlighted model's own options on the right. The tray sits in the composer's own column, above the box, so it
 * never covers what was typed or the last lines of the chat; the chat above simply makes room while it is open.
 */

const C = MODEL_SWITCHER.copy;

function AgentMark({ agent, mark }: { agent: AgentChoice; mark?: string | undefined }) {
  if (agent === 'acp') {
    const letters = mark && mark.length <= 3 ? mark : 'Aa';
    return <span aria-hidden data-agent-mark={letters} className="inline-flex size-4 shrink-0 items-center justify-center type-caption text-muted-foreground">{letters}</span>;
  }
  return <BrandIcon id={agent} size="icon" />;
}
/** ticket 1371: the id of the not-yet-created Ollama account the picker offers (never a real profile id). */
export const LOCAL_OFFER_ID = 'local-offer:ollama';
/** ticket 1371: the offer drawn as the account it will become (a Claude custom endpoint, Local, not metered). */
export const localOfferProfile = (baseUrl: string): Profile => ({
  id: LOCAL_OFFER_ID, label: ACCOUNTS.custom.localOffer.label, provider: 'claude', kind: 'claude-custom', env: {}, metered: false,
  config: { endpointMode: 'local', baseUrl },
} as Profile);

/** Ticket 1379: the hide/include key of an agent chip (an added ACP agent is keyed by its account). */
const agentKeyOf = (g: AgentGroup): string => (g.agent === 'acp' ? `acp:${g.accounts[0]?.id ?? ''}` : g.agent);
const layoutMargin = 8;

/** An agent with more rows than this opens its panel on its newest models. */
const COMPACT_MAX = 6;
/** Ticket 1370: Switch model (⌥P), shown in the chip's tooltip. */
const OPEN_KEYS = SHORTCUTS.find((x) => x.id === 'composer.model')?.keys[0] ?? 'alt+p';
type Start = 'search' | 'rail';
export const useSwitcher = create<{
  scope: string | null; start: Start; nonce: number;
  /** ticket 1340: the account the tray opens on, first and selected (Switch agent at a limit, when another account of the agent has room). */
  suggest: string | null;
  /** The open tray's row picker for ⌘1–⌘9 (the app's own ⌘1–⌘9 project switch yields while the tray is open). */
  slot: ((index: number) => void) | null;
  open(scope: string, start: Start, suggest?: string | null): void; close(): void; setSlot(fn: ((index: number) => void) | null): void;
}>((set) => ({
  scope: null, start: 'search', nonce: 0, slot: null, suggest: null,
  open: (scope, start, suggest = null) => set((s) => ({ scope, start, suggest, nonce: s.nonce + 1 })),
  close: () => set({ scope: null, slot: null, suggest: null }),
  setSlot: (slot) => set({ slot }),
}));
export const switcherScope = (sessionId: string | null, projectId: string | null): string => sessionId ?? `draft:${projectId ?? ''}`;
const trayId = (scope: string): string => `model-tray-${scope.replace(/[^\w-]/g, '_')}`;

/** The status-row choice, v5: ONE chip: the agent's real mark, the model's name (weight 500), the effort in quiet ink and a small chevron. It opens the panel. */
export function SwitchChip({ scope, anchorRef }: { scope: string; anchorRef?: RefObject<HTMLButtonElement | null> }) {
  const chatId = useChatSessionId();
  const session = useIdx((s) => (chatId ? s.sessions[chatId] : undefined));
  const profiles = useIdx((s) => s.profiles);
  const draftProfileId = useIdx((s) => s.draft.profileId);
  const { profile, cli } = chatCli(profiles, session, draftProfileId);
  const agy = isAntigravityAgent(profile);
  const cliName = agy ? AGENT_CHOICE_LABEL.antigravity : AGENT_CHOICE_LABEL[cli];
  // ticket 1340: an agent with several accounts names the account on the chip; Antigravity is its own agent, not Gemini. Ticket 1402: by its
  // short name ("Opus 5.5 · Dubmate", not "Opus 5.5 · Claude Dubmate" cut to "Claud…").
  const tag = accountTag(profile, profiles);
  const name = agentAccountName(cliName, tag ?? '', ' \u00b7 '); // a default account named like its agent is said once
  const current = useIdx((s) => chipModel(s, chatId));
  const { models, provider, custom, status } = useChatModels();
  const menu = useMemo(() => menuFor({ provider, agent: agy ? 'antigravity' : cli, cliName }, models, custom), [models, provider, custom, agy, cli, cliName]);
  // The chip names the model the chat runs: when the agent's default has no name yet it says the agent, never "Default model", a raw id or nothing.
  const answered = useIdx((st) => (chatId ? latestUsage(st.messages[chatId] ?? [])?.model ?? null : null));
  const usage = useIdx((st) => (chatId ? latestUsage(st.messages[chatId] ?? []) : null));
  const swapped = session?.kind === 'gemini' ? substitution(usage, models) : null;
  const label = chipNameOf({ current, menu, models, answered, agentName: cliName, ...(swapped ? { ran: swapped.ran } : {}) });
  // The chip names the effort only when one is set and this model lists it (the agent's default otherwise, never invented).
  const { cli: featureCli, model: info, options: chatOptions, loaded } = useChatOptionsState();
  const effort = effortShown(optionsFor(featureCli, info, loaded), chatOptions.effort);
  const open = useSwitcher((s) => s.scope === scope);
  const toggle = () => {
    const st = useSwitcher.getState();
    if (st.scope === scope) st.close();
    else st.open(scope, 'search');
  };
  const locked = chatId !== null;
  const agentTitle = joinSentences([name, locked ? CLI_CHIP.fixed(cliName) : null]);
  // ticket 98 / ticket 472 (kept from the old model menu): a new chat keeps only a model its agent offers, and a billed model that came
  // back from memory is not used silently; both fall back to Auto. Never for a started chat (its model is the chat's).
  const store = useIdxStore();
  const projectId = useIdx((s) => s.activeProjectId);
  useEffect(() => {
    if (locked || status !== 'ready' || models.length === 0 || isAutoChoice(current, menu)) return;
    // ticket 1371: judge only the list of THIS account: right after a pick moves the draft to another account (a just-added Ollama account),
    // the previous account's list is still in the store for a render and would drop the model just picked.
    const held = store.getState();
    if (held.modelsAccount !== (profile?.id ?? null) || (held.models ?? []).length === 0) return;
    if (!menu.rows.some((r) => r.value === current) || needsBilledConfirm(menu, current, projectId)) store.setState((s) => ({ draft: { ...s.draft, model: null } }));
  }, [locked, status, models, current, menu, store, projectId]);
  // The hover says the model, its effort and the agent's own words about it (quoted from its list, never ours).
  const row = menu.rows.find((r) => r.value === current);
  const said = isAutoChoice(current, menu) ? menu.auto.description : row?.description && !row.unsourced ? row.description.trim() : undefined;
  const shown = tag ? `${label} ${MODEL_SWITCHER.copy.chipAccount(tag)}` : label;
  const limit = useLimitChip(profile, answered ?? (typeof current === 'string' ? current : null));
  const modelTitle = joinSentences([`Model: ${shown}`, effort ? MODEL_MENU.copy.effort(effortWord(effort)) : null, agentTitle, limit?.hover ?? null, said]);
  // Ticket 1370: ⌥P (Switch model) opens the picker from anywhere in the chat window, not only from the message box (which handles it
  // itself first). Another text field keeps the key, so ⌥P still types there.
  const activeScope = useIdx((st) => switcherScope(selectActiveSessionId(st), st.activeProjectId));
  useEffect(() => {
    if (activeScope !== scope) return;
    const on = (e: globalThis.KeyboardEvent) => {
      if (e.defaultPrevented || !e.altKey || e.metaKey || e.ctrlKey || e.shiftKey || e.code !== 'KeyP') return;
      const t = e.target as HTMLElement | null;
      if (t && (t.closest('input, textarea, select, [contenteditable="true"]') !== null)) return;
      e.preventDefault();
      toggle();
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, [activeScope, scope]); // eslint-disable-line react-hooks/exhaustive-deps
  const tipWithKeys = `${modelTitle} (${formatShortcut(OPEN_KEYS)})`;
  return (
    <Tooltip label={tipWithKeys} className="min-w-0 shrink">
      <Button look="text" ref={anchorRef} variant="ghost" data-picker="model" data-cli={cli} data-locked={locked || undefined} aria-label={`Model: ${shown}`} {...(modelTitle !== `Model: ${shown}` ? { 'aria-description': modelTitle } : {})}
        aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? trayId(scope) : undefined}
        onClick={toggle} size="sm" className="min-w-0 max-w-96 shrink gap-2 border-0 text-muted-foreground shadow-none">
        <AgentMark agent={cli} mark={profile?.config?.acpMark} />
        {/* ticket 1370: a long name reads short (the part after its org path), cut in the middle with its tag kept; the hover has the whole name. */}
        <span data-picker-label className="flex min-w-14 max-w-40 shrink font-medium text-foreground"><ModelName text={shortModelName(label)} className="min-w-0" /></span>
        {/* ticket 1402: the model gives way last; the account's short name keeps up to 10rem before it is cut (the hover has both whole). */}
        {tag ? <span data-picker-account className="min-w-10 max-w-40 shrink-[3] truncate whitespace-nowrap text-muted-foreground">{MODEL_SWITCHER.copy.chipAccount(tag)}</span> : null}
        {effort ? <span data-picker-effort className="shrink-0 truncate">{effortWord(effort)}</span> : null}
        {/* ticket 1562: what is left on this chat's account and the time to its reset; left out when the account reports nothing. */}
        {limit ? <span data-picker-limit data-low={limit.low || undefined} data-reached={limit.reached || undefined} className={cn('shrink-0 whitespace-nowrap tabular-nums', limit.reached ? limitTextTone('reached') : limit.low ? limitTextTone('near') : 'text-muted-foreground')}>{limit.text}</span> : null}
        <ChevronDown className="shrink-0" />
      </Button>
    </Tooltip>
  );
}


/** A mark only for a state that matters: near or at the limit (amber, "waits on you"; ticket 1340). Normal, pay-per-use and unknown have none. */
/** Ticket 1388: "OpenCode/Beam Free" under the OpenCode heading is "Beam Free" (only when something is left). */
export function dropAgentPrefix(name: string, agent: string): string {
  const m = /^([^/]{1,40}?)\s*\/\s*(.+)$/.exec(name);
  return m && m[1]!.toLowerCase() === agent.toLowerCase() ? m[2]! : name;
}

/** A picker limit mark in the one limit colour: amber when low, red when reached (`limitDotTone`). */
const toneClass: Partial<Record<string, string>> = { near: limitDotTone('near'), limited: limitDotTone('reached') };
/** The one bar of a picker account (fill = what is left), from its limit state. */
const pickerBar = (l: LimitState) => limitBar({ percent: l.percentUsed, reached: l.tone === 'limited' });
const LimitMark = ({ tone }: { tone: string }) => (toneClass[tone] ? <span aria-hidden data-limit-mark={tone} className={cn('inline-block size-2 shrink-0 rounded-full', toneClass[tone])} /> : null);

interface ListState { models: ModelInfo[]; loaded: boolean; at?: number | undefined; stale?: boolean; refreshing?: boolean; detail?: string | undefined; failed?: boolean }

/**
 * The tray. `typed` is what the box holds now (it moves with a carried chat); `takeText` empties this box once it has moved;
 * `focusComposer` gives the keyboard back to the box (Esc, or after a pick).
 */
export function SwitchTray({ scope, anchorRef, typed, takeText, focusComposer }: { scope: string; anchorRef: RefObject<HTMLElement | null>; typed: string; takeText: () => void; focusComposer: () => void }) {
  const open = useSwitcher((s) => s.scope === scope);
  // A composer that goes away (another chat in front, a closed column) takes its open tray with it.
  useEffect(() => () => { if (useSwitcher.getState().scope === scope) useSwitcher.getState().close(); }, [scope]);
  // The account move's warning outlives the tray (the tray closes as the move is asked).
  const flow = useSwitchFlow(useChatSessionId());
  return <>{open ? <TrayBody scope={scope} anchorRef={anchorRef} typed={typed} takeText={takeText} focusComposer={focusComposer} askAccount={flow.ask} /> : null}{flow.dialogs}</>;
}

function TrayBody({ scope, anchorRef, typed, takeText, focusComposer, askAccount }: { scope: string; anchorRef: RefObject<HTMLElement | null>; typed: string; takeText: () => void; focusComposer: () => void; askAccount: (p: Profile) => void }) {
  const client = useClient();
  const actions = useActions();
  const store = useIdxStore();
  const chatId = useChatSessionId();
  const session = useIdx((s) => (chatId ? s.sessions[chatId] : undefined));
  const hasMessages = useIdx((s) => (chatId ? (s.messages[chatId] ?? []).some((m) => m.role === 'user') : false));
  const profiles = useIdx((s) => s.profiles);
  const draftProfileId = useIdx((s) => s.draft.profileId);
  const projectId = useIdx((s) => s.activeProjectId);
  const { profile: currentProfile, cli: currentAgent } = chatCli(profiles, session, draftProfileId);
  const currentId = currentProfile?.id ?? null;
  const current = useIdx((s) => chipModel(s, chatId));
  // The chat's own list is the one the composer keeps (and refreshes); read, never loaded twice.
  const seen = useModelsSeen((s) => (currentId ? s[currentId] : undefined));
  const storeModels = useIdx((s) => (s.modelsAccount === currentId ? s.models : EMPTY_MODELS));
  const live = { models: storeModels, status: seen?.status ?? 'loading', freshness: seen?.freshness ?? { stale: false, refreshing: false }, custom: savedCustomModels(currentProfile) };
  const usage = useAccountMeta((s) => s.usage);
  const notReady = useCliReadiness((r) => r.notSetUp);
  const nonce = useSwitcher((s) => s.nonce);
  const close = useSwitcher((s) => s.close);
  const [now] = useState(() => Date.now());
  // ticket 1340: every row reads the same limit the limit bar reads (usage plus the chats' own limit notices), never room the bar denies.
  const sessionsAll = useIdx((s) => s.sessions);
  const messagesAll = useIdx((s) => s.messages);
  const reaches = useMemo(() => accountReaches(profiles, usage, chatsForReach(sessionsAll, messagesAll), now, chatId), [profiles, usage, sessionsAll, messagesAll, now, chatId]);
  // ticket 1371 zero setup: Ollama running on this Mac with no account for it yet shows as one more account ("Ollama (local)") with its live
  // models. Nothing is created until a model is picked; nothing shows when no server answers or the setting is off (the host decides).
  const [offer, setOffer] = useState<{ models: ModelInfo[]; baseUrl: string } | null>(null);
  useEffect(() => {
    let alive = true;
    client.call('account.localOffer', {}).then((r) => { if (alive && r && Array.isArray(r.models) && r.models.length > 0 && r.baseUrl) setOffer({ models: r.models, baseUrl: r.baseUrl }); }, () => undefined);
    return () => { alive = false; };
  }, [client]);
  const offerProfile = useMemo(() => (offer && !profiles.some((p) => p.id === LOCAL_OFFER_ID) ? localOfferProfile(offer.baseUrl) : null), [offer, profiles]);
  // Ticket 1384: agents not installed (or not working) on this Mac are not offered; one quiet "Add an agent" below says where to set one up.
  const offered = useMemo(() => pickerProfiles(profiles, currentId), [profiles, currentId]);
  const railProfiles = useMemo(() => (offerProfile ? [...offered.shown, offerProfile] : offered.shown), [offered, offerProfile]);
  const groups = useMemo(() => agentGroups(railProfiles, usage, notReady, now, (at) => whenText(at, now), reaches, profiles), [railProfiles, usage, notReady, now, reaches, profiles]);
  const accounts = useMemo(() => groups.flatMap((g) => g.accounts), [groups]);
  const multi = (agent: string) => (groups.find((g) => g.agent === agent)?.accounts.length ?? 0) > 1;

  // Every account's list, asked once when the tray opens (the host answers from its cache and refreshes in the background).
  const [lists, setLists] = useState<Record<string, ListState>>({});
  const asked = useRef(new Set<string>());
  // Each list is asked once; its answer is always kept (ticket 1402: a cancelled effect run, as React's development double run does, used to drop
  // every answer while `asked` still said "asked", so the other accounts showed only their Default row). setState after close is a no-op.
  useEffect(() => {
    for (const a of accounts) {
      if (a.id === currentId || a.id === LOCAL_OFFER_ID || asked.current.has(a.id)) continue;
      asked.current.add(a.id);
      client.call('account.models', { id: a.id }).then(
        (r) => { setLists((l) => ({ ...l, [a.id]: { models: r.models, loaded: true, at: r.at, stale: r.stale === true, refreshing: r.refreshing === true, detail: r.detail } })); },
        () => { setLists((l) => ({ ...l, [a.id]: { models: [], loaded: true, failed: true } })); },
      );
    }
  }, [client, accounts.map((a) => a.id).join('|'), currentId]); // eslint-disable-line react-hooks/exhaustive-deps
  // The chat's own account reads the composer's list (it refreshes itself); the others read what the tray asked for.
  const modelsOf = (id: string): readonly ModelInfo[] => (id === LOCAL_OFFER_ID ? offer?.models ?? [] : id === currentId && (live.models.length > 0 || live.status !== 'loading') ? live.models : lists[id]?.models ?? []);
  const loadedOf = (id: string): boolean => (id === LOCAL_OFFER_ID ? true : id === currentId ? live.status !== 'loading' : lists[id]?.loaded === true);
  /** The one quiet line under a list: loading, refreshing, an old list with its age, or why there is none (never a guess). */
  const statusLine = (id: string): { text: string; busy: boolean } | null => {
    const own = id === currentId;
    const f = own ? live.freshness : lists[id];
    const n = modelsOf(id).length;
    if (n === 0) {
      if (own ? live.status === 'loading' : !lists[id]?.loaded) return { text: MODELS.loadingLabel, busy: true };
      if (own ? live.status === 'error' : lists[id]?.failed) return { text: MODELS.errorLabel, busy: false };
      return { text: f?.detail ?? MODELS.emptyLabel, busy: false };
    }
    if (f?.refreshing) return { text: MODELS.refreshingLabel, busy: true };
    if (f?.stale && f.at !== undefined) return { text: MODELS.staleLabel(relativeAge(Math.max(0, Date.now() - f.at))), busy: false };
    return null;
  };
  const menus = useMemo(() => new Map(accounts.map((a) => [a.id, menuFor(a, modelsOf(a.id), savedCustomModels(a.profile))] as const)),
    [accounts, lists, storeModels, seen, currentId, offer]); // eslint-disable-line react-hooks/exhaustive-deps
  const answeredModel = useIdx((st) => (chatId ? latestUsage(st.messages[chatId] ?? [])?.model ?? null : null));
  const currentMenu = currentId ? menus.get(currentId) : undefined;
  const resolved = useMemo(() => (currentMenu && isAutoChoice(current, currentMenu) ? autoResolvedValue(currentMenu, modelsOf(currentId ?? ''), answeredModel) : null),
    [currentMenu, current, answeredModel, lists, storeModels, seen, currentId]); // eslint-disable-line react-hooks/exhaustive-deps
  const isCur = (r: PickRow): boolean => isCurrentRow(r, currentId, current, menus.get(r.accountId), resolved);
  // Ticket 1370: Settings › "Only these models" trims a big catalogue (Auto and the model in use always stay).
  const onlyModels = usePrefs((p) => p.pickerOnlyModels);
  const rowsBy = useMemo(() => new Map(accounts.map((a) => [a.id, onlyThese(rowsOf(a, menus.get(a.id)!), onlyModels[a.id], (r) => r.accountId === currentId && r.value === current)] as const)), [accounts, menus, onlyModels, currentId, current]);
  const allRows = useMemo(() => accounts.flatMap((a) => rowsBy.get(a.id) ?? []), [accounts, rowsBy]);

  const latestFirst = usePrefs((p) => p.latestModelsFirst);
  const sort = usePrefs((p) => p.modelListSort);
  const pinned = usePrefs((p) => p.pinnedModels);
  const recent = usePrefs((p) => p.recentModelIds);
  const sessions = useIdx((s) => s.sessions);
  const messages = useIdx((s) => s.messages);
  const stats = useMemo(() => tallyModelUse(sessions, messages, projectId), [sessions, messages, projectId]);

  // ticket 1340: Switch agent at a limit opens on the suggested account (another account of this agent with room), first and selected.
  const suggestId = useSwitcher((s) => s.suggest);
  const suggested = suggestId ? accounts.find((a) => a.id === suggestId && a.id !== currentId) ?? null : null;
  const defaultHere = usePrefs((p) => (projectId ? p.defaultAccountByProject[projectId] : undefined));
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState(false);
  const searching = query.trim() !== '';
  // Ticket 1379: one column. An agent chip ('all' or the agent's key) narrows the list to that agent; its accounts are group headings.
  const groupKey = (g: AgentGroup): string => g.acpId ?? g.agent;
  const [chip, setChip] = useState<string>('all');
  const chipGroup = chip === 'all' ? null : groups.find((g) => groupKey(g) === chip) ?? null;
  // Ticket 1370 (owner): include / exclude providers to cut noise. Chips and Hide are remembered (prefs); typed -x / @x / x: last this search.
  const include = usePrefs((p) => p.pickerInclude);
  const hiddenPref = usePrefs((p) => p.pickerHidden);
  const [reveal, setReveal] = useState(false);
  const accountOf = (id: string): SwitchAccount | undefined => accounts.find((a) => a.id === id);
  const shownAccounts = (g: AgentGroup): SwitchAccount[] => g.accounts.filter((a) => a.id === currentId || (!hiddenPref.includes(agentKey({ agent: a.agent, accountId: a.id })) && !hiddenPref.includes(accountKey(a.id))));
  // Ticket 1402: an agent with several accounts shows ONE model list, of the account in view; the account row above it says which and switches.
  // In view: the one the person chose in this menu, else the chat's own, else the suggested one, else the agent's first.
  const [acctView, setAcctView] = useState<Record<string, string>>({});
  const viewAccount = (g: AgentGroup): SwitchAccount | undefined => {
    const list = shownAccounts(g);
    return list.find((a) => a.id === acctView[groupKey(g)]) ?? list.find((a) => a.id === suggested?.id) ?? list.find((a) => a.id === currentId) ?? list[0];
  };
  const groupOfAccount = (id: string | undefined): AgentGroup | undefined => groups.find((g) => g.accounts.some((a) => a.id === id));
  // The account whose models open the list: the suggested one (Switch agent at a limit), else the chat's own; under a chip, that agent's account in view.
  const homeGroup = groupOfAccount(suggested?.id ?? currentId ?? accounts[0]?.id);
  const railAccount: SwitchAccount | undefined = chipGroup
    ? viewAccount(chipGroup)
    : (homeGroup && shownAccounts(homeGroup).length > 1 ? viewAccount(homeGroup) : undefined) ?? suggested ?? accounts.find((a) => a.id === currentId) ?? accounts[0];
  const rail = railAccount?.id ?? 'fav';
  /** "Claude · Work · 14% left": an account as a quiet heading inside the list (only when its agent has several). */
  const accountHeading = (a: SwitchAccount): string => [agentAccountName(a.cliName, a.short ?? a.label, ' \u00b7 '), limitShort(a.limit).text].filter(Boolean).join(' \u00b7 ');
  const words = useMemo(() => scopeWords(accounts), [accounts]);
  const scopeQ = useMemo(() => parseTypedScope(query, words), [query, words]);
  // Ticket 1379: an agent is narrowed by its chip now; of the saved includes only the quick filters (Local only, Has quota left) still apply.
  const quick = include.filter((k) => k === LOCAL_KEY || k === QUOTA_KEY);
  const scopeState: ScopeState = reveal ? { include: scopeQ.include, hidden: scopeQ.exclude } : { include: [...quick, ...scopeQ.include], hidden: [...hiddenPref, ...scopeQ.exclude] };
  const searchResult = useMemo(() => {
    if (!searching) return { shown: [], left: 0 };
    const scoped = applyScope(searchRows(allRows, scopeQ.text, (x) => (pinned.includes(x.value) ? 2 : recent.includes(x.value) ? 1 : 0)), scopeState, accountOf);
    const shown = oneRowPerModel(scoped.shown, (x) => {
      const g = groupOfAccount(x.accountId);
      return g && g.accounts.length > 1 ? { group: groupKey(g), view: viewAccount(g)?.id ?? null } : null;
    });
    const r = { shown, left: scoped.left };
    if (!chipGroup || reveal) return r;
    const inChip = r.shown.filter((x) => chipGroup.accounts.some((a) => a.id === x.accountId));
    return { shown: inChip, left: r.left + r.shown.length - inChip.length };
  }, [searching, allRows, scopeQ, pinned, recent, include, hiddenPref, reveal, chipGroup, acctView, currentId, suggested]); // eslint-disable-line react-hooks/exhaustive-deps
  // Ticket 1370: with an empty search the opening view starts with Starred and Recent from every agent (hidden providers left out).
  const topAcross: RowSection[] = useMemo(() => {
    if (searching || chip !== 'all' || expanded) return [];
    const keep = (r: PickRow) => passes(r, { include: [], hidden: hiddenPref }, accountOf);
    const seenKeys = new Set<string>();
    const starred = favouriteRows(rowsBy, groups, pinned, currentId).filter((r) => keep(r) && !seenKeys.has(r.key) && (seenKeys.add(r.key), true)).slice(0, MODEL_SWITCHER.starredAcross);
    const recentRows: PickRow[] = [];
    for (const id of recent) {
      if (recentRows.length >= MODEL_SWITCHER.recentAcross) break;
      if (pinned.includes(id)) continue;
      const r = (rowsBy.get(currentId ?? '') ?? []).find((x) => !x.auto && x.value === id) ?? allRows.find((x) => !x.auto && x.value === id);
      if (r && keep(r) && !seenKeys.has(r.key)) { seenKeys.add(r.key); recentRows.push(r); }
    }
    return [...(starred.length > 0 ? [{ id: 'starred', label: C.starredHeading, rows: starred }] : []), ...(recentRows.length > 0 ? [{ id: 'recent-across', label: C.recentHeading, rows: recentRows }] : [])];
  }, [searching, chip, expanded, hiddenPref, rowsBy, groups, pinned, currentId, recent, allRows]); // eslint-disable-line react-hooks/exhaustive-deps
  /** v5: the agent's panel opens on its few newest models; "All <agent> models" opens the whole list in place (Recent, Most used, A–Z, Favourites). */
  const sections: RowSection[] = useMemo(() => {
    // ticket 1370: starred models first, then recent ones, inside each match tier.
    if (searching) return groupResults(searchResult.shown, multi);
    // An agent's mark with every account of it hidden: nothing to list (never another agent's starred models under its mark).
    if (chipGroup && !railAccount) return [];
    if (!railAccount) return groupResults(favouriteRows(rowsBy, groups, pinned, currentId), multi);
    const menu = menus.get(railAccount.id)!;
    // A short list (up to COMPACT_MAX rows) is drawn whole, in its sections: there is nothing more behind "All <agent> models".
    const base = !expanded && (rowsBy.get(railAccount.id)?.length ?? 0) > COMPACT_MAX
      ? [{ id: 'compact', label: '', rows: compactRows(rowsBy.get(railAccount.id) ?? [], menu, isCur, COMPACT_MAX) }]
      : sectionsOf(railAccount, menu, { latestFirst, stats, sort, pinned, recent });
    const own = suggested && railAccount.id === suggested.id ? suggestedLabel(suggested) : multi(railAccount.agent) ? accountHeading(railAccount) : railAccount.profile.config?.endpointMode === 'local' ? MODELS.installedHeading : railAccount.cliName;
    // Ticket 1402: the account row above names the account in view, so its list needs no heading of its own (unless Starred / Recent sit above it).
    if (topAcross.length === 0) return suggested && railAccount.id === suggested.id ? base.map((x) => ({ ...x, label: x.label === '' ? own : x.label })) : base;
    // Under Starred and Recent the agent's own rows get a heading, without the rows already shown above.
    const above = new Set(topAcross.flatMap((x) => x.rows.map((r) => r.key)));
    const rest = base.map((x) => ({ ...x, label: x.label === '' ? own : x.label, rows: x.rows.filter((r) => !above.has(r.key)) })).filter((x) => x.rows.length > 0);
    return [...topAcross, ...rest];
  }, [searching, searchResult, topAcross, query, allRows, chipGroup, rail, railAccount, rowsBy, groups, pinned, currentId, menus, latestFirst, stats, sort, recent, expanded, current, resolved, acctView]); // eslint-disable-line react-hooks/exhaustive-deps
  const total = rowsBy.get(railAccount?.id ?? '')?.length ?? 0;
  const shownSections = sections;
  const visible = useMemo(() => shownSections.flatMap((s) => s.rows), [shownSections]);
  const currentKey = visible.find((r) => isCur(r))?.key ?? null;
  const [active, setActive] = useState<string | null>(null);
  // ticket 1370: the app tooltip follows the keyboard (rows never take focus); the pointer shows it on hover itself.
  const [keyNav, setKeyNav] = useState(false);
  // The highlight starts on the model in use (or the first row) and follows every new list.
  useEffect(() => { setActive((a) => (a && visible.some((r) => r.key === a) ? a : currentKey ?? visible[0]?.key ?? null)); }, [visible, currentKey]);
  const activeRow = visible.find((r) => r.key === active);
  const activeAccount = accounts.find((a) => a.id === activeRow?.accountId) ?? railAccount ?? accounts.find((a) => a.id === currentId);

  const search = useRef<HTMLInputElement>(null);
  // Focus lands in the search field when the panel opens (and again when it is asked to open while open).
  useEffect(() => { search.current?.focus(); }, [nonce]);

  // ---------- picking ----------
  const [askBilled, setAskBilled] = useState<{ row: PickRow; effort: string | null } | null>(null);
  const [askMetered, setAskMetered] = useState<{ profile: Profile; row: PickRow | null; effort: string | null } | null>(null);
  const [carry, setCarry] = useState<{ row: PickRow; account: SwitchAccount; effort: string | null } | null>(null);
  const plan = (a: SwitchAccount): SwitchPlan => planSwitch({ hasChat: chatId !== null, currentAccountId: currentId, currentAgent, ...(currentAgent === 'acp' ? { currentAcpId: currentProfile?.config?.acpAgentId ?? null } : {}), target: a, ready: !notReady.includes(a.agent as never), hasMessages });
  const done = () => { close(); focusComposer(); };
  const remember = (id: string) => {
    const cur = usePrefs.getState().recentModelIds.filter((x) => x !== id);
    usePrefs.getState().update({ recentModelIds: [id, ...cur].slice(0, MODEL_MENU.copy.recentMax) });
  };
  // Ticket 1388: a pick updates the tick and the Effort row and the menu stays open (effort is next); only a click or Enter on the model already in use,
  // a double click, Esc or a click outside closes it. `shut` closes at once (the ⌘ number keys).
  const applyHere = (row: PickRow, effort: string | null, shut = false) => {
    const menu = menus.get(row.accountId)!;
    const value = row.auto ? menu.auto.value : row.value;
    if (needsBilledConfirm(menu, value, projectId)) { setAskBilled({ row, effort }); return; }
    remember(value);
    void actions.setModel(value).then(() => { if (effort !== null) void actions.setChatOptions({ effort: effort === 'default' ? null : effort as never }); });
    if (shut) done();
  };
  // ticket 1371: a model of the local offer creates the Ollama account (the preset, Local, nothing downloaded), then the pick finishes the usual
  // way once that account is in the list (a new chat uses it; a started chat moves or continues there after the usual question).
  const [pending, setPending] = useState<{ accountId: string; value: string | null; effort: string | null } | null>(null);
  const adoptOffer = async (row: PickRow, effort: string | null) => {
    if (!offer) return;
    const O = ACCOUNTS.custom.localOffer;
    const first = row.auto ? offer.models[0]?.value : row.value;
    try {
      const created = await client.call('account.create', { kind: 'claude-custom', label: O.label, config: { baseUrl: offer.baseUrl, authToken: O.authToken, endpointMode: 'local', authHeader: 'bearer', models: first ?? '' } });
      setPending({ accountId: created.id, value: row.auto ? null : row.value, effort });
      await actions.refreshProfiles();
    } catch (e) {
      toast({ title: C.localAddFailed, description: errorMessage(e), tone: 'error' });
    }
  };
  useEffect(() => {
    if (!pending) return;
    const rows = rowsBy.get(pending.accountId);
    if (!rows || !loadedOf(pending.accountId)) return;
    const row = (pending.value !== null ? rows.find((r) => !r.auto && r.value === pending.value) : undefined) ?? rows.find((r) => r.auto);
    if (!row) return;
    setPending(null);
    choose(row, pending.effort);
  }); // eslint-disable-line react-hooks/exhaustive-deps
  const choose = (row: PickRow, effort: string | null = null, shut = false) => {
    if (row.accountId === LOCAL_OFFER_ID) { void adoptOffer(row, effort); return; }
    if (effort === null && !shut && isCur(row) && (row.auto || row.value === current)) { done(); return; }
    const a = accounts.find((x) => x.id === row.accountId);
    if (!a) return;
    const p = plan(a);
    if (p.kind === 'blocked') { toast({ title: p.reason }); return; }
    if (p.kind === 'same') { applyHere(row, effort, shut); return; }
    if (p.kind === 'draft') {
      if (a.id !== currentId) {
        if (a.metered && !consentedIn(a.profile, projectId) && store.getState().draft.consentFor !== a.id) { setAskMetered({ profile: a.profile, row, effort }); return; }
        actions.setDraftProfile(a.id);
      }
      applyHere(row, effort, shut);
      return;
    }
    if (p.kind === 'account') { close(); askAccount(a.profile); return; }
    setCarry({ row, account: a, effort });
  };
  const toggleStar = (row: PickRow) => {
    const cur = usePrefs.getState().pinnedModels;
    const next = cur.includes(row.value) ? cur.filter((x) => x !== row.value) : [row.value, ...cur].slice(0, MODEL_MENU.copy.pinnedMax);
    usePrefs.getState().update({ pinnedModels: next });
  };
  // ⌘1–⌘9 pick the first nine rows as drawn; the app's project switch yields while the tray is open.
  const setSlot = useSwitcher((s) => s.setSlot);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  useEffect(() => {
    setSlot((i) => { const r = visibleRef.current[i]; if (r) choose(r, null, true); });
    return () => setSlot(null);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  const chipGroups = groups.filter((g) => shownAccounts(g).length > 0);
  const chipIds = ['all', ...chipGroups.map(groupKey)];
  const pickChip = (key: string) => {
    setChip(key); setExpanded(false); setMenu(null); search.current?.focus();
    // As the agent rail did: in a new chat, an agent with one account is picked at once (its own default model); a started chat only looks.
    const g = groups.find((x) => groupKey(x) === key);
    const only = g ? shownAccounts(g) : [];
    const a = only.length === 1 ? only[0]! : null;
    if (!a || chatId !== null || a.id === currentId || a.id === LOCAL_OFFER_ID) return;
    const p = plan(a);
    if (p.kind === 'blocked') { toast({ title: p.reason }); return; }
    if (a.metered && !consentedIn(a.profile, projectId) && store.getState().draft.consentFor !== a.id) { setAskMetered({ profile: a.profile, row: null, effort: null }); return; }
    actions.setDraftProfile(a.id);
  };
  // Ticket 1402: the account row. Shown when the agent in view has several accounts (its chip, or the chat's own agent). One click: a new chat
  // takes that account at once; a started chat asks first (the account move warns, Stay / Continue); another agent's account only shows its
  // models (picking one then continues the chat there, as before).
  const stripGroup = searching ? undefined : chipGroup ?? groupOfAccount(railAccount?.id);
  const stripAccounts = stripGroup ? shownAccounts(stripGroup) : [];
  const stripView = stripGroup ? viewAccount(stripGroup) : undefined;
  const pickAccount = (a: SwitchAccount, g: AgentGroup) => {
    setAcctView((v) => ({ ...v, [groupKey(g)]: a.id })); setExpanded(false);
    search.current?.focus();
    if (!g.accounts.some((x) => x.id === currentId) || a.id === currentId || a.id === LOCAL_OFFER_ID) return;
    const p = plan(a);
    if (p.kind === 'blocked') { toast({ title: p.reason }); return; }
    if (chatId === null) {
      if (a.metered && !consentedIn(a.profile, projectId) && store.getState().draft.consentFor !== a.id) { setAskMetered({ profile: a.profile, row: null, effort: null }); return; }
      actions.setDraftProfile(a.id);
      return;
    }
    close(); askAccount(a.profile);
  };
  const [menu, setMenu] = useState<null | { kind: 'filter' } | { kind: 'chip'; key: string }>(null);
  const cmdHeld = useCmdHeld(STRIP_SLOTS.holdMs);
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setKeyNav(true); setActive(moveHighlight(visible, active, e.key === 'ArrowDown' ? 1 : -1)); return; }
    if (e.key === 'Enter') { e.preventDefault(); if (activeRow) choose(activeRow); return; }
    if ((e.metaKey || e.ctrlKey) && /^[1-9]$/.test(e.key)) { e.preventDefault(); e.stopPropagation(); const r = visible[Number(e.key) - 1]; if (r) choose(r, null, true); return; }
    // Ticket 1402: ⌥← / ⌥→ step through the account row (only the view: Enter on a model then uses that account, a started chat after the
    // usual warning). Never a question per key press.
    if (e.altKey && !e.metaKey && !e.ctrlKey && stripGroup && stripAccounts.length > 1 && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault();
      const at = Math.max(0, stripAccounts.findIndex((a) => a.id === stripView?.id));
      const next = stripAccounts[Math.min(stripAccounts.length - 1, Math.max(0, at + (e.key === 'ArrowRight' ? 1 : -1)))]!;
      setAcctView((v) => ({ ...v, [groupKey(stripGroup)]: next.id })); setExpanded(false);
      return;
    }
    if (query === '' && !e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault();
      const at = chipIds.indexOf(chip);
      pickChip(chipIds[Math.min(chipIds.length - 1, Math.max(0, at + (e.key === 'ArrowRight' ? 1 : -1)))]!);
    }
  };
  const onRootKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape' && menu) { e.preventDefault(); e.stopPropagation(); setMenu(null); return; }
    if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); done(); }
  };

  const railStatus = railAccount && query === '' ? statusLine(railAccount.id) : null;
  const railPlan = railAccount ? plan(railAccount) : null;
  // A Gemini account can take a model id it does not list (checked by the agent, saved on the account); added and removed here.
  const customAccount = railAccount && railAccount.agent === 'gemini' ? railAccount.profile : undefined;
  const [customOpen, setCustomOpen] = useState(false);
  const usedLines = useUsedModelEntries(chatId).flatMap((e) => (e.kind === 'label' ? [e.label] : []));

  // ---------- options of the model IN USE (ticket 1388: never the hovered or highlighted row; hover only highlights) ----------
  const selectedRow = useMemo(() => allRows.find((r) => isCur(r)), [allRows, currentId, current, resolved, menus]); // eslint-disable-line react-hooks/exhaustive-deps
  const selectedAccount = accounts.find((x) => x.id === selectedRow?.accountId);
  const selectedInfo = selectedRow ? modelInfoOf(selectedRow, modelsOf(selectedRow.accountId)) : undefined;
  const selectedOptions = selectedRow && selectedAccount ? optionsFor(selectedAccount.cli, selectedInfo, loadedOf(selectedRow.accountId)) : { kind: 'none' as const };
  const savedEffort = useIdx((s) => (chatId ? s.sessions[chatId]?.chatOptions?.effort : s.draft.chatOptions?.effort));
  const shownEffort = selectedRow ? effortShown(selectedOptions, savedEffort) : undefined;
  const activePlan = activeAccount ? plan(activeAccount) : null;
  const mode = useIdx((s) => (chatId ? s.sessions[chatId]?.permissionMode : null) ?? s.draft.mode);

  // The chat's model when it is an older one of its family is tagged Older (it stays ticked, never hidden).
  const olderValues = useMemo(() => new Set(latestFirst && currentId && menus.get(currentId) ? splitLatest(menus.get(currentId)!).more.map((r) => r.value) : []), [latestFirst, currentId, menus]);
  const tagsOf = (r: PickRow): string[] => [...r.tags, ...(r.accountId === currentId && r.value === current && olderValues.has(r.value) ? [MODEL_MENU.copy.olderTag] : [])];
  const across = searching || !railAccount;
  const listId = `${trayId(scope)}-list`;
  // The few models of the opening view are plain names (the chip names the one in use); the full list marks the one the agent's default runs.
  const rowLabel = (r: PickRow, plain: boolean): string => (!plain && r.accountId === currentId && !r.auto && resolved !== null && r.value === resolved ? `${r.label} ${C.defaultSuffix}` : r.label);
  // Ticket 1379: ONE line per model (32 px): the agent mark, the name (cut in the middle, its tag kept) and, right-aligned, only the facts that
  // tell local models apart. The full name and what is said about it are the tooltip; a long row the keyboard is on opens to two lines.
  const factsOf = (r: PickRow): string | undefined => {
    if (!r.facts) return undefined;
    const parts = r.facts.split(MODELS.facts.separator).filter((x) => x !== MODELS.facts.local && !x.endsWith(' context'));
    return parts.length > 0 ? parts.join(MODELS.facts.separator) : undefined;
  };
  const options: ListboxOption[] = visible.map((r, i) => {
    const section = shownSections.find((sec) => sec.rows.includes(r));
    const keys = cmdHeld ? shortcutOf(i) : undefined;
    // Ticket 1370: across agents, a signed-out or full account still shows its models, marked (never hidden).
    const acct = accountOf(r.accountId);
    const flag = !across || !acct ? '' : plan(acct).kind === 'blocked' ? C.notReady : acct.limit.tone === 'limited' ? limitShort(acct.limit).text : '';
    const tags = [...tagsOf(r), ...(flag ? [flag] : [])];
    const starred = !r.auto && pinned.includes(r.value);
    // Ticket 1388: inside an agent's own section the agent's name is the heading, so "OpenCode/Beam Free" reads "Beam Free"; the mixed top sections and search keep it.
    const ownSection = !searching && (railAccount !== undefined || chipGroup !== null) && section !== undefined && section.id !== 'starred' && section.id !== 'recent-across';
    const shortName = (name: string): string => (ownSection ? dropAgentPrefix(name, r.cliName) : name);
    const label = shortName(rowLabel(r, section?.id === 'compact'));
    const meta = factsOf(r);
    const tip = [label, !r.auto && r.value !== label ? r.value : null, r.description, r.facts, multi(r.agent) ? agentAccountName(r.cliName, r.accountLabel, ' \u00b7 ') : r.cliName].filter(Boolean).join('\n');
    const open = keyNav && active === r.key && (r.value.length > label.length || label.length > MODEL_SWITCHER.openRowChars);
    return {
      id: r.key,
      label, fit: 'model' as const,
      // The keyboard on a long row: the whole name on a wrapped second line, so it can be read without a pointer (and no tooltip over the rows above).
      ...(open ? { second: { text: r.auto ? (r.description ?? '') : r.value, wrap: true } } : { tip }),
      ...(section?.label ? { group: section.label } : {}),
      icon: <AgentMark agent={r.agent} mark={r.mark} />,
      ...(tags.length > 0 ? { tag: tags.join(' \u00b7 ') } : {}),
      ...(meta ? { meta } : {}),
      trail: (
        <span className="flex shrink-0 items-center gap-1">
          {isCur(r) ? <Check aria-label={C.current} className="size-icon-sm text-foreground" /> : null}
          {!r.auto && (starred || active === r.key) ? (
            <IconButton size="xs" variant="quiet" label={starred ? C.unstar : C.star} aria-pressed={starred} data-star tabIndex={-1} onClick={(e) => { e.stopPropagation(); toggleStar(r); }}>
              <Star className={starred ? 'fill-current' : undefined} />
            </IconButton>
          ) : null}
        </span>
      ),
      ...(acct && plan(acct).kind === 'blocked' ? { disabled: true } : {}),
      ...(keys ? { keys } : {}),
    };
  });
  const dialogOpen = askBilled !== null || askMetered !== null || carry !== null || customOpen;
  const S = MODEL_SWITCHER;
  const levels = selectedOptions.kind === 'effort' ? selectedOptions.levels : [];
  // Tickets 1379, 1388: a menu, not a panel, and it never changes size while it is open. One width; one height, fixed when it opens: at most 440 px, never
  // more than half the window, nor more than the room beside the chip. The list scrolls inside; the Effort row under it is always there.
  const contentW = S.menuWidthPx;
  const panelW = `min(calc(100vw - ${2 * layoutMargin}px), ${contentW}px)`;
  const [boxPx] = useState(() => {
    const box = anchorRef.current?.getBoundingClientRect();
    const room = box && typeof window !== 'undefined' ? Math.max(0, chatId === null ? window.innerHeight - box.bottom : box.top) - layoutMargin : null;
    return Math.max(S.menuChromePx + S.menuEffortPx + 96, Math.min(S.menuMaxHeightPx, room !== null && room > 0 ? room : S.menuMaxHeightPx));
  });
  const boxH = `min(${boxPx}px, ${S.menuMaxVh}vh)`;
  // Ticket 1388: the height is the content's (never a blank band under the last row), capped at the maximum, measured once the lists are in (or after a
  // short wait) and then kept while the menu is open: a shorter filter does not shrink it, a longer list scrolls.
  const trayRef = useRef<HTMLDivElement>(null);
  const [frozenH, setFrozenH] = useState<number | null>(null);
  const measure = () => { const h = trayRef.current?.getBoundingClientRect().height ?? 0; if (h > 0) setFrozenH(Math.ceil(h)); };
  const everyLoaded = accounts.length > 0 && accounts.every((a) => loadedOf(a.id));
  useLayoutEffect(() => { if (frozenH === null && everyLoaded && visible.length > 0) measure(); }); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const t = window.setTimeout(measure, 700); return () => window.clearTimeout(t); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const hiddenGroups = groups.filter((g) => shownAccounts(g).length === 0);
  const hiddenCount = hiddenPref.length;
  const filtersOn = quick.length > 0 || hiddenCount > 0;
  const hide = (key: string) => { const pf = usePrefs.getState(); pf.update({ pickerHidden: [...pf.pickerHidden.filter((k) => k !== key), key], pickerInclude: pf.pickerInclude.filter((k) => k !== key) }); if (chip === key) setChip('all'); setReveal(false); setMenu(null); search.current?.focus(); };
  const toggleInclude = (key: string) => { const pf = usePrefs.getState(); pf.update({ pickerInclude: toggleKey(pf.pickerInclude, key) }); setReveal(false); };
  const chipState = (g: AgentGroup): string => g.accounts.map((a) => [g.accounts.length > 1 ? a.label : null, a.limit.text || null, !g.ready ? C.notReady : null].filter(Boolean).join(' ')).filter(Boolean).join('; ');
  const hasLocal = allRows.some((r) => isLocalRow(r, accountOf(r.accountId)));
  const hasFull = accounts.some((a) => !hasQuota(a));
  // ---------- the filter button's menu, or a chip's own menu (a list in place under the chips) ----------
  const tick = (on: boolean) => (on ? <Check aria-hidden className="size-icon-sm text-foreground" /> : null);
  const menuGroup = menu?.kind === 'chip' ? groups.find((g) => groupKey(g) === menu.key) : undefined;
  const menuLabel = menu?.kind === 'chip' ? C.chipMenu(menuGroup?.name ?? '') : C.filterLabel;
  const metered = accounts.find((a) => a.id === currentId)?.metered ?? false;
  const pinnable = chatId === null && projectId !== null && currentProfile !== undefined && currentProfile !== null;
  const menuOptions: ListboxOption[] = menu?.kind === 'chip'
    ? (menuGroup ? [{ id: 'only', label: C.chipShowOnly(menuGroup.name) }, { id: 'hide', label: C.scopeHide(menuGroup.name) }] : [])
    : [
      ...(hasLocal ? [{ id: LOCAL_KEY, label: C.scopeLocal, group: C.filterHeading, trail: tick(include.includes(LOCAL_KEY)) }] : []),
      ...(hasFull ? [{ id: QUOTA_KEY, label: C.scopeQuota, group: C.filterHeading, trail: tick(include.includes(QUOTA_KEY)) }] : []),
      ...(hiddenCount > 0 ? [{ id: 'hidden', label: C.hiddenShow(hiddenCount), group: C.filterHeading, description: hiddenGroups.map((g) => g.name).join(', ') }] : []),
      ...(filtersOn || include.length > 0 ? [{ id: 'reset', label: C.scopeReset, group: C.filterHeading }] : []),
      ...(['recent', 'most', 'az'] as const).map((v) => ({ id: `sort:${v}`, label: v === 'recent' ? MODEL_MENU.copy.sortRecent : v === 'most' ? MODEL_MENU.copy.sortMost : MODEL_MENU.copy.sortAz, group: C.sortHeading, trail: tick(sort === v) })),
      ...(pinnable && currentProfile ? [metered
        ? { id: 'pin', label: CAPABILITY_COPY.projectDefault.meteredNo, group: C.newChatsHeading, disabled: true }
        : { id: 'pin', label: defaultHere === currentId ? CAPABILITY_COPY.projectDefault.isDefault(currentProfile.label) : CAPABILITY_COPY.projectDefault.make(currentProfile.label), group: C.newChatsHeading, trail: tick(defaultHere === currentId) }] : []),
    ];
  const [menuActive, setMenuActive] = useState<string | null>(null);
  useEffect(() => { if (menu) { setMenuActive(menuOptions.find((o) => !o.disabled)?.id ?? null); document.getElementById(`${listId}-scope`)?.focus(); } }, [menu?.kind, menu?.kind === 'chip' ? menu.key : '']); // eslint-disable-line react-hooks/exhaustive-deps
  const pickMenu = (id: string) => {
    if (menu?.kind === 'chip' && menuGroup) { if (id === 'only') pickChip(groupKey(menuGroup)); else hide(agentKeyOf(menuGroup)); return; }
    if (id === LOCAL_KEY || id === QUOTA_KEY) { toggleInclude(id); return; }
    if (id === 'hidden') { usePrefs.getState().update({ pickerHidden: [] }); setMenu(null); search.current?.focus(); return; }
    if (id === 'reset') { usePrefs.getState().update({ pickerInclude: [], pickerHidden: [] }); setMenu(null); search.current?.focus(); return; }
    if (id.startsWith('sort:')) { usePrefs.getState().update({ modelListSort: id.slice(5) as 'recent' | 'most' | 'az' }); return; }
    if (id === 'pin' && projectId && currentProfile && !metered) setProjectDefaultAccount(projectId, defaultHere === currentId ? null : currentProfile.id);
  };
  const onMenuKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const live = menuOptions.filter((o) => !o.disabled);
    const at = live.findIndex((o) => o.id === menuActive);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setMenuActive(live[(at + (e.key === 'ArrowDown' ? 1 : live.length - 1)) % Math.max(1, live.length)]?.id ?? null); return; }
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (menuActive) pickMenu(menuActive); return; }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setMenu(null); search.current?.focus(); }
  };
  // Sizes are measured at open and then frozen, so they are set as styles here, outside the markup.
  const trayStyle = { width: panelW, ...(frozenH !== null ? { height: `min(${frozenH}px, ${boxH})` } : { maxHeight: boxH }) };
  const effortRowStyle = { height: S.menuEffortPx };
  return (
    <>
      <KitPopover open={!dialogOpen} onOpenChange={(o) => { if (!o) done(); }} anchorRef={anchorRef} label={C.label} side={chatId === null ? 'bottom' : 'top'} align="end"
        initialFocusRef={search} className="overflow-y-hidden p-0">
        <div id={trayId(scope)} data-model-tray data-menu-width={contentW} data-menu-height={frozenH ?? boxPx} ref={trayRef} style={trayStyle} className="flex max-w-full flex-col text-foreground" onKeyDown={onRootKey}>
          <div className="shrink-0 border-b border-border px-1 pt-1">
            <SearchField size="sm" value={query} onValueChange={(v) => { setQuery(v); setExpanded(false); }} label={C.searchLabel} placeholder={C.searchPlaceholder}
              className="border-0 has-[:focus-visible]:outline-0" inputRef={search} onKeyDown={onKey} inputProps={{ 'data-model-search': '' } as never} listbox={{ expanded: true, controls: listId, activeId: active ? `${listId}-opt-${active}` : null, combobox: true }} />
            {/* Agents: one slim row of marks; the filter button at its end holds the rest. */}
            <div data-model-scope className="relative flex items-center gap-1 pb-1">
              <div role="group" aria-label={C.scopeLabel} className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto">
                <Chip variant="filter" size="sm" label={C.scopeAll} selected={chip === 'all'} onClick={() => pickChip('all')} testId="scope-all" />
                {chipGroups.map((g) => {
                  const key = groupKey(g);
                  const tone = g.accounts.some((a) => a.limit.tone === 'limited') ? 'limited' : g.accounts.some((a) => a.limit.tone === 'near') ? 'near' : '';
                  return (
                    <Tooltip key={key} label={C.chipTip(g.name, chipState(g))}>
                      <IconButton size="sm" variant="ghost" label={g.name} aria-pressed={chip === key} data-scope={key} data-switch-agent={key} className="relative shrink-0"
                        onClick={(e) => { if (e.altKey) hide(agentKeyOf(g)); else pickChip(chip === key ? 'all' : key); }}
                        onContextMenu={(e) => { e.preventDefault(); setMenu({ kind: 'chip', key }); }}
                        onKeyDown={(e) => { if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); hide(agentKeyOf(g)); } else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) { e.preventDefault(); setMenu({ kind: 'chip', key }); } }}>
                        <AgentMark agent={g.agent} mark={g.mark ?? g.accounts[0]?.mark} />
                        {tone ? <span aria-hidden data-limit-mark={tone} className={cn('absolute right-0.5 top-0.5 size-1.5 rounded-full', toneClass[tone])} /> : null}
                      </IconButton>
                    </Tooltip>
                  );
                })}
              </div>
              <IconButton size="sm" variant="quiet" label={C.filterLabel} aria-expanded={menu?.kind === 'filter'} aria-pressed={filtersOn} data-scope-filter className="relative shrink-0"
                onClick={() => setMenu(menu?.kind === 'filter' ? null : { kind: 'filter' })}>
                <SlidersHorizontal />
                {filtersOn ? <span aria-hidden className="absolute right-0.5 top-0.5 size-1.5 rounded-full bg-primary" /> : null}
              </IconButton>
            </div>
            {stripGroup && stripAccounts.length > 1 ? (
              <div role="group" aria-label={C.accountRow(stripGroup.name)} aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight" data-account-row className="flex flex-wrap items-center gap-1 pb-1.5">
                <Tooltip label={C.accountKeys}><span aria-hidden className="px-1.5 type-meta text-subtle-foreground">{C.accountLead}</span></Tooltip>
                {stripAccounts.map((a) => {
                  const lim = limitShort(a.limit);
                  const inUse = a.id === currentId;
                  const act = inUse ? 'inUse' as const : !stripGroup.accounts.some((x) => x.id === currentId) ? 'show' as const : chatId === null ? 'use' as const : 'move' as const;
                  return (
                    <Tooltip key={a.id} label={`${C.accountTip(a.label, a.limit.text, act)}\n${C.accountKeys}`}>
                      {/* The kit marks the account in view (aria-pressed: the selected fill and strong text); no colour of our own. */}
                      <Button variant="quiet" size="sm" aria-pressed={a.id === stripView?.id} data-account-pick={a.id} data-account-act={act} data-in-use={inUse || undefined}
                        aria-label={C.accountName(a.short ?? a.label, lim.text, inUse)}
                        onClick={() => pickAccount(a, stripGroup)} className="max-w-full gap-1.5">
                        {inUse ? <Check aria-hidden className="size-icon-sm shrink-0" /> : null}
                        <span className="max-w-40 truncate font-medium">{a.short ?? a.label}</span>
                        {lim.text ? <span data-account-limit data-state={pickerBar(a.limit).state} className={cn('whitespace-nowrap', pickerBar(a.limit).state === 'ok' || pickerBar(a.limit).state === 'unknown' ? 'text-subtle-foreground' : limitTextTone(pickerBar(a.limit).state))}>{lim.text}</span> : null}
                        {a.limit.percentUsed !== undefined ? <LimitMeter bar={pickerBar(a.limit)} label={`${a.short ?? a.label} ${lim.text}`} className="w-6 flex-none" attrs={{ 'data-account-bar': true }} /> : null}
                      </Button>
                    </Tooltip>
                  );
                })}
              </div>
            ) : null}
            {/* The filter button's menu and a chip's own menu open in place under the chips (part of the menu, never a second layer). */}
            {menu ? (
              <div data-scope-menu={menu.kind} className="border-t border-border pb-1">
                <Listbox id={`${listId}-scope`} tabIndex={0} label={menuLabel} options={menuOptions} activeId={menuActive}
                  onActiveChange={setMenuActive} onSelect={pickMenu} onKeyDown={onMenuKey} emptyText="" className="outline-none" />
              </div>
            ) : null}
          </div>
          <div data-model-scroll className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain scroll-pb-3 pb-3" onDoubleClick={(e) => { if ((e.target as HTMLElement).closest('[role=option]')) done(); }}>
            {railAccount && !searching && railPlan?.kind === 'blocked' ? (
              <div data-switch-blocked className="flex flex-wrap items-center gap-x-2 px-2.5 pb-1 pt-1.5 type-meta text-muted-foreground">
                <span>{railPlan.reason}</span>
                <Button size="sm" variant="quiet" onClick={() => { close(); actions.openSettings('profiles'); }}>{C.blockedFix}</Button>
              </div>
            ) : null}
            <Listbox id={listId} label={C.searchLabel} options={options} activeId={active} onActiveChange={(id) => { setKeyNav(false); setActive(id); }}
              query={searching ? scopeQ.text : undefined} groupCounts={searching} tipActive={keyNav}
              onSelect={(id) => { const r = visible.find((x) => x.key === id); if (r) choose(r); }}
              emptyText={!searching && !railAccount ? C.noFavourites : `${C.noMatchTry(scopeQ.text || query)} ${C.scopeTyped}`} />
            {searching && searchResult.left > 0 && !reveal ? (
              <p data-scope-more className="flex items-center gap-1 px-2.5 py-1 type-meta text-muted-foreground"><span>{C.scopeMore(searchResult.left)}</span><span aria-hidden>·</span>
                <Button variant="quiet" size="sm" data-scope-show onClick={() => { setReveal(true); search.current?.focus(); }}>{C.scopeShow}</Button></p>
            ) : null}
            {railAccount && !searching && !expanded && total > visible.filter((r) => r.accountId === railAccount.id).length ? (
              <div className="px-1 pb-1"><Button variant="quiet" size="sm" data-switch-all onClick={() => { setExpanded(true); search.current?.focus(); }}>{C.allModels(railAccount.cliName)}</Button></div>
            ) : null}
            {railAccount && !searching && expanded && total > COMPACT_MAX ? (
              <div className="px-1 pb-1"><Button variant="quiet" size="sm" data-switch-fewer onClick={() => { setExpanded(false); search.current?.focus(); }}>{C.fewerModels}</Button></div>
            ) : null}
            {railStatus ? <p role="status" data-models-status className="flex items-center gap-2 px-2.5 py-1.5 type-meta text-muted-foreground">{railStatus.busy ? <span data-busy className="inline-flex size-icon-sm shrink-0 items-center justify-center"><Loader /></span> : null}<span>{railStatus.text}</span></p> : null}
            {!searching && offered.missing.length > 0 ? (
              <div className="px-1 pb-1"><Tooltip label={`${AGENT_PRESENCE.addAgentHint} ${offered.missing.map((a) => AGENT_CHOICE_LABEL[a]).join(', ')}.`}>
                <Button variant="quiet" size="sm" data-add-agent onClick={() => { close(); actions.openSettings('profiles'); }}>{AGENT_PRESENCE.addAgent}</Button>
              </Tooltip></div>
            ) : null}
            {customAccount && expanded ? <div className="px-1 pb-1"><Button size="sm" variant="quiet" onClick={() => setCustomOpen(true)}>{MODELS.custom.menuItem}</Button></div> : null}
            {activeRow?.custom && customAccount && activeRow.accountId === customAccount.id ? (
              <div className="px-1 pb-1"><Button size="sm" variant="quiet" onClick={() => { void actions.saveCustomModels(customAccount.id, nextCustomList(savedCustomModels(customAccount), { remove: activeRow.value })); }}>{`${MODELS.custom.remove} ${activeRow.value}`}</Button></div>
            ) : null}
            {activePlan?.kind === 'carry' ? <p className="px-2.5 pb-1.5 type-meta text-muted-foreground">{C.otherAgent(activeAccount!.cliName)}</p> : null}
            {rail === currentId && !searching && expanded && usedLines.length > 0 ? (
              <div data-used-models className="mt-1 flex flex-col gap-0.5 border-t border-border px-2.5 py-2 type-meta text-muted-foreground">
                {usedLines.map((l, i) => <span key={l} className={i === 0 ? 'font-medium' : undefined}>{l}</span>)}
              </div>
            ) : null}
          </div>
          {/* Effort of the model in use: always this row, always this tall; dimmed with a line when the model has no effort setting. */}
          <div data-switch-options data-effort-none={levels.length === 0 || undefined} style={effortRowStyle} className={cn('flex shrink-0 items-center gap-3 border-t border-border px-3 type-meta text-muted-foreground', levels.length === 0 && 'opacity-(--idx-effect-disabled-opacity)')}>
            {levels.length > 0 && selectedRow ? (
              <>
                <span>{C.effort}</span>
                <Segmented label={C.effort} size="xs" value={shownEffort !== undefined ? shownEffort : null} onValueChange={(v) => { choose(selectedRow, v); }}
                  options={levels.map((l) => ({ value: l.id, label: l.label }))} />
                {shownEffort !== undefined ? (
                  <span className="ml-auto"><Button variant="quiet" size="sm" data-effort="default" onClick={() => choose(selectedRow, 'default')}>{C.effortDefaultNow}</Button></span>
                ) : null}
              </>
            ) : <span>{C.effortNone}</span>}
          </div>
        </div>
      </KitPopover>
      {customAccount ? (
        <CustomModelDialog open={customOpen} account={customAccount} saved={savedCustomModels(customAccount)} listed={modelsOf(customAccount.id).map((x) => x.value)}
          onClose={() => setCustomOpen(false)}
          onSave={async (list, use) => {
            const saved = savedCustomModels(customAccount);
            const same = list.length === saved.length && list.every((id, i) => id === saved[i]);
            if (!same && !(await actions.saveCustomModels(customAccount.id, list))) throw new Error(MODELS.custom.errors.save);
            if (use !== undefined) { const row = (rowsBy.get(customAccount.id) ?? []).find((r) => r.value === use); if (row) choose(row); else void actions.setModel(use); }
          }} />
      ) : null}
      <BilledModelConfirm model={askBilled ? askBilled.row.label : null} onCancel={() => setAskBilled(null)}
        onConfirm={() => { const b = askBilled; setAskBilled(null); if (b) { confirmBilledModel(projectId, b.row.value); remember(b.row.value); void actions.setModel(b.row.value); done(); } }} />
      <MeteredConfirm account={askMetered?.profile ?? null} open={askMetered !== null} onCancel={() => setAskMetered(null)}
        onConfirm={() => {
          const m = askMetered;
          setAskMetered(null);
          if (m) void actions.confirmMetered(m.profile.id).then((ok) => { if (!ok) return; actions.setDraftProfile(m.profile.id); if (m.row) applyHere(m.row, m.effort); });
        }} />
      {carry && chatId ? (
        <CarryConfirm parentId={chatId} target={carry.account} row={carry.row} effort={carry.effort} typed={typed}
          fromLabel={concreteModelLabel(current, menus.get(currentId ?? '') ?? menuFor({ provider: 'claude' }, []), modelsOf(currentId ?? ''), latestUsage(store.getState().messages[chatId] ?? [])?.model ?? null)}
          toLabel={carry.row.auto ? concreteModelLabel(menus.get(carry.account.id)!.auto.value, menus.get(carry.account.id)!, modelsOf(carry.account.id)) : carry.row.label}
          onCancel={() => setCarry(null)}
          onDone={() => { setCarry(null); close(); takeText(); }} />
      ) : null}
    </>
  );
}

/**
 * The one confirm before a chat continues on another agent: what happens, what is carried (from the real pack), the mode it starts in
 * (that agent's own, never this chat's), and that this chat is kept.
 */
function CarryConfirm({ parentId, target, row, effort, typed, fromLabel, toLabel, onCancel, onDone }: { parentId: string; target: SwitchAccount; row: PickRow; effort: string | null; typed: string; fromLabel: string; toLabel: string; onCancel: () => void; onDone: () => void }) {
  const client = useClient();
  const actions = useActions();
  const store = useIdxStore();
  const projectId = useIdx((s) => s.sessions[parentId]?.projectId ?? null);
  const [pack, setPack] = useState<{ text: string; chars: number; turns: number; omittedTurns: number } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const go = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    let alive = true;
    client.call('context.pack', { chatId: parentId, toProfileId: target.id }).then((p) => { if (alive) setPack(p); }, (e: unknown) => { if (alive) setFailed(errorMessage(e)); });
    return () => { alive = false; };
  }, [client, parentId]);
  const agent = agentOf(target.profile.provider);
  const mode: PermissionMode = carryMode({ resolved: resolveMode(projectId, agent).mode, offered: modesOf(target.agent), confirmed: bypassConfirmed(projectId) });
  const D = C.confirm;
  const modelName = toLabel;
  const continueNow = async () => {
    if (!pack) return;
    setBusy(true);
    try {
      if (target.metered && !consentedIn(target.profile, projectId) && !(await actions.confirmMetered(target.id))) { setBusy(false); return; }
      const ok = await continueInAgent({ client, actions, store }, {
        parentId, target: target.profile, model: row.auto ? null : row.value, effort: effort && effort !== 'default' ? effort : null, mode, typed,
        fromLabel, to: { cli: target.cliName, model: toLabel },
      });
      if (ok) onDone(); else setBusy(false);
    } catch (e) {
      setBusy(false);
      toast({ title: D.failed, description: errorMessage(e), tone: 'error' });
    }
  };
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onCancel(); }} title={D.title(target.cliName, modelName)} description={D.what(target.cliName)} initialFocusRef={go}>
      <div data-carry-confirm className="flex flex-col gap-3 p-4 text-sm">
        <ul className="flex list-disc flex-col gap-1 pl-4 text-foreground">
          {pack ? <li data-carry-size>{D.carried(pack.turns, tokensText(pack.chars))}</li> : failed ? <li className="text-danger-text">{D.failed} {failed}</li> : <li className="text-muted-foreground">{D.building}</li>}
          {pack && pack.omittedTurns > 0 ? <li>{D.leftOut(pack.omittedTurns)}</li> : null}
          <li data-carry-mode>{D.mode(permissionModeInfo(mode).label, target.cliName)}</li>
          {target.label !== target.cliName ? <li>{D.account(target.label)}</li> : null}
          {typed.trim() ? <li>{D.typed}</li> : null}
          <li>{D.kept}</li>
        </ul>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onCancel}>{D.cancel}</Button>
          <Button ref={go} data-carry-go disabled={!pack || busy} loading={busy} onClick={() => void continueNow()}>{D.go}</Button>
        </div>
      </div>
    </Dialog>
  );
}

