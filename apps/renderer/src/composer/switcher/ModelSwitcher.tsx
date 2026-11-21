import { AGENT_CHOICE_LABEL, CAPABILITY_COPY, CLI_CHIP, MODEL_MENU, MODEL_SWITCHER, MODELS, permissionModeInfo } from '#config';
import { relativeAge } from '../../lib/format';
import { useUsedModelEntries } from '../../chat/usedModels';
import { CustomModelDialog, nextCustomList } from '../CustomModelDialog';
import { Check, ChevronDown, Star } from 'lucide-react';
import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react';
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
import { Button, Dialog, IconButton, Kbd, Listbox, type ListboxOption, Loader, Meter, Row, SearchField, Segmented, Tooltip, toast } from '../../ui';
import { BilledModelConfirm } from '../BilledModelConfirm';
import { confirmBilledModel, needsBilledConfirm } from '../billedModel';
import { chipModel, isAutoChoice, modelChipLabel, savedCustomModels, splitLatest, useChatModels, useModelsSeen } from '../models';
const EMPTY_MODELS: readonly ModelInfo[] = [];
import { tallyModelUse } from '../modelUse';
import { useChatOptionsState } from '../ChatOptionsPickers';
import { autoResolvedValue, concreteChipLabel, concreteModelLabel, carryMode, effortShown, effortWord, favouriteRows, groupResults, isCurrentRow, menuFor, modelInfoOf, modesOf, moveHighlight, optionsFor, planSwitch, rowsOf, searchRows, sectionsOf, shortcutOf, tokensText, agentGroups, type PickRow, type RowSection, type SwitchAccount, type SwitchPlan } from './switcherModel';
import { continueInAgent, withModels } from './carry';
import { latestUsage } from '../../chat/usage';

/*
 * ticket 1266: the one model picker. The status row shows ONE choice (agent mark, then model and effort); either half opens the tray
 * above the message box: agents and accounts with their limit state on the left, every model in the middle (search across all agents,
 * favourites, ⌘1–⌘9), the highlighted model's own options on the right. The tray sits in the composer's own column, above the box, so it
 * never covers what was typed or the last lines of the chat; the chat above simply makes room while it is open.
 */

const C = MODEL_SWITCHER.copy;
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

const chipClass = 'h-control-sm gap-1.5 border-0 bg-transparent px-0 font-normal text-foreground shadow-none min-w-(--picker-min)';

/** The status-row choice: the agent's mark (and account when it has several), then model and effort. Either half opens the tray. */
export function SwitchChip({ scope, compact = false }: { scope: string; compact?: boolean }) {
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
  // The chip names the model the chat runs: when the agent's default has no name yet it says the agent, never "Default model".
  const answered = useIdx((st) => (chatId ? latestUsage(st.messages[chatId] ?? [])?.model ?? null : null));
  const asLabel = modelChipLabel(current, menu, models);
  const label = chatId !== null && asLabel === MODELS.autoLabel ? concreteChipLabel(current, menu, models, answered) : asLabel;
  // The chip names the effort only when one is set and this model lists it (the agent's default otherwise, never invented).
  const { cli: featureCli, model: info, options: chatOptions, loaded } = useChatOptionsState();
  const effort = effortShown(optionsFor(featureCli, info, loaded), chatOptions.effort);
  const open = useSwitcher((s) => s.scope === scope);
  const start = useSwitcher((s) => s.start);
  const toggle = (want: Start) => {
    const st = useSwitcher.getState();
    if (st.scope === scope && st.start === want) st.close();
    else st.open(scope, want);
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
  const modelTitle = [`Model: ${label}`, effort ? MODEL_MENU.copy.effort(effortWord(effort)) : null, said].filter(Boolean).join('. ');
  const modelText = effort ? `${label} ${effortWord(effort)}` : label;
  return (
    <>
      <Tooltip label={agentTitle} className="min-w-0 max-w-full shrink">
        <Button variant="ghost" data-picker="profile" data-cli={cli} data-locked={locked || undefined} aria-label={`${CLI_CHIP.ariaPrefix}: ${name}`} aria-description={agentTitle}
          aria-haspopup="dialog" aria-expanded={open && start === 'rail'} aria-controls={open ? trayId(scope) : undefined}
          onClick={() => toggle('rail')} className={`${chipClass} shrink-1000000!`}>
          {profile || locked ? <BrandIcon id={cli} size="icon" /> : null}
          {!compact && profile && profiles.filter((p) => p.provider === profile.provider).length > 1 ? <span data-picker-label className="truncate">{profile.label}</span> : null}
        </Button>
      </Tooltip>
      <Tooltip label={modelTitle} className="min-w-0 max-w-full shrink">
        <Button variant="ghost" data-picker="model" aria-label={`Model: ${label}`} {...(modelTitle !== `Model: ${label}` ? { 'aria-description': modelTitle } : {})}
          aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? trayId(scope) : undefined}
          onClick={() => toggle('search')} className={`${chipClass} shrink-1000!`}>
          {compact ? null : <span data-picker-label className="truncate">{modelText}</span>}<ChevronDown />
        </Button>
      </Tooltip>
    </>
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
export function SwitchTray({ scope, typed, takeText, focusComposer }: { scope: string; typed: string; takeText: () => void; focusComposer: () => void }) {
  const open = useSwitcher((s) => s.scope === scope);
  // A composer that goes away (another chat in front, a closed column) takes its open tray with it.
  useEffect(() => () => { if (useSwitcher.getState().scope === scope) useSwitcher.getState().close(); }, [scope]);
  // The account move's warning outlives the tray (the tray closes as the move is asked).
  const flow = useSwitchFlow(useChatSessionId());
  return <>{open ? <TrayBody scope={scope} typed={typed} takeText={takeText} focusComposer={focusComposer} askAccount={flow.ask} /> : null}{flow.dialogs}</>;
}

function TrayBody({ scope, typed, takeText, focusComposer, askAccount }: { scope: string; typed: string; takeText: () => void; focusComposer: () => void; askAccount: (p: Profile) => void }) {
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
  const start = useSwitcher((s) => s.start);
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
  const resolved = useMemo(() => (chatId !== null && currentMenu && isAutoChoice(current, currentMenu) ? autoResolvedValue(currentMenu, modelsOf(currentId ?? ''), answeredModel) : null),
    [chatId, currentMenu, current, answeredModel, lists, storeModels, seen, currentId]); // eslint-disable-line react-hooks/exhaustive-deps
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

  const [rail, setRail] = useState<string>(currentId ?? 'fav');
  const defaultHere = usePrefs((p) => (projectId ? p.defaultAccountByProject[projectId] : undefined));
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState(false);
  const railAccount = accounts.find((a) => a.id === rail);
  const sections: RowSection[] = useMemo(() => {
    if (query.trim() !== '') return groupResults(searchRows(allRows, query), multi);
    if (rail === 'fav' || !railAccount) return groupResults(favouriteRows(rowsBy, groups, pinned, currentId), multi);
    return sectionsOf(railAccount, menus.get(railAccount.id)!, { latestFirst, stats, sort, pinned, recent });
  }, [query, allRows, rail, railAccount, rowsBy, groups, pinned, currentId, menus, latestFirst, stats, sort, recent]); // eslint-disable-line react-hooks/exhaustive-deps
  const total = sections.reduce((n, s) => n + s.rows.length, 0);
  const capped = !expanded && query.trim() === '' && total > MODEL_SWITCHER.rowsShown;
  const shownSections = useMemo(() => {
    if (!capped) return sections;
    let left = MODEL_SWITCHER.rowsShown;
    const out: RowSection[] = [];
    for (const s of sections) {
      if (left <= 0) { const cur = s.rows.filter((r) => isCur(r)); if (cur.length) out.push({ ...s, rows: cur }); continue; }
      out.push({ ...s, rows: s.rows.slice(0, left) });
      left -= s.rows.length;
    }
    return out;
  }, [capped, sections, currentId, current, menus, resolved]); // eslint-disable-line react-hooks/exhaustive-deps
  const visible = useMemo(() => shownSections.flatMap((s) => s.rows), [shownSections]);
  const currentKey = visible.find((r) => isCur(r))?.key ?? null;
  const [active, setActive] = useState<string | null>(null);
  // The highlight starts on the model in use (or the first row) and follows every new list.
  useEffect(() => { setActive((a) => (a && visible.some((r) => r.key === a) ? a : currentKey ?? visible[0]?.key ?? null)); }, [visible, currentKey]);
  const activeRow = visible.find((r) => r.key === active);
  const activeAccount = accounts.find((a) => a.id === activeRow?.accountId) ?? railAccount ?? accounts.find((a) => a.id === currentId);

  const search = useRef<HTMLInputElement>(null);
  const railFirst = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (start === 'rail') railFirst.current?.querySelector<HTMLElement>('[data-selected] button, [data-selected], button')?.focus();
    else search.current?.focus();
  }, [start, nonce]);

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
    setRail(a.id); setQuery(''); setExpanded(false);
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

  const railIds = ['fav', ...accounts.map((a) => a.id)];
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
  // A thin usage meter under each plan account's line (the owner compares it with the words alone; off with localStorage idx.lab.railMeter = '0').
  const railMeter = (() => { try { return localStorage.getItem('idx.lab.railMeter') !== '0'; } catch { return true; } })();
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
  const options: ListboxOption[] = visible.map((r, i) => {
    const across = query.trim() !== '' || rail === 'fav';
    const blocked = plan(accounts.find((a) => a.id === r.accountId)!);
    const section = shownSections.find((s) => s.rows.includes(r));
    const keys = shortcutOf(i);
    return {
      id: r.key,
      label: r.accountId === currentId && !r.auto && resolved !== null && r.value === resolved ? `${r.label} ${C.defaultSuffix}` : r.label,
      ...(section?.label ? { group: section.label } : {}),
      ...(across ? { icon: <BrandIcon id={r.agent} size="icon" /> } : {}),
      ...(tagsOf(r).length > 0 ? { tag: tagsOf(r).join(' · ') } : {}),
      // The second words: the account when several share the agent, else the agent's own words, else the raw id when the name differs.
      ...(multi(r.agent) && across ? { description: r.accountLabel } : r.description ? { description: r.description } : !r.auto && r.label !== r.value ? { description: r.value } : {}),
      trail: (
        <span className="flex shrink-0 items-center gap-1">
          {isCur(r) ? <Check aria-label={C.current} className="text-foreground" /> : null}
          {!r.auto && pinned.includes(r.value) ? <Star aria-hidden className="fill-current text-muted-foreground" /> : null}
        </span>
      ),
      ...(blocked.kind === 'blocked' ? { disabled: true } : {}),
      ...(keys ? { keys } : {}),
    };
  });

  // The side columns keep their size on a wide box and give way on a narrow one, so the model names keep most of the room.
  const W = { rail: `min(calc(var(--idx-size-spacing) * ${MODEL_SWITCHER.railUnits}), 27%)`, opts: `min(calc(var(--idx-size-spacing) * ${MODEL_SWITCHER.optionsUnits}), 25%)`, h: `calc(var(--idx-size-spacing) * ${MODEL_SWITCHER.heightUnits})` };
  const listId = `${trayId(scope)}-list`;
  return (
    <section id={trayId(scope)} data-model-tray aria-label={C.label} onKeyDown={onRootKey}
      style={{ height: W.h }}
      className="composer-surface mb-2 flex min-h-0 w-full animate-popup-in overflow-hidden text-foreground">
      {/* Agents and accounts */}
      <nav ref={railFirst} aria-label={C.agents} style={{ width: W.rail }} className="flex shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-border p-1.5">
        <Row variant="selectable" size="md" title={C.favourites} leading={<Star aria-hidden className="fill-current" />} selected={rail === 'fav' && query === ''}
          onClick={() => { setRail('fav'); setQuery(''); }} controlProps={{ 'data-switch-rail': 'fav' }} />
        {groups.map((g) => (
          <div key={g.agent} data-switch-agent={g.agent} className="flex flex-col">
            {g.accounts.length > 1 ? <div className="flex items-center gap-2 px-2 pb-0.5 pt-2 text-caption font-medium text-muted-foreground"><BrandIcon id={g.agent} size="icon" />{g.name}</div> : null}
            {g.accounts.map((a) => {
              const p = plan(a);
              const blocked = p.kind === 'blocked' ? p.reason : null;
              return (
                <Tooltip key={a.id} className="w-full" label={[g.accounts.length > 1 ? `${g.name} · ${a.label}` : g.name, a.limit.text, blocked].filter(Boolean).join('. ')}>
                  <Row variant="selectable" size={g.ready && !a.limit.text ? 'md' : 'lg'} className="w-full" title={g.accounts.length > 1 ? a.label : g.name}
                    {...(!g.ready ? { description: C.notReady } : a.limit.text ? { description: a.limit.text } : {})}
                    leading={g.accounts.length > 1 ? <LimitMark tone={a.limit.tone} /> : <BrandIcon id={g.agent} size="icon" />}
                    {...(g.accounts.length > 1 ? {} : { meta: <LimitMark tone={a.limit.tone} /> })}
                    note={railMeter && a.limit.percentUsed !== undefined && g.ready ? <Meter size="sm" value={a.limit.percentUsed} label={a.limit.text} tone={a.limit.tone === 'ok' ? 'neutral' : 'auto'} className="mt-1" /> : undefined}
                    selected={rail === a.id && query === ''} accent={a.id === currentId && rail === a.id}
                    onClick={() => pickRail(a)}
                    controlProps={{ 'data-switch-account': a.id, 'data-limit': a.limit.tone, 'aria-label': [g.accounts.length > 1 ? `${g.name} · ${a.label}` : g.name, a.limit.text, !g.ready ? C.notReady : null, blocked].filter(Boolean).join(', ') }} />
                </Tooltip>
              );
            })}
          </div>
        ))}
        {chatId === null && projectId && currentProfile ? (
          <div className="mt-auto border-t border-border px-1 pt-1.5">
            {currentProfile && (accounts.find((a) => a.id === currentId)?.metered ?? false)
              ? <p className="px-1 type-meta text-muted-foreground">{CAPABILITY_COPY.projectDefault.meteredNo}</p>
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
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="shrink-0 border-b border-border p-2">
          <SearchField size="sm" value={query} onValueChange={(v) => { setQuery(v); setExpanded(false); }} label={C.searchLabel} placeholder={C.searchPlaceholder}
            inputRef={search} onKeyDown={onKey} inputProps={{ 'data-model-search': '' } as never} listbox={{ expanded: true, controls: listId, activeId: active ? `${listId}-opt-${active}` : null, combobox: true }} />
        </div>
        {railAccount && query === '' && modelsOf(railAccount.id).length >= MODEL_MENU.sortMinModels ? (
          <div className="shrink-0 px-2 pt-2">
            <Segmented label={MODEL_MENU.copy.sortLabel} value={sort} onValueChange={(modelListSort) => usePrefs.getState().update({ modelListSort })}
              options={[{ value: 'recent', label: MODEL_MENU.copy.sortRecent }, { value: 'most', label: MODEL_MENU.copy.sortMost }, { value: 'az', label: MODEL_MENU.copy.sortAz }]} />
          </div>
        ) : null}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          {railAccount && query === '' && railPlan?.kind === 'blocked' ? (
            <div data-switch-blocked className="flex flex-wrap items-center gap-x-2 px-3 pb-1 pt-2 type-meta text-muted-foreground">
              <span>{railPlan.reason}</span>
              <Button size="sm" variant="quiet" onClick={() => { close(); actions.openSettings('profiles'); }}>{C.blockedFix}</Button>
            </div>
          ) : null}
          <Listbox id={listId} label={C.searchLabel} options={options} activeId={active} onActiveChange={setActive}
            onSelect={(id) => { const r = visible.find((x) => x.key === id); if (r) choose(r); }}
            emptyText={rail === 'fav' && query === '' ? C.noFavourites : C.noMatch} />
          {capped ? <div className="px-2 pb-2"><Button size="sm" variant="quiet" onClick={() => setExpanded(true)}>{C.showAll(total)}</Button></div> : null}
          {railStatus ? <p role="status" data-models-status className="flex items-center gap-2 px-3 pb-2 type-meta text-muted-foreground">{railStatus.busy ? <span data-busy className="inline-flex size-icon-sm shrink-0 items-center justify-center"><Loader /></span> : null}<span>{railStatus.text}</span></p> : null}
          {customAccount ? <div className="px-2 pb-2"><Button size="sm" variant="quiet" onClick={() => setCustomOpen(true)}>{MODELS.custom.menuItem}</Button></div> : null}
          {rail === currentId && query === '' && usedLines.length > 0 ? (
            <div data-used-models className="flex flex-col gap-0.5 border-t border-border px-3 py-2 type-meta text-muted-foreground">
              {usedLines.map((l, i) => <span key={l} className={i === 0 ? 'font-medium' : undefined}>{l}</span>)}
            </div>
          ) : null}
        </div>
      </div>
      {/* Options of the highlighted model */}
      <aside aria-label={C.options} style={{ width: W.opts }} className="flex shrink-0 flex-col border-l border-border">
        <div className="flex min-h-control items-center gap-2 border-b border-border px-3 py-2">
          <span className="min-w-0 flex-1 truncate type-ui font-medium">{activeRow ? activeRow.label : C.options}</span>
          {activeRow && !activeRow.auto ? (
            <IconButton size="sm" variant="quiet" label={pinned.includes(activeRow.value) ? C.unstar : C.star} aria-pressed={pinned.includes(activeRow.value)} onClick={() => toggleStar(activeRow)}>
              <Star className={pinned.includes(activeRow.value) ? 'fill-current' : undefined} />
            </IconButton>
          ) : null}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
          {activeRow?.custom && customAccount && activeRow.accountId === customAccount.id ? (
            <div className="px-2 pb-2"><Button size="sm" variant="quiet" onClick={() => { void actions.saveCustomModels(customAccount.id, nextCustomList(savedCustomModels(customAccount), { remove: activeRow.value })); }}>{`${MODELS.custom.remove} ${activeRow.value}`}</Button></div>
          ) : null}
          {activePlan?.kind === 'carry' ? <p className="px-2 pb-2 type-meta text-muted-foreground">{C.otherAgent(activeAccount!.cliName)}</p> : null}
          {activeOptions.kind === 'effort' ? (
            <div role="group" aria-label={C.effort} data-switch-options className="flex flex-col gap-0.5">
              <div className="px-2 pb-1 pt-1 text-caption font-medium text-muted-foreground">{C.effort}</div>
              <Row variant="selectable" size="sm" title={C.effortDefault} description={C.effortDefaultHelp} selected={activeIsCurrent && shownEffort === undefined}
                trailing={activeIsCurrent && shownEffort === undefined ? <Check aria-hidden /> : undefined} trailingOnHover={false}
                onClick={() => activeRow && choose(activeRow, 'default')} controlProps={{ 'data-effort': 'default' }} />
              {activeOptions.levels.map((l) => (
                <Row key={l.id} variant="selectable" size="sm" title={l.label} selected={activeIsCurrent && shownEffort === l.id}
                  trailing={activeIsCurrent && shownEffort === l.id ? <Check aria-hidden /> : undefined} trailingOnHover={false}
                  onClick={() => activeRow && choose(activeRow, l.id)} controlProps={{ 'data-effort': l.id }} />
              ))}
            </div>
          ) : activeOptions.kind === 'unavailable' ? (
            <p className="px-2 type-meta text-muted-foreground">{activeOptions.reason}</p>
          ) : activeRow && !loadedOf(activeRow.accountId) ? (
            <p className="px-2 type-meta text-muted-foreground">{C.optionsLater}</p>
          ) : (
            <p className="px-2 type-meta text-muted-foreground">{C.noOptions}</p>
          )}
        </div>
        <div className="flex shrink-0 flex-col gap-1 border-t border-border px-3 py-2 type-meta text-muted-foreground">
          <span data-switch-mode>{C.footerMode}: <span className="text-foreground">{permissionModeInfo(mode).label}</span></span>
          <span className="flex flex-wrap items-center gap-1"><Kbd size="sm" keys="↑↓" /><Kbd size="sm" keys="↵" /><Kbd size="sm" keys="⌘1–9" /><Kbd size="sm" keys="Esc" /></span>
        </div>
      </aside>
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
    </section>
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
