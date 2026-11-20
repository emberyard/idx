import { AGENT_ACTIVITY, AGENT_CHOICE_LABEL, CHAT_OPTIONS, CHAT_SETTINGS, CLI_FEATURES, GLOSSARY, ACCOUNTS, PERMISSION_MODES, TRUST, permissionModeInfo, permissionModeDescription } from '#config';
import { BYPASS_HELD } from '@idx/protocol/config-bypass';
import { Brain, Check, ChevronDown, Cpu, Gauge, Palette, ShieldCheck, SlidersHorizontal, UserRound, Zap, type LucideIcon } from 'lucide-react';
import { type ReactNode, useCallback, useRef, useState } from 'react';
import { AccountIcon } from '../accounts/parts';
import { useAccountMeta, planOf, shortEmail } from '../accounts/meta';
import { Popover } from '../chat/ChatStatus';
import { modeIcon } from './modeIcons';
import { chatCli, featureState } from '../chat/cliFeatures';
import { latestContext } from '../chat/timeline';
import { cn } from '../lib/cn';
import { bypassConfirmed } from '../store/modes';
import { useChatSessionId } from '../store/chatScope';
import { useHostSettings } from '../settings/row';
import { useActions, useIdx } from '../store/context';
import { isMetered, kindInfo } from '../store/profiles';
import { EMPTY_MESSAGES } from '../store/store';
import { usePrefs } from '../theme/prefs';
import type { Profile } from '../host/rpc';
import { Button } from '../ui';
import { type ChatOptionControls, effortControl, effortLabel, useChatOptionControls, useChatOptionsState } from './ChatOptionsPickers';
import { chipModel, isAutoChoice, buildModelMenu, modelChipLabel, useChatAgent, useChatModels } from './models';
import { useAllowedModes } from './Pickers';

/**
 * ticket 504: the ONE "Chat settings" chip. Every setting of the chat (CLI, account and plan, model, effort, permission mode, fast mode,
 * output style, context window) is listed with its current value, or dimmed with the reason (ticket 473), and is changed in place, so
 * nothing is reachable only through the chat's ... menu. The chips that matter most stay in the toolbar; this is the whole list and
 * the only place the rest fit at a narrow width.
 */
interface Option { id: string; label: string; description?: string | undefined; checked: boolean; onSelect: () => void; /** ticket 1171: a permission mode; draws its bars and takes its colour from the one mode rule. */ mode?: string | undefined }
interface Row {
  id: string;
  label: string;
  value: string;
  note?: string | undefined;
  /** Why the setting cannot be used here (ticket 473 rule: dimmed with the reason, never removed). */
  dimmed?: string | undefined;
  options?: Option[] | undefined;
  /** The toolbar chip that owns the change (CLI, model, and a mode that asks first). */
  chip?: 'profile' | 'model' | 'mode' | undefined;
  /** The same glyph the setting has in the toolbar and the chat menu; `cli` is the CLI's own mark. */
  icon: LucideIcon | 'cli';
  /**
   * Colour of the value, from the meaning map: `danger` (red) for Bypass and a full context window, `attn` (amber) for a context window
   * past its warn line. Never the only signal (the icon and the words say it too). A mode that is not Bypass has no tone: ink.
   */
  tone?: 'attn' | 'danger' | undefined;
  /** Which group the row sits in. */
  section: 'who' | 'how' | 'limits';
  /** Context fill, 0 to 100. */
  meter?: number | undefined;
  /** A yes/no row (Remember for this project). */
  toggle?: { on: boolean; onSelect: () => void } | undefined;
}

/** Every row of the popover, from the same state the toolbar chips and the chat menu read. */
export function useChatSettingsRows(): { rows: Row[]; started: boolean; account: Profile | undefined } | null {
  const actions = useActions();
  const chatId = useChatSessionId();
  const started = chatId !== null;
  const live = useIdx((s) => (chatId ? s.live[chatId] === true : false));
  const state = useChatOptionsState();
  const controls: ChatOptionControls = useChatOptionControls(live);
  const { models, provider } = useChatModels();
  const { agent } = useChatAgent();
  const current = useIdx((s) => chipModel(s, chatId));
  const mode = useIdx((s) => (chatId ? s.sessions[chatId]?.permissionMode : null) ?? s.draft.mode);
  const held = useHostSettings().data?.approvalBypassHeld ?? BYPASS_HELD.defaultHeld;
  const projectId = useIdx((s) => s.activeProjectId);
  const allowed = useAllowedModes();
  const profiles = useIdx((s) => s.profiles);
  const profileId = useIdx((s) => (chatId ? s.sessions[chatId]?.profileId : null) ?? s.draft.profileId);
  const details = useAccountMeta((s) => s.details);
  const ctx = useIdx((s) => latestContext(chatId ? s.messages[chatId] ?? EMPTY_MESSAGES : EMPTY_MESSAGES));
  const { cli, model, options, loaded } = state;
  if (cli === null) return null;

  const account = profiles.find((p) => p.id === profileId);
  const cliName = AGENT_CHOICE_LABEL[account ? kindInfo(account).agent : chatCli(agent, false) ?? 'claude'];
  const own = cli === 'antigravity' ? CHAT_SETTINGS.ownTerminal(CLI_FEATURES.names.antigravity) : undefined;
  const detail = account ? details[account.id] : undefined;
  const accountName = detail?.email ? shortEmail(detail.email) : detail?.organization ?? detail?.project;
  const dim = (id: string, label: string, reason: string, icon: LucideIcon, section: Row['section']): Row => ({ id, label, icon, section, value: CLI_FEATURES.unavailable, dimmed: reason });
  const R = CHAT_SETTINGS.rows;
  const rows: Row[] = [];

  rows.push({ id: 'cli', section: 'who', label: R.cli, icon: 'cli', value: cliName, note: started ? CHAT_SETTINGS.fixed : undefined, ...(started ? {} : { chip: 'profile' as const }) });
  const plan = account ? planOf(detail) : undefined;
  rows.push({
    id: 'account', section: 'who', label: R.account, icon: UserRound, value: account ? [accountName ?? account.label, plan].filter(Boolean).join(' · ') : CHAT_SETTINGS.noAccount,
    note: account ? [plan ? undefined : CHAT_SETTINGS.planUnknown, isMetered(account) ? ACCOUNTS.copy.meteredBadge : undefined].filter(Boolean).join(' · ') || undefined : undefined,
  });

  if (own) rows.push({ id: 'terminal', section: 'how', label: CHAT_SETTINGS.setIn(CLI_FEATURES.names.antigravity), icon: Cpu, value: CHAT_SETTINGS.ownTerminalSettings });
  else {
    const menu = buildModelMenu(models, provider);
    const auto = isAutoChoice(current, menu);
    // The CLI's own words about the model (Grok: "Fast variant. 2x the price."), quoted from its model list, never written here.
    const value = modelChipLabel(current, menu, models);
    const raw = model?.description?.trim();
    const said = raw && raw.toLowerCase() !== 'default' && raw.toLowerCase() !== value.toLowerCase() ? raw : undefined;
    rows.push({ id: 'model', section: 'how', label: R.model, icon: Cpu, value, note: said ? said : auto ? CHAT_SETTINGS.modelAuto(cliName) : undefined, chip: 'model' });
  }

  if (own) { /* folded into the one terminal line above */ }
  else {
    const control = effortControl(cli, model, loaded);
    if (control.kind === 'dimmed') rows.push(dim('effort', R.effort, control.reason, Brain, 'how'));
    else if (control.kind === 'menu') {
      const shown = control.levels.some((l) => l.id === options.effort) ? options.effort : undefined;
      rows.push({
        id: 'effort', section: 'how', label: R.effort, icon: Brain, value: effortLabel(shown), note: started ? CHAT_SETTINGS.nextReply : undefined,
        options: [
          { id: 'default', label: CHAT_OPTIONS.effortDefault, description: CHAT_OPTIONS.effortDefaultHelp, checked: shown === undefined, onSelect: () => void actions.setChatOptions({ effort: null }) },
          ...control.levels.map((l): Option => ({ id: l.id, label: l.label, description: l.help, checked: shown === l.id, onSelect: () => void actions.setChatOptions({ effort: l.id }) })),
        ],
      });
    }
  }

  // ticket 734: Antigravity's Mode is a launch flag the app sets (applies on the next start or resume), so only its model and effort stay dimmed.
  {
    const info = permissionModeInfo(mode);
    rows.push({
      id: 'mode', section: 'how', label: R.mode, icon: modeIcon(info.icon), value: GLOSSARY.chip.mode(info.label, mode),
      options: PERMISSION_MODES.filter((m) => allowed.includes(m.id) || m.id === mode).map((m): Option => ({
        id: m.id, mode: m.id, label: m.label, description: permissionModeDescription(m.id, cli === 'antigravity' ? 'antigravity' : agent, held), checked: m.id === mode,
        // Bypass asks once per project: the toolbar chip owns that question.
        onSelect: () => { if (m.dangerous && m.id !== mode && !bypassConfirmed(projectId)) openChip('mode'); else void actions.setMode(m.id); },
      })),
    });
  }

  // ticket 793: Remember for this project left the mode menu. It lives here, with the other chat settings.
  const rememberChoice = usePrefs((p) => p.rememberModeChoice);
  const alwaysBypass = usePrefs((p) => p.alwaysBypass);
  if (projectId && !alwaysBypass && cli !== 'antigravity') {
    rows.push({
      id: 'remember', section: 'how', label: TRUST.rememberChoice, icon: ShieldCheck,
      value: rememberChoice ? CHAT_SETTINGS.on : CHAT_SETTINGS.off,
      note: rememberChoice ? 'New chats here start in this mode' : 'This chat only',
      toggle: { on: rememberChoice, onSelect: () => usePrefs.getState().update({ rememberModeChoice: !rememberChoice }) },
    });
  }

  const fastSupport = featureState(cli, 'fastMode');
  if (own) { /* folded into the one terminal line */ }
  else if (!fastSupport.supported) rows.push(dim('fast', R.fast, fastSupport.reason, Zap, 'how'));
  else if (controls.fast.blocked !== undefined && !controls.fast.on) rows.push(dim('fast', R.fast, controls.fast.blocked, Zap, 'how'));
  else {
    rows.push({
      id: 'fast', section: 'how', label: R.fast, icon: Zap, value: controls.fast.on ? CHAT_SETTINGS.on : CHAT_SETTINGS.off, note: controls.fast.description,
      options: [false, true].map((on): Option => ({ id: on ? 'on' : 'off', label: on ? CHAT_SETTINGS.on : CHAT_SETTINGS.off, checked: controls.fast.on === on, onSelect: () => { if (controls.fast.on !== on) controls.fast.toggle(); } })),
    });
  }

  const styleSupport = featureState(cli, 'outputStyle');
  if (own) { /* folded into the one terminal line */ }
  else if (!styleSupport.supported) rows.push(dim('style', R.style, styleSupport.reason, Palette, 'how'));
  else if (!controls.style.styled) rows.push(dim('style', R.style, controls.style.description, Palette, 'how'));
  else {
    rows.push({
      id: 'style', section: 'how', label: R.style, icon: Palette, value: CHAT_OPTIONS.styleLabel(controls.style.now), note: started ? CHAT_SETTINGS.nextReply : undefined,
      options: controls.style.styles.map((s): Option => ({ id: s, label: CHAT_OPTIONS.styleLabel(s), checked: s === controls.style.now, onSelect: () => controls.style.set(s) })),
    });
  }

  const ctxSupport = featureState(cli, 'context');
  if (!ctxSupport.supported) rows.push(dim('context', R.context, own ? CHAT_SETTINGS.contextUnknown(CLI_FEATURES.names.antigravity) : ctxSupport.reason, Gauge, 'limits'));
  else if (!ctx || ctx.maxTokens === 0) rows.push(dim('context', R.context, CLI_FEATURES.contextWaiting, Gauge, 'limits'));
  else {
    const pct = Math.round(ctx.percentage);
    rows.push({
      id: 'context', section: 'limits', label: R.context, icon: Gauge, value: CHAT_SETTINGS.contextValue(pct), meter: Math.min(100, Math.max(0, ctx.percentage)),
      // ticket 1171 one meter rule: ink below the warn line, amber with "Near limit" from it, red with "Limit reached" when full.
      tone: pct >= 100 ? 'danger' : pct >= AGENT_ACTIVITY.contextWarnPercent ? 'attn' : undefined,
      ...(pct >= 100 ? { note: CHAT_SETTINGS.meterWords.full } : pct >= AGENT_ACTIVITY.contextWarnPercent ? { note: CHAT_SETTINGS.meterWords.near } : {}),
    });
  }

  return { rows, started, account };
}

/** Opens the toolbar chip that owns a change (CLI, model, and a mode that asks first), after the popover has closed. */
function openChip(role: 'profile' | 'model' | 'mode'): void {
  requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-picker="${role}"]`)?.click());
}

const TONE = { attn: 'text-attn-text', danger: 'text-danger-text' } as const;

/** The setting's glyph in a quiet tile, the same one its toolbar chip and menu entry use; a risky or paid state tints it. */
function RowIcon({ row, account }: { row: Row; account: Pick<Profile, 'kind' | 'provider'> | undefined }) {
  const Icon = row.icon === 'cli' ? null : row.icon;
  return (
    <span aria-hidden className={cn('mt-px flex size-6 shrink-0 items-center justify-center rounded-md bg-hover text-muted-foreground [&_svg]:size-icon-sm', row.tone && `${TONE[row.tone]} ${row.tone === 'danger' ? 'bg-danger-surface' : 'bg-attn-surface'}`)}>
      {Icon ? <Icon /> : account ? <AccountIcon account={account} /> : <UserRound />}
    </span>
  );
}

function SettingRow({ row, account, open, onToggle, onClose }: { row: Row; account: Pick<Profile, 'kind' | 'provider'> | undefined; open: boolean; onToggle: () => void; onClose: () => void }) {
  const choices = row.options;
  const body: ReactNode = (
    <>
      <RowIcon row={row} account={account} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-xs text-muted-foreground">{row.label}</span>
        {row.dimmed !== undefined ? null : <span className={cn('flex min-w-0 items-center gap-1 text-sm text-foreground', row.tone && TONE[row.tone])}><span className={cn(row.id === 'terminal' ? 'wrap-anywhere' : 'truncate', row.tone && 'font-medium')} title={row.value}>{row.value}</span>{row.options || row.chip ? <ChevronDown aria-hidden className={cn('size-icon-sm shrink-0 text-muted-foreground transition-quick', open && 'rotate-180')} /> : null}</span>}
        {row.meter !== undefined ? (
          <span aria-hidden className="mt-1 h-1 overflow-hidden rounded-full bg-hover">
            <span className={cn('block h-full rounded-full bg-foreground/70', row.tone === 'attn' && 'bg-attn', row.tone === 'danger' && 'bg-danger')} style={{ width: `${row.meter}%` }} />
          </span>
        ) : null}
        {row.dimmed ?? row.note ? <span data-setting-note className={cn('wrap-anywhere text-muted-foreground', row.dimmed !== undefined ? 'text-sm' : 'text-xs')}>{row.dimmed ?? row.note}</span> : null}
      </span>
    </>
  );
  const look = 'flex w-full items-start gap-2.5 rounded-md px-2 py-1.5 text-left';
  return (
    <li data-testid={`chat-setting-${row.id}`} data-dimmed={row.dimmed !== undefined ? '' : undefined} data-tone={row.tone} className={cn(row.dimmed !== undefined && 'opacity-(--idx-effect-disabled-opacity)')}>
      {row.toggle ? (
        <button type="button" aria-pressed={row.toggle.on} aria-label={`${row.label}: ${row.value}`} className={cn(look, 'transition-quick hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring')}
          onClick={() => row.toggle?.onSelect()}>{body}</button>
      ) : row.options || row.chip ? (
        <button type="button" aria-expanded={row.options ? open : undefined} aria-label={`${row.label}: ${row.value}`} className={cn(look, 'transition-quick hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring')}
          onClick={() => { if (row.options) onToggle(); else if (row.chip) { onClose(); openChip(row.chip); } }}>{body}</button>
      ) : (
        <div role="group" aria-label={`${row.label}: ${row.value}${row.dimmed ? `. ${row.dimmed}` : ''}`} className={look}>{body}</div>
      )}
      {open && choices ? (
        <ul role="radiogroup" aria-label={row.label} className="mb-1 ml-11 flex flex-col">
          {choices.map((o) => (
            <li key={o.id}>
              <button type="button" role="radio" aria-checked={o.checked} onClick={() => { o.onSelect(); }}
                className="flex w-full items-start gap-2 rounded-md px-2 py-1 text-left transition-quick hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <Check aria-hidden className={cn('mt-0.5 size-icon-sm shrink-0 text-foreground', !o.checked && 'invisible')} />
                <span className="flex min-w-0 flex-col"><span className="flex items-center gap-1.5 text-sm text-foreground">{o.label}</span>{o.description ? <span className="text-xs text-muted-foreground wrap-anywhere">{o.description}</span> : null}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

/** `toolbar` is the composer chip (measured by toolbarFit.ts); otherwise a quiet header chip (a chat with no composer, e.g. Antigravity). */
export function ChatSettingsChip({ compact = true, toolbar = true }: { compact?: boolean; toolbar?: boolean }) {
  const view = useChatSettingsRows();
  const [open, setOpen] = useState(false);
  const [row, setRow] = useState<string | null>(null);
  const anchor = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => { setOpen(false); setRow(null); }, []);
  if (!view) return null;
  const tunable = view.rows.some((r) => ['effort', 'fast', 'style'].includes(r.id) && r.dimmed === undefined);
  const foot = !view.started ? CHAT_SETTINGS.footDraft : view.rows.some((r) => r.id === 'terminal') ? CHAT_SETTINGS.footOwnTerminal(CLI_FEATURES.names.antigravity) : tunable ? CHAT_SETTINGS.footStarted : null;
  const off = view.rows.filter((r) => r.dimmed !== undefined);
  const summary = view.rows.filter((r) => r.dimmed === undefined).map((r) => `${r.label}: ${r.value}`).join(' · ');
  const name = `${CHAT_SETTINGS.title}`;
  const title = `${CHAT_SETTINGS.title}. ${summary}`;
  return (
    <>
      <Button ref={anchor} type="button" variant="ghost" aria-label={name} title={title} aria-haspopup="dialog" aria-expanded={open} data-testid="chat-settings-chip"
        {...(toolbar ? { 'data-picker': 'settings' } : {})}
        onClick={() => (open ? close() : setOpen(true))}
        className={toolbar ? 'h-control-sm shrink-1000000000! gap-1 px-2 text-muted-foreground min-w-(--picker-min)' : 'h-control-xs gap-1 px-1.5 text-xs text-muted-foreground'}>
        <SlidersHorizontal className={view.rows.some((r) => r.tone === 'danger') ? 'text-danger-text' : view.rows.some((r) => r.tone === 'attn') ? 'text-attn-text' : undefined} />{compact ? null : <span data-picker-label className="truncate">{CHAT_SETTINGS.chip}</span>}
      </Button>
      <Popover anchor={anchor} open={open} onClose={close} label={CHAT_SETTINGS.title}>
        <div data-testid="chat-settings-popover" className="flex flex-col gap-1 p-1">
          <p className="px-2 pt-1 text-xs font-medium text-muted-foreground">{CHAT_SETTINGS.title}</p>
          {(['who', 'how', 'limits'] as const).map((id) => {
            const items = view.rows.filter((r) => r.section === id && r.dimmed === undefined);
            if (items.length === 0) return null;
            return (
              <section key={id} aria-label={CHAT_SETTINGS.sections[id]} className="flex flex-col">
                <h3 className="px-2 pt-2 group-label text-muted-foreground">{CHAT_SETTINGS.sections[id]}</h3>
                <ul className="flex flex-col">
                  {items.map((r) => <SettingRow key={r.id} row={r} account={view.account} open={row === r.id} onToggle={() => setRow(row === r.id ? null : r.id)} onClose={close} />)}
                </ul>
              </section>
            );
          })}
          {off.length > 0 ? (
            <details data-testid="chat-settings-unavailable" className="group px-2 pt-2">
              <summary className="flex cursor-pointer list-none items-center gap-1 rounded-md py-1 text-sm text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <span className="min-w-0 flex-1">{CHAT_SETTINGS.unavailable(off.map((r) => r.label.toLowerCase()))}</span>
                <ChevronDown aria-hidden className="size-icon-sm shrink-0 transition-quick group-open:rotate-180" />
              </summary>
              <ul className="flex flex-col">
                {off.map((r) => <SettingRow key={r.id} row={r} account={view.account} open={false} onToggle={() => undefined} onClose={close} />)}
              </ul>
            </details>
          ) : null}
          {foot ? <p data-testid="chat-settings-foot" className="px-2 pb-1 text-xs text-muted-foreground">{foot}</p> : null}
        </div>
      </Popover>
    </>
  );
}
