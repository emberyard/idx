import { GLOSSARY, ACCOUNTS, CAPABILITY_COPY, MODE_MEMORY, AGENT_CHOICE_LABEL, ANTIGRAVITY, DEFAULT_PERMISSION_MODE, MODELS, PERMISSION_MODES, TRUST, geminiPermissionModes, grokPermissionModes, permissionModeInfo, permissionModeDescription } from '#config';
import { ChevronDown, Cpu, Plus, ShieldCheck, ShieldOff, UserRound } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { PermissionMode, Profile } from '../host/rpc';
import { AccountIcon, MeteredConfirm } from '../accounts/parts';
import { autoLabel, planOf, useAccountMeta } from '../accounts/meta';
import { glanceEntries } from '../accounts/info';
import { consentedIn, isMetered, kindInfo, setProjectDefaultAccount } from '../store/profiles';
import { useSwitchFlow } from '../accounts/SwitchAccount';
import { switchTargets } from '../accounts/limit';
import { cn } from '../lib/cn';
import { useActions, useIdx, useIdxStore } from '../store/context';
import { bypassConfirmed, confirmBypass, resolveMode } from '../store/modes';
import { useClaudeDefaults } from '../store/claudeDefaults';
import { usePrefs } from '../theme/prefs';
import { useChatSessionId } from '../store/chatScope';
import { Button, DropdownMenu, type MenuEntry } from '../ui';
import { BypassConfirm } from './BypassConfirm';
import { CustomModelDialog, nextCustomList } from './CustomModelDialog';
import { useUsedModelEntries } from '../chat/usedModels';
import { buildModelMenu, chipModel, isAutoChoice, modelChipLabel, useChatAgent, useChatModels } from './models';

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
  const { models, provider, status, account, custom } = useChatModels();
  const menu = useMemo(() => buildModelMenu(models, provider, custom), [models, provider, custom]);
  const pick = (value: string) => { void actions.setModel(value); };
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
  }, [hasSession, status, models, current, menu, store]);
  // ticket 97: typing an id the CLI does not list is offered on Gemini accounts only.
  const customAccount = provider === 'gemini' && account?.provider === 'gemini' ? account : undefined;

  const entries: MenuEntry[] = [
    { kind: 'label', id: 'provider', label: menu.providerLabel },
    {
      kind: 'item', id: `auto:${menu.auto.value}`, label: menu.auto.label, checked: isAutoChoice(current, menu),
      ...(menu.auto.description ? { description: menu.auto.description } : {}),
      onSelect: () => pick(menu.auto.value),
    },
    ...modelRowEntries(menu, current, pick),
  ];
  if (models.length === 0) {
    // ticket 98: only with nothing known at all; a cached list is shown while the host refreshes it.
    entries.push(status === 'loading'
      ? { kind: 'label', id: 'none', label: MODELS.loadingLabel, busy: true }
      : { kind: 'label', id: 'none', label: status === 'error' ? MODELS.errorLabel : MODELS.emptyLabel });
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
  return (
    <>
    <DropdownMenu label="Model" side="top" entries={entries}
      // ticket 97: the host drops a typed id Gemini rejected; opening the menu picks that up.
      onOpenChange={(o) => { if (o && customAccount) void actions.refreshProfile(customAccount.id); }}
      trigger={(p) => {
        const name = label === MODELS.unknownLabel ? label : `Model: ${label}`;
        // ticket 470: the chip says "Auto"; the hover title says what Auto means right now.
        const title = isAutoChoice(current, menu) && menu.auto.description ? `${name}. ${menu.auto.description}` : name;
        return (
          <Button {...p} aria-label={name} title={title} variant="ghost" data-picker="model" className={chipFor('model')}>
            <Cpu />{compact ? null : <ChipLabel>{label}</ChipLabel>}<ChevronDown />
          </Button>
        );
      }} />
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
 * ticket 470: the rows under Auto. Cursor splits into two groups (included in the plan, then billed per token with a tag);
 * every other CLI stays one flat list. Custom rows are added by the caller.
 */
function modelRowEntries(menu: ReturnType<typeof buildModelMenu>, current: string, pick: (value: string) => void): MenuEntry[] {
  const item = (r: ReturnType<typeof buildModelMenu>['rows'][number], extra: Partial<MenuEntry> = {}): MenuEntry => ({
    kind: 'item', id: r.value, label: r.label, checked: r.value === current && !isAutoChoice(current, menu),
    ...(r.description ? { description: r.description } : {}),
    ...(r.early ? { tag: MODELS.early.tag } : {}),
    onSelect: () => pick(r.value), ...extra,
  } as MenuEntry);
  const rows = menu.rows.filter((r) => !r.custom);
  if (menu.provider !== 'cursor') return rows.map((r) => item(r));
  const G = MODELS.cursorGroups;
  const included = rows.filter((r) => r.billing === 'included');
  const billed = rows.filter((r) => r.billing !== 'included');
  return [
    ...(included.length > 0 ? [{ kind: 'label', id: 'group-included', label: G.included } as MenuEntry, ...included.map((r) => item(r))] : []),
    ...(billed.length > 0 ? [{ kind: 'label', id: 'group-billed', label: G.billed } as MenuEntry, ...billed.map((r) => item(r, { tag: G.billedTag } as Partial<MenuEntry>))] : []),
  ];
}

export const FROM_CLAUDE_SETTINGS = 'from Claude Code settings';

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
  const rememberChoice = usePrefs((p) => p.rememberModeChoice);
  const { gemini, grok, cursor, agent: chatAgent } = useChatAgent();
  const agent = chatAgent === 'cursor' ? 'gemini' : chatAgent; // Cursor shares Gemini's mode bucket and mode list
  const rememberOn = usePrefs((p) => p.rememberModeChoice);
  // ticket 330: where a blank composer's mode came from (read when the mode or the memory changes).
  const source = !hasChat ? resolveMode(projectId, agent).source : null;
  void rememberOn;
  const fromSettings = !hasChat && !alwaysBypass && source === 'claude-settings' ? claudeMode : null;
  const [confirming, setConfirming] = useState(false);
  // ticket 98: a Gemini chat offers only the modes its CLI really has (from its own availableModes when known).
  const agentModes = useIdx((s) => s.agentModes);
  const allowed = useMemo(() => (grok ? grokPermissionModes() : gemini || cursor ? geminiPermissionModes(agentModes ?? undefined) : PERMISSION_MODES.map((m) => m.id)), [gemini, grok, cursor, agentModes]);
  const store = useIdxStore();
  useEffect(() => {
    if (!hasChat && !allowed.includes(mode)) store.setState((s) => ({ draft: { ...s.draft, mode: DEFAULT_PERMISSION_MODE } }));
  }, [hasChat, allowed, mode, store]);
  const info = { ...permissionModeInfo(mode), description: permissionModeDescription(mode, chatAgent) };
  const memo = source === 'project' || source === 'last' ? ` (${MODE_MEMORY.from[source]})` : '';
  const title = `Permission mode: ${info.label}. ${info.description}${fromSettings === mode ? ` (${FROM_CLAUDE_SETTINGS})` : memo}${info.dangerous && memo ? ` ${MODE_MEMORY.bypassInherited}` : ''}`;
  // Bypass has no keyboard shortcut and asks once per project before it applies.
  const choose = (next: PermissionMode) => {
    if (next === 'bypass' && next !== mode && !bypassConfirmed(projectId)) { setConfirming(true); return; }
    void actions.setMode(next);
  };
  return (
    <>
      <DropdownMenu label="Permission mode" side="top"
        entries={[
          ...PERMISSION_MODES.filter((m) => allowed.includes(m.id) || m.id === mode).map((m): MenuEntry => ({
            kind: 'item', id: m.id, label: m.label, description: m.id === fromSettings ? `${permissionModeDescription(m.id, chatAgent)} · ${FROM_CLAUDE_SETTINGS}` : permissionModeDescription(m.id, chatAgent),
            checked: m.id === mode, destructive: m.dangerous, onSelect: () => choose(m.id),
          })),
          // ticket 169: on = a pick also becomes the project's default for new chats; off = this chat only.
          ...(projectId && !alwaysBypass ? [
            { kind: 'separator', id: 'remember-sep' } as MenuEntry,
            { kind: 'item', id: 'remember', label: TRUST.rememberChoice, description: rememberChoice ? 'On: new chats here start in this mode' : 'Off: this chat only', keepOpen: true, onSelect: () => usePrefs.getState().update({ rememberModeChoice: !rememberChoice }) } as MenuEntry,
          ] : []),
        ]}
        trigger={(p) => (
          <Button {...p} aria-label={`Mode: ${info.label}`} title={title} variant="ghost" data-picker="mode" className={cn(chipFor('mode'), info.dangerous && 'text-error-foreground [&_svg]:text-error-foreground')}>
            {info.dangerous ? <ShieldOff /> : <ShieldCheck />}<ChipLabel>{GLOSSARY.chip.mode(info.label, mode)}</ChipLabel><ChevronDown />
          </Button>
        )} />
      <BypassConfirm open={confirming} scope="in this project" onCancel={() => setConfirming(false)}
        onConfirm={() => { setConfirming(false); if (projectId) confirmBypass(projectId); void actions.setMode('bypass'); }} />
    </>
  );
}

/**
 * ticket 68 account picker (per chat; a new chat defaults per project and never to a metered account). Claude accounts,
 * then Gemini; metered ones are marked and ask once per project before they are used. Fixed once the chat exists
 * ("Continue with another account…" moves a chat on purpose).
 */
export function ProfilePicker({ compact = false }: { compact?: boolean } = {}) {
  const actions = useActions();
  const profiles = useIdx((s) => s.profiles);
  const projectId = useIdx((s) => s.activeProjectId);
  const consentFor = useIdx((s) => s.draft.consentFor ?? null);
  const chatId = useChatSessionId();
  const locked = chatId !== null;
  const profileId = useIdx((s) => (chatId ? s.sessions[chatId]?.profileId : null) ?? s.draft.profileId);
  const [confirming, setConfirming] = useState<Profile | null>(null);
  const current = profiles.find((p) => p.id === profileId);
  // ticket 78: name plus the plan the CLI reports ("Personal · Max"); the menu rows show the auto label.
  const metaDetails = useAccountMeta((s) => s.details);
  const plan = current ? planOf(metaDetails[current.id]) : undefined;
  const label = current ? `${current.label}${plan ? ` · ${plan}` : ''}` : 'No account';
  const choose = (p: Profile) => {
    if (isMetered(p) && !consentedIn(p, projectId) && consentFor !== p.id) { setConfirming(p); return; }
    actions.setDraftProfile(p.id);
  };
  const entries: MenuEntry[] = [];
  const defaultHere = usePrefs((s) => (projectId ? s.defaultAccountByProject[projectId] : undefined));
  const flow = useSwitchFlow(chatId);
  const canSwitch = locked && switchTargets(profiles, current).length > 0;
  if (locked) {
    // ticket 288: a started chat can move to another account of the same CLI, after a warning. Always by hand.
    entries.push({ kind: 'label', id: 'switch-head', label: CAPABILITY_COPY.switch.heading });
    for (const p of switchTargets(profiles, current)) {
      entries.push({ kind: 'item', id: p.id, label: p.label, description: `${metaDetails[p.id] ? autoLabel(p, metaDetails[p.id]) : kindInfo(p).label}${isMetered(p) ? ` · ${ACCOUNTS.copy.meteredBadge}` : ''}`, onSelect: () => flow.ask(p) });
    }
  } else {
    for (const provider of ['claude', 'gemini', 'antigravity', 'grok', 'cursor'] as const) {
      const list = profiles.filter((p) => kindInfo(p).agent === provider);
      if (list.length === 0) continue;
      if (entries.length > 0) entries.push({ kind: 'separator', id: `sep-${provider}` });
      entries.push({ kind: 'label', id: `head-${provider}`, label: AGENT_CHOICE_LABEL[provider] });
      for (const p of list) {
        entries.push({
          kind: 'item', id: p.id, label: p.label, checked: p.id === profileId,
          description: `${metaDetails[p.id] ? autoLabel(p, metaDetails[p.id]) : kindInfo(p).label}${isMetered(p) ? ` · ${ACCOUNTS.copy.meteredBadge}` : ''}${defaultHere === p.id ? ' · Default here' : ''}${provider === 'antigravity' ? ` · ${ANTIGRAVITY.copy.explain}` : ''}`,
          onSelect: () => choose(p),
        });
      }
    }
    // ticket 288: pin the chosen account as this project's default for new chats (never a pay-per-token one).
    if (projectId && current) {
      entries.push({ kind: 'separator', id: 'default-sep' });
      const isDefault = defaultHere === current.id;
      entries.push(isMetered(current)
        ? { kind: 'item', id: 'project-default', label: CAPABILITY_COPY.projectDefault.meteredNo, disabled: true, onSelect: () => undefined }
        : { kind: 'item', id: 'project-default', label: isDefault ? CAPABILITY_COPY.projectDefault.isDefault(current.label) : CAPABILITY_COPY.projectDefault.make(current.label), description: CAPABILITY_COPY.projectDefault.hint, checked: isDefault,
            onSelect: () => setProjectDefaultAccount(projectId, isDefault ? null : current.id) });
    }
  }
  const metered = current ? isMetered(current) : false;
  const agyNote = current && kindInfo(current).agent === 'antigravity' ? ` ${ANTIGRAVITY.copy.explain} ${ANTIGRAVITY.copy.boundary}` : '';
  // ticket 282: the same facts as the strip in Settings: billing, headroom, shared usage.
  const metaUsage = useAccountMeta((s) => s.usage);
  const glance = current ? glanceEntries({ accounts: profiles, details: metaDetails, usage: metaUsage, defaultId: null, now: Date.now(), metered: isMetered }).find((e) => e.id === current.id) : undefined;
  const glanceBits = glance ? [glance.billing !== CAPABILITY_COPY.billing.varies ? glance.billing : undefined, glance.headroom !== ACCOUNTS.info.glance.notReported ? glance.headroom : undefined, glance.sharesWith ? ACCOUNTS.info.glance.sharesWith(glance.sharesWith) : undefined].filter(Boolean) : [];
  const title = `Account: ${label}${glanceBits.length ? ` · ${glanceBits.join(' · ')}` : ''}${agyNote}${metered ? ` (${ACCOUNTS.copy.meteredBadge.toLowerCase()})` : ''}${locked ? (canSwitch ? ' (this chat stays on this account unless you move it: open the menu to pick another, and you will see what changes first)' : ' (fixed for this chat: it has no other account of the same kind to move to. Add one in Settings, or start a new chat)') : ''}`;
  return (
    <>
      <DropdownMenu label="Account" side="top" entries={entries}
        trigger={(p) => (
          <Button {...p} disabled={locked && !canSwitch} title={title}
            aria-label={`Account: ${label}`} variant="ghost" data-picker="profile" data-metered={metered || undefined} data-locked={locked || undefined}
            className={cn(chipFor('profile'), metered && 'text-warning-foreground [&_svg]:text-warning-foreground')}>
            {/* ticket 94: fixed once the chat exists (no chevron, not clickable) but still named: an icon alone says nothing
                (Gemini's is a generic sparkle). Only a compact slab drops the label, like the model chip. */}
            {current ? <AccountIcon account={current} className={cn(metered && 'text-warning-foreground')} /> : <UserRound />}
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
