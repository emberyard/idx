import { AGENT_CHOICE_LABEL, CAPABILITY_COPY, CLI_CHIP, MODEL_MENU, MODEL_SWITCHER, MODELS, permissionModeInfo } from '#config';
import { relativeAge } from '../../lib/format';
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
import { chatCli, consentedIn, setProjectDefaultAccount } from '../../store/profiles';
import { usePrefs } from '../../theme/prefs';
import { BrandIcon } from '../../ui/BrandIcon';
import { Button, Dialog, Loader, Popover as KitPopover, SearchField, Segmented, Tooltip, toast } from '../../ui';
import { BilledModelConfirm } from '../BilledModelConfirm';
import { confirmBilledModel, needsBilledConfirm } from '../billedModel';
import { chipModel, isAutoChoice, modelChipLabel, savedCustomModels, splitLatest, useChatModels, useModelsSeen } from '../models';
const EMPTY_MODELS: readonly ModelInfo[] = [];
import { tallyModelUse } from '../modelUse';
import { useChatOptionsState } from '../ChatOptionsPickers';
import { autoResolvedValue, chipNameOf, compactRows, concreteModelLabel, limitShort, carryMode, effortShown, effortWord, favouriteRows, groupResults, isCurrentRow, menuFor, modelInfoOf, modesOf, moveHighlight, optionsFor, planSwitch, rowsOf, searchRows, sectionsOf, shortcutOf, tokensText, agentGroups, type PickRow, type RowSection, type SwitchAccount, type SwitchPlan } from './switcherModel';
import { continueInAgent, withModels } from './carry';
import { latestUsage } from '../../chat/usage';

/*
 * ticket 1266: the one model picker. The status row shows ONE choice (agent mark, then model and effort); either half opens the tray
 * above the message box: agents and accounts with their limit state on the left, every model in the middle (search across all agents,
 * favourites, ⌘1–⌘9), the highlighted model's own options on the right. The tray sits in the composer's own column, above the box, so it
 * never covers what was typed or the last lines of the chat; the chat above simply makes room while it is open.
 */

const C = MODEL_SWITCHER.copy;
/** An agent with more rows than this opens its panel on its newest models. */
const COMPACT_MAX = 6;
type Start = 'search' | 'rail';
export const useSwitcher = create<{
  scope: string | null; start: Start; nonce: number;
  /** The open tray's row picker for ⌘1–⌘9 (the app's own ⌘1–⌘9 project switch yields while the tray is open). */
  slot: ((index: number) => void) | null;
  open(scope: string, start: Start): void; close(): void; setSlot(fn: ((index: number) => void) | null): void;
}>((set) => ({
  scope: null, start: 'search', nonce: 0, slot: null,
  open: (scope, start) => set((s) => ({ scope, start, nonce: s.nonce + 1 })),
  close: () => set({ scope: null, slot: null }),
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
  const cliName = AGENT_CHOICE_LABEL[cli];
  const name = CLI_CHIP.label(cliName, profile && profiles.filter((p) => p.provider === profile.provider).length > 1 ? profile.label : undefined);
  const current = useIdx((s) => chipModel(s, chatId));
  const { models, provider, custom, status } = useChatModels();
  const menu = useMemo(() => menuFor({ provider }, models, custom), [models, provider, custom]);
  // The chip names the model the chat runs: when the agent's default has no name yet it says the agent, never "Default model", a raw id or nothing.
  const answered = useIdx((st) => (chatId ? latestUsage(st.messages[chatId] ?? [])?.model ?? null : null));
  const label = chipNameOf({ current, menu, models, answered, agentName: cliName });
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
    if (!menu.rows.some((r) => r.value === current) || needsBilledConfirm(menu, current, projectId)) store.setState((s) => ({ draft: { ...s.draft, model: null } }));
  }, [locked, status, models, current, menu, store, projectId]);
  // The hover says the model, its effort and the agent's own words about it (quoted from its list, never ours).
  const row = menu.rows.find((r) => r.value === current);
  const said = isAutoChoice(current, menu) ? menu.auto.description : row?.description && !row.unsourced ? row.description.trim() : undefined;
  const modelTitle = [`Model: ${label}`, effort ? MODEL_MENU.copy.effort(effortWord(effort)) : null, agentTitle, said].filter(Boolean).join('. ');
  return (
    <Tooltip label={modelTitle} className="min-w-0 max-w-full shrink">
      <Button ref={anchorRef} variant="ghost" data-picker="model" data-cli={cli} data-locked={locked || undefined} aria-label={`Model: ${label}`} {...(modelTitle !== `Model: ${label}` ? { 'aria-description': modelTitle } : {})}
        aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? trayId(scope) : undefined}
        onClick={toggle} className="h-control-sm min-w-0 shrink gap-2 rounded-lg border-0 bg-transparent px-2.5 font-normal text-muted-foreground shadow-none">
        <BrandIcon id={cli} size="icon" />
        <span data-picker-label className="min-w-0 truncate font-medium text-foreground">{label}</span>
        {effort ? <span data-picker-effort className="shrink-0">{effortWord(effort)}</span> : null}
        <ChevronDown />
      </Button>
    </Tooltip>
  );
}


/** A mark only for a state that matters: near the limit (amber), at the limit (red). Normal, pay-per-use and unknown have none. */
const toneClass: Partial<Record<string, string>> = { near: 'bg-attn', limited: 'bg-danger' };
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
  const groups = useMemo(() => agentGroups(profiles, usage, notReady, now, (at) => whenText(at, now)), [profiles, usage, notReady, now]);
  const accounts = useMemo(() => groups.flatMap((g) => g.accounts), [groups]);
  const multi = (agent: string) => (groups.find((g) => g.agent === agent)?.accounts.length ?? 0) > 1;

  // Every account's list, asked once when the tray opens (the host answers from its cache and refreshes in the background).
  const [lists, setLists] = useState<Record<string, ListState>>({});
  const asked = useRef(new Set<string>());
  useEffect(() => {
    let alive = true;
    for (const a of accounts) {
      if (a.id === currentId || asked.current.has(a.id)) continue;
      asked.current.add(a.id);
      client.call('account.models', { id: a.id }).then(
        (r) => { if (alive) setLists((l) => ({ ...l, [a.id]: { models: r.models, loaded: true, at: r.at, stale: r.stale === true, refreshing: r.refreshing === true, detail: r.detail } })); },
        () => { if (alive) setLists((l) => ({ ...l, [a.id]: { models: [], loaded: true, failed: true } })); },
      );
    }
    return () => { alive = false; };
  }, [client, accounts.map((a) => a.id).join('|'), currentId]); // eslint-disable-line react-hooks/exhaustive-deps
  // The chat's own account reads the composer's list (it refreshes itself); the others read what the tray asked for.
  const modelsOf = (id: string): readonly ModelInfo[] => (id === currentId && (live.models.length > 0 || live.status !== 'loading') ? live.models : lists[id]?.models ?? []);
  const loadedOf = (id: string): boolean => (id === currentId ? live.status !== 'loading' : lists[id]?.loaded === true);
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
    [accounts, lists, storeModels, seen, currentId]); // eslint-disable-line react-hooks/exhaustive-deps
  const answeredModel = useIdx((st) => (chatId ? latestUsage(st.messages[chatId] ?? [])?.model ?? null : null));
  const currentMenu = currentId ? menus.get(currentId) : undefined;
  const resolved = useMemo(() => (currentMenu && isAutoChoice(current, currentMenu) ? autoResolvedValue(currentMenu, modelsOf(currentId ?? ''), answeredModel) : null),
    [currentMenu, current, answeredModel, lists, storeModels, seen, currentId]); // eslint-disable-line react-hooks/exhaustive-deps
  const isCur = (r: PickRow): boolean => isCurrentRow(r, currentId, current, menus.get(r.accountId), resolved);
  const rowsBy = useMemo(() => new Map(accounts.map((a) => [a.id, rowsOf(a, menus.get(a.id)!)] as const)), [accounts, menus]);
  const allRows = useMemo(() => accounts.flatMap((a) => rowsBy.get(a.id) ?? []), [accounts, rowsBy]);

  const latestFirst = usePrefs((p) => p.latestModelsFirst);
  const sort = usePrefs((p) => p.modelListSort);
  const pinned = usePrefs((p) => p.pinnedModels);
  const recent = usePrefs((p) => p.recentModelIds);
  const sessions = useIdx((s) => s.sessions);
  const messages = useIdx((s) => s.messages);
  const stats = useMemo(() => tallyModelUse(sessions, messages, projectId), [sessions, messages, projectId]);

  const [rail, setRail] = useState<string>(currentId ?? accounts[0]?.id ?? 'fav');
  const defaultHere = usePrefs((p) => (projectId ? p.defaultAccountByProject[projectId] : undefined));
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState(false);
  const railAccount = accounts.find((a) => a.id === rail);
  const searching = query.trim() !== '';
  /** v5: the agent's panel opens on its few newest models; "All <agent> models" opens the whole list in place (Recent, Most used, A–Z, Favourites). */
  const sections: RowSection[] = useMemo(() => {
    if (searching) return groupResults(searchRows(allRows, query), multi);
    if (rail === 'fav' || !railAccount) return groupResults(favouriteRows(rowsBy, groups, pinned, currentId), multi);
    const menu = menus.get(railAccount.id)!;
    // A short list (up to COMPACT_MAX rows) is drawn whole, in its sections: there is nothing more behind "All <agent> models".
    if (!expanded && (rowsBy.get(railAccount.id)?.length ?? 0) > COMPACT_MAX) return [{ id: 'compact', label: '', rows: compactRows(rowsBy.get(railAccount.id) ?? [], menu, isCur, COMPACT_MAX) }];
    return sectionsOf(railAccount, menu, { latestFirst, stats, sort, pinned, recent });
  }, [searching, query, allRows, rail, railAccount, rowsBy, groups, pinned, currentId, menus, latestFirst, stats, sort, recent, expanded, current, resolved]); // eslint-disable-line react-hooks/exhaustive-deps
  const total = rowsBy.get(railAccount?.id ?? '')?.length ?? 0;
  const shownSections = sections;
  const visible = useMemo(() => shownSections.flatMap((s) => s.rows), [shownSections]);
  const currentKey = visible.find((r) => isCur(r))?.key ?? null;
  const [active, setActive] = useState<string | null>(null);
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
  const plan = (a: SwitchAccount): SwitchPlan => planSwitch({ hasChat: chatId !== null, currentAccountId: currentId, currentAgent, target: a, ready: !notReady.includes(a.agent as never), hasMessages });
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
  const choose = (row: PickRow, effort: string | null = null) => {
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
    // In a started chat, another account of the same agent moves the chat (whole history, after the warning), as the agent menu did.
    if (chatId !== null && a.id !== currentId && a.agent === currentAgent) { close(); askAccount(a.profile); return; }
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
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setActive(moveHighlight(visible, active, e.key === 'ArrowDown' ? 1 : -1)); return; }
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
  const dialogOpen = askBilled !== null || askMetered !== null || carry !== null || customOpen;
  const panelW = `calc(var(--idx-size-spacing) * ${MODEL_SWITCHER.popoverUnits})`;
  const colsW = `calc(var(--idx-size-spacing) * ${MODEL_SWITCHER.agentsUnits}) minmax(0, 1fr)`;
  const scrollMax = `calc(var(--idx-size-spacing) * ${MODEL_SWITCHER.listMaxUnits})`;
  const levels = activeOptions.kind === 'effort' ? activeOptions.levels : [];
  return (
    <>
      <KitPopover open={!dialogOpen} onOpenChange={(o) => { if (!o) done(); }} anchorRef={anchorRef} label={C.label} side={chatId === null ? 'bottom' : 'top'} align="end"
        initialFocusRef={search} className="overflow-y-hidden rounded-xl border-0 bg-composer p-0 shadow-menu ring-1 ring-border">
        <div id={trayId(scope)} data-model-tray style={{ width: panelW, gridTemplateColumns: colsW }} className="grid max-w-full text-foreground">
          {/* Agents and accounts */}
          <nav aria-label={C.agents} style={{ maxHeight: scrollMax }} className="flex min-w-0 flex-col gap-0.5 overflow-y-auto border-r border-border p-2">
            {pinned.length > 0 ? (
              <Button variant="ghost" data-switch-rail="fav" aria-pressed={rail === 'fav' && !searching} onClick={() => { setRail('fav'); setQuery(''); search.current?.focus(); }}
                className={cn('h-10 w-full justify-start gap-2.5 rounded-lg px-2.5 text-left font-normal type-ui', rail === 'fav' && !searching ? 'bg-overlay-selected text-foreground' : 'text-muted-foreground hover:bg-overlay-hover hover:text-foreground')}>
                <Star aria-hidden className="size-icon-sm shrink-0 fill-current" />{C.favourites}
              </Button>
            ) : null}
            {groups.map((g) => (
              <div key={g.agent} data-switch-agent={g.agent} className="flex flex-col gap-0.5">
                {g.accounts.length > 1 ? <div className="flex items-center gap-2 px-2.5 pb-0.5 pt-2 type-caption font-medium text-muted-foreground"><BrandIcon id={g.agent} size="icon" />{g.name}</div> : null}
                {g.accounts.map((a) => {
                  const p = plan(a);
                  const blocked = p.kind === 'blocked' ? p.reason : null;
                  const short = limitShort(a.limit);
                  const selected = rail === a.id && !searching;
                  const tip = [g.accounts.length > 1 ? `${g.name} · ${a.label}` : g.name, a.limit.text, !g.ready ? C.notReady : null, blocked].filter(Boolean).join('. ');
                  return (
                    <Tooltip key={a.id} className="w-full" label={tip}>
                      <Button variant="ghost" data-switch-account={a.id} data-limit={a.limit.tone} aria-pressed={selected} aria-label={tip} onClick={() => pickRail(a)}
                        className={cn('grid h-10 w-full grid-cols-[calc(var(--idx-size-spacing)*4.5)_minmax(0,1fr)_auto] items-center gap-2.5 rounded-lg px-2.5 text-left font-normal type-ui',
                          selected ? 'bg-overlay-selected text-foreground' : 'text-muted-foreground hover:bg-overlay-hover hover:text-foreground', !g.ready && 'opacity-(--idx-effect-disabled-opacity)')}>
                        {g.accounts.length > 1 ? <LimitMark tone={a.limit.tone} /> : <BrandIcon id={g.agent} size="icon" />}
                        <span className="min-w-0 truncate">{g.accounts.length > 1 ? a.label : g.name}</span>
                        {!g.ready ? <span className="type-caption text-subtle-foreground">{C.notReady}</span>
                          : short.text ? <span data-limit-short className={cn('font-mono type-caption', short.hot ? 'text-attn-text' : 'text-subtle-foreground')}>{short.text}</span> : null}
                      </Button>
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
                      <Button variant="ghost" data-project-default aria-pressed={defaultHere === currentId} onClick={() => setProjectDefaultAccount(projectId, defaultHere === currentId ? null : currentProfile.id)}
                        className="h-auto w-full justify-start gap-2 whitespace-normal rounded-lg px-2 py-1.5 text-left font-normal type-caption text-muted-foreground hover:bg-overlay-hover hover:text-foreground">
                        <span className="min-w-0 flex-1">{defaultHere === currentId ? CAPABILITY_COPY.projectDefault.isDefault(currentProfile.label) : CAPABILITY_COPY.projectDefault.make(currentProfile.label)}</span>
                        {defaultHere === currentId ? <Check aria-hidden className="size-icon-sm shrink-0" /> : null}
                      </Button>
                    </Tooltip>
                  )}
              </div>
            ) : null}
          </nav>
          {/* Models */}
          <div className="flex min-w-0 flex-col p-2">
            <div className="shrink-0 border-b border-border px-0.5 pb-1.5">
              <SearchField size="sm" value={query} onValueChange={(v) => { setQuery(v); setExpanded(false); }} label={C.searchLabel} placeholder={C.searchPlaceholder}
                className="border-0 px-2.5 has-[:focus-visible]:outline-0" inputRef={search} onKeyDown={onKey} inputProps={{ 'data-model-search': '' } as never} listbox={{ expanded: true, controls: listId, activeId: active ? `${listId}-opt-${active}` : null, combobox: true }} />
            </div>
            <div style={{ maxHeight: scrollMax }} className="min-h-0 flex-1 overflow-y-auto overscroll-contain pt-1.5">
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
              <div role="listbox" id={listId} aria-label={C.searchLabel} className="flex flex-col">
                {visible.length === 0 ? <p className="px-2.5 py-2 type-meta text-muted-foreground">{rail === 'fav' && !searching ? C.noFavourites : C.noMatch}</p> : null}
                {shownSections.map((sec) => (
                  <div key={sec.id} role="group" aria-label={sec.label || undefined} className="flex flex-col">
                    {sec.label ? <div className="px-2.5 pb-0.5 pt-2 type-caption font-medium text-subtle-foreground">{sec.label}</div> : null}
                    {sec.rows.map((r) => {
                      const i = visible.indexOf(r);
                      const isActive = active === r.key;
                      const cur = isCur(r);
                      const note = rowNote(r);
                      const tags = tagsOf(r);
                      const keys = shortcutOf(i);
                      const refuse = plan(accounts.find((x) => x.id === r.accountId)!).kind === 'blocked';
                      return (
                        <div key={r.key} role="option" id={`${listId}-opt-${r.key}`} aria-selected={isActive} aria-disabled={refuse || undefined} data-model-row={r.value} data-current={cur || undefined} data-active={isActive || undefined}
                          onClick={() => { if (!refuse) choose(r); }} onMouseMove={() => { if (!isActive) setActive(r.key); }}
                          className={cn('group/mo flex h-9 min-w-0 cursor-default items-center gap-2.5 rounded-lg px-2.5 type-ui', isActive ? 'bg-overlay-selected' : 'hover:bg-overlay-hover', refuse && 'opacity-(--idx-effect-disabled-opacity)')}>
                          {across ? <BrandIcon id={r.agent} size="icon" /> : null}
                          <span className="shrink-0 whitespace-nowrap">{rowLabel(r, sec.id === 'compact')}</span>
                          {tags.length > 0 ? <span className="shrink-0 type-caption text-subtle-foreground">{tags.join(' · ')}</span> : null}
                          {note ? <span className="min-w-0 truncate type-meta text-muted-foreground">{note}</span> : null}
                          <span className="ml-auto flex shrink-0 items-center gap-1.5">
                            {cur ? <Check aria-label={C.current} className={cn('size-icon-sm text-foreground', isActive && 'sr-only')} /> : null}
                            {!r.auto ? (
                              <Button variant="ghost" tabIndex={-1} aria-label={pinned.includes(r.value) ? C.unstar : C.star} aria-pressed={pinned.includes(r.value)} data-star
                                onClick={(e) => { e.stopPropagation(); toggleStar(r); }}
                                className={cn('size-5 rounded p-0 font-normal text-muted-foreground hover:text-foreground', pinned.includes(r.value) ? 'visible' : 'invisible group-hover/mo:visible')}>
                                <Star aria-hidden className={cn('size-icon-sm', pinned.includes(r.value) && 'fill-current')} />
                              </Button>
                            ) : null}
                            {keys ? <kbd className="font-mono type-caption text-subtle-foreground">{keys}</kbd> : null}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                ))}
              </div>
              {railAccount && !searching && rail !== 'fav' && !expanded && total > visible.length ? (
                <Button variant="ghost" data-switch-all onClick={() => { setExpanded(true); search.current?.focus(); }} className="mt-0.5 h-9 w-full justify-start rounded-lg px-2.5 text-left font-normal type-meta text-muted-foreground hover:bg-overlay-hover hover:text-foreground">{C.allModels(railAccount.cliName)}</Button>
              ) : null}
              {railAccount && !searching && expanded && total > COMPACT_MAX ? (
                <Button variant="ghost" data-switch-fewer onClick={() => { setExpanded(false); search.current?.focus(); }} className="mt-0.5 h-9 w-full justify-start rounded-lg px-2.5 text-left font-normal type-meta text-muted-foreground hover:bg-overlay-hover hover:text-foreground">{C.fewerModels}</Button>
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
            <div role="radiogroup" aria-label={C.effort} data-switch-options className="col-span-2 flex items-center gap-1 border-t border-border px-3 py-2 type-meta text-muted-foreground">
              <span className="mr-2">{C.effort}</span>
              {levels.map((l) => {
                const on = activeIsCurrent && shownEffort === l.id;
                return (
                  <Button key={l.id} variant="ghost" role="radio" aria-checked={on} data-effort={l.id} {...(on ? { title: C.effortAgain } : {})}
                    onClick={() => activeRow && choose(activeRow, on ? 'default' : l.id)}
                    className={cn('inline-flex h-6.5 items-center rounded-md px-2.5 transition-quick', on ? 'bg-overlay-selected text-foreground' : 'text-muted-foreground hover:bg-overlay-hover hover:text-foreground')}>{l.label}</Button>
                );
              })}
              {activeIsCurrent && shownEffort === undefined ? <span data-effort-default className="ml-auto type-caption text-subtle-foreground">{C.effortDefaultNow}</span> : null}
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
    client.call('context.pack', { chatId: parentId }).then((p) => { if (alive) setPack(p); }, (e: unknown) => { if (alive) setFailed(errorMessage(e)); });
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
        pack: (() => { const text = withModels(pack.text, fromLabel, { cli: target.cliName, model: toLabel }); return { ...pack, text, chars: text.length, title: store.getState().sessions[parentId]?.title ?? '', cli: target.cliName, model: toLabel }; })(),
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
