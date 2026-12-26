import { ACCOUNT_REFUSED, ACCOUNTS, LIMIT_REACHED, LIMITS_TABLE, MODEL_SWITCHER, USAGE_STRIP, type AgentChoice } from '#config';
import { brandIconForAccountKind } from '@idx/protocol/brand-icons';
import { LIMIT_VIEW } from '@idx/protocol/config-limits';
import { COMPOSER_PICKERS } from '@idx/protocol/config-pickers';
import { accountSignedOut, limitBar, limitBarOf, limitHoverText, limitView, type AccountLimitView } from '@idx/protocol/limit-view';
import { limitsRow, planRank, windowUseFirst } from '@idx/protocol/limit-table';
import { Check, Laptop } from 'lucide-react';
import { type KeyboardEvent, type ReactNode, useMemo, useRef, useState } from 'react';
import { accountTag, agentNameOf } from '../../accounts/shortName';
import { limitMessages, whenText } from '../../accounts/limit';
import { capabilitiesOf } from '../../accounts/capabilities';
import { accountRefusal, planOf, useAccountMeta } from '../../accounts/meta';
import { useSwitchFlow } from '../../accounts/SwitchAccount';
import { MeteredConfirm } from '../../accounts/parts';
import type { Profile } from '../../host/rpc';
import { cn } from '../../lib/cn';
import { useNow } from '../../lib/useNow';
import { useChatSessionId } from '../../store/chatScope';
import { startSignIn } from '../../accounts/signin';
import { useActions, useClient, useIdx, useIdxStore } from '../../store/context';
import { chatCli, consentedIn, kindInfo } from '../../store/profiles';
import { useCliReadiness } from '../../home/cliReadinessStore';
import { Button, LimitMeter, limitTextTone, Popover, Row, TextLink, Tooltip } from '../../ui';
import { CliMark } from '../../ui/CliMark';
import { chipModel } from '../models';
import { costOf, placeOf, saysElsewhere } from './places';
import { accountControlShown, isLocalAccount } from './accountChoices';
import { accountModelCaps, accountReaches, chatsForReach, pickerProfiles, planSwitch, reachSaid, switchAccount, type SwitchAccount } from './switcherModel';

/** The account choices and their list (ticket 1573), and the message box's account control (ticket 2057). */
const C = MODEL_SWITCHER.copy.account;
const A = COMPOSER_PICKERS.account;
/** The room kept between the account menu and the window edge. */
const MENU_MARGIN = 8;
const T = LIMITS_TABLE.copy;

/** The mark of an account: the agent's own mark (an added agent keeps its two letters). */
export function AccountMark({ profile, className }: { profile: Profile; className?: string | undefined }) {
  const agent = kindInfo(profile).agent;
  if (agent === 'acp') return <span aria-hidden data-agent-mark className="inline-grid size-icon-sm shrink-0 place-items-center type-caption">{(profile.config?.acpMark || 'Aa').slice(0, 2)}</span>;
  const choice = brandIconForAccountKind(profile.kind ?? profile.provider) as AgentChoice | null;
  return choice ? <CliMark agent={choice} always surface="panel" bare {...(className ? { className } : {})} /> : <span aria-hidden className="size-icon-sm shrink-0" />;
}

interface Entry {
  profile: Profile;
  name: string;
  plan: string | undefined;
  left: number | undefined;
  resetIn: string | undefined;
  /** ticket 1754: the window the figure is about and its reset as a clock day. */
  windowShort?: string | undefined;
  resetDate?: string | undefined;
  bar: ReturnType<typeof limitBarOf> | undefined;
  useFirst: boolean;
  note: string | undefined;
  /** ticket 2057: the account's other windows, after the binding one ("5-hour 80% left"). */
  others?: string | undefined;
  /** ticket 1672: a cap on one model of this account, said quietly beside the all-models figure. */
  cap?: string | undefined;
  low: boolean;
  reached: boolean;
  /** ticket 1820: a reached row says when it resets (or that no time was reported). */
  reachedText?: string | undefined;
  /** Ticket 1649: the CLI's own words when it refused this account. */
  refusal: string | undefined;
  /** ticket 1864 */
  signedOut?: boolean;
}
interface Group { key: string; name: string; local: boolean; mark: Profile; entries: Entry[] }

/** ticket 1707: the account choices of the chat in front (the account chip and the Account picker read the same list and the same rule). */
export function useAccountChoices({ ownAgentOnly = false }: { /** ticket 1707: the Account picker lists the accounts of the harness in use only (the Harness picker changes harness). */ ownAgentOnly?: boolean } = {}) {
  const chatId = useChatSessionId();
  const actions = useActions();
  const store = useIdxStore();
  const session = useIdx((s) => (chatId ? s.sessions[chatId] : undefined));
  const hasMessages = useIdx((s) => (chatId ? (s.messages[chatId] ?? []).some((m) => m.role === 'user') : false));
  const profiles = useIdx((s) => s.profiles);
  const draftProfileId = useIdx((s) => s.draft.profileId);
  const projectId = useIdx((s) => s.activeProjectId);
  const usage = useAccountMeta((s) => s.usage);
  const details = useAccountMeta((s) => s.details);
  const status = useAccountMeta((s) => s.status);
  const notReady = useCliReadiness((r) => r.notSetUp);
  const { profile, cli } = chatCli(profiles, session, draftProfileId);
  const now = useNow(USAGE_STRIP.tickMs);
  // ticket 1340: an account the chat's own limit notice says is used up is shown as reached, as the limit bar says, whatever the last report still shows.
  const sessionsAll = useIdx((s) => s.sessions);
  const messagesAll = useIdx((s) => limitMessages(s.messages));
  const reaches = useMemo(() => accountReaches(profiles, usage, chatsForReach(sessionsAll, messagesAll), now, chatId), [profiles, usage, sessionsAll, messagesAll, now, chatId]);
  const modelCaps = useMemo(() => accountModelCaps(profiles, usage, chatsForReach(sessionsAll, messagesAll), now, chatId), [profiles, usage, sessionsAll, messagesAll, now, chatId]);
  const [askMetered, setAskMetered] = useState<Profile | null>(null);
  const flow = useSwitchFlow(chatId);

  const groups = useMemo((): Group[] => {
    if (!profile) return [];
    const offered = pickerProfiles(profiles, profile.id).shown.filter((p) => p.off !== true);
    // A started chat keeps its agent (the CLI is fixed after the first send): only accounts of that agent are offered.
    const pool = chatId || ownAgentOnly ? offered.filter((p) => kindInfo(p).agent === cli && (cli !== 'acp' || (p.config?.acpAgentId ?? p.id) === (profile.config?.acpAgentId ?? profile.id))) : offered;
    const entryOf = (p: Profile): Entry => {
      const planWindows = capabilitiesOf(p).usageStyle === 'plan-windows';
      const view: AccountLimitView | undefined = planWindows ? limitView(usage[p.id], now, { model: '' }) : undefined;
      const row = limitsRow(p.label, view, now);
      const tight = view?.tightest;
      const useFirst = (view?.windows ?? []).some((w) => windowUseFirst(w, now));
      const refusal = accountRefusal(usage[p.id]);
      if (refusal !== undefined) return { profile: p, name: accountTag(p, offered) ?? agentNameOf(p), plan: planOf(details[p.id]), left: undefined, resetIn: undefined, bar: undefined, useFirst: false, note: undefined, low: false, reached: false, refusal };
      if (accountSignedOut(status[p.id], usage[p.id])) return { profile: p, name: accountTag(p, offered) ?? agentNameOf(p), plan: planOf(details[p.id]), left: undefined, resetIn: undefined, bar: undefined, useFirst: false, note: undefined, low: false, reached: false, refusal: undefined, signedOut: true };
      const reach = reaches[p.id] ?? null;
      const note = row.left !== undefined || reach ? undefined : capabilitiesOf(p).billing === 'per-token' ? T.payPerUse : isLocalAccount(p) ? C.localMeta : T.notReported;
      // ticket 1672: the row is the all-models figure (model '' binds no per-model window); a model's own cap is the quiet note.
      const cap = modelCaps[p.id];
      const others = (view?.windows ?? []).filter((w) => w.id !== tight?.id && w.used !== undefined).map((w) => LIMIT_VIEW.copy.named(w.short, limitBarOf(w).figure)).join(' \u00b7 ');
      return { ...(others ? { others } : {}), cap: cap?.model ? LIMIT_REACHED.copy.modelTitle(cap.model, cap.resetsAt !== undefined ? whenText(cap.resetsAt, now) : null) : undefined, profile: p, name: accountTag(p, offered) ?? agentNameOf(p), plan: planOf(details[p.id]), left: reach ? 0 : row.left, resetIn: row.resetIn, windowShort: row.windowShort ?? row.window, resetDate: row.resetDate, bar: reach ? limitBar({ percent: 100, reached: true }) : tight && row.left !== undefined ? limitBarOf(tight) : undefined, useFirst: reach || row.reached ? false : useFirst, note, low: reach ? false : row.low, reached: reach ? true : row.reached, reachedText: reach ? MODEL_SWITCHER.copy.limit.limited(reach.resetsAt !== undefined ? whenText(reach.resetsAt, now) : row.resetDate ?? null, reachSaid(reach)) : tight?.reached ? MODEL_SWITCHER.copy.limit.limited(row.resetDate ?? null, LIMIT_VIEW.copy.named(tight.short, LIMIT_VIEW.copy.reached)) : undefined, refusal: undefined };
    };
    const by = new Map<string, Group>();
    for (const p of pool) {
      const local = isLocalAccount(p);
      const agent = kindInfo(p).agent;
      const key = local ? 'local' : agent === 'acp' ? `acp:${p.config?.acpAgentId ?? p.id}` : agent;
      const g = by.get(key) ?? { key, name: local ? C.localGroup : agentNameOf(p), local, mark: p, entries: [] };
      g.entries.push(entryOf(p));
      by.set(key, g);
    }
    const order = [...by.values()];
    const agentRank = (g: Group): number => (g.local ? 2 : g.key === (cli === 'acp' ? `acp:${profile.config?.acpAgentId ?? profile.id}` : cli) ? 0 : 1);
    order.sort((x, y) => agentRank(x) - agentRank(y) || x.name.localeCompare(y.name));
    for (const g of order) {
      g.entries.sort((x, y) => {
        const [xt, xm] = planRank(x.plan);
        const [yt, ym] = planRank(y.plan);
        return xt - yt || xm - ym || x.name.localeCompare(y.name);
      });
    }
    return order;
  }, [profiles, profile, chatId, cli, usage, details, status, now, reaches, modelCaps, ownAgentOnly]);
  const asSwitch = (p: Profile): SwitchAccount => switchAccount(p, usage[p.id], now, () => '');
  /** Follows the one rule: a new chat switches at once (metered accounts ask once); a started chat asks first (ticket 288). */
  const choose = (p: Profile) => {
    if (!profile || p.id === profile.id) return;
    const plan = planSwitch({ hasChat: chatId !== null, currentAccountId: profile.id, currentAgent: cli, ...(cli === 'acp' ? { currentAcpId: profile.config?.acpAgentId ?? null } : {}), target: asSwitch(p), ready: !notReady.includes(kindInfo(p).agent as never), hasMessages });
    if (plan.kind === 'draft') {
      if (kindInfo(p).metered && !consentedIn(p, projectId) && store.getState().draft.consentFor !== p.id) { setAskMetered(p); return; }
      actions.setDraftProfile(p.id);
    } else if (plan.kind === 'account') flow.ask(p);
  };
  const dialogs = (
    <>
      {flow.dialogs}
      <MeteredConfirm account={askMetered} open={askMetered !== null} onCancel={() => setAskMetered(null)}
        onConfirm={() => { const m = askMetered; setAskMetered(null); if (m) void actions.confirmMetered(m.id).then((ok) => { if (ok) actions.setDraftProfile(m.id); }); }} />
    </>
  );
  return { chatId, profile, profiles, cli, groups, usage, status, reaches, now, choose, dialogs };
}
export type AccountChoices = ReturnType<typeof useAccountChoices>;

/** ticket 1707: the account list (grouped by agent, plan, bar, what is left and the reset), shared by the chip's menu and the Account picker. */
export function AccountList({ choices, onPicked, heading, footer }: { choices: AccountChoices; onPicked: () => void; heading?: ((g: { name: string }) => ReactNode) | undefined; footer?: ReactNode }) {
  const { groups, profile } = choices;
  const client = useClient();
  const actions = useActions();
  /** ticket 1864: the Sign in of Settings ▸ Agents and accounts, started from here. */
  const signIn = (p: Profile) => { onPicked(); actions.openSettings('profiles'); startSignIn(client, p); };
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]'));
    const at = items.indexOf(document.activeElement as HTMLElement);
    e.preventDefault();
    items[(at + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
  };
  if (!profile) return null;
  return (
    <div role="radiogroup" aria-label={C.menuLabel} data-account-menu onKeyDown={onKey} className="flex flex-col py-1 text-foreground">
      {groups.map((g, gi) => (
        <div key={g.key} role="group" aria-label={g.name} data-account-group={g.key} className={cn('flex flex-col', gi > 0 && 'mt-1 border-t border-border pt-1')}>
          <div className="flex items-center gap-2 px-3 pb-1 pt-1.5 type-meta text-muted-foreground">
            {g.local ? <Laptop aria-hidden className="size-icon-sm" /> : <AccountMark profile={g.mark} />}
            {heading ? heading(g) : <span className="truncate">{g.name}</span>}
          </div>
          {g.entries.map((a) => {
            const inUse = a.profile.id === profile.id;
            const figure = a.signedOut ? C.signedOut : a.refusal !== undefined ? `${ACCOUNT_REFUSED.short} \u00b7 ${a.refusal}` : a.reachedText !== undefined ? a.reachedText : a.left !== undefined ? C.left(a.windowShort ?? '', a.left, a.resetDate) : (a.note ?? '');
            const toneText = a.refusal !== undefined || a.reached ? limitTextTone('reached') : a.low ? limitTextTone('near') : 'text-muted-foreground';
            return (
              <Row key={a.profile.id} variant="selectable" size="lg" title={a.name} titleData={{ 'data-account-name': '', ...(a.signedOut ? { className: 'type-ui text-muted-foreground' } : {}) }} selected={inUse} onClick={() => { onPicked(); choices.choose(a.profile); }}
                trailing={inUse ? <Check aria-hidden data-selection-mark className="size-icon-sm text-foreground" /> : undefined} trailingOnHover={false}
                meta={a.plan ? <span data-account-plan className="type-meta text-muted-foreground">{a.plan}</span> : undefined}
                note={<span className="flex min-w-0 flex-col gap-1 pb-1">
                  {a.bar ? <LimitMeter bar={a.bar} label={`${a.name} ${figure}`} className="w-full" attrs={{ 'data-account-bar': true }} /> : null}
                  <span className="flex min-w-0 flex-wrap items-center gap-x-2">
                    <Tooltip label={a.left !== undefined && a.reachedText === undefined && a.refusal === undefined ? C.leftHover(a.windowShort ?? '', a.left, a.resetIn, a.resetDate) : figure}><span data-account-left className={cn('type-meta tabular-nums', toneText)}>{figure}</span></Tooltip>
                    {a.cap ? <span data-account-model-cap className="type-meta text-muted-foreground">{a.cap}</span> : null}
                    {choices.chatId !== null && !inUse && !a.signedOut ? <span data-account-moves className="type-meta text-subtle-foreground">{C.movesChat}</span> : null}
                    {a.useFirst && !a.reached ? <span data-account-use-first className="rounded-full border border-border px-1.5 type-caption text-foreground">{T.useBefore}</span> : null}
                  </span>
                  {a.others ? <span data-account-windows className="type-meta tabular-nums text-subtle-foreground">{a.others}</span> : null}
                </span>}
                controlProps={{ role: 'radio', 'aria-checked': inUse, 'aria-label': C.rowAria(a.name, a.plan ?? null, figure, inUse), 'data-account-row': a.profile.id, 'data-in-use': inUse ? '' : undefined }}>
                {a.signedOut && kindInfo(a.profile).signIn ? <TextLink data-testid="account-sign-in" data-account={a.profile.id} className="px-3 pb-1" aria-label={`${ACCOUNTS.copy.signIn} ${a.name}`} onClick={() => signIn(a.profile)}>{ACCOUNTS.copy.signIn}</TextLink> : null}
              </Row>
            );
          })}
        </div>
      ))}
      {footer}
    </div>
  );
}

/**
 * ticket 2057: the account control of the message box, between the context ring and the model: "Main 98% left" when the agent has two or more
 * accounts, "71% left" with one, else what it costs or that no limit is reported. Its figure and its colour are the one limit rule
 * (`limit-view`); the chat's own model binds a model's own window. It opens the accounts with their windows and the switch.
 */
export function AccountChip({ scope }: { scope: string }) {
  const choices = useAccountChoices({ ownAgentOnly: true });
  const { chatId, profile, profiles, cli, usage, status, reaches, now } = choices;
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  const model = useIdx((s) => chipModel(s, chatId));
  const listed = useIdx((s) => (s.modelsAccount === profile?.id ? s.models : undefined));

  if (!profile) return null;
  const several = accountControlShown(profiles, profile);
  const name = accountTag(profile, profiles) ?? agentNameOf(profile);
  const ownOut = accountSignedOut(status[profile.id], usage[profile.id]);
  const ownRefusal = ownOut ? undefined : accountRefusal(usage[profile.id]);
  const ownReach = ownOut || ownRefusal !== undefined ? null : reaches[profile.id] ?? null;
  const caps = capabilitiesOf(profile);
  const value = typeof model === 'string' ? model : null;
  const tight = caps.usageStyle === 'plan-windows' ? limitView(usage[profile.id], now, { model: value }).tightest : undefined;
  const bar = tight ? limitBarOf(tight) : undefined;
  // An OpenCode model says where it runs: its cost comes from that, not from the account.
  const row = cli === 'opencode' && value !== null ? { value, label: listed?.find((m) => m.value === value)?.displayName ?? value } : undefined;
  const place = row ? placeOf(row) : undefined;
  const cost = row ? costOf(row, place) : undefined;
  // An account set to Local runs on this Mac, unless its own name says otherwise (a tunnel to a rented server).
  const local = isLocalAccount(profile) && !saysElsewhere(profile.label);
  const said = ownOut ? C.signedOut
    : ownRefusal !== undefined ? ACCOUNT_REFUSED.short
    : ownReach ? C.reached
    : local || place?.kind === 'mac' ? A.freeOnThisMac
    : cost === 'free' ? A.free
    : cost === 'paid' || (cli !== 'opencode' && caps.billing === 'per-token') ? A.payPerUse
    : bar && bar.left !== undefined ? bar.figure
    : A.notReported;
  const tone = ownOut ? null : ownRefusal !== undefined || ownReach ? 'reached' : said === bar?.figure ? (bar.state === 'reached' ? 'reached' : bar.state === 'near' ? 'near' : null) : null;
  const hover = ownRefusal !== undefined ? ACCOUNT_REFUSED.hover(name, ownRefusal) : said === bar?.figure && tight ? `${name}\n${limitHoverText(tight, now)}` : `${name} \u00b7 ${said}`;
  const menuStyle = { width: `min(calc(100vw - ${2 * MENU_MARGIN}px), ${MODEL_SWITCHER.accountMenuPx}px)` };
  const heading = several ? A.forThisChat(agentNameOf(profile)) : A.plan(agentNameOf(profile));
  return (
    <>
      <Tooltip label={hover} className="min-w-0 shrink">
        <Button look="text" ref={ref} variant="ghost" size="sm" data-picker="account" data-account-chip data-low={tone === 'near' || undefined} data-reached={tone === 'reached' || undefined}
          aria-label={C.chipAria(name, said)} aria-haspopup="menu" aria-expanded={open} data-scope={scope} onClick={() => setOpen((o) => !o)}
          className="min-w-0 shrink gap-1.5 border-0 text-muted-foreground shadow-none">
          {several ? <span data-picker-label className="min-w-0 max-w-32 shrink truncate whitespace-nowrap text-foreground">{name}</span> : null}
          <span data-account-figure className={cn('shrink-0 whitespace-nowrap tabular-nums', tone ? limitTextTone(tone) : 'text-muted-foreground')}>{said}</span>
        </Button>
      </Tooltip>
      <Popover open={open} onOpenChange={setOpen} anchorRef={ref} label={C.menuLabel} side={chatId === null ? 'bottom' : 'top'} align="end" className="p-0">
        <div style={menuStyle} className="flex max-h-[60vh] flex-col overflow-y-auto">
          <AccountList choices={choices} onPicked={() => setOpen(false)} heading={() => <span data-account-heading className="truncate">{heading}</span>}
            footer={several ? <p className="whitespace-normal px-3 pb-1.5 pt-2 type-caption text-subtle-foreground [overflow-wrap:anywhere]">{C.note}</p> : null} />
        </div>
      </Popover>
      {choices.dialogs}
    </>
  );
}
