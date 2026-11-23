import { ACCOUNTS, AGENT_CHOICE_LABEL, SHORTCUTS, CAPABILITY_COPY, CLI_CHIP, MODEL_MENU, MODEL_SWITCHER, MODELS, permissionModeInfo, type AgentChoice } from '#config';
import { formatShortcut, relativeAge } from '../../lib/format';
import { useUsedModelEntries } from '../../chat/usedModels';
import { CustomModelDialog, nextCustomList } from '../CustomModelDialog';
import { Check, ChevronDown, Star } from 'lucide-react';
import { type KeyboardEvent, type RefObject, useEffect, useMemo, useRef, useState } from 'react';
import { create } from 'zustand';
import type { ModelInfo, PermissionMode, Profile } from '../../host/rpc';
import { MeteredConfirm } from '../../accounts/parts';
import { useAccountMeta, whenText } from '../../accounts/meta';
import { useSwitchFlow } from '../../accounts/SwitchAccount';
import { useCliReadiness } from '../../home/cliReadinessStore';
import { cn } from '../../lib/cn';
import { errorMessage } from '../../lib/useAsync';
import { useActions, useClient, useIdx, useIdxStore } from '../../store/context';
import { useChatSessionId } from '../../store/chatScope';
import { agentOf, bypassConfirmed, resolveMode } from '../../store/modes';
import { chatCli, consentedIn, isAntigravityAgent, kindInfo, setProjectDefaultAccount } from '../../store/profiles';
import { usePrefs } from '../../theme/prefs';
import { BrandIcon } from '../../ui/BrandIcon';
import { ModelName } from '../../ui/ModelName';
import { Button, Dialog, IconButton, Listbox, type ListboxOption, Loader, Popover as KitPopover, Row, SearchField, Segmented, Tooltip, toast } from '../../ui';
import { BilledModelConfirm } from '../BilledModelConfirm';
import { confirmBilledModel, needsBilledConfirm } from '../billedModel';
import { chipModel, isAutoChoice, substitution, modelChipLabel, savedCustomModels, shortModelName, splitLatest, useChatModels, useModelsSeen } from '../models';
const EMPTY_MODELS: readonly ModelInfo[] = [];
import { tallyModelUse } from '../modelUse';
import { useChatOptionsState } from '../ChatOptionsPickers';
import { autoResolvedValue, chipNameOf, compactRows, concreteModelLabel, limitShort, carryMode, effortShown, effortWord, favouriteRows, groupResults, isCurrentRow, menuFor, modelInfoOf, modesOf, moveHighlight, optionsFor, planSwitch, rowsOf, searchRows, sectionsOf, shortcutOf, tokensText, agentGroups, accountReaches, chatsForReach, suggestedLabel, type AgentGroup, type PickRow, type RowSection, type SwitchAccount, type SwitchPlan } from './switcherModel';
import { continueInAgent } from './carry';
import { accountKey, agentKey, applyScope, hasQuota, isLocalRow, LOCAL_KEY, onlyThese, parseTypedScope, passes, QUOTA_KEY, scopeWords, toggleKey, type ScopeState } from './pickerScope';
import { selectActiveSessionId } from '../../store/selectors';
import { latestUsage } from '../../chat/usage';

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
  // ticket 1340: an agent with several accounts names the account on the chip ("Opus · Work"); Antigravity is its own agent, not Gemini.
  const several = !!profile && profiles.filter((p) => kindInfo(p).agent === kindInfo(profile).agent).length > 1;
  const name = CLI_CHIP.label(cliName, several ? profile.label : undefined);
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
  const agentTitle = `${name}${locked ? `. ${CLI_CHIP.fixed(cliName)}` : ''}`;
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
  const shown = several && profile ? `${label} ${MODEL_SWITCHER.copy.chipAccount(profile.label)}` : label;
  const modelTitle = [`Model: ${shown}`, effort ? MODEL_MENU.copy.effort(effortWord(effort)) : null, agentTitle, said].filter(Boolean).join('. ');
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
        onClick={toggle} size="sm" className="min-w-0 max-w-full shrink gap-2 border-0 text-muted-foreground shadow-none">
        <AgentMark agent={cli} mark={profile?.config?.acpMark} />
        {/* ticket 1370: a long name reads short (the part after its org path), cut in the middle with its tag kept; the hover has the whole name. */}
        <span data-picker-label className="flex min-w-14 max-w-56 shrink font-medium text-foreground"><ModelName text={shortModelName(label)} className="min-w-0" /></span>
        {several && profile ? <span data-picker-account className="min-w-0 max-w-32 shrink-[2] truncate text-muted-foreground">{MODEL_SWITCHER.copy.chipAccount(profile.label)}</span> : null}
        {effort ? <span data-picker-effort className="shrink-0 truncate">{effortWord(effort)}</span> : null}
        <ChevronDown className="shrink-0" />
      </Button>
    </Tooltip>
  );
}


/** A mark only for a state that matters: near or at the limit (amber, "waits on you"; ticket 1340). Normal, pay-per-use and unknown have none. */
const toneClass: Partial<Record<string, string>> = { near: 'bg-attn', limited: 'bg-attn' };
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
  const railProfiles = useMemo(() => (offerProfile ? [...profiles, offerProfile] : profiles), [profiles, offerProfile]);
  const groups = useMemo(() => agentGroups(railProfiles, usage, notReady, now, (at) => whenText(at, now), reaches), [railProfiles, usage, notReady, now, reaches]);
  const accounts = useMemo(() => groups.flatMap((g) => g.accounts), [groups]);
  const multi = (agent: string) => (groups.find((g) => g.agent === agent)?.accounts.length ?? 0) > 1;

  // Every account's list, asked once when the tray opens (the host answers from its cache and refreshes in the background).
  const [lists, setLists] = useState<Record<string, ListState>>({});
  const asked = useRef(new Set<string>());
  useEffect(() => {
    let alive = true;
    for (const a of accounts) {
      if (a.id === currentId || a.id === LOCAL_OFFER_ID || asked.current.has(a.id)) continue;
      asked.current.add(a.id);
      client.call('account.models', { id: a.id }).then(
        (r) => { if (alive) setLists((l) => ({ ...l, [a.id]: { models: r.models, loaded: true, at: r.at, stale: r.stale === true, refreshing: r.refreshing === true, detail: r.detail } })); },
        () => { if (alive) setLists((l) => ({ ...l, [a.id]: { models: [], loaded: true, failed: true } })); },
      );
    }
    return () => { alive = false; };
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
  const [rail, setRail] = useState<string>(suggested?.id ?? currentId ?? accounts[0]?.id ?? 'fav');
  const defaultHere = usePrefs((p) => (projectId ? p.defaultAccountByProject[projectId] : undefined));
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState(false);
  const railAccount = accounts.find((a) => a.id === rail);
  const searching = query.trim() !== '';
  // Ticket 1370 (owner): include / exclude providers to cut noise. Chips and Hide are remembered (prefs); typed -x / @x / x: last this search.
  const include = usePrefs((p) => p.pickerInclude);
  const hiddenPref = usePrefs((p) => p.pickerHidden);
  const [reveal, setReveal] = useState(false);
  const accountOf = (id: string): SwitchAccount | undefined => accounts.find((a) => a.id === id);
  const words = useMemo(() => scopeWords(accounts), [accounts]);
  const scopeQ = useMemo(() => parseTypedScope(query, words), [query, words]);
  const scopeState: ScopeState = reveal ? { include: scopeQ.include, hidden: scopeQ.exclude } : { include: [...include, ...scopeQ.include], hidden: [...hiddenPref, ...scopeQ.exclude] };
  const searchResult = useMemo(() => (searching
    ? applyScope(searchRows(allRows, scopeQ.text, (r) => (pinned.includes(r.value) ? 2 : recent.includes(r.value) ? 1 : 0)), scopeState, accountOf)
    : { shown: [], left: 0 }), [searching, allRows, scopeQ, pinned, recent, include, hiddenPref, reveal]); // eslint-disable-line react-hooks/exhaustive-deps
  // Ticket 1370: with an empty search the opening view starts with Starred and Recent from every agent (hidden providers left out).
  const openRail = useRef(rail);
  const topAcross: RowSection[] = useMemo(() => {
    if (searching || rail === 'fav' || rail !== openRail.current || expanded) return [];
    const keep = (r: PickRow) => passes(r, { include: [], hidden: hiddenPref }, accountOf);
    const seenKeys = new Set<string>();
    const starred = favouriteRows(rowsBy, groups, pinned, currentId).filter((r) => keep(r) && !seenKeys.has(r.key) && (seenKeys.add(r.key), true));
    const recentRows: PickRow[] = [];
    for (const id of recent) {
      if (recentRows.length >= MODEL_SWITCHER.recentAcross) break;
      if (pinned.includes(id)) continue;
      const r = (rowsBy.get(currentId ?? '') ?? []).find((x) => !x.auto && x.value === id) ?? allRows.find((x) => !x.auto && x.value === id);
      if (r && keep(r) && !seenKeys.has(r.key)) { seenKeys.add(r.key); recentRows.push(r); }
    }
    return [...(starred.length > 0 ? [{ id: 'starred', label: C.starredHeading, rows: starred }] : []), ...(recentRows.length > 0 ? [{ id: 'recent-across', label: C.recentHeading, rows: recentRows }] : [])];
  }, [searching, rail, expanded, hiddenPref, rowsBy, groups, pinned, currentId, recent, allRows]); // eslint-disable-line react-hooks/exhaustive-deps
  /** v5: the agent's panel opens on its few newest models; "All <agent> models" opens the whole list in place (Recent, Most used, A–Z, Favourites). */
  const sections: RowSection[] = useMemo(() => {
    // ticket 1370: starred models first, then recent ones, inside each match tier.
    if (searching) return groupResults(searchResult.shown, multi);
    if (rail === 'fav' || !railAccount) return groupResults(favouriteRows(rowsBy, groups, pinned, currentId), multi);
    const menu = menus.get(railAccount.id)!;
    // A short list (up to COMPACT_MAX rows) is drawn whole, in its sections: there is nothing more behind "All <agent> models".
    const base = !expanded && (rowsBy.get(railAccount.id)?.length ?? 0) > COMPACT_MAX
      ? [{ id: 'compact', label: '', rows: compactRows(rowsBy.get(railAccount.id) ?? [], menu, isCur, COMPACT_MAX) }]
      : sectionsOf(railAccount, menu, { latestFirst, stats, sort, pinned, recent });
    if (topAcross.length === 0) return base;
    // Under Starred and Recent the agent's own rows get its name as a heading, without the rows already shown above.
    const above = new Set(topAcross.flatMap((x) => x.rows.map((r) => r.key)));
    const own = railAccount.profile.config?.endpointMode === 'local' ? MODELS.installedHeading : multi(railAccount.agent) ? `${railAccount.cliName} · ${railAccount.label}` : railAccount.cliName;
    const rest = base.map((x) => ({ ...x, label: x.label === '' ? own : x.label, rows: x.rows.filter((r) => !above.has(r.key)) })).filter((x) => x.rows.length > 0);
    return [...topAcross, ...rest];
  }, [searching, searchResult, topAcross, query, allRows, rail, railAccount, rowsBy, groups, pinned, currentId, menus, latestFirst, stats, sort, recent, expanded, current, resolved]); // eslint-disable-line react-hooks/exhaustive-deps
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
  const applyHere = (row: PickRow, effort: string | null) => {
    const menu = menus.get(row.accountId)!;
    const value = row.auto ? menu.auto.value : row.value;
    if (needsBilledConfirm(menu, value, projectId)) { setAskBilled({ row, effort }); return; }
    remember(value);
    void actions.setModel(value).then(() => { if (effort !== null) void actions.setChatOptions({ effort: effort === 'default' ? null : effort as never }); });
    done();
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
  const choose = (row: PickRow, effort: string | null = null) => {
    if (row.accountId === LOCAL_OFFER_ID) { void adoptOffer(row, effort); return; }
    const a = accounts.find((x) => x.id === row.accountId);
    if (!a) return;
    const p = plan(a);
    if (p.kind === 'blocked') { toast({ title: p.reason }); return; }
    if (p.kind === 'same') { applyHere(row, effort); return; }
    if (p.kind === 'draft') {
      if (a.id !== currentId) {
        if (a.metered && !consentedIn(a.profile, projectId) && store.getState().draft.consentFor !== a.id) { setAskMetered({ profile: a.profile, row, effort }); return; }
        actions.setDraftProfile(a.id);
      }
      applyHere(row, effort);
      return;
    }
    if (p.kind === 'account') { close(); askAccount(a.profile); return; }
    setCarry({ row, account: a, effort });
  };
  /** A rail row: in a new chat it picks that account at once (as the old agent menu did); in a chat it only shows that agent's models. */
  const pickRail = (a: SwitchAccount) => {
    setRail(a.id); setQuery(''); setExpanded(false); search.current?.focus();
    if (a.id === LOCAL_OFFER_ID) return; // nothing is created until a model is picked
    // In a started chat, another account of the same agent moves the chat (whole history, after the warning), as the agent menu did.
    const sameAdded = a.agent !== 'acp' || (a.profile.config?.acpAgentId ?? null) === (currentProfile?.config?.acpAgentId ?? null);
    if (chatId !== null && a.id !== currentId && a.agent === currentAgent && sameAdded) { close(); askAccount(a.profile); return; }
    if (chatId !== null || a.id === currentId) return;
    const p = plan(a);
    if (p.kind === 'blocked') { toast({ title: p.reason }); return; }
    if (a.metered && !consentedIn(a.profile, projectId) && store.getState().draft.consentFor !== a.id) { setAskMetered({ profile: a.profile, row: null, effort: null }); return; }
    actions.setDraftProfile(a.id);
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
    setSlot((i) => { const r = visibleRef.current[i]; if (r) choose(r); });
    return () => setSlot(null);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  const railIds = [...(pinned.length > 0 ? ['fav'] : []), ...accounts.map((a) => a.id)];
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setKeyNav(true); setActive(moveHighlight(visible, active, e.key === 'ArrowDown' ? 1 : -1)); return; }
    if (e.key === 'Enter') { e.preventDefault(); if (activeRow) choose(activeRow); return; }
    if ((e.metaKey || e.ctrlKey) && /^[1-9]$/.test(e.key)) { e.preventDefault(); e.stopPropagation(); const r = visible[Number(e.key) - 1]; if (r) choose(r); return; }
    if (query === '' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault();
      const at = railIds.indexOf(rail);
      const next = railIds[Math.min(railIds.length - 1, Math.max(0, at + (e.key === 'ArrowRight' ? 1 : -1)))]!;
      setRail(next); setExpanded(false);
    }
  };
  const onRootKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); done(); }
  };

  const railStatus = railAccount && query === '' ? statusLine(railAccount.id) : null;
  const railPlan = railAccount ? plan(railAccount) : null;
  // A Gemini account can take a model id it does not list (checked by the agent, saved on the account); added and removed here.
  const customAccount = railAccount && railAccount.agent === 'gemini' ? railAccount.profile : undefined;
  const [customOpen, setCustomOpen] = useState(false);
  const usedLines = useUsedModelEntries(chatId).flatMap((e) => (e.kind === 'label' ? [e.label] : []));

  // ---------- options of the highlighted model ----------
  const activeInfo = activeRow ? modelInfoOf(activeRow, modelsOf(activeRow.accountId)) : undefined;
  const activeOptions = activeRow && activeAccount ? optionsFor(activeAccount.cli, activeInfo, loadedOf(activeRow.accountId)) : { kind: 'none' as const };
  const savedEffort = useIdx((s) => (chatId ? s.sessions[chatId]?.chatOptions?.effort : s.draft.chatOptions?.effort));
  const activeIsCurrent = activeRow ? isCur(activeRow) : false;
  const shownEffort = activeIsCurrent ? effortShown(activeOptions, savedEffort) : undefined;
  const activePlan = activeAccount ? plan(activeAccount) : null;
  const mode = useIdx((s) => (chatId ? s.sessions[chatId]?.permissionMode : null) ?? s.draft.mode);

  // The chat's model when it is an older one of its family is tagged Older (it stays ticked, never hidden).
  const olderValues = useMemo(() => new Set(latestFirst && currentId && menus.get(currentId) ? splitLatest(menus.get(currentId)!).more.map((r) => r.value) : []), [latestFirst, currentId, menus]);
  const tagsOf = (r: PickRow): string[] => [...r.tags, ...(r.accountId === currentId && r.value === current && olderValues.has(r.value) ? [MODEL_MENU.copy.olderTag] : [])];
  const across = searching || rail === 'fav';
  const listId = `${trayId(scope)}-list`;
  // The few models of the opening view are plain names (the chip names the one in use); the full list marks the one the agent's default runs.
  const rowLabel = (r: PickRow, plain: boolean): string => (!plain && r.accountId === currentId && !r.auto && resolved !== null && r.value === resolved ? `${r.label} ${C.defaultSuffix}` : r.label);
  const rowNote = (r: PickRow): string | undefined => (multi(r.agent) && across ? r.accountLabel : r.description ? r.description : !r.auto && r.label !== r.value ? r.value : undefined);
  const options: ListboxOption[] = visible.map((r, i) => {
    const section = shownSections.find((sec) => sec.rows.includes(r));
    const keys = shortcutOf(i);
    // Ticket 1370: across agents, a signed-out or full account still shows its models, marked (never hidden).
    const acct = accountOf(r.accountId);
    const flag = !across || !acct ? '' : plan(acct).kind === 'blocked' ? C.notReady : acct.limit.tone === 'limited' ? limitShort(acct.limit).text : '';
    const tags = [...tagsOf(r), ...(flag ? [flag] : [])];
    const note = rowNote(r);
    const starred = !r.auto && pinned.includes(r.value);
    const label = rowLabel(r, section?.id === 'compact');
    // ticket 1370: the name gets the whole first line (cut in the middle, its tag kept); what is said about it goes on a quiet second line.
    const second = [note, r.facts].filter(Boolean).join(MODELS.facts.separator);
    const tip = [label, !r.auto && r.value !== label ? r.value : null, r.facts, multi(r.agent) ? `${r.cliName} · ${r.accountLabel}` : r.cliName].filter(Boolean).join('\n');
    return {
      id: r.key,
      label, fit: 'model' as const, tip,
      ...(second ? { second: { text: second } } : {}),
      ...(section?.label ? { group: section.label } : {}),
      ...(across || section?.id === 'starred' || section?.id === 'recent-across' ? { icon: <AgentMark agent={r.agent} mark={r.mark} /> } : {}),
      ...(tags.length > 0 ? { tag: tags.join(' \u00b7 ') } : {}),
      trail: (
        <span className="flex shrink-0 items-center gap-1">
          {isCur(r) ? <Check aria-label={C.current} className={cn('size-icon-sm text-foreground', active === r.key && 'sr-only')} /> : null}
          {!r.auto && (starred || active === r.key) ? (
            <IconButton size="xs" variant="quiet" label={starred ? C.unstar : C.star} aria-pressed={starred} data-star tabIndex={-1} onClick={(e) => { e.stopPropagation(); toggleStar(r); }}>
              <Star className={starred ? 'fill-current' : undefined} />
            </IconButton>
          ) : null}
        </span>
      ),
      ...(plan(accounts.find((x) => x.id === r.accountId)!).kind === 'blocked' ? { disabled: true } : {}),
      ...(keys ? { keys } : {}),
    };
  });
  const dialogOpen = askBilled !== null || askMetered !== null || carry !== null || customOpen;
  const S = MODEL_SWITCHER;
  const u = (n: number): string => `calc(var(--idx-size-spacing) * ${n})`;
  // ticket 1370: grows with the window (floor 760, cap 1100, never past the window's edges); the lists scroll inside up to 60% of its height.
  const panelW = `min(calc(100vw - ${u(S.edgeUnits * 2)}), max(${u(S.popoverUnits)}, min(${u(S.popoverMaxUnits)}, ${S.popoverVw}vw)))`;
  const colsW = `calc(var(--idx-size-spacing) * ${MODEL_SWITCHER.agentsUnits}) minmax(0, 1fr)`;
  // …and never taller than the room on the side it opens (above the chip in a chat, below it on a new chat), so nothing is cut off.
  const anchorBox = anchorRef.current?.getBoundingClientRect();
  const room = anchorBox && typeof window !== 'undefined' ? Math.max(0, chatId === null ? window.innerHeight - anchorBox.bottom : anchorBox.top) : null;
  const tall = `max(${u(S.listMaxUnits)}, calc(${S.listVh}vh - ${u(S.listChromeUnits)}))`;
  const scrollMax = room !== null && room > 0 ? `min(${tall}, calc(${room}px - ${u(S.listChromeUnits)}))` : tall;
  const levels = activeOptions.kind === 'effort' ? activeOptions.levels : [];
  return (
    <>
      <KitPopover open={!dialogOpen} onOpenChange={(o) => { if (!o) done(); }} anchorRef={anchorRef} label={C.label} side={chatId === null ? 'bottom' : 'top'} align="end"
        initialFocusRef={search} className="overflow-y-hidden rounded-xl border-0 bg-composer p-0 shadow-menu ring-1 ring-border">
        <div id={trayId(scope)} data-model-tray style={{ width: panelW, gridTemplateColumns: colsW }} className="grid max-w-full text-foreground">
          {/* Agents and accounts */}
          <nav aria-label={C.agents} style={{ maxHeight: scrollMax }} className="relative flex min-w-0 flex-col gap-0.5 overflow-y-auto border-r border-border p-2">
            {suggested ? (
              <div data-switch-suggested={suggested.id} className="flex flex-col gap-0.5 border-b border-border pb-1">
                <Tooltip className="w-full" label={C.suggestedTip(suggested.label)}>
                  <Row variant="selectable" size="lg" className="w-full" title={suggestedLabel(suggested)} selected={rail === suggested.id && !searching}
                    leading={<AgentMark agent={suggested.agent} mark={suggested.mark} />}
                    onClick={() => pickRail(suggested)} controlProps={{ 'data-switch-suggest': suggested.id, 'aria-label': `${suggestedLabel(suggested)}. ${C.suggestedTip(suggested.label)}` }} />
                </Tooltip>
              </div>
            ) : null}
            {pinned.length > 0 ? (
              <Row variant="selectable" size="lg" title={C.favourites} leading={<Star aria-hidden className="fill-current" />} selected={rail === 'fav' && !searching}
                onClick={() => { setRail('fav'); setQuery(''); search.current?.focus(); }} controlProps={{ 'data-switch-rail': 'fav' }} />
            ) : null}
            {groups.map((g) => (
              <div key={g.acpId ?? g.agent} data-switch-agent={g.acpId ?? g.agent} className="flex flex-col gap-0.5">
                {g.accounts.length > 1 ? <div className="flex items-center gap-2 px-2.5 pb-0.5 pt-2 type-caption font-medium text-muted-foreground"><AgentMark agent={g.agent} mark={g.mark} />{g.name}</div> : null}
                {g.accounts.filter((a) => a.id === currentId || (!hiddenPref.includes(agentKey({ agent: a.agent, accountId: a.id })) && !hiddenPref.includes(accountKey(a.id)))).map((a) => {
                  const p = plan(a);
                  const blocked = p.kind === 'blocked' ? p.reason : null;
                  const short = limitShort(a.limit);
                  const selected = rail === a.id && !searching;
                  const inUse = a.id === currentId;
                  const tip = [g.accounts.length > 1 ? `${g.name} · ${a.label}` : g.name, inUse ? C.inUse : null, a.limit.text, !g.ready ? C.notReady : null, blocked].filter(Boolean).join('. ');
                  return (
                    <Tooltip key={a.id} className="w-full" label={tip}>
                      <Row variant="selectable" size="lg" className="w-full" title={g.accounts.length > 1 ? a.label : g.name} selected={selected}
                        leading={g.accounts.length > 1 ? <LimitMark tone={a.limit.tone} /> : <AgentMark agent={g.agent} mark={g.mark ?? a.mark} />}
                        // ticket 1345: the limit sits on the row's second line (a 40 px row has one), so in the narrow agent column neither the
                        // name nor the limit is squeezed to a few letters; the meta keeps only the short marks.
                        note={g.ready && short.text ? <span data-limit-short className={cn('truncate type-caption', a.limit.tone === 'limited' ? 'font-medium' : 'font-mono', short.hot ? 'text-attn-text' : 'text-subtle-foreground')}>{short.text}</span> : undefined}
                        meta={!g.ready ? <span className="type-caption text-subtle-foreground">{C.notReady}</span> : inUse && g.accounts.length > 1 ? <Check data-switch-in-use aria-label={C.inUse} className="size-icon-sm shrink-0 text-foreground" /> : undefined}
                        onClick={() => pickRail(a)}
                        controlProps={{ 'data-switch-account': a.id, 'data-limit': a.limit.tone, 'data-in-use': inUse ? '' : undefined, 'aria-label': tip }} />
                    </Tooltip>
                  );
                })}
              </div>
            ))}
            {chatId === null && projectId && currentProfile ? (
              <div className="mt-auto border-t border-border px-1 pt-1.5">
                {currentProfile && (accounts.find((a) => a.id === currentId)?.metered ?? false)
                  ? <p className="px-1 type-caption text-muted-foreground">{CAPABILITY_COPY.projectDefault.meteredNo}</p>
                  : (
                    <Tooltip label={CAPABILITY_COPY.projectDefault.hint} className="w-full">
                      <Row variant="selectable" size="sm" className="w-full" title={defaultHere === currentId ? CAPABILITY_COPY.projectDefault.isDefault(currentProfile.label) : CAPABILITY_COPY.projectDefault.make(currentProfile.label)}
                        selected={defaultHere === currentId} trailing={defaultHere === currentId ? <Check aria-hidden /> : undefined} trailingOnHover={false}
                        onClick={() => setProjectDefaultAccount(projectId, defaultHere === currentId ? null : currentProfile.id)} controlProps={{ 'data-project-default': '' }} />
                    </Tooltip>
                  )}
              </div>
            ) : null}
          </nav>
          {/* Models */}
          <div className="flex min-w-0 flex-col p-2">
            <div className="shrink-0 border-b border-border px-0.5 pb-1.5">
              <SearchField size="sm" value={query} onValueChange={(v) => { setQuery(v); setExpanded(false); }} label={C.searchLabel} placeholder={C.searchPlaceholder}
                className="border-0 has-[:focus-visible]:outline-0" inputRef={search} onKeyDown={onKey} inputProps={{ 'data-model-search': '' } as never} listbox={{ expanded: true, controls: listId, activeId: active ? `${listId}-opt-${active}` : null, combobox: true }} />
            </div>
            {searching ? <ScopeChips groups={groups} rows={allRows} accountOf={accountOf} include={include} hidden={hiddenPref} onChanged={() => { setReveal(false); search.current?.focus(); }} /> : null}
            <div style={{ maxHeight: scrollMax }} className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain pt-1.5">
              {railAccount && (expanded || total <= COMPACT_MAX) && !searching && modelsOf(railAccount.id).length >= MODEL_MENU.sortMinModels ? (
                <div className="px-0.5 pb-1.5">
                  <Segmented label={MODEL_MENU.copy.sortLabel} value={sort} onValueChange={(modelListSort) => usePrefs.getState().update({ modelListSort })}
                    options={[{ value: 'recent', label: MODEL_MENU.copy.sortRecent }, { value: 'most', label: MODEL_MENU.copy.sortMost }, { value: 'az', label: MODEL_MENU.copy.sortAz }]} />
                </div>
              ) : null}
              {railAccount && !searching && railPlan?.kind === 'blocked' ? (
                <div data-switch-blocked className="flex flex-wrap items-center gap-x-2 px-2.5 pb-1 pt-1 type-meta text-muted-foreground">
                  <span>{railPlan.reason}</span>
                  <Button size="sm" variant="quiet" onClick={() => { close(); actions.openSettings('profiles'); }}>{C.blockedFix}</Button>
                </div>
              ) : null}
              <Listbox id={listId} label={C.searchLabel} options={options} activeId={active} onActiveChange={(id) => { setKeyNav(false); setActive(id); }}
                query={searching ? scopeQ.text : undefined} groupCounts={across} tipActive={keyNav}
                groupAction={searching ? (g) => { const sec = shownSections.find((x) => x.label === g); const r = sec?.rows[0]; if (!r) return null; const key = multi(r.agent) ? accountKey(r.accountId) : agentKey(r);
                  return <Button variant="quiet" size="xs" data-scope-hide={key} onClick={() => { const pf = usePrefs.getState(); pf.update({ pickerHidden: [...pf.pickerHidden.filter((k) => k !== key), key], pickerInclude: pf.pickerInclude.filter((k) => k !== key) }); setReveal(false); search.current?.focus(); }}>{C.scopeHide(g)}</Button>; } : undefined}
                onSelect={(id) => { const r = visible.find((x) => x.key === id); if (r) choose(r); }}
                emptyText={rail === 'fav' && !searching ? C.noFavourites : `${C.noMatchTry(scopeQ.text || query)} ${C.scopeTyped}`} />
              {searching && searchResult.left > 0 && !reveal ? (
                <p data-scope-more className="flex items-center gap-1 px-2.5 py-1 type-meta text-muted-foreground"><span>{C.scopeMore(searchResult.left)}</span><span aria-hidden>·</span>
                  <Button variant="quiet" size="xs" data-scope-show onClick={() => { setReveal(true); search.current?.focus(); }}>{C.scopeShow}</Button></p>
              ) : null}
              {railAccount && !searching && rail !== 'fav' && !expanded && total > visible.length ? (
                <div className="px-1 pt-0.5"><Button variant="quiet" size="sm" data-switch-all onClick={() => { setExpanded(true); search.current?.focus(); }}>{C.allModels(railAccount.cliName)}</Button></div>
              ) : null}
              {railAccount && !searching && expanded && total > COMPACT_MAX ? (
                <div className="px-1 pt-0.5"><Button variant="quiet" size="sm" data-switch-fewer onClick={() => { setExpanded(false); search.current?.focus(); }}>{C.fewerModels}</Button></div>
              ) : null}
              {railStatus ? <p role="status" data-models-status className="flex items-center gap-2 px-2.5 py-1.5 type-meta text-muted-foreground">{railStatus.busy ? <span data-busy className="inline-flex size-icon-sm shrink-0 items-center justify-center"><Loader /></span> : null}<span>{railStatus.text}</span></p> : null}
              {customAccount && expanded ? <div className="px-1 pt-1"><Button size="sm" variant="quiet" onClick={() => setCustomOpen(true)}>{MODELS.custom.menuItem}</Button></div> : null}
              {activeRow?.custom && customAccount && activeRow.accountId === customAccount.id ? (
                <div className="px-1 pt-1"><Button size="sm" variant="quiet" onClick={() => { void actions.saveCustomModels(customAccount.id, nextCustomList(savedCustomModels(customAccount), { remove: activeRow.value })); }}>{`${MODELS.custom.remove} ${activeRow.value}`}</Button></div>
              ) : null}
              {activePlan?.kind === 'carry' ? <p className="px-2.5 pt-1 type-meta text-muted-foreground">{C.otherAgent(activeAccount!.cliName)}</p> : null}
              {rail === currentId && !searching && expanded && usedLines.length > 0 ? (
                <div data-used-models className="mt-1 flex flex-col gap-0.5 border-t border-border px-2.5 py-2 type-meta text-muted-foreground">
                  {usedLines.map((l, i) => <span key={l} className={i === 0 ? 'font-medium' : undefined}>{l}</span>)}
                </div>
              ) : null}
            </div>
          </div>
          {/* Effort of the highlighted model: only the levels it really has; no row when it has none. */}
          {levels.length > 0 ? (
            <div data-switch-options className="col-span-2 flex items-center gap-3 border-t border-border px-3 py-2 type-meta text-muted-foreground">
              <span>{C.effort}</span>
              <Segmented label={C.effort} size="xs" value={activeIsCurrent && shownEffort !== undefined ? shownEffort : null} onValueChange={(v) => { if (activeRow) choose(activeRow, v); }}
                options={levels.map((l) => ({ value: l.id, label: l.label }))} />
              {activeIsCurrent && shownEffort !== undefined ? (
                <span className="ml-auto"><Button variant="quiet" size="xs" data-effort="default" onClick={() => { if (activeRow) choose(activeRow, 'default'); }}>{C.effortDefaultNow}</Button></span>
              ) : null}
            </div>
          ) : null}
        </div>
      </KitPopover>
      {customAccount ? (
        <CustomModelDialog open={customOpen} account={customAccount} saved={savedCustomModels(customAccount)} listed={modelsOf(customAccount.id).map((x) => x.value)}
          onClose={() => setCustomOpen(false)}
          onSave={async (list, use) => {
            const saved = savedCustomModels(customAccount);
            const same = list.length === saved.length && list.every((id, i) => id === saved[i]);
            if (!same && !(await actions.saveCustomModels(customAccount.id, list))) return;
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

/**
 * Ticket 1370: the provider filter row under the search. A chip shows only that provider (several can be on); Option-click or Delete hides
 * it (the same setting as Settings › Show in model picker); "N hidden" shows hidden ones again; Reset clears both. Remembered in prefs.
 */
function ScopeChips({ groups, rows, accountOf, include, hidden, onChanged }: {
  groups: readonly AgentGroup[]; rows: readonly PickRow[]; accountOf(id: string): SwitchAccount | undefined;
  include: readonly string[]; hidden: readonly string[]; onChanged(): void;
}) {
  const C = MODEL_SWITCHER.copy;
  const update = (patch: { pickerInclude?: string[]; pickerHidden?: string[] }) => { usePrefs.getState().update(patch); onChanged(); };
  const agents = groups.map((g) => ({ key: g.agent === 'acp' ? `acp:${g.accounts[0]?.id ?? ''}` : g.agent, name: g.name }));
  const shown = agents.filter((a) => !hidden.includes(a.key));
  const hiddenNames = agents.filter((a) => hidden.includes(a.key)).map((a) => a.name);
  const hiddenCount = hidden.length;
  const quick = [
    ...(rows.some((r) => isLocalRow(r, accountOf(r.accountId))) ? [{ key: LOCAL_KEY, name: C.scopeLocal }] : []),
    ...(groups.some((g) => g.accounts.some((a) => !hasQuota(a))) ? [{ key: QUOTA_KEY, name: C.scopeQuota }] : []),
  ];
  const hide = (key: string) => update({ pickerHidden: [...hidden.filter((k) => k !== key), key], pickerInclude: include.filter((k) => k !== key) });
  const chip = (c: { key: string; name: string }, canHide: boolean) => (
    <Tooltip key={c.key} label={canHide ? C.scopeChipTip(c.name) : c.name}>
      <Button size="xs" variant="ghost" aria-pressed={include.includes(c.key)} data-scope={c.key}
        onClick={(e) => { if (canHide && e.altKey) hide(c.key); else update({ pickerInclude: toggleKey(include, c.key) }); }}
        onKeyDown={(e) => { if (canHide && (e.key === 'Delete' || e.key === 'Backspace')) { e.preventDefault(); hide(c.key); } }}>{c.name}</Button>
    </Tooltip>
  );
  return (
    <div role="group" aria-label={C.scopeLabel} data-model-scope className="flex shrink-0 flex-wrap items-center gap-1 border-b border-border px-0.5 py-1.5">
      <Button size="xs" variant="ghost" aria-pressed={include.length === 0} data-scope="all" onClick={() => update({ pickerInclude: [] })}>{C.scopeAll}</Button>
      {shown.map((c) => chip(c, true))}
      {quick.map((c) => chip(c, false))}
      {hiddenCount > 0 ? (
        <Tooltip label={C.scopeHiddenTip(hiddenNames.length > 0 ? hiddenNames.join(', ') : String(hiddenCount))}>
          <Button size="xs" variant="quiet" data-scope-hidden onClick={() => update({ pickerHidden: [] })}>{C.scopeHidden(hiddenCount)}</Button>
        </Tooltip>
      ) : null}
      {include.length > 0 || hiddenCount > 0 ? <Button size="xs" variant="quiet" data-scope-reset onClick={() => update({ pickerInclude: [], pickerHidden: [] })}>{C.scopeReset}</Button> : null}
    </div>
  );
}
