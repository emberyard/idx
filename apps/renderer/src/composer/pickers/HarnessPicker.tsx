import { AGENT_CHOICE_LABEL, AGENT_PRESENCE, MODEL_SWITCHER, TERMINAL_START_CLIS } from '#config';
import { COMPOSER_PICKERS } from '@idx/protocol/config-pickers';
import { Check, ChevronRight, Clock, Pin, Plus } from 'lucide-react';
import { type ReactNode, useMemo, useState } from 'react';
import type { Profile } from '../../host/rpc';
import { useAccountMeta, whenText } from '../../accounts/meta';
import { useCliReadiness } from '../../home/cliReadinessStore';
import { cn } from '../../lib/cn';
import { useChatSessionId } from '../../store/chatScope';
import { useActions, useIdx, useIdxStore } from '../../store/context';
import { canStartInTerminal, chatCli, consentedIn, isAntigravityAgent } from '../../store/profiles';
import { usePrefs } from '../../theme/prefs';
import { Row, SearchField, Segmented, toast } from '../../ui';
import { AccountMark, type AccountChoices } from '../switcher/AccountChip';
import { isLocalAccount } from '../switcher/accountChoices';
import { useSwitcher } from '../switcher/ModelSwitcher';
import { agentGroups, pickerProfiles, planSwitch, type AgentGroup } from '../switcher/switcherModel';
import { usePickers } from './pickerState';

/**
 * ticket 1707: the Harness picker. A new chat: search when the list is long, Pinned (this project's pinned account), Recent (the chats used
 * last), the rest, folded into "N more" past a few; then "Opens as: Chat | Terminal" and "Add a harness". A started chat keeps its harness:
 * it says so and ends with Hand off (Continue in another harness…, Move to another account…).
 */
const P = COMPOSER_PICKERS;
const K = P.copy;

export const groupKey = (g: Pick<AgentGroup, 'agent' | 'acpId'>): string => g.acpId ?? g.agent;

export function useHarnessChoices() {
  const chatId = useChatSessionId();
  const session = useIdx((s) => (chatId ? s.sessions[chatId] : undefined));
  const profiles = useIdx((s) => s.profiles);
  const draftProfileId = useIdx((s) => s.draft.profileId);
  const projectId = useIdx((s) => s.activeProjectId);
  const surface = useIdx((s) => s.draft.surface);
  const usage = useAccountMeta((s) => s.usage);
  const notReady = useCliReadiness((r) => r.notSetUp);
  const [now] = useState(() => Date.now());
  const { profile, cli } = chatCli(profiles, session, draftProfileId);
  const offered = useMemo(() => pickerProfiles(profiles, profile?.id ?? null), [profiles, profile?.id]);
  const groups = useMemo(() => agentGroups(offered.shown.filter((p) => p.off !== true || p.id === profile?.id), usage, notReady, now, (at) => whenText(at, now), undefined, profiles),
    [offered, usage, notReady, now, profiles, profile?.id]);
  const own = groups.find((g) => g.accounts.some((a) => a.id === profile?.id));
  const agy = isAntigravityAgent(profile);
  const name = own?.name ?? (agy ? AGENT_CHOICE_LABEL.antigravity : AGENT_CHOICE_LABEL[cli]);
  return { chatId, session, profile, profiles, projectId, surface, cli, groups, own, agy, name, missing: offered.missing };
}
export type HarnessChoices = ReturnType<typeof useHarnessChoices>;

/** A started chat with something said can be handed off (the hand-off pack needs a conversation). */
export function useCanHandOff(chatId: string | null): boolean {
  return useIdx((s) => chatId !== null && ((s.messages[chatId] ?? []).some((m) => m.role === 'user') || s.sessions[chatId]?.providerSessionId !== undefined));
}

function HarnessRow({ g, current, onPick, meta, blocked }: { g: AgentGroup; current: boolean; onPick: () => void; meta: string; /** Why it cannot be picked here (dimmed, never hidden). */ blocked?: string | null }) {
  const first = g.accounts[0];
  const reason = !g.ready ? MODEL_SWITCHER.copy.notReady : blocked ?? null;
  return (
    <Row variant="selectable" size="sm" title={g.name} selected={current} disabled={reason !== null && !current} onClick={onPick}
      {...(reason ? { description: reason } : {})}
      leading={first ? <span aria-hidden className="contents"><AccountMark profile={first.profile} /></span> : undefined}
      meta={<span className="type-meta text-muted-foreground">{meta}</span>}
      trailing={current ? <Check aria-hidden data-selection-mark className="size-icon-sm text-foreground" /> : undefined} trailingOnHover={false}
      controlProps={{ role: 'radio', 'aria-checked': current, 'data-harness-row': groupKey(g), 'data-current': current ? '' : undefined }} />
  );
}

function Section({ label, icon, children }: { label: string; icon?: ReactNode; children: ReactNode }) {
  return (
    <div role="group" aria-label={label} className="flex flex-col">
      <p className="flex items-center gap-1.5 px-3 pb-0.5 pt-1.5 type-meta text-muted-foreground">{icon}{label}</p>
      {children}
    </div>
  );
}

/** The harness list (its own popover, or one column of the narrow panel). */
export function HarnessList({ scope, compact = false, onDone, choices, askMetered }: { scope: string; compact?: boolean; onDone: () => void; choices: AccountChoices; /** A metered account asks once; the question lives with the toolbar, so closing this list never drops it. */ askMetered: (p: Profile) => void }) {
  const h = useHarnessChoices();
  const actions = useActions();
  const store = useIdxStore();
  const defaultHere = usePrefs((p) => (h.projectId ? p.defaultAccountByProject[h.projectId] : undefined));
  const sessions = useIdx((s) => s.sessions);
  const modelCount = useIdx((s) => (h.profile && s.modelsAccount === h.profile.id ? s.models?.length ?? 0 : 0));
  const [query, setQuery] = useState('');
  const [all, setAll] = useState(false);
  const ownKey = h.own ? groupKey(h.own) : null;

  if (h.chatId !== null) return <StartedHarness h={h} scope={scope} onDone={onDone} choices={choices} />;

  const metaOf = (g: AgentGroup): string => (groupKey(g) === ownKey && modelCount > 0 ? K.models(modelCount) : K.accounts(g.accounts.length));
  const pick = (g: AgentGroup) => {
    const a = g.accounts.find((x) => x.id === defaultHere) ?? g.accounts.find((x) => !isLocalAccount(x.profile)) ?? g.accounts[0];
    if (!a) return;
    if (a.id === h.profile?.id || g.accounts.some((x) => x.id === h.profile?.id)) { onDone(); return; }
    const plan = planSwitch({ hasChat: false, currentAccountId: h.profile?.id ?? null, currentAgent: h.cli, target: a, ready: g.ready, hasMessages: false });
    if (plan.kind === 'blocked') { toast({ title: plan.reason }); return; }
    if (a.metered && !consentedIn(a.profile, h.projectId) && store.getState().draft.consentFor !== a.id) { onDone(); askMetered(a.profile); return; }
    actions.setDraftProfile(a.id);
    onDone();
  };
  // Pinned: the agent of this project's pinned account. Recent: the agents of the chats used last (this chat's own excluded).
  const pinned = h.groups.find((g) => g.accounts.some((a) => a.id === defaultHere));
  const recentKeys: string[] = [];
  const keyOfProfile = (id: string | undefined): string | null => { const g = h.groups.find((x) => x.accounts.some((a) => a.id === id)); return g ? groupKey(g) : null; };
  const stamp = (x: { lastActivityAt?: unknown; updatedAt?: unknown }): number => Date.parse(String(x.lastActivityAt ?? x.updatedAt ?? '')) || 0;
  for (const s of Object.values(sessions).filter((x) => x !== undefined && x.kind !== 'shell').sort((a, b) => stamp(b!) - stamp(a!))) {
    const k = keyOfProfile(s?.profileId);
    if (k && !recentKeys.includes(k) && k !== (pinned ? groupKey(pinned) : null)) recentKeys.push(k);
    if (recentKeys.length >= P.recentMax) break;
  }
  const q = query.trim().toLowerCase();
  const match = (g: AgentGroup) => q === '' || g.name.toLowerCase().includes(q);
  const recent = recentKeys.map((k) => h.groups.find((g) => groupKey(g) === k)).filter((g): g is AgentGroup => g !== undefined);
  const rest = h.groups.filter((g) => g !== pinned && !recent.includes(g));
  const searching = q !== '';
  const shownRest = searching || all ? rest : rest.slice(0, Math.max(0, P.harnessShown - (pinned ? 1 : 0) - recent.length));
  const hidden = searching || all ? [] : rest.slice(shownRest.length);
  // ticket 476: on a new chat that opens in a terminal, a harness that cannot start there is dimmed with why (Opens as: Chat lifts it).
  const blockedOf = (g: AgentGroup): string | null => (h.surface === 'terminal' && !TERMINAL_START_CLIS[g.agent] ? K.noTerminal(g.name) : null);
  const row = (g: AgentGroup) => <HarnessRow key={groupKey(g)} g={g} current={groupKey(g) === ownKey} onPick={() => pick(g)} meta={metaOf(g)} blocked={blockedOf(g)} />;
  const list = searching ? h.groups.filter(match) : null;
  return (
    <div data-harness-picker className="flex min-w-0 flex-col py-1 text-foreground">
      {h.groups.length >= P.harnessSearchFrom && !compact ? (
        <div className="px-1 pb-1"><SearchField size="sm" value={query} onValueChange={setQuery} label={K.searchHarness} placeholder={K.searchHarness} /></div>
      ) : null}
      <div role="radiogroup" aria-label={K.harness} className="flex flex-col">
        {list ? (list.length > 0 ? list.map(row) : <p className="px-3 py-1.5 type-meta text-muted-foreground">{K.noHarnessMatch}</p>) : (
          <>
            {pinned ? <Section label={K.pinned} icon={<Pin aria-hidden className="size-icon-sm" />}>{row(pinned)}</Section> : null}
            {recent.length > 0 ? <Section label={K.recent} icon={<Clock aria-hidden className="size-icon-sm" />}>{recent.map(row)}</Section> : null}
            {shownRest.length > 0 ? <Section label={K.others}>{shownRest.map(row)}</Section> : null}
            {hidden.length > 0 ? (
              <Row variant="list" size="sm" title={K.more(hidden.length, hidden.map((g) => g.name).join(', '))} onClick={() => setAll(true)}
                trailing={<ChevronRight aria-hidden className="size-icon-sm" />} trailingOnHover={false} controlProps={{ 'data-harness-more': '' }} />
            ) : null}
          </>
        )}
      </div>
      {compact ? null : <OpensAs h={h} />}
      {compact ? null : (
        <div className="border-t border-border px-1 pt-1">
          <Row variant="list" size="sm" title={K.addHarness} leading={<Plus aria-hidden className="size-icon-sm" />} onClick={() => { onDone(); actions.openSettings('profiles'); }}
            {...(h.missing.length > 0 ? { description: `${AGENT_PRESENCE.addAgentHint} ${h.missing.map((a) => AGENT_CHOICE_LABEL[a]).join(', ')}.` } : {})}
            controlProps={{ 'data-add-agent': '', 'data-testid': 'add-harness' }} />
        </div>
      )}
    </div>
  );
}

/** "Opens as: Chat | Terminal" for a new chat: a harness that cannot start in a terminal here, or Antigravity (terminal only), shows the other choice dimmed with why. */
export function OpensAs({ h }: { h: HarnessChoices }) {
  const actions = useActions();
  if (h.chatId !== null) return null;
  const terminalBlocked = h.agy ? null : !h.projectId ? K.terminalNeedsProject : !canStartInTerminal(h.profile) ? K.noTerminal(h.name) : null;
  return (
    <div data-opens-as className="mt-1 flex flex-col gap-1 border-t border-border px-3 pb-1 pt-2">
      <div className="flex items-center justify-between gap-3">
        <span className="type-meta text-muted-foreground">{K.opensAs}</span>
        <Segmented size="xs" label={K.opensAs} value={h.agy || h.surface === 'terminal' ? 'terminal' : 'chat'}
          onValueChange={(v) => { if (v === 'chat') actions.switchDraftToChat(); else actions.switchDraftToTerminal(); }}
          options={[
            { value: 'chat', label: K.chat, testId: 'opens-as-chat', ...(h.agy ? { disabled: true, hint: K.terminalOnly(h.name) } : {}) },
            { value: 'terminal', label: K.terminal, testId: 'opens-as-terminal', ...(terminalBlocked ? { disabled: true, hint: terminalBlocked } : {}) },
          ]} />
      </div>
      <p className="type-meta text-subtle-foreground">{h.agy ? K.terminalOnly(h.name) : terminalBlocked ?? K.opensAsHint}</p>
    </div>
  );
}

/** A started chat: its harness (fixed), then Hand off. */
function StartedHarness({ h, scope, onDone, choices }: { h: HarnessChoices; scope: string; onDone: () => void; choices: AccountChoices }) {
  const accountName = h.profile ? (h.own?.accounts.find((a) => a.id === h.profile?.id)?.short ?? h.profile.label) : '';
  return (
    <div data-harness-picker data-started className="flex min-w-0 flex-col py-1 text-foreground">
      <Section label={K.thisChat}>
        <div className="flex items-center gap-2 px-3 py-1.5">
          {h.profile ? <AccountMark profile={h.profile} /> : null}
          <span className="font-medium">{h.name}</span>
          {accountName && accountName !== h.name ? <span className="text-muted-foreground">{accountName}</span> : null}
          <Check aria-hidden data-selection-mark className="ml-auto size-icon-sm" />
        </div>
        <p className="px-3 pb-1 type-meta text-subtle-foreground">{K.keepsHarness}</p>
      </Section>
      <HandOff scope={scope} from="harness" onDone={onDone} choices={choices} />
    </div>
  );
}

/**
 * The Hand off section that ends the Harness and Account pickers of a started chat. Continue in another harness… opens the model tray on the
 * other harnesses (ticket 1697: a new chat draft with a summary, nothing sent); Move to another account… is the account switch that asks first.
 */
export function HandOff({ scope, from, onDone, onMove, choices }: { scope: string; from: 'harness' | 'account'; onDone: () => void; onMove?: (() => void) | undefined; choices: AccountChoices }) {
  const h = useHarnessChoices();
  const canHandOff = useCanHandOff(h.chatId);
  const others = choices.groups.flatMap((g) => g.entries).filter((e) => e.profile.id !== h.profile?.id);
  const continueOn = () => { onDone(); useSwitcher.getState().open(scope, 'search', null, true); };
  const move = () => {
    if (from === 'harness') { usePickers.getState().open(scope, 'account'); return; }
    if (others.length === 1 && others[0]) { onDone(); choices.choose(others[0].profile); return; }
    onMove?.();
  };
  // ticket 1830: each menu holds only what belongs to it: the agent menu offers Continue with another agent, the account menu offers Move to another account.
  return (
    <div role="group" aria-label={K.handOff} data-hand-off={from} className={cn('mt-1 flex flex-col border-t border-border pt-1')}>
      {from === 'harness'
        ? <Row variant="list" size="lg" title={K.continueElsewhere} description={canHandOff ? K.continueHint : K.continueNothing} descriptionLines={2} disabled={!canHandOff} onClick={continueOn}
            controlProps={{ 'data-testid': 'hand-off-continue', 'data-continue-elsewhere': '' }} />
        : <Row variant="list" size="lg" title={K.moveAccount} description={others.length > 0 ? K.moveHint : K.noOtherAccount(h.name)} descriptionLines={2} disabled={others.length === 0} onClick={move}
            controlProps={{ 'data-testid': 'hand-off-move' }} />}
    </div>
  );
}
