import { useId, useSyncExternalStore, type ReactNode } from 'react';
import { relTime } from '@idx/phone-core';
import { DANGER_DIALOGS, GLOSSARY, PHONE_REMOTE, MODE_BARS, permissionModeDescription, permissionModeInfo, phoneStartMode, type PermissionModeId } from '@idx/protocol/config';
import type { Session } from '@idx/protocol/schemas';
import type { Snooze } from '@idx/protocol/schemas';
import { ACCOUNT_KIND_INFO, CHAT_IDENTITY, CLI_MARK, MODELS, PROVIDER_MARK_COPY, SNOOZE, type AgentChoice } from '@idx/protocol/config';
import { resolveProviderMark } from '@idx/protocol/provider-marks';
import { BRAND_COLOUR, BRAND_DOMINANT, BRAND_ICONS, brandColourMarkup, type BrandIconId } from '@idx/protocol/brand-icons';
import { contrast, paint, parseColor, type ThemeName } from '@idx/tokens';
import { compactModelName } from '@idx/protocol/model-search';
import { useConn } from '../app';
import { usePhone } from '../store';
import { useV2, type ThemeChoice } from '../v2';
import { Icon } from './icons';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { BYPASS_HELD, bypassAsksSentence } from '@idx/protocol/config-bypass';
import { Badge, Button, Disclosure, IconButton, Loader, Notice, RowItem, RowMainLink, RowSub, RowTitle, Sheet, SheetActions, type BadgeStatus } from '../kit';
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';

export { Loader };

const A = PHONE_REMOTE.app;

export function Header({ title, subtitle, back, action }: { title: string; subtitle?: ReactNode; back?: boolean; action?: ReactNode }) {
  return (
    <header className="bar">
      {back ? <IconButton variant="ghost" className="bar-back" aria-label={A.back} onClick={() => window.history.length > 1 ? window.history.back() : window.location.replace('#/')}><Icon name="back" /></IconButton> : null}
      <div className="bar-title">
        <h1 dir="auto">{title}</h1>
        {subtitle ? <p className="bar-sub">{subtitle}</p> : null}
      </div>
      {action ?? <span className="bar-spacer" />}
    </header>
  );
}

/** One state per chat, in words (shape + text, never colour alone). */
export function statusWord(s: Session['status']): string | null {
  return s === 'working' ? PHONE_WORDS.state.running : s === 'needs_you' ? PHONE_WORDS.state.needs_you : s === 'error' ? PHONE_WORDS.state.failed : null;
}

export function StatusTag({ status }: { status: Session['status'] }) {
  const word = statusWord(status);
  if (!word) return null;
  return <Badge status={status as BadgeStatus}>{word}</Badge>;
}

/** IDX-624 S2: a chat row's mark: its state in words, or "New reply" (dot + word) for a finished reply nobody has read. */
export function ChatTag({ status, unread }: { status: Session['status']; unread: boolean }) {
  if (statusWord(status) || !unread) return <StatusTag status={status} />;
  return <><span className="unread-dot" aria-hidden /><Badge status="new" data-testid="chat-unread">{PHONE_WORDS.state.new_reply}</Badge></>;
}

/** IDX-1171: the 4-bar exposure glyph, the desktop's: a mode fills `step` of the bars. */
export function ModeBars({ mode }: { mode: string }) {
  const { step } = permissionModeInfo(mode as PermissionModeId);
  return (
    <span className="mode-bars" aria-hidden data-mode-bars={step}>
      {Array.from({ length: MODE_BARS }, (_, i) => <i key={i} data-on={i < step ? '' : undefined} />)}
    </span>
  );
}

/** IDX-1171: a mode's mark: its own icon, its word and its bars, in its colour. Same on the chip, the picker and the lists, so one mode looks the same everywhere. */
export function ModeMark({ mode, word = true }: { mode: string; word?: boolean }) {
  const info = permissionModeInfo(mode as PermissionModeId);
  return (
    <span className="mode-mark" data-testid="mode-mark" data-mode={info.id}>
      {word ? <span className="mode-word">{info.label}</span> : null}
    </span>
  );
}

/**
 * IDX-679: the mode badge, by the desktop's rule: only a mode other than the one the project starts new chats in. IDX-1171: except a mode
 * that never asks (Bypass), which is always badged, in ink, with its word, never in red and never by colour alone.
 */
export function ModeBadge({ mode, projectId }: { mode: string | undefined; projectId: string }) {
  const facts = usePhone((s) => s.safety);
  if (!mode) return null;
  const info = permissionModeInfo(mode as PermissionModeId);
  if (!info.dangerous && mode === startOf(facts, projectId)) return null;
  const description = mode === 'bypass' ? permissionModeDescription('bypass', 'claude', facts.bypassHeld) : info.description;
  return <Badge status="mode" variant="neutral" data-testid="mode-badge" title={`Permission mode: ${info.label}. ${description}`}><ModeMark mode={mode} word={false} />{GLOSSARY.chip.mode(info.label, mode)}</Badge>;
}

/** The mode new chats in this project start in (the desktop's project default, not limited to what a phone may pick). */
export function startOf(facts: ReturnType<typeof usePhone.getState>['safety'], projectId: string): string {
  return phoneStartMode(facts, projectId, ['ask', 'accept-edits', 'plan', 'auto', 'dont-ask', 'bypass']);
}

/** IDX-679: the desktop's one Bypass confirmation (same words), as a bottom sheet with Cancel as the default. */
export function BypassSheet({ onCancel, onConfirm, scope = 'thisProject' }: { onCancel(): void; onConfirm(): void; scope?: keyof typeof DANGER_DIALOGS.bypass.scope }) {
  const C = DANGER_DIALOGS;
  return (
    <Sheet variant="confirm" onClose={onCancel} aria-labelledby="bypass-title" data-testid="bypass-confirm">
      <h2 id="bypass-title">{C.bypass.title(C.bypass.scope[scope])}</h2>
      <p>{C.bypass.body}</p>
      <SheetActions>
        <Button autoFocus data-testid="bypass-cancel" onClick={onCancel}>{C.cancel}</Button>
        <Button variant="primary" data-testid="bypass-ok" onClick={onConfirm}>{C.bypass.confirm}</Button>
      </SheetActions>
    </Sheet>
  );
}

/** IDX-922: a time on its own in a row ("now", "5m"): under ten seconds is "now", since "0s" reads like a glitch. */
export function when(ms: number, now = Date.now()): string {
  return now - ms < 10_000 ? PHONE_WEB.copy.now : ago(ms, now);
}

/**
 * IDX-1180 (POLISH R10): how long something has run, one form: 42s, 4m 07s (under ten minutes), 16m, 1h 05m, 2d 3h. Ages of things that
 * finished stay on `ago` (now, 3m, 2h, 4d).
 */
export function elapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 10) return `${m}m ${String(s % 60).padStart(2, '0')}s`;
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ${String(m % 60).padStart(2, '0')}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}


export const ago = relTime;

/** A titled group of rows. `tone` colours the count: amber only for Needs you (tinted, readable), grey otherwise. */
export function Section({ title, count, children, action, tone = 'quiet' }: { title: string; count?: number; children: ReactNode; action?: ReactNode; tone?: 'needs' | 'quiet' }) {
  return (
    <section className="section" data-tone={tone}>
      <div className="section-head">
        <h2>{title}{count ? <span className={`count count-${tone}`}>{count}</span> : null}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

/** IDX-698: when a snoozed chat comes back, in words ("Until 18:00", "Until Sat 09:00", "Until it replies"). */
export function snoozeWhen(z: Pick<Snooze, 'wakeAt'>, now = Date.now()): string {
  if (z.wakeAt === null) return SNOOZE.copy.untilReply;
  const d = new Date(z.wakeAt);
  const sameDay = d.toDateString() === new Date(now).toDateString();
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return SNOOZE.copy.until(sameDay ? time : `${d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })} ${time}`);
}

/** IDX-698: one quiet "N snoozed" fold under a list of chats; each row says when it comes back and has Wake. */
export function SnoozedList({ items, hrefOf: hrefFor }: { items: ReadonlyArray<{ chat: Session; snooze: Snooze }>; hrefOf(id: string): string }) {
  const conn = useConn();
  if (items.length === 0) return null;
  return (
    <Disclosure className="snoozed" data-testid="snoozed" summary={SNOOZE.copy.row(items.length)} summaryTestId="snoozed-row" summaryTitle={SNOOZE.copy.rowHint}>
      <ul className="list">
        {items.map(({ chat, snooze }) => (
          <RowItem snoozed key={chat.id} data-testid="snoozed-chat">
            <RowMainLink href={hrefFor(chat.id)}>
              <RowTitle dir="auto">{chat.title || GLOSSARY.newChat}</RowTitle>
              <RowSub>{SNOOZE.copy.phoneState} · {snoozeWhen(snooze)}</RowSub>
            </RowMainLink>
            <Button small data-testid="snooze-wake" onClick={() => void conn.call('snooze.wake', { sessionId: chat.id }).catch(() => undefined)}>{SNOOZE.copy.phoneWake}</Button>
          </RowItem>
        ))}
      </ul>
    </Disclosure>
  );
}

const PHONE_MARKED: ReadonlySet<string> = new Set(['claude', 'codex', 'gemini', 'grok', 'cursor', 'kimi', 'opencode', 'dsh']);

/** IDX-712: the CLI a chat runs on (a Gemini-family chat on an Antigravity account is Antigravity), as the desktop's `agentOfSession`. */
export function agentOf(session: Pick<Session, 'kind' | 'profileId'>, profiles: ReadonlyArray<{ id: string; kind?: string | undefined }>): AgentChoice | null {
  // IDX-1674: every CLI with a bundled company mark (Codex, Kimi, OpenCode and DeepSeek showed their raw name here before).
  if (!PHONE_MARKED.has(session.kind)) return null;
  const kind = profiles.find((p) => p.id === session.profileId)?.kind;
  return session.kind === 'gemini' && kind !== undefined && ACCOUNT_KIND_INFO[kind as keyof typeof ACCOUNT_KIND_INFO]?.agent === 'antigravity' ? 'antigravity' : (session.kind as AgentChoice);
}

/** Ticket 1190: colour is the desktop default. A vendor fill that misses 3:1 on the window stays ink. */
function brandReaches(id: BrandIconId, theme: ThemeName): boolean {
  const hex = BRAND_DOMINANT[id];
  if (!hex) return true;
  return contrast(parseColor(hex), paint(theme, ['background'])) >= 3;
}

/** System follows the phone. Light and Dark are the saved choice. */
export function resolvedPhoneTheme(choice: ThemeChoice, system: ThemeName): ThemeName {
  return choice === 'light' || choice === 'dark' ? choice : system;
}

function systemScheme(): ThemeName {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return 'dark';
  return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

function useResolvedPhoneTheme(): ThemeName {
  const choice = useV2((s) => s.theme);
  const system = useSyncExternalStore(
    (onChange) => {
      if (typeof window.matchMedia !== 'function') return () => undefined;
      const mq = window.matchMedia('(prefers-color-scheme: light)');
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    },
    systemScheme,
    () => 'dark' as ThemeName,
  );
  return resolvedPhoneTheme(choice, system);
}

/**
 * Ticket 813 / IDX-1193: the company mark from the shared registry, in the vendor's colours (the desktop default).
 * A black-or-white mark uses the foreground. Colour is never the only name: the accessible name stays beside it.
 */
export function BrandIcon({ id, label }: { id: BrandIconId; label?: string }) {
  const icon = BRAND_ICONS[id];
  const uid = useId();
  const colour = brandReaches(id, useResolvedPhoneTheme()) ? BRAND_COLOUR[id] : undefined;
  return (
    <svg data-brand-icon={id} data-brand-tone={colour ? 'colour' : 'mono'} viewBox={icon.viewBox} role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}
      className={`brand-icon${colour?.kind === 'ink' ? ' brand-ink' : ''}`} fill={colour?.kind === 'flat' ? colour.fill : 'currentColor'}>
      {colour?.kind === 'art'
        ? <g dangerouslySetInnerHTML={{ __html: brandColourMarkup(colour.markup, uid) }} />
        : icon.paths.map((d) => <path key={d.slice(0, 16)} d={d} />)}
    </svg>
  );
}

const BYPASS_NOTICE_KEY = 'idx.phone.bypassNoticeDismissed';

/** Closing the sentence hides it for this project only. Another project still shows it. */
export function bypassNoticeKey(projectId: string): string {
  return `${BYPASS_NOTICE_KEY}.${projectId}`;
}

export function bypassNoticeDismissed(projectId: string): boolean {
  if (!projectId) return false;
  try { return window.localStorage.getItem(bypassNoticeKey(projectId)) === '1'; } catch { return false; }
}

export function dismissBypassNotice(projectId: string): void {
  if (!projectId) return;
  try { window.localStorage.setItem(bypassNoticeKey(projectId), '1'); } catch { /* private mode: gone for this visit via state */ }
}

export function BypassOnce({ held, onDismiss }: { held: Parameters<typeof bypassAsksSentence>[0] | undefined; onDismiss(): void }) {
  return (
    <div className="bypass-once" data-bypass-notice data-testid="bypass-notice">
      <Notice data-testid="bypass-asks">{`${permissionModeInfo('bypass').label} is on. ${bypassAsksSentence(held ?? BYPASS_HELD.defaultHeld)}`}</Notice>
      <IconButton variant="quiet" aria-label="Close" data-testid="bypass-notice-close" onClick={onDismiss}><Icon name="x" /></IconButton>
    </div>
  );
}

/** IDX-712 / ticket 813: the company mark for the CLI a chat runs on, named in words for VoiceOver. */
/**
 * IDX-1131 / IDX-1180: the name a person reads for a model id: "claude-sonnet-4-5-20250929" is "Sonnet 4.5", "gemini-2.5-pro" is
 * "Gemini 2.5 Pro". The vendor prefix and a trailing date go, digit groups join with a dot, words get a capital. The default alias shows
 * nothing. Never a raw id in a row.
 */
export function shortModel(model: string | undefined): string | null {
  if (!model || model === MODELS.defaultAlias) return null;
  // IDX-1370: a local-style id (`org/name-GGUF:Q5_K_M`, `family:70b-instruct-q4_K_M`) keeps its tag: the middle is cut, never the end.
  if (/[:/]/.test(model) && !/^[a-z]+\/[a-z0-9.-]+$/i.test(model.replace(/-\d{8}$/, ''))) return compactModelName(model, CHAT_IDENTITY.quietMax);
  const tail = model.split('/').filter(Boolean).pop() ?? model;
  const parts = tail.replace(/-\d{8}$/, '').replace(/^claude-/, '').split(/[-_\s]+/).filter(Boolean);
  const words: string[] = [];
  for (const w of parts) {
    if (/^\d+$/.test(w) && /^\d+(\.\d+)*$/.test(words[words.length - 1] ?? '')) words[words.length - 1] += `.${w}`;
    else words.push(w);
  }
  const name = words.map((w) => (/^\d/.test(w) ? w : `${w.charAt(0).toUpperCase()}${w.slice(1)}`)).join(' ');
  return name.length > CHAT_IDENTITY.quietMax ? `${name.slice(0, CHAT_IDENTITY.quietMax - 1)}${CHAT_IDENTITY.ellipsis}` : name;
}

export function CliMark({ session }: { session: Pick<Session, 'kind' | 'profileId'> }) {
  const profiles = usePhone((s) => s.profiles);
  const agent = agentOf(session, profiles);
  // An added agent has no company mark. The row shows its letters.
  if (session.kind === 'acp') {
    const label = CLI_MARK.copy.label(CLI_MARK.products.acp);
    return <span className="cli-mark" data-cli-mark="acp" role="img" aria-label={label} title={label}>{CLI_MARK.marks.acp}</span>;
  }
  if (!agent || agent === 'acp') return <span>{session.kind}</span>;
  const label = CLI_MARK.copy.label(CLI_MARK.products[agent]);
  return <span className="cli-mark" data-cli-mark={agent} role="img" aria-label={label} title={label}><BrandIcon id={agent} /></span>;
}

/**
 * IDX-1674: the company behind a chat's model, drawn before the model's name on the agents that offer other companies' models (OpenCode, Cursor).
 * Same resolver and words as the desktop (`PROVIDER_MARK_COPY`); a model nobody can name draws the neutral mark. Nothing on a chat whose own mark already names the company.
 */
export function ModelMark({ session }: { session: Pick<Session, 'kind' | 'model'> }) {
  if (!PROVIDER_MARK_COPY.multiCompanyAgents.includes(session.kind) || !session.model) return null;
  const r = resolveProviderMark({ model: session.model });
  const label = PROVIDER_MARK_COPY.label(r.company, shortModel(session.model));
  return <span className="cli-mark" data-provider-mark={r.known ? r.mark : 'generic'} role="img" aria-label={label} title={label}><BrandIcon id={r.mark} /></span>;
}

/** IDX-712: the CLI's product name for a header line ("Claude Code"). */
export function useCliName(session: Pick<Session, 'kind' | 'profileId'> | undefined): string {
  const profiles = usePhone((s) => s.profiles);
  const agent = session ? agentOf(session, profiles) : null;
  if (session?.kind === 'acp') return CLI_MARK.products.acp;
  return agent ? CLI_MARK.products[agent] : session?.kind ?? '';
}
