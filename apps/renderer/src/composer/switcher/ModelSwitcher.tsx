import { ACCOUNT_REFUSED, ACCOUNTS, CONTEXT_RING, USAGE_STRIP, LIMIT_VIEW, AGENT_CHOICE_LABEL, agentAccountName, AGENT_PRESENCE, SHORTCUTS, STRIP_SLOTS, TERMINAL_START_CLIS, CAPABILITY_COPY, CLI_CHIP, MODEL_MENU, MODEL_SWITCHER, MODELS, PROVIDER_MARK_COPY, permissionModeInfo, REFUSAL, type AgentChoice } from '#config';
import { formatShortcut, joinSentences, relativeAge } from '../../lib/format';
import { useUsedModelEntries } from '../../chat/usedModels';
import { CustomModelDialog, nextCustomList } from '../CustomModelDialog';
import { Check, ChevronDown, ChevronRight, Clock, CornerDownRight, Laptop, Plus, SlidersHorizontal, Star } from 'lucide-react';
import { Fragment, type KeyboardEvent, type ReactNode, type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { create } from 'zustand';
import type { ModelInfo, PermissionMode, Profile } from '../../host/rpc';
import { MeteredConfirm } from '../../accounts/parts';
import { limitMessages } from '../../accounts/limit';
import { useAccountMeta, whenText } from '../../accounts/meta';
import { useSwitchFlow } from '../../accounts/SwitchAccount';
import { accountTag, siblingsOf } from '../../accounts/shortName';
import { useCliReadiness } from '../../home/cliReadinessStore';
import { cn } from '../../lib/cn';
import { errorMessage } from '../../lib/useAsync';
import { useActions, useClient, useIdx, useIdxStore } from '../../store/context';
import { useSessionActions } from '../../store/sessionActions';
import { useChatSessionId } from '../../store/chatScope';
import { agentOf, bypassConfirmed, resolveMode } from '../../store/modes';
import { chatCli, consentedIn, isAntigravityAgent, setProjectDefaultAccount } from '../../store/profiles';
import { usePrefs } from '../../theme/prefs';
import { BrandIcon } from '../../ui/BrandIcon';
import { CliMark } from '../../ui/CliMark';
import { ProviderMark } from '../../ui/ProviderMark';
import { resolveProviderMark } from '@idx/protocol/provider-marks';
import { ModelName } from '../../ui/ModelName';
import { useCmdHeld } from '../../shell/useCmdHeld';
import { Button, Dialog, IconButton, Listbox, type ListboxOption, Loader, Popover as KitPopover, SearchField, Segmented, TextLink, Tooltip, toast, limitTextTone, Row } from '../../ui';
import { COMPOSER_PICKERS } from '@idx/protocol/config-pickers';
import { BilledModelConfirm } from '../BilledModelConfirm';
import { confirmBilledModel, needsBilledConfirm } from '../billedModel';
import { chipModel, isAutoChoice, modelInUseSwap, modelChipLabel, savedCustomModels, shortModelName, splitLatest, useChatModels, useModelsSeen } from '../models';
const EMPTY_MODELS: readonly ModelInfo[] = [];
import { tallyModelUse } from '../modelUse';
import { useChatOptionsState } from '../ChatOptionsPickers';
import { oneRowPerModel, autoResolvedValue, chipNameOf, compactRows, concreteModelLabel, limitShort, carryMode, effortShown, effortWord, favouriteRows, groupResults, providerRows, providerSplit, splitByProvider, recentRows, isCurrentRow, isUncensoredRow, menuFor, modelInfoOf, modesOf, moveHighlight, optionsFor, planSwitch, rowsOf, searchRows, sectionsOf, shortcutOf, tokensText, agentGroups, pickerProfiles, venicePrice, veniceHover, accountReaches, chatsForReach, type AgentGroup, type PickRow, type RowSection, type SwitchAccount, type SwitchPlan, } from './switcherModel';
import { continueInAgent } from './carry';
import { startFork } from '../../chat/ForkToCli';
import { migratedStars, starsOf, toggleStar as toggleStarOf } from './stars';
import { accountKey, agentKey, applyScope, hasQuota, isLocalRow, LOCAL_KEY, onlyThese, parseTypedScope, passes, QUOTA_KEY, scopeWords, toggleKey, type ScopeState } from './pickerScope';
import { selectActiveSessionId } from '../../store/selectors';
import { latestUsage } from '../../chat/usage';
import { accountSignedOut, limitBarOf, limitHoverText, limitView } from '@idx/protocol/limit-view';
import { capabilitiesOf } from '../../accounts/capabilities';
import { accountRefusal } from '../../accounts/meta';
import { useNow } from '../../lib/useNow';
import { startSignIn } from '../../accounts/signin';
import { kindInfo } from '../../store/profiles';
import { besideAlias, useModelSeen, useMovedNotices } from '../modelSeen';
import { useLimitChip } from '../../usage/useLimitChip';
import { accountControlShown, isLocalAccount } from './accountChoices';
import { AccountList, useAccountChoices, type AccountChoices } from './AccountChip';
import { EffortRow } from '../pickers/EffortPicker';

/*
 * ticket 1266: the one model picker. The status row shows ONE choice (agent mark, then model and effort); either half opens the tray
 * above the message box: agents and accounts with their limit state on the left, every model in the middle (search across all agents,
 * favourites, ⌘1–⌘9), the highlighted model's own options on the right. The tray sits in the composer's own column, above the box, so it
 * never covers what was typed or the last lines of the chat; the chat above simply makes room while it is open.
 */

const C = MODEL_SWITCHER.copy;
const PICK = COMPOSER_PICKERS.copy;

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

const layoutMargin = 8;

/** An agent with more rows than this opens its panel on its newest models. */
const COMPACT_MAX = 6;
/** Ticket 1370: Switch model (⌥P), shown in the chip's tooltip. */
const OPEN_KEYS = SHORTCUTS.find((x) => x.id === 'composer.model')?.keys[0] ?? 'alt+p';
type Start = 'search' | 'rail';
/** ticket 1906: the list was opened by "Try with another model": the model picked also gets the message that failed, once. */
export interface Resend { sessionId: string; promptId: string | null; carryOn: boolean; /** The message never left (the start failed): its own copy in the chat is sent. */ unsentId?: string | undefined }
export const useSwitcher = create<{
  scope: string | null; start: Start; nonce: number;
  /** ticket 1340: the account the tray opens on, first and selected (Switch agent at a limit, when another account of the agent has room). */
  suggest: string | null;
  /** The open tray's row picker for ⌘1–⌘9 (the app's own ⌘1–⌘9 project switch yields while the tray is open). */
  slot: ((index: number) => void) | null;
  /** ticket 1697: the tray opens on the other agents of a started chat (Continue in another agent). */
  handoff: boolean;
  resend: Resend | null;
  openToSend(scope: string, resend: Resend): void;
  open(scope: string, start: Start, suggest?: string | null, handoff?: boolean): void; close(): void; setSlot(fn: ((index: number) => void) | null): void;
}>((set) => ({
  scope: null, start: 'search', nonce: 0, slot: null, suggest: null, handoff: false, resend: null,
  open: (scope, start, suggest = null, handoff = false) => set((s) => ({ scope, start, suggest, handoff, resend: null, nonce: s.nonce + 1 })),
  openToSend: (scope, resend) => set((s) => ({ scope, start: 'search', suggest: null, handoff: false, resend, nonce: s.nonce + 1 })),
  close: () => set({ scope: null, slot: null, suggest: null, handoff: false, resend: null }),
  setSlot: (slot) => set({ slot }),
}));
export const switcherScope = (sessionId: string | null, projectId: string | null): string => sessionId ?? `draft:${projectId ?? ''}`;
const trayId = (scope: string): string => `model-tray-${scope.replace(/[^\w-]/g, '_')}`;

/** ticket 1707: the name the model word shows (the narrow chip says the same). */
export function useModelLabel(): string {
  const chatId = useChatSessionId();
  const session = useIdx((s) => (chatId ? s.sessions[chatId] : undefined));
  const profiles = useIdx((s) => s.profiles);
  const draftProfileId = useIdx((s) => s.draft.profileId);
  const { profile, cli } = chatCli(profiles, session, draftProfileId);
  const agy = isAntigravityAgent(profile);
  const cliName = agy ? AGENT_CHOICE_LABEL.antigravity : AGENT_CHOICE_LABEL[cli];
  const current = useIdx((s) => chipModel(s, chatId));
  const { models, provider, custom } = useChatModels();
  const menu = useMemo(() => menuFor({ provider, agent: agy ? 'antigravity' : cli, cliName }, models, custom), [models, provider, custom, agy, cli, cliName]);
  const answered = useIdx((st) => (chatId ? latestUsage(st.messages[chatId] ?? [])?.model ?? null : null));
  const usage = useIdx((st) => (chatId ? latestUsage(st.messages[chatId] ?? []) : null));
  const swapped = modelInUseSwap(session?.kind, typeof current === 'string' ? current : null, usage, models);
  // ticket 1671: a Claude reply that ran on another model only shows as the mark and the hover; Gemini's CLI really switches the chat's model.
  return chipNameOf({ current, menu, models, answered, agentName: cliName, ...(swapped && session?.kind !== 'claude' ? { ran: swapped.ran } : {}) });
}

/** What the model word's hover says beyond its name: another model answered (ticket 1651), the agent is fixed once started, the agent's own words. */
export function useModelFacts(): { swapped: { asked: string; ran: string } | null; fixed: string | null; said: string | undefined; keys: string } {
  const chatId = useChatSessionId();
  const session = useIdx((s) => (chatId ? s.sessions[chatId] : undefined));
  const profiles = useIdx((s) => s.profiles);
  const draftProfileId = useIdx((s) => s.draft.profileId);
  const { profile, cli } = chatCli(profiles, session, draftProfileId);
  const agy = isAntigravityAgent(profile);
  const cliName = agy ? AGENT_CHOICE_LABEL.antigravity : AGENT_CHOICE_LABEL[cli];
  const current = useIdx((s) => chipModel(s, chatId));
  const { models, provider, custom } = useChatModels();
  const menu = useMemo(() => menuFor({ provider, agent: agy ? 'antigravity' : cli, cliName }, models, custom), [models, provider, custom, agy, cli, cliName]);
  const usage = useIdx((st) => (chatId ? latestUsage(st.messages[chatId] ?? []) : null));
  const swapped = modelInUseSwap(session?.kind, typeof current === 'string' ? current : null, usage, models);
  const row = menu.rows.find((r) => r.value === current);
  // The agent's words are quoted from its list, never ours.
  const said = isAutoChoice(current, menu) ? menu.auto.description : row?.description && !row.unsourced ? row.description.trim() : undefined;
  return { swapped, fixed: chatId !== null ? CLI_CHIP.fixed(cliName) : null, said, keys: formatShortcut(OPEN_KEYS) };
}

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
  const name = agentAccountName(cliName, tag ?? '', ' \u00b7 ');
  // ticket 1573: with several accounts the account control (left of this chip) names the account and shows what is left; this chip then says the model only.
  const accountShown = accountControlShown(profiles, profile);
  const current = useIdx((s) => chipModel(s, chatId));
  const { models, provider, custom, status } = useChatModels();
  const menu = useMemo(() => menuFor({ provider, agent: agy ? 'antigravity' : cli, cliName }, models, custom), [models, provider, custom, agy, cli, cliName]);
  // The chip names the model the chat runs: when the agent's default has no name yet it says the agent, never "Default model", a raw id or nothing.
  const answered = useIdx((st) => (chatId ? latestUsage(st.messages[chatId] ?? [])?.model ?? null : null));
  const usage = useIdx((st) => (chatId ? latestUsage(st.messages[chatId] ?? []) : null));
  const { swapped, said } = useModelFacts();
  // ticket 1671: the chip names the model the person chose (what the next send runs on). For a Claude chat a reply that ran on another model shows as the small mark and the hover only (Gemini's CLI really switches the chat's model).
  const label = chipNameOf({ current, menu, models, answered, agentName: cliName, ...(swapped && session?.kind !== 'claude' ? { ran: swapped.ran } : {}) });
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
  // The hover says the model, its effort and the agent's own words about it.
  const shown = tag && !accountShown ? `${label} ${MODEL_SWITCHER.copy.chipAccount(tag)}` : label;
  // Ticket 1804: an unread list shows the word Model on the chip; its name says why instead of "Model: Model".
  const named = label === PICK.modelUnreadWord ? shown.replace(label, PICK.modelUnreadName) : shown;
  const limitOwn = useLimitChip(profile, answered ?? (typeof current === 'string' ? current : null));
  const limit = accountShown ? undefined : limitOwn;
  const modelTitle = joinSentences([`Model: ${named}`, swapped ? MODEL_SWITCHER.copy.ranOn(swapped.asked, swapped.ran) : null, effort ? MODEL_MENU.copy.effort(effortWord(effort)) : null, agentTitle, limit?.hover ?? null, said]);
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
  // ticket 1830: the hover names the model and its key only; the longer facts stay in the accessible description.
  // ticket 1860: an alias (Opus, Sonnet, Auto) also says the version that really answered last on this account.
  const seen = useModelSeen(usage);
  const beside = cli === 'claude' && profile ? besideAlias(label, isAutoChoice(current, menu) ? menu.auto.value : current, seen[profile.id]) : null;
  const tipWithKeys = `Model: ${named}${beside ? ` ${beside}` : ''} (${formatShortcut(OPEN_KEYS)})${limitOwn?.low || limitOwn?.reached ? `. ${limitOwn.hover}` : ''}`;
  // ticket 1707: the model is one word of the "Harness · Account · Model · Effort" group: its name only (the harness, account and effort are
  // their own words, the figures sit in the folder row above the box). The hover keeps everything the old chip said.
  return (
    <Tooltip label={tipWithKeys} className="min-w-0 shrink">
      <Button look="text" ref={anchorRef} variant="ghost" data-picker="model" data-slot="model" data-cli={cli} data-locked={locked || undefined} aria-label={`Model: ${named}`} {...(modelTitle !== `Model: ${named}` ? { 'aria-description': modelTitle } : {})}
        aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? trayId(scope) : undefined}
        onClick={toggle} size="sm" className="min-w-0 max-w-96 shrink gap-1.5 border-0 text-foreground shadow-none">
        {/* ticket 1370: a long name reads short (the part after its org path), cut in the middle with its tag kept; the hover has the whole name. */}
        <span data-picker-label data-limit-near={limitOwn?.low || limitOwn?.reached ? '' : undefined} className={cn('flex min-w-6 max-w-56 shrink font-medium', limitOwn?.low || limitOwn?.reached ? limitTextTone(limitOwn.reached ? 'reached' : 'near') : 'text-foreground')}><ModelName text={shortModelName(label)} lead={cliName} className="min-w-0" /></span>
        {/* ticket 1651: a small mark when the CLI answered on another model than this chat asked for (the hover says both). */}
        {swapped ? <CornerDownRight aria-hidden data-picker-ran className="size-icon-sm shrink-0" /> : null}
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
  // ticket 1953: the account questions live here too: the list closes as one is asked.
  const choices = useAccountChoices({ ownAgentOnly: true });
  return <>{open ? <TrayBody scope={scope} anchorRef={anchorRef} typed={typed} takeText={takeText} focusComposer={focusComposer} askAccount={flow.ask} choices={choices} /> : null}{flow.dialogs}{choices.dialogs}</>;
}

function TrayBody({ scope, anchorRef, typed, takeText, focusComposer, askAccount, choices }: { scope: string; anchorRef: RefObject<HTMLElement | null>; typed: string; takeText: () => void; focusComposer: () => void; askAccount: (p: Profile) => void; choices: AccountChoices }) {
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
  const signStatus = useAccountMeta((s) => s.status);
  const notReady = useCliReadiness((r) => r.notSetUp);
  const nonce = useSwitcher((s) => s.nonce);
  const seenModels = useModelSeen(nonce);
  const close = useSwitcher((s) => s.close);
  const [now] = useState(() => Date.now());
  // ticket 1340: every row reads the same limit the limit bar reads (usage plus the chats' own limit notices), never room the bar denies.
  const sessionsAll = useIdx((s) => s.sessions);
  const messagesAll = useIdx((s) => limitMessages(s.messages));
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
  const acctSig = accounts.map((a) => a.id).join('|');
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
  const starred = usePrefs((p) => p.starredModels);
  const legacyStars = usePrefs((p) => p.pinnedModels);
  const recent = usePrefs((p) => p.recentModelIds);
  // ticket 1975: the use counts are read once, when the list opens; a reply streaming in any chat does not redraw it.
  const stats = useMemo(() => tallyModelUse(store.getState().sessions, store.getState().messages, projectId), [store, projectId]);

  // ticket 1340: Switch agent at a limit opens on the suggested account (another account of this agent with room), first and selected.
  const suggestId = useSwitcher((s) => s.suggest);
  const suggested = suggestId ? accounts.find((a) => a.id === suggestId && a.id !== currentId) ?? null : null;
  const defaultHere = usePrefs((p) => (projectId ? p.defaultAccountByProject[projectId] : undefined));
  const [query, setQuery] = useState('');
  // Ticket 1573: models are grouped by agent; a group with many models opens on its newest few and "All N models" (in its heading) opens the rest in place.
  const [expandedGroups, setExpandedGroups] = useState<ReadonlySet<string>>(() => new Set());
  const searching = query.trim() !== '';
  const groupKey = (g: AgentGroup): string => g.acpId ?? g.agent;
  // ticket 1697: Continue in another agent: the same tray on the OTHER agents; a pick opens a new chat draft with a brief in the box (nothing is sent).
  const ownGroupKey = (() => { const g = groups.find((x) => x.accounts.some((a) => a.id === currentId)); return g ? groupKey(g) : null; })();
  const [handoff, setHandoff] = useState<boolean>(() => chatId !== null && useSwitcher.getState().handoff);
  const handoffGroups = groups.filter((g) => groupKey(g) !== ownGroupKey && g.accounts.length > 0);
  const [handoffKey, setHandoffKey] = useState<string | null>(null);
  const handoffGroup = handoff ? handoffGroups.find((g) => groupKey(g) === handoffKey) ?? handoffGroups[0] : undefined;
  const handoffAgent = handoffGroup ? groupKey(handoffGroup) : null;
  // Ticket 1370 (owner): include / exclude providers to cut noise. Hidden providers are remembered (prefs); typed -x / @x / x: last this search.
  const include = usePrefs((p) => p.pickerInclude);
  const hiddenPref = usePrefs((p) => p.pickerHidden);
  const [reveal, setReveal] = useState(false);
  const accountOf = (id: string): SwitchAccount | undefined => accounts.find((a) => a.id === id);
  const shownAccounts = (g: AgentGroup): SwitchAccount[] => g.accounts.filter((a) => a.id === currentId || (!hiddenPref.includes(agentKey({ agent: a.agent, accountId: a.id })) && !hiddenPref.includes(accountKey(a.id))));
  // Ticket 1573: an agent with several accounts lists ONE set of models: the chat's own account, else the suggested one, else its first account that is not local.
  const viewAccount = (g: AgentGroup): SwitchAccount | undefined => {
    const list = shownAccounts(g);
    return list.find((a) => a.id === suggested?.id) ?? list.find((a) => a.id === currentId) ?? list.find((a) => a.id === defaultHere) ?? list.find((a) => !isLocalAccount(a.profile)) ?? list[0];
  };
  const groupOfAccount = (id: string | undefined): AgentGroup | undefined => groups.find((g) => g.accounts.some((a) => a.id === id));
  /** Ticket 1698: a row is starred when its own CLI starred that model id. */
  const isStarred = (r: PickRow): boolean => { const g = groupOfAccount(r.accountId); return g !== undefined && starsOf(starred, g.agent).includes(r.value); };
  // The old flat star list moves once, each id to the CLI whose catalogue lists it; an id no catalogue lists yet stays in the old list.
  useEffect(() => {
    const m = migratedStars(legacyStars, starred, groups, rowsBy);
    if (m) usePrefs.getState().update({ pinnedModels: m.legacy, starredModels: m.starred });
  }, [legacyStars, starred, groups, rowsBy]);
  /** The account whose list the status lines, the custom-model button and the used-models note belong to: the suggested one, else the chat's own. */
  const railAccount: SwitchAccount | undefined = suggested ?? accounts.find((a) => a.id === currentId) ?? accounts[0];
  const rail = railAccount?.id ?? 'fav';
  const words = useMemo(() => scopeWords(accounts), [accounts]);
  const scopeQ = useMemo(() => parseTypedScope(query, words), [query, words]);
  const quick = include.filter((k) => k === LOCAL_KEY || k === QUOTA_KEY);
  const scopeState: ScopeState = reveal ? { include: scopeQ.include, hidden: scopeQ.exclude } : { include: [...quick, ...scopeQ.include], hidden: [...hiddenPref, ...scopeQ.exclude] };
  const searchResult = useMemo(() => {
    if (!searching) return { shown: [], left: 0 };
    // ticket 1707: the list shows this harness's models; a search still reaches every harness (ticket 1370), handing off searches the target's.
    const pool = handoff ? allRows.filter((r) => groupKey(groupOfAccount(r.accountId) ?? { agent: 'acp' } as AgentGroup) === handoffAgent) : allRows;
    const scoped = applyScope(searchRows(pool, scopeQ.text, (x) => (isStarred(x) ? 2 : recent.includes(x.value) ? 1 : 0)), scopeState, accountOf);
    const shown = oneRowPerModel(scoped.shown, (x) => {
      const g = groupOfAccount(x.accountId);
      return g && g.accounts.length > 1 ? { group: groupKey(g), view: viewAccount(g)?.id ?? null } : null;
    });
    return { shown, left: scoped.left };
  }, [searching, allRows, scopeQ, starred, recent, include, hiddenPref, reveal, currentId, suggested, handoff, handoffAgent]); // eslint-disable-line react-hooks/exhaustive-deps
  /** The agent groups the list draws: a new chat lists every agent; a started chat only its own (the CLI is fixed after the first send; search still reaches the others). */
  const agentViews = useMemo(() => {
    const out: { key: string; label: string; local: boolean; account: SwitchAccount; extra: SwitchAccount[]; mark: SwitchAccount }[] = [];
    const taken = new Set<string>();
    for (const g of groups) {
      const v = viewAccount(g);
      if (!v || shownAccounts(g).length === 0) continue;
      // ticket 1953: a new chat lists every agent here; a started chat keeps its own (or lists the hand-off target).
      if (handoff ? groupKey(g) !== handoffAgent : chatId !== null && !g.accounts.some((a) => a.id === currentId)) continue;
      taken.add(v.id);
      out.push({ key: groupKey(g), label: isLocalAccount(v.profile) ? C.localGroup : g.accounts.filter((a) => !isLocalAccount(a.profile)).length > 1 ? agentAccountName(v.cliName, v.short ?? v.label, ' \u00b7 ') : g.name, local: isLocalAccount(v.profile), account: v, extra: [], mark: v });
    }
    // Local sources that are not an agent's view: one group "On this Mac" (never in a started chat of another account).
    if (chatId === null) {
      const locals = handoff ? [] : groups.flatMap((g) => shownAccounts(g)).filter((a) => isLocalAccount(a.profile) && !taken.has(a.id) && a.agent === currentAgent);
      const [first, ...rest] = locals;
      if (first) out.push({ key: 'local', label: C.localGroup, local: true, account: first, extra: rest, mark: first });
    }
    // the agent in use is listed first (its models are what a person came for), the others follow in rail order.
    const own = (v: { account: SwitchAccount; extra: SwitchAccount[] }) => [v.account, ...v.extra].some((a) => a.id === currentId);
    return [...out.filter(own), ...out.filter((v) => !own(v))];
  }, [groups, chatId, currentId, hiddenPref, suggested, acctSig, handoff, handoffAgent]); // eslint-disable-line react-hooks/exhaustive-deps
  // with an empty search the list opens on Starred, then Recent (both across the agents listed: a started chat lists its own agent only), then one group per agent.
  const topSections: RowSection[] = useMemo(() => {
    if (searching) return [];
    const keep = (r: PickRow) => passes(r, { include: [], hidden: hiddenPref }, accountOf);
    const listed = groups.filter((g) => agentViews.some((v) => v.key === groupKey(g) || (v.key === 'local' && shownAccounts(g).some((a) => isLocalAccount(a.profile)))));
    const taken = new Set<string>();
    // ticket 1698: Starred is the stars of the CLI in use only (a draft: the one on the CLI chip).
    // ticket 1857: handing a chat over lists the target agent's stars and recent models first, like the agent's own picker (`listed` is only that agent then).
    const own = handoff ? listed : listed.filter((g) => g.accounts.some((a) => a.id === currentId));
    const forAccount = handoff ? (agentViews[0]?.account.id ?? null) : currentId;
    const stars = favouriteRows(rowsBy, own, starred, forAccount).filter((r) => keep(r) && !taken.has(r.key) && (taken.add(r.key), true)).slice(0, MODEL_SWITCHER.starredAcross);
    const lately = recentRows(rowsBy, listed, recent, forAccount, new Set(stars.map((r) => r.key)), MODEL_SWITCHER.recentAcross + stars.length).filter(keep).slice(0, MODEL_SWITCHER.recentAcross);
    return [...(stars.length > 0 ? [{ id: 'starred', label: C.starredHeading, rows: stars }] : []), ...(lately.length > 0 ? [{ id: 'recent', label: C.recentHeading, rows: lately }] : [])];
  }, [searching, handoff, hiddenPref, rowsBy, groups, agentViews, starred, recent, currentId]); // eslint-disable-line react-hooks/exhaustive-deps
  // a long agent list (OpenCode) is provider, then model: each provider is one line that opens in place; the one holding the model in use starts open.
  const [providerToggled, setProviderToggled] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const toggleProvider = (key: string, to: boolean) => setProviderToggled((m) => new Map(m).set(key, to));
  /** Cursor's own price groups stay headings of their own (Included in your plan, Billed per token); every other section is one list under the agent. */
  const priceGroups: readonly string[] = [MODELS.cursorGroups.included, MODELS.cursorGroups.billed];
  const viewRows = (a: SwitchAccount): PickRow[] => rowsBy.get(a.id) ?? [];
  /** Ticket 1752: a local model's `hf.co/org/name` is a path, not a provider heading. */
  const notProvider = (r: PickRow): boolean => isLocalRow(r, accountOf(r.accountId));
  /** v5: the agent's panel opens on its few newest models; "All N models" opens the whole list in place. */
  const sections: RowSection[] = useMemo(() => {
    if (searching) return splitByProvider(groupResults(searchResult.shown, multi), notProvider);
    const above = new Set(topSections.flatMap((x) => x.rows.map((r) => r.key)));
    const out: RowSection[] = [...topSections];
    for (const v of agentViews) {
      const accts = [v.account, ...v.extra];
      const compact = !expandedGroups.has(v.key) && accts.some((a) => viewRows(a).length > COMPACT_MAX);
      let first = true;
      const add = (label: string, rows: PickRow[], isCompact: boolean) => {
        const kept = rows.filter((r) => !above.has(r.key));
        if (kept.length === 0) return;
        const same = out.find((x) => x.label === label && x.id.startsWith('agent:'));
        if (same) { same.rows.push(...kept.filter((r) => !same.rows.some((y) => y.key === r.key))); return; } // one heading per agent (and per price group)
        out.push({ id: first ? `agent:${v.key}` : `agent:${v.key}:${out.length}`, label, rows: kept, ...(isCompact ? { compact: true } : {}) });
        first = false;
      };
      if (compact) { add(v.label, accts.flatMap((a) => compactRows(viewRows(a), menus.get(a.id)!, isCur, COMPACT_MAX)), true); continue; }
      // a long list, opened, reads provider then model (collapsed providers are one line each).
      const long = accts.length === 1 && !v.local ? providerRows(viewRows(accts[0]!).filter((r) => !above.has(r.key) || isCur(r)), v.key, v.label, accts[0]!.id, MODEL_SWITCHER.providerGroupMin,
        (provider) => { const hk = `provider:${v.key}:${provider}`; return providerToggled.get(hk) ?? viewRows(accts[0]!).some((r) => isCur(r) && (providerSplit(r)?.provider ?? v.label) === provider); },
        (() => { const c = viewRows(accts[0]!).find((r) => isCur(r)); return c ? providerSplit(c)?.provider ?? null : null; })()) : null;
      if (long && expandedGroups.has(v.key)) { add(v.label, long, false); continue; }
      // A short or opened list is drawn whole, in the agent's own sections (Included / Billed, Latest / Older...), each under the agent's heading.
      for (const a of accts) for (const sec of sectionsOf(a, menus.get(a.id)!, { latestFirst, stats, sort, pinned: starsOf(starred, a.agent), recent })) add(priceGroups.includes(sec.label) ? `${v.label} \u00b7 ${sec.label}` : v.label, sec.rows, false);
    }
    return splitByProvider(out, notProvider);
  }, [searching, searchResult, topSections, agentViews, rowsBy, menus, expandedGroups, providerToggled, current, resolved, latestFirst, stats, sort, starred, recent]); // eslint-disable-line react-hooks/exhaustive-deps
  // ticket 1707: All / Starred / Local, each offered only when this harness has such models (never a made-up tag or price).
  const [show, setShow] = useState<'all' | 'starred' | 'local' | 'uncensored'>('all');
  const ownRows = useMemo(() => agentViews.flatMap((v) => [v.account, ...v.extra]).flatMap((a) => rowsBy.get(a.id) ?? []), [agentViews, rowsBy]);
  const showOptions = useMemo(() => {
    const out: { value: 'all' | 'starred' | 'local' | 'uncensored'; label: string }[] = [];
    const starredHere = ownRows.some((r) => !r.auto && isStarred(r));
    const localHere = ownRows.some((r) => isLocalRow(r, accountOf(r.accountId)));
    const uncensoredHere = ownRows.some((r) => isUncensoredRow(r)); // Ticket 1700: only when Venice's own list marked a model uncensored
    // ticket 1830: no All / Starred tabs (the Starred section is at the top of the list); the tabs stay only for Local and Uncensored.
    if (localHere || uncensoredHere) out.push({ value: 'all', label: PICK.filterAll });
    if (localHere) out.push({ value: 'local', label: PICK.filterLocal });
    if (uncensoredHere) out.push({ value: 'uncensored', label: PICK.filterUncensored });
    return out;
  }, [ownRows, starred]); // eslint-disable-line react-hooks/exhaustive-deps
  const showing = showOptions.some((o) => o.value === show) ? show : 'all';
  // ticket 1906: "Try with another model" lists the others only: the model that just failed is no choice there.
  const sending = useSwitcher((s) => s.resend !== null);
  const shownSections: RowSection[] = useMemo(() => {
    if (sending) return sections.map((x) => ({ ...x, rows: x.rows.filter((r) => r.header !== undefined || !isCur(r)) })).filter((x) => x.rows.length > 0);
    if (showing === 'all' || searching) return sections;
    const keep = (r: PickRow) => r.header === undefined && (showing === 'starred' ? !r.auto && isStarred(r) : showing === 'uncensored' ? isUncensoredRow(r) : isLocalRow(r, accountOf(r.accountId)));
    const rows = ownRows.filter(keep);
    return rows.length > 0 ? splitByProvider([{ id: `show:${showing}`, label: showing === 'starred' ? PICK.filterStarred : showing === 'uncensored' ? PICK.filterUncensored : PICK.filterLocal, rows }], notProvider) : [];
  }, [showing, searching, sections, ownRows, starred, sending]); // eslint-disable-line react-hooks/exhaustive-deps
  const visible = useMemo(() => shownSections.flatMap((s) => s.rows), [shownSections]);
  /** The models of the list as drawn (provider lines are not models): ⌘1–⌘9 count these. */
  const modelRows = useMemo(() => visible.filter((r) => r.header === undefined), [visible]);
  const currentKey = visible.find((r) => isCur(r))?.key ?? null;
  const [active, setActive] = useState<string | null>(null);
  // ticket 1370: the app tooltip follows the keyboard (rows never take focus); the pointer shows it on hover itself.
  const [keyNav, setKeyNav] = useState(false);
  const [touched, setTouched] = useState(false);
  // The highlight starts on the model in use (or the first row) and follows every new list.
  useEffect(() => { setActive((a) => (a && visible.some((r) => r.key === a) ? a : (useSwitcher.getState().resend ? visible.find((r) => r.header === undefined && !r.auto && r.key !== currentKey)?.key : null) ?? currentKey ?? visible[0]?.key ?? null)); }, [visible, currentKey]);
  const activeRow = visible.find((r) => r.key === active);
  const activeAccount = accounts.find((a) => a.id === activeRow?.accountId) ?? railAccount ?? accounts.find((a) => a.id === currentId);

  const search = useRef<HTMLInputElement>(null);
  // Focus lands in the search field when the panel opens (and again when it is asked to open while open).
  useEffect(() => { search.current?.focus(); }, [nonce]);

  // ---------- picking ----------
  const [askBilled, setAskBilled] = useState<{ row: PickRow; effort: string | null } | null>(null);
  const [askMetered, setAskMetered] = useState<{ profile: Profile; row: PickRow | null; effort: string | null } | null>(null);
  const [carry, setCarry] = useState<{ row: PickRow; account: SwitchAccount; effort: string | null } | null>(null);
  const surface = useIdx((s) => s.draft.surface);
  /** ticket 476: a new chat that opens in a terminal dims the agents that cannot start there. */
  const chatOnly = (a: SwitchAccount): boolean => chatId === null && surface === 'terminal' && a.agent !== currentAgent && !TERMINAL_START_CLIS[a.agent];
  const plan = (a: SwitchAccount): SwitchPlan => chatOnly(a) ? { kind: 'blocked', reason: PICK.noTerminal(a.cliName) } : planSwitch({ hasChat: chatId !== null, currentAccountId: currentId, currentAgent, ...(currentAgent === 'acp' ? { currentAcpId: currentProfile?.config?.acpAgentId ?? null } : {}), target: a, ready: !notReady.includes(a.agent as never), hasMessages });
  const done = () => { close(); focusComposer(); };
  const remember = (id: string) => {
    const cur = usePrefs.getState().recentModelIds.filter((x) => x !== id);
    usePrefs.getState().update({ recentModelIds: [id, ...cur].slice(0, MODEL_MENU.copy.recentMax) });
  };
  // Ticket 1388: a pick updates the tick and the Effort row and the menu stays open (effort is next); only a click or Enter on the model already in use,
  // a double click, Esc or a click outside closes it. `shut` closes at once (the ⌘ number keys).
  // ticket 1906: opened by "Try with another model" (never by the model chip or its key): the pick also sends, once, and only when the agent took the model.
  const resend = useSwitcher((s) => (s.resend !== null && s.resend.sessionId === chatId ? s.resend : null));
  const sa = useSessionActions();
  const setAndSend = (value: string, after: (ok: boolean) => unknown): void => {
    const again = resend !== null && value !== current ? resend : null;
    if (again) done(); // closes the list first: a second click cannot send twice
    void actions.setModel(value).then(async (ok) => {
      await after(ok);
      if (!ok || !again) return;
      if (again.unsentId !== undefined) await actions.retryOutgoing(again.sessionId, again.unsentId);
      else if (again.carryOn || again.promptId === null) await sa.continueTurn(again.sessionId);
      else await sa.retryPrompt(again.sessionId, again.promptId);
    });
  };
  const applyHere = (row: PickRow, effort: string | null, shut = false) => {
    const menu = menus.get(row.accountId)!;
    const value = row.auto ? menu.auto.value : row.value;
    if (needsBilledConfirm(menu, value, projectId)) { setAskBilled({ row, effort }); return; }
    remember(value);
    setAndSend(value, () => (effort !== null ? actions.setChatOptions({ effort: effort === 'default' ? null : effort as never }) : undefined));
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
  // ticket 1697: a model picked while handing the chat over: a new chat draft in this project on that agent and model, the brief in its box.
  const pickHandoff = async (row: PickRow) => {
    const a = accounts.find((x) => x.id === row.accountId);
    if (!a || !chatId) return;
    const p = plan(a);
    if (p.kind === 'blocked') { toast({ title: p.reason }); return; }
    try {
      const ok = await startFork(client, actions, store, chatId, a.id, row.auto ? null : row.value);
      if (ok) { close(); takeText(); }
    } catch (e) {
      toast({ title: C.continueElsewhere.failed, description: errorMessage(e), tone: 'error' });
    }
  };
  // ticket 1697: the Agent switch on a new chat: the draft moves to that agent (the list then opens on its models, the agent in use first).
  const switchDraftAgent = (g: AgentGroup) => {
    const a = viewAccount(g) ?? g.accounts[0];
    if (!a || a.id === LOCAL_OFFER_ID) return;
    const p = plan(a);
    if (p.kind === 'blocked') { toast({ title: p.reason }); return; }
    setQuery('');
    if (a.id !== currentId) {
      if (a.metered && !consentedIn(a.profile, projectId) && store.getState().draft.consentFor !== a.id) { setAskMetered({ profile: a.profile, row: null, effort: null }); return; }
      actions.setDraftProfile(a.id);
    }
    search.current?.focus();
  };
  const choose = (row: PickRow, effort: string | null = null, shut = false) => {
    setTouched(false);
    if (row.header) { toggleProvider(row.key, !row.header.open); return; }
    if (row.accountId === LOCAL_OFFER_ID) { void adoptOffer(row, effort); return; }
    if (handoff && chatId) { void pickHandoff(row); return; }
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
    const agent = groupOfAccount(row.accountId)?.agent;
    if (agent) toggleStarOf(agent, row.value);
  };
  // ⌘1–⌘9 pick the first nine rows as drawn; the app's project switch yields while the tray is open.
  const setSlot = useSwitcher((s) => s.setSlot);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  useEffect(() => {
    setSlot((i) => { const r = visibleRef.current.filter((x) => x.header === undefined)[i]; if (r) choose(r, null, true); });
    return () => setSlot(null);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  const [menu, setMenu] = useState<null | { kind: 'filter' }>(null);
  const cmdHeld = useCmdHeld(STRIP_SLOTS.holdMs);
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setKeyNav(true); setTouched(true); setActive(moveHighlight(visible, active, e.key === 'ArrowDown' ? 1 : -1)); return; }
    if (e.key === 'Enter') { e.preventDefault(); if (activeRow) choose(activeRow); return; }
    // on a provider line, → opens and ← closes it (only while the search is empty, so the caret keeps its keys).
    if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && query === '' && activeRow?.header) { e.preventDefault(); toggleProvider(activeRow.key, e.key === 'ArrowRight'); return; }
    if ((e.metaKey || e.ctrlKey) && /^[1-9]$/.test(e.key)) { e.preventDefault(); e.stopPropagation(); const r = modelRows[Number(e.key) - 1]; if (r) choose(r, null, true); return; }
  };
  const onRootKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape' && menu) { e.preventDefault(); e.stopPropagation(); setMenu(null); return; }
    if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); done(); }
  };

  // One quiet status line: the first list still loading, refreshing or old (the chat's own account first).
  const railStatus = query === '' ? (railAccount ? statusLine(railAccount.id) : null) ?? agentViews.flatMap((v) => [v.account, ...v.extra]).reduce<{ text: string; busy: boolean } | null>((found, a) => found ?? (a.id !== railAccount?.id ? (([st]) => (st?.busy ? st : null))([statusLine(a.id)]) : null), null) : null;
  const railPlan = railAccount ? plan(railAccount) : null;
  // A Gemini account can take a model id it does not list (checked by the agent, saved on the account); added and removed here.
  const customAccount = railAccount && railAccount.agent === 'gemini' ? railAccount.profile : undefined;
  const [customOpen, setCustomOpen] = useState(false);
  const usedLines = useUsedModelEntries(chatId).flatMap((e) => (e.kind === 'label' ? [e.label] : []));

  // ---------- ticket 1573: the effort panel beside the list, for the highlighted model (else the one in use) when it takes effort ----------
  const selectedRow = useMemo(() => allRows.find((r) => isCur(r)), [allRows, currentId, current, resolved, menus]); // eslint-disable-line react-hooks/exhaustive-deps
  // The model in use until the pointer or the arrow keys move the highlight; a pick puts it back on the model in use.
  const effortRow = touched ? activeRow ?? selectedRow : selectedRow ?? activeRow;
  const effortAccount = accounts.find((x) => x.id === effortRow?.accountId);
  const effortInfo = effortRow ? modelInfoOf(effortRow, modelsOf(effortRow.accountId)) : undefined;
  const effortOptions = effortRow && effortAccount ? optionsFor(effortAccount.cli, effortInfo, loadedOf(effortRow.accountId)) : { kind: 'none' as const };
  const savedEffort = useIdx((s) => (chatId ? s.sessions[chatId]?.chatOptions?.effort : s.draft.chatOptions?.effort));
  const shownEffort = effortRow && isCur(effortRow) ? effortShown(effortOptions, savedEffort) : undefined;
  const activePlan = activeAccount ? plan(activeAccount) : null;
  const mode = useIdx((s) => (chatId ? s.sessions[chatId]?.permissionMode : null) ?? s.draft.mode);

  // The chat's model when it is an older one of its family is tagged Older (it stays ticked, never hidden).
  const olderValues = useMemo(() => new Set(latestFirst && currentId && menus.get(currentId) ? splitLatest(menus.get(currentId)!).more.map((r) => r.value) : []), [latestFirst, currentId, menus]);
  const tagsOf = (r: PickRow): string[] => [...r.tags, ...(r.accountId === currentId && r.value === current && olderValues.has(r.value) ? [MODEL_MENU.copy.olderTag] : [])];
  const across = searching || agentViews.length > 1;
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
  // Ticket 1674: in an agent that offers other companies' models (OpenCode, Cursor) a model row shows the model's company; a model nobody can name
  // gets the neutral mark when it names a provider, and the agent's own mark only when it is the agent's own.
  const multiCompany = (r: PickRow): boolean => !r.header && PROVIDER_MARK_COPY.multiCompanyAgents.includes(r.agent);
  const rowMark = (r: PickRow): ReactNode => {
    if (!multiCompany(r)) return <AgentMark agent={r.agent} mark={r.mark} />;
    const ps0 = providerSplit(r);
    const ps = ps0 && ps0.provider.toLowerCase() === r.cliName.toLowerCase() ? null : ps0; // "OpenCode/Beam Free" is the agent's own model
    const res = resolveProviderMark({ provider: ps?.provider, model: r.value });
    return res.known || ps ? <ProviderMark provider={ps?.provider} model={r.value} name={ps?.name ?? r.label} /> : <AgentMark agent={r.agent} mark={r.mark} />;
  };
  // ticket 1860: aliases that moved on since a picker was last looked at.
  const listed = agentViews.flatMap((v) => [v.account, ...v.extra]);
  const notices = useMovedNotices(seenModels, listed.filter((a) => a.cli === 'claude').map((a) => ({ id: a.id, name: multi(a.agent) ? a.short ?? a.label : undefined })));
  // ticket 1860: a signed-out account of an agent listed here stays in the picker, with its Sign in.
  const signedOut = searching ? [] : groups.filter((g) => agentViews.some((v) => v.key === groupKey(g))).flatMap((g) => g.accounts)
    .filter((a) => accountSignedOut(signStatus[a.id], usage[a.id]) && kindInfo(a.profile).signIn);
  const signIn = (p: Profile) => { close(); actions.openSettings('profiles'); startSignIn(client, p); };

  const options: ListboxOption[] = visible.map((r) => {
    if (r.header) {
      const H = r.header;
      return {
        id: r.key, label: H.provider, fit: 'model' as const, group: shownSections.find((sec) => sec.rows.includes(r))?.label ?? '',
        tip: H.open ? C.providerShut(H.provider) : C.providerOpen(H.provider), meta: C.providerRow(H.count),
        // Ticket 1674: the provider line carries the provider's own company mark, never the agent's.
        icon: (
          <span className="inline-flex items-center gap-1">
            {H.open ? <ChevronDown aria-hidden className="size-icon-sm" /> : <ChevronRight aria-hidden className="size-icon-sm" />}
            {H.provider.toLowerCase() === r.cliName.toLowerCase() ? <AgentMark agent={r.agent} mark={r.mark} /> : <ProviderMark provider={H.provider} name={null} />}
          </span>
        ),
      };
    }
    const section = shownSections.find((sec) => sec.rows.includes(r));
    const keys = cmdHeld && r.header === undefined ? shortcutOf(modelRows.indexOf(r)) : undefined;
    // Ticket 1370: across agents, a signed-out or full account still shows its models, marked (never hidden).
    const acct = accountOf(r.accountId);
    // A dimmed row always says why, also in its agent's own group (a terminal draft and an agent that is chat view only).
    const flag = !acct ? '' : chatOnly(acct) ? PICK.chatOnly : !across ? '' : plan(acct).kind === 'blocked' ? C.notReady : acct.limit.tone === 'limited' ? limitShort(acct.limit).text : '';
    const tags = [...tagsOf(r), ...(flag ? [flag] : [])];
    const starred = !r.auto && isStarred(r);
    // Ticket 1388: inside an agent's own section the agent's name is the heading, so "OpenCode/Beam Free" reads "Beam Free"; the mixed top sections and search keep it.
    const ownSection = !searching && section !== undefined && section.id.startsWith('agent:');
    // under its provider line a model is named without the provider.
    const shortName = (name: string): string => { const n = ownSection ? dropAgentPrefix(name, r.cliName) : name; const ps = (ownSection && section?.rows.some((x) => x.header !== undefined)) || section?.provider !== undefined ? providerSplit({ ...r, label: n }) : null; return ps ? ps.name : n; };
    const label = shortName(rowLabel(r, section?.compact === true));
    const version = acct?.cli === 'claude' ? besideAlias(label, r.auto ? menus.get(r.accountId)!.auto.value : r.value, seenModels[r.accountId]) : null;
    const meta = venicePrice(r) ?? factsOf(r);
    const company = multiCompany(r) ? resolveProviderMark({ provider: providerSplit(r)?.provider, model: r.value }).company : null;
    const tip = [company ? `${company} \u00b7 ${label}` : label, !r.auto && r.value !== label ? r.value : null, r.description, r.facts, ...veniceHover(r), multi(r.agent) ? agentAccountName(r.cliName, r.accountLabel, ' \u00b7 ') : r.cliName].filter(Boolean).join('\n');
    const open = keyNav && active === r.key && (r.value.length > label.length || label.length > MODEL_SWITCHER.openRowChars);
    return {
      id: r.key,
      label, fit: 'model' as const,
      ...(version ? { suffix: version } : {}),
      // The keyboard on a long row: the whole name on a wrapped second line, so it can be read without a pointer (and no tooltip over the rows above).
      ...(open ? { second: { text: r.auto ? (r.description ?? '') : r.value, wrap: true } } : { tip }),
      ...(section?.label ? { group: section.label } : {}),
      // the agent's mark sits once on its group heading; a row repeats it only where the section mixes agents (search) or companies
      ...(!across && !multiCompany(r) ? {} : ownSection && !multiCompany(r) ? {} : { icon: rowMark(r) }),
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
  const levels = effortOptions.kind === 'effort' ? effortOptions.levels : [];
  const mark = (agent: AgentChoice, markText?: string): ReactNode => (agent === 'acp' ? <AgentMark agent={agent} mark={markText} /> : <CliMark agent={agent} always surface="panel" bare />);
  const viewOfSection = (id: string | undefined) => (id?.startsWith('agent:') ? agentViews.find((x) => id === `agent:${x.key}` || id.startsWith(`agent:${x.key}:`)) : undefined);
  const groupIconOf = (group: string): ReactNode => {
    if (group === C.starredHeading) return <Star aria-hidden className="size-icon-sm" />;
    if (group === C.recentHeading) return <Clock aria-hidden className="size-icon-sm" />;
    const sec = shownSections.find((x) => x.label === group);
    const v = viewOfSection(sec?.id);
    if (v?.local) return <Laptop aria-hidden className="size-icon-sm" />;
    const row = sec?.rows[0];
    return row ? mark(row.agent, row.mark) : null;
  };
  const groupActionOf = (group: string): ReactNode => {
    if (searching) return null;
    const sec = shownSections.find((x) => x.label === group);
    const v = viewOfSection(sec?.id);
    if (!v || sec?.id !== `agent:${v.key}`) return null; // the action sits on the agent's first heading only
    const total = [v.account, ...v.extra].reduce((n, a) => n + viewRows(a).length, 0);
    if (total <= COMPACT_MAX) return null;
    const open = expandedGroups.has(v.key);
    const flip = () => { setExpandedGroups((cur) => { const next = new Set(cur); if (open) next.delete(v.key); else next.add(v.key); return next; }); search.current?.focus(); };
    return <Button variant="quiet" size="sm" {...(open ? { 'data-switch-fewer': '' } : { 'data-switch-all': '' })} onClick={flip}>{open ? C.fewerModels : C.allModels(v.label)}</Button>;
  };
  // Tickets 1379, 1388: a menu, not a panel, and it never changes size while it is open. One width; one height, fixed when it opens: at most 440 px, never
  // more than half the window, nor more than the room beside the chip. The list scrolls inside; the Effort row under it is always there.
  const contentW = S.menuWidthPx;
  const panelW = `min(calc(100vw - ${2 * layoutMargin}px), ${contentW}px)`;
  const [boxPx] = useState(() => {
    // The menu opens above the composer box (a started chat), so the room is what is above the whole box, not above the chip inside it.
    const box = (chatId === null ? anchorRef.current : anchorRef.current?.closest('form') ?? anchorRef.current)?.getBoundingClientRect();
    const room = box && typeof window !== 'undefined' ? Math.max(0, chatId === null ? window.innerHeight - box.bottom : box.top) - layoutMargin : null;
    // the list grows to the room beside the chip (capped at menuMaxVh of the window below); `menuMaxHeightPx` is only the fallback when the room is unknown
    return Math.max(S.menuChromePx + S.menuEffortPx + 96, room !== null && room > 0 ? room : S.menuMaxHeightPx);
  });
  // The popover itself holds the menu to the room it was placed in (below the top bar, above the composer box): the box never asks for more, so the effort line is never cut off.
  const [fitPx, setFitPx] = useState<number | null>(null);
  const boxH = `min(${boxPx}px, ${S.menuMaxVh}vh${fitPx !== null ? `, ${fitPx}px` : ''})`;
  // Ticket 1388: the height is the content's (never a blank band under the last row), capped at the maximum, measured once the lists are in (or after a
  // short wait) and then kept while the menu is open: a shorter filter does not shrink it, a longer list scrolls.
  const trayRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (fitPx !== null) return;
    const mh = parseFloat((trayRef.current?.closest('[data-kit="popover"]') as HTMLElement | null)?.style.maxHeight ?? '');
    if (Number.isFinite(mh) && mh > 0) setFitPx(Math.floor(mh));
  });
  const [frozenH, setFrozenH] = useState<number | null>(null);
  const measure = () => { const h = trayRef.current?.getBoundingClientRect().height ?? 0; if (h > 0) setFrozenH(Math.ceil(h)); };
  const everyLoaded = accounts.length > 0 && accounts.every((a) => loadedOf(a.id));
  useLayoutEffect(() => { if (frozenH === null && everyLoaded && visible.length > 0) measure(); }); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const t = window.setTimeout(measure, 700); return () => window.clearTimeout(t); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const hiddenGroups = groups.filter((g) => shownAccounts(g).length === 0);
  const hiddenCount = hiddenPref.length;
  const filtersOn = quick.length > 0 || hiddenCount > 0;
  const toggleInclude = (key: string) => { const pf = usePrefs.getState(); pf.update({ pickerInclude: toggleKey(pf.pickerInclude, key) }); setReveal(false); };
  const hasLocal = allRows.some((r) => isLocalRow(r, accountOf(r.accountId)));
  const hasFull = accounts.some((a) => !hasQuota(a));
  // ---------- the filter button's menu, or a chip's own menu (a list in place under the chips) ----------
  const tick = (on: boolean) => (on ? <Check aria-hidden className="size-icon-sm text-foreground" /> : null);
  const menuLabel = C.filterLabel;
  const metered = accounts.find((a) => a.id === currentId)?.metered ?? false;
  const pinnable = chatId === null && projectId !== null && currentProfile !== undefined && currentProfile !== null;
  const menuOptions: ListboxOption[] = [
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
  useEffect(() => { if (menu) { setMenuActive(menuOptions.find((o) => !o.disabled)?.id ?? null); document.getElementById(`${listId}-scope`)?.focus(); } }, [menu?.kind]); // eslint-disable-line react-hooks/exhaustive-deps
  const pickMenu = (id: string) => {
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
  // A long list (the agent has more models than the opening view shows) gets the whole room at once, so "All N models" never meets a box cut to the few rows it opened with.
  // The box takes the whole room only once a long list is opened with "All N models" (or searched); the opening view is as tall as its rows.
  const roomy = (searching || expandedGroups.size > 0) && agentViews.some((v) => [v.account, ...v.extra].reduce((n, x) => n + viewRows(x).length, 0) > COMPACT_MAX);
  const trayStyle = { width: panelW, ...(roomy ? { height: boxH } : frozenH !== null ? { height: `min(${frozenH}px, ${boxH})` } : { maxHeight: boxH }) };
  return (
    <>
      <KitPopover open={!dialogOpen} onOpenChange={(o) => { if (!o) done(); }} anchorRef={anchorRef} label={C.label} side={chatId === null ? 'bottom' : 'top'} align="end" fromAnchor
        initialFocusRef={search} className="overflow-y-hidden p-0">
        <div id={trayId(scope)} data-model-tray data-menu-width={contentW} data-menu-height={frozenH ?? boxPx} ref={trayRef} style={trayStyle} className="flex max-w-full flex-col text-foreground" onKeyDown={onRootKey}>
          <div className="shrink-0 border-b border-border px-1 pt-1">
            {/* ticket 1697: the agent is its own choice: one button per agent on this Mac (a new chat), or per OTHER agent (Continue in another agent). */}
            {handoff ? (
              <div role="toolbar" aria-label={C.agentSwitch.label} data-agent-switch data-testid="agent-switch" className="flex flex-wrap items-center gap-1 px-1 pb-1">
                {handoff ? <span data-handoff-heading className="w-full truncate type-meta text-muted-foreground">{C.continueElsewhere.heading(session?.title ?? '')}</span> : <span className="type-meta text-muted-foreground">{C.agentSwitch.label}</span>}
                {(handoff ? handoffGroups : groups.filter((g) => shownAccounts(g).length > 0 || g.accounts.some((a) => a.id === currentId))).map((g) => {
                  const on = handoff ? groupKey(g) === handoffAgent : groupKey(g) === ownGroupKey;
                  return (
                    <Button key={groupKey(g)} variant="quiet" size="sm" aria-pressed={on} data-agent-option={groupKey(g)} data-testid={`agent-switch-${groupKey(g)}`}
                      onClick={() => { if (handoff) { setHandoffKey(groupKey(g)); setQuery(''); search.current?.focus(); } else switchDraftAgent(g); }}
                      className={cn('gap-1.5', on && 'font-medium text-foreground')}>
                      {mark(g.agent, g.accounts[0]?.mark)}{g.name}
                    </Button>
                  );
                })}
                {handoff && handoffGroups.length === 0 ? <span className="type-meta text-muted-foreground">{C.continueElsewhere.none}</span> : null}
                {handoff ? <Button variant="quiet" size="sm" data-handoff-back onClick={() => { setHandoff(false); setQuery(''); }}>{C.continueElsewhere.back}</Button> : null}
              </div>
            ) : null}
            {resend ? <p data-pick-sends className="px-2 pb-1 pt-0.5 type-meta text-muted-foreground">{resend.unsentId === undefined && (resend.carryOn || resend.promptId === null) ? REFUSAL.pickCarriesOn : REFUSAL.pickSends}</p> : null}
            <div data-model-scope className="relative flex items-center gap-1">
              <div className="min-w-0 flex-1"><SearchField size="sm" value={query} onValueChange={(v) => { setQuery(v); }} label={C.searchLabel} placeholder={C.searchPlaceholder}
              className="border-0 has-[:focus-visible]:outline-0" inputRef={search} onKeyDown={onKey} inputProps={{ 'data-model-search': '' } as never} listbox={{ expanded: true, controls: listId, activeId: active ? `${listId}-opt-${active}` : null, combobox: true }} /></div>
              <IconButton size="sm" variant="quiet" label={C.filterLabel} aria-expanded={menu?.kind === 'filter'} aria-pressed={filtersOn} data-scope-filter className="relative shrink-0"
                onClick={() => setMenu(menu?.kind === 'filter' ? null : { kind: 'filter' })}>
                <SlidersHorizontal />
                {filtersOn ? <span aria-hidden className="absolute right-0.5 top-0.5 size-1.5 rounded-full bg-primary" /> : null}
              </IconButton>
            </div>
            {showOptions.length > 1 && !handoff && !resend ? (
              <div data-model-show className="px-1 pb-1"><Segmented size="xs" label={PICK.filterLabel} value={showing} onValueChange={(v) => { setShow(v); search.current?.focus(); }} options={showOptions.map((o) => ({ ...o, testId: `model-show-${o.value}` }))} /></div>
            ) : null}
            {/* The filter button's menu opens in place under the search (part of the menu, never a second layer). */}
            {menu ? (
              <div data-scope-menu={menu.kind} className="border-t border-border pb-1">
                <Listbox id={`${listId}-scope`} tabIndex={0} label={menuLabel} options={menuOptions} activeId={menuActive}
                  onActiveChange={setMenuActive} onSelect={pickMenu} onKeyDown={onMenuKey} emptyText="" className="outline-none" />
              </div>
            ) : null}
          </div>
          <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div data-model-scroll className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain scroll-pb-3 pb-3" onDoubleClick={(e) => { if ((e.target as HTMLElement).closest('[role=option]')) done(); }}>
            {railAccount && !searching && chatId !== null && railPlan?.kind === 'blocked' ? (
              <div data-switch-blocked className="flex flex-wrap items-center gap-x-2 px-2.5 pb-1 pt-1.5 type-meta text-muted-foreground">
                <span>{railPlan.reason}</span>
                <Button size="sm" variant="quiet" onClick={() => { close(); actions.openSettings('profiles'); }}>{C.blockedFix}</Button>
              </div>
            ) : null}
            {notices.map((n) => <p key={n.key} data-model-moved className="px-2.5 pt-1.5 type-meta text-muted-foreground">{n.text}</p>)}
            <Listbox id={listId} label={C.searchLabel} options={options} activeId={active} onActiveChange={(id) => { setKeyNav(false); setTouched(true); setActive(id); }}
              query={searching ? scopeQ.text : undefined} groupCounts={searching} tipActive={keyNav} groupIcon={groupIconOf} groupAction={groupActionOf}
              onSelect={(id) => { const r = visible.find((x) => x.key === id); if (r) choose(r); }}
              emptyText={!searching && !railAccount ? C.noFavourites : `${C.noMatchTry(scopeQ.text || query)} ${C.scopeTyped}`} />
            {searching && searchResult.left > 0 && !reveal ? (
              <p data-scope-more className="flex items-center gap-1 px-2.5 py-1 type-meta text-muted-foreground"><span>{C.scopeMore(searchResult.left)}</span><span aria-hidden>·</span>
                <Button variant="quiet" size="sm" data-scope-show onClick={() => { setReveal(true); search.current?.focus(); }}>{C.scopeShow}</Button></p>
            ) : null}
            {!searching && chatId === null && groups.some((g) => !g.ready) ? (
              <p data-not-ready className="flex flex-wrap gap-x-3 px-2.5 py-1.5 type-meta text-muted-foreground">
                {groups.filter((g) => !g.ready).map((g) => <span key={groupKey(g)} data-not-ready-agent={groupKey(g)}>{C.chipTip(g.name, C.notReady)}</span>)}
              </p>
            ) : null}
            {railStatus ? <p role="status" data-models-status className="flex items-center gap-2 px-2.5 py-1.5 type-meta text-muted-foreground">{railStatus.busy ? <span data-busy className="inline-flex size-icon-sm shrink-0 items-center justify-center"><Loader /></span> : null}<span>{railStatus.text}</span></p> : null}
            {customAccount && expandedGroups.has(agentViews.find((v) => v.account.id === customAccount.id)?.key ?? '') ? <div className="px-1 pb-1"><Button size="sm" variant="quiet" onClick={() => setCustomOpen(true)}>{MODELS.custom.menuItem}</Button></div> : null}
            {activeRow?.custom && customAccount && activeRow.accountId === customAccount.id ? (
              <div className="px-1 pb-1"><Button size="sm" variant="quiet" onClick={() => { void actions.saveCustomModels(customAccount.id, nextCustomList(savedCustomModels(customAccount), { remove: activeRow.value })); }}>{`${MODELS.custom.remove} ${activeRow.value}`}</Button></div>
            ) : null}
            {!handoff && activePlan?.kind === 'carry' ? <p className="px-2.5 pb-1.5 type-meta text-muted-foreground">{C.otherAgent(activeAccount!.cliName)}</p> : null}
            {rail === currentId && !searching && expandedGroups.has(agentViews.find((v) => v.account.id === railAccount?.id)?.key ?? '') && usedLines.length > 0 ? (
              <div data-used-models className="mt-1 flex flex-col gap-0.5 border-t border-border px-2.5 py-2 type-meta text-muted-foreground">
                {usedLines.map((l, i) => <span key={l} className={i === 0 ? 'font-medium' : undefined}>{l}</span>)}
              </div>
            ) : null}
          </div>
          </div>
          {/* ticket 1860: pinned under the list, never scrolled away. */}
          {signedOut.length > 0 ? (
            <div data-signed-out className="shrink-0 border-t border-border py-1">
              {signedOut.map((a) => (
                <div key={a.id} data-signed-out-account={a.id} className="flex min-w-0 items-center gap-2 px-2.5 py-1 text-sm">
                  <span className="flex min-w-0 items-center gap-2 opacity-(--idx-effect-disabled-opacity)">{mark(a.agent, a.mark)}<span className="truncate">{agentAccountName(a.cliName, a.short ?? a.label, ' \u00b7 ')}</span></span>
                  <span className="shrink-0 type-meta text-muted-foreground">{C.account.signedOut}</span>
                  <TextLink data-testid="picker-sign-in" className="ml-auto shrink-0" aria-label={`${ACCOUNTS.copy.signIn} ${a.label}`} onClick={() => signIn(a.profile)}>{ACCOUNTS.copy.signIn}</TextLink>
                </div>
              ))}
            </div>
          ) : null}
          {!handoff && !resend ? <TrayFoot choices={choices} missing={offered.missing} close={close} onHandOff={() => { setHandoff(true); setQuery(''); search.current?.focus(); }} /> : null}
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
        onConfirm={() => { const b = askBilled; setAskBilled(null); if (b) { confirmBilledModel(projectId, b.row.value); remember(b.row.value); setAndSend(b.row.value, () => undefined); done(); } }} />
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

/** A started chat with something said can be handed off (the hand-off pack needs a conversation). */
function useCanHandOff(chatId: string | null): boolean {
  return useIdx((s) => chatId !== null && ((s.messages[chatId] ?? []).some((m) => m.role === 'user') || s.sessions[chatId]?.providerSessionId !== undefined));
}

/** The room left on one account, every window it reports, resets on hover; `name` leads the line when several are listed. An account with no reading says nothing (never 0). */
function RoomLine({ profile, name }: { profile: Profile; name?: string | undefined }) {
  const usage = useAccountMeta((s) => s.usage[profile.id]);
  const status = useAccountMeta((s) => s.status[profile.id]);
  const chatId = useChatSessionId();
  const model = useIdx((s) => (chatId ? latestUsage(s.messages[chatId] ?? [])?.model ?? s.sessions[chatId]?.model ?? null : null));
  const now = useNow(usage ? USAGE_STRIP.tickMs : 0);
  if (capabilitiesOf(profile).usageStyle !== 'plan-windows' || accountSignedOut(status, usage)) return null;
  const refused = accountRefusal(usage);
  if (refused !== undefined) return <p data-tray-room className={cn('px-2.5 py-1 type-caption font-normal', limitTextTone('reached'))}>{ACCOUNT_REFUSED.hover(profile.label, refused)}</p>;
  const windows = limitView(usage, now, { model }).windows.filter((w) => w.used !== undefined);
  if (windows.length === 0) return null;
  // One low window colours the whole line: it is the account that is short, seen before the chat is moved to it.
  const states = windows.map((w) => limitBarOf(w).state);
  const tone = states.includes('reached') ? 'reached' : states.some((x) => x !== 'ok') ? 'near' : undefined;
  return (
    <p data-tray-room aria-label={CONTEXT_RING.limits} className={cn('flex flex-wrap items-center gap-x-1.5 px-2.5 py-1 type-caption font-normal text-subtle-foreground', tone && limitTextTone(tone))}>
      {name ? <span className="w-full truncate sidebar-head">{name}</span> : null}
      {windows.map((w, i) => {
        const bar = limitBarOf(w);
        return (
          <Fragment key={w.id}>
            {i > 0 ? <span aria-hidden>·</span> : null}
            <Tooltip label={limitHoverText(w, now)}><span>{LIMIT_VIEW.copy.named(w.short, bar.figure, bar.state === 'reached')}{w.age ? ` \u00b7 ${w.age}` : ''}</span></Tooltip>
          </Fragment>
        );
      })}
    </p>
  );
}

/** ticket 1953: the foot of the one model list: the account (when this agent has several), effort, and the way to another agent. */
function TrayFoot({ choices, missing, close, onHandOff }: { choices: AccountChoices; missing: readonly AgentChoice[]; close: () => void; onHandOff: () => void }) {
  const actions = useActions();
  const { chatId, profile, profiles } = choices;
  const [accounts, setAccounts] = useState(false);
  const canHandOff = useCanHandOff(chatId);
  return (
    <div data-tray-foot className="shrink-0 border-t border-border py-1">
      {profile && accountControlShown(profiles, profile) ? (
        <>
          <Row variant="list" size="sm" title={PICK.accountLine(accountTag(profile, profiles) ?? profile.label)} onClick={() => setAccounts((o) => !o)}
            trailing={<ChevronDown aria-hidden className={cn('size-icon-sm', accounts && 'rotate-180')} />} trailingOnHover={false} controlProps={{ 'aria-expanded': accounts, 'data-tray-account': '' }} />
          {accounts ? <div className="max-h-56 overflow-y-auto"><AccountList choices={choices} onPicked={close} /></div> : null}
        </>
      ) : null}
      {/* The open account list says each one's room itself: said once. */}
      {profile && !accounts ? (accountControlShown(profiles, profile)
        ? [profile, ...siblingsOf(profile, profiles).filter((p) => p.id !== profile.id && !isLocalAccount(p))].map((p) => <RoomLine key={p.id} profile={p} name={accountTag(p, profiles) ?? p.label} />)
        : <RoomLine profile={profile} />) : null}
      <EffortRow />
      {chatId !== null ? (
        <Row variant="list" size="sm" title={PICK.continueElsewhere} disabled={!canHandOff} {...(canHandOff ? {} : { description: PICK.continueNothing })} onClick={onHandOff}
          controlProps={{ 'data-testid': 'hand-off-continue', 'data-continue-elsewhere': '' }} />
      ) : null}
      <Row variant="list" size="sm" title={PICK.addHarness} leading={<Plus aria-hidden className="size-icon-sm" />} onClick={() => { close(); actions.openSettings('profiles'); }}
        {...(missing.length > 0 ? { description: `${AGENT_PRESENCE.addAgentHint} ${missing.map((a) => AGENT_CHOICE_LABEL[a]).join(', ')}.` } : {})}
        controlProps={{ 'data-add-agent': '', 'data-testid': 'add-harness' }} />
    </div>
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

