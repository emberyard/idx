import { AGENT_ACTIVITY, AGENT_CHOICE_LABEL, CHAT_OPTIONS, CHAT_SETTINGS, CLI_FEATURES, GLOSSARY, ACCOUNTS, PERMISSION_MODES, TRUST, permissionModeInfo, permissionModeDescription , RENDERER } from '#config';
import { BYPASS_HELD } from '@idx/protocol/config-bypass';
import { Brain, Check, ChevronDown, Cpu, Gauge, Palette, ShieldCheck, SlidersHorizontal, UserRound, Zap, type LucideIcon } from 'lucide-react';
import { type ReactNode, type RefObject, useCallback, useRef, useState } from 'react';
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
import { isAntigravity, isMetered, kindInfo } from '../store/profiles';
import { EMPTY_MESSAGES } from '../store/store';
import { usePrefs } from '../theme/prefs';
import type { Profile } from '../host/rpc';
import { Button, Fold, RadioGroup, Row as KitRow, Tooltip } from '../ui';
import { contextLevel } from '@idx/protocol/limit-view';
import { ModeGlyph } from '../ui/ModeGlyph';
import { type ChatOptionControls, effortControl, effortLabel, useChatOptionControls, useChatOptionsState } from './ChatOptionsPickers';
import { chipModel, isAutoChoice, buildModelMenu, earlyFor, modelChipLabel, useChatAgent, useChatModels } from './models';
import { besideAlias, useModelSeen } from './modelSeen';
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
  /** A permission mode row: its value carries the mode's bars (ticket 1171). */
  mode?: string | undefined;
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
  const seen = useModelSeen(ctx);
  const { cli, model, options, loaded } = state;
  if (cli === null) return null;

  const account = profiles.find((p) => p.id === profileId);
  const cliName = AGENT_CHOICE_LABEL[account ? kindInfo(account).agent : chatCli(agent, false) ?? 'claude'];
  const own = cli === 'antigravity' && isAntigravity(account) ? CHAT_SETTINGS.ownTerminal(CLI_FEATURES.names.antigravity) : undefined;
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

  if (own) rows.push({ id: 'terminal', section: 'how', label: CHAT_SETTINGS.ownTerminalSettings, icon: Cpu, value: CHAT_SETTINGS.setIn(CLI_FEATURES.names.antigravity) });
  else {
    const menu = buildModelMenu(models, provider, [], earlyFor(provider, cli === 'antigravity' ? 'antigravity' : null), cli === 'antigravity' ? 'antigravity' : null);
    const auto = isAutoChoice(current, menu);
    // The CLI's own words about the model (Grok: "Fast variant. 2x the price."), quoted from its model list, never written here.
    const name = modelChipLabel(current, menu, models);
    // ticket 1860: the exact version that last answered beside an alias.
    const beside = cli === 'claude' && profileId ? besideAlias(name, auto ? menu.auto.value : current, seen[profileId]) : null;
    const value = beside ? `${name} ${beside}` : name;
    const raw = model?.description?.trim();
    const said = raw && raw.toLowerCase() !== 'default' && raw.toLowerCase() !== name.toLowerCase() ? raw : undefined;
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
      id: 'mode', section: 'how', label: R.mode, icon: modeIcon(info.icon), mode, value: GLOSSARY.chip.mode(info.label, mode),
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
      // The context meter's own steps (`contextLevel`): ink, amber "Close to full", red "Almost full"; never the plan-limit words.
      ...(() => { const step = contextLevel(ctx.percentage); return { tone: step.level === 'full' ? 'danger' as const : step.level === 'near' ? 'attn' as const : undefined, ...(step.short ? { note: step.short } : {}) }; })(),
    });
  }

  return { rows, started, account };
}

/** Opens the toolbar chip that owns a change (CLI, model, and a mode that asks first), after the popover has closed. */
function openChip(role: 'profile' | 'model' | 'mode'): void {
  // ticket 1877: the calmer box keeps one control for agent, account and model, and shows the mode chip only when it has something to say.
  const find = () => document.querySelector<HTMLElement>(`[data-picker="${role}"]`) ?? (role === 'mode' ? null : document.querySelector<HTMLElement>('[data-picker="all"]'));
  requestAnimationFrame(() => {
    const chip = find();
    if (chip) return chip.click();
    window.dispatchEvent(new Event(RENDERER.showModeChipEvent));
    requestAnimationFrame(() => find()?.click());
  });
}

const TONE = { attn: 'text-attn-text', danger: 'text-danger-text' } as const;

/** The setting's glyph, the same one its toolbar chip and menu entry use; a risky or paid state tints it. */
function RowIcon({ row, account }: { row: Row; account: Pick<Profile, 'kind' | 'provider'> | undefined }) {
  const Icon = row.icon === 'cli' ? null : row.icon;
  return <span aria-hidden className={cn('inline-grid place-items-center', row.tone && TONE[row.tone])}>{Icon ? <Icon /> : account ? <AccountIcon account={account} /> : <UserRound />}</span>;
}

/**
 * One setting = one kit row: glyph, name, and the current value on the right edge (one line). A note that changes a decision
 * (the agent is fixed, the CLI's own words about the model, a near-full context) is the row's quiet second line. A row with
 * choices opens them below as a radio list: one row per choice, the current one checked.
 */
function SettingRow({ row, account, open, onToggle, onClose }: { row: Row; account: Pick<Profile, 'kind' | 'provider'> | undefined; open: boolean; onToggle: () => void; onClose: () => void }) {
  const choices = row.options;
  const dimmed = row.dimmed !== undefined;
  const value = dimmed ? null : (
    <span className="flex min-w-0 items-center gap-1.5">
      <span data-setting-value className={cn('max-w-56 truncate type-ui text-foreground', row.tone && `${TONE[row.tone]} font-medium`)}>{row.value}</span>
      {row.mode ? <ModeGlyph mode={row.mode} /> : null}
      {row.options || row.chip ? <ChevronDown aria-hidden className={cn('size-icon-sm shrink-0 text-muted-foreground transition-quick', open && 'rotate-180')} /> : null}
    </span>
  );
  const note = row.dimmed ?? row.note;
  const meter = row.meter !== undefined ? (
    <span aria-hidden className="mt-1 h-1 overflow-hidden rounded-full bg-hover">
      <span className={cn('block h-full rounded-full bg-foreground/70', row.tone === 'attn' && 'bg-attn', row.tone === 'danger' && 'bg-danger')} style={{ width: `${row.meter}%` }} />
    </span>
  ) : undefined;
  const onClick = row.toggle ? () => row.toggle?.onSelect()
    : row.options ? onToggle
    : row.chip ? () => { onClose(); if (row.chip) openChip(row.chip); }
    : undefined;
  const label = `${row.label}: ${row.value}${row.dimmed ? `. ${row.dimmed}` : ''}`;
  return (
    <li data-testid={`chat-setting-${row.id}`} data-dimmed={dimmed ? '' : undefined} data-tone={row.tone}>
      <KitRow variant="setting" size={note || meter ? 'lg' : 'md'} title={row.label} disabled={dimmed}
        leading={<RowIcon row={row} account={account} />} meta={value}
        note={<>{note ? <span data-setting-note className="type-meta text-muted-foreground wrap-anywhere">{note}</span> : null}{meter}</>}
        {...(onClick ? { onClick } : {})}
        controlProps={{
          'aria-label': label,
          ...(row.toggle ? { 'aria-pressed': row.toggle.on } : {}),
          ...(row.options ? { 'aria-expanded': open } : {}),
          ...(onClick ? {} : { role: 'group' }),
        }} />
      {open && choices ? (
        <RadioGroup label={row.label} className="mb-1 ml-6 gap-0">
          {choices.map((o) => (
            <KitRow key={o.id} size={o.description ? 'lg' : 'md'} title={o.label} {...(o.description ? { description: o.description } : {})} selected={o.checked}
              leading={<Check aria-hidden data-option-check className={cn('text-foreground', !o.checked && 'invisible')} />}
              meta={o.mode ? <ModeGlyph mode={o.mode} /> : undefined}
              onClick={() => { o.onSelect(); }}
              controlProps={{ role: 'radio', 'aria-checked': o.checked, 'aria-label': o.description ? `${o.label}. ${o.description}` : o.label }} />
          ))}
        </RadioGroup>
      ) : null}
    </li>
  );
}

/**
 * The panel of every setting of the chat, anchored to `anchor`. Opened from the "+" menu of the message box (v5: the sliders chip left the row) and from the
 * header chip of a chat that has no message box. Mount it only while it is open: it reads the settings it lists.
 */
export function ChatSettingsPanel({ anchor, onClose, side = 'top', align = 'start' }: { anchor: RefObject<HTMLElement | null>; onClose: () => void; side?: 'top' | 'bottom'; align?: 'start' | 'end' }) {
  const view = useChatSettingsRows();
  const [row, setRow] = useState<string | null>(null);
  if (!view) return null;
  const tunable = view.rows.some((r) => ['effort', 'fast', 'style'].includes(r.id) && r.dimmed === undefined);
  const foot = !view.started ? CHAT_SETTINGS.footDraft : view.rows.some((r) => r.id === 'terminal') ? CHAT_SETTINGS.footOwnTerminal(CLI_FEATURES.names.antigravity) : tunable ? CHAT_SETTINGS.footStarted : null;
  const off = view.rows.filter((r) => r.dimmed !== undefined);
  return (
    <Popover anchor={anchor} open onClose={onClose} label={CHAT_SETTINGS.title} side={side} align={align}>
      <div data-testid="chat-settings-popover" className="flex flex-col gap-1 p-1">
        <p className="px-2 pt-1 text-xs font-medium text-muted-foreground">{CHAT_SETTINGS.title}</p>
        {(['who', 'how', 'limits'] as const).map((id) => {
          const items = view.rows.filter((r) => r.section === id && r.dimmed === undefined);
          if (items.length === 0) return null;
          return (
            <section key={id} aria-label={CHAT_SETTINGS.sections[id]} className="flex flex-col">
              <h3 className="px-2 pt-2 group-label text-muted-foreground">{CHAT_SETTINGS.sections[id]}</h3>
              <ul className="flex flex-col">
                {items.map((r) => <SettingRow key={r.id} row={r} account={view.account} open={row === r.id} onToggle={() => setRow(row === r.id ? null : r.id)} onClose={onClose} />)}
              </ul>
            </section>
          );
        })}
        {off.length > 0 ? (
          <Fold data-testid="chat-settings-unavailable" retain className="px-2 pt-1" headerClassName="text-xs"
            label={<span className="min-w-0 flex-1 truncate">{CHAT_SETTINGS.unavailable(off.map((r) => r.label.toLowerCase()))}</span>}>
            <ul className="flex flex-col">
              {off.map((r) => <SettingRow key={r.id} row={r} account={view.account} open={false} onToggle={() => undefined} onClose={onClose} />)}
            </ul>
          </Fold>
        ) : null}
        {foot ? <p data-testid="chat-settings-foot" className="px-2 pb-1 text-xs text-muted-foreground">{foot}</p> : null}
      </div>
    </Popover>
  );
}

/** A quiet header chip (a chat with no message box, e.g. Antigravity). The message box has no such chip any more: its settings are in the "+" menu. */
export function ChatSettingsChip({ compact = true }: { compact?: boolean; /** Kept so the header call site compiles. */ toolbar?: boolean }) {
  const view = useChatSettingsRows();
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setOpen(false), []);
  if (!view) return null;
  const summary = view.rows.filter((r) => r.dimmed === undefined).map((r) => `${r.label}: ${r.value}`).join(' · ');
  const name = `${CHAT_SETTINGS.title}`;
  const title = `${CHAT_SETTINGS.title}. ${summary}`;
  return (
    <>
      <Tooltip label={title}>
      <Button ref={anchor} type="button" variant="ghost" aria-label={name} aria-description={title} aria-haspopup="dialog" aria-expanded={open} data-testid="chat-settings-chip"
        onClick={() => (open ? close() : setOpen(true))}
        className="min-h-control-xs gap-1 px-1.5 text-xs text-muted-foreground">
        <SlidersHorizontal className={view.rows.some((r) => r.tone === 'danger') ? 'text-danger-text' : view.rows.some((r) => r.tone === 'attn') ? 'text-attn-text' : undefined} />{compact ? null : <span data-picker-label className="truncate">{CHAT_SETTINGS.chip}</span>}
      </Button>
      </Tooltip>
      {open ? <ChatSettingsPanel anchor={anchor} onClose={close} side="bottom" align="end" /> : null}
    </>
  );
}
