import type { ReactNode } from 'react';
import { DANGER_DIALOGS, GLOSSARY, PHONE_REMOTE, permissionModeInfo, phoneStartMode, type PermissionModeId } from '@idx/protocol/config';
import type { Session } from '@idx/protocol/schemas';
import type { Snooze } from '@idx/protocol/schemas';
import { SNOOZE } from '@idx/protocol/config';
import { useConn } from '../app';
import { usePhone } from '../store';

const A = PHONE_REMOTE.app;

export function Header({ title, subtitle, back, action }: { title: string; subtitle?: string | undefined; back?: boolean; action?: ReactNode }) {
  return (
    <header className="bar">
      {back ? <button type="button" className="bar-back" aria-label={A.back} onClick={() => window.history.length > 1 ? window.history.back() : window.location.replace('#/')}>‹</button> : <span className="bar-spacer" />}
      <div className="bar-title">
        <h1>{title}</h1>
        {subtitle ? <p>{subtitle}</p> : null}
      </div>
      {action ?? <span className="bar-spacer" />}
    </header>
  );
}

/** One state per chat, in words (shape + text, never colour alone). */
export function statusWord(s: Session['status']): string | null {
  return s === 'working' ? A.working : s === 'needs_you' ? A.waiting : s === 'error' ? A.failed : null;
}

export function StatusTag({ status }: { status: Session['status'] }) {
  const word = statusWord(status);
  if (!word) return null;
  return <span className={`tag tag-${status}`}>{word}</span>;
}

/** IDX-624 S2: a chat row's mark: its state in words, or "New reply" (dot + word) for a finished reply nobody has read. */
export function ChatTag({ status, unread }: { status: Session['status']; unread: boolean }) {
  if (statusWord(status) || !unread) return <StatusTag status={status} />;
  return <><span className="unread-dot" aria-hidden /><span className="tag tag-new" data-testid="chat-unread">{A.newReply}</span></>;
}

/**
 * IDX-679: the mode badge, by the desktop's rule: only a mode other than the one the project starts new chats in. A mode that runs
 * tools without asking (Bypass) is the red one, in words and with a "!" mark, never colour alone.
 */
export function ModeBadge({ mode, projectId }: { mode: string | undefined; projectId: string }) {
  const facts = usePhone((s) => s.safety);
  if (!mode || mode === startOf(facts, projectId)) return null;
  const info = permissionModeInfo(mode as PermissionModeId);
  return <span className={`tag tag-mode${info.dangerous ? ' tag-danger' : ''}`} data-testid="mode-badge" title={`Permission mode: ${info.label}. ${info.description}`}>{info.dangerous ? '! ' : ''}{GLOSSARY.chip.mode(info.label, mode)}</span>;
}

/** The mode new chats in this project start in (the desktop's project default, not limited to what a phone may pick). */
export function startOf(facts: ReturnType<typeof usePhone.getState>['safety'], projectId: string): string {
  return phoneStartMode(facts, projectId, ['ask', 'accept-edits', 'plan', 'auto', 'dont-ask', 'bypass']);
}

/** IDX-679: the desktop's one Bypass confirmation (same words), as a bottom sheet with Cancel as the default. */
export function BypassSheet({ onCancel, onConfirm, scope = 'thisProject' }: { onCancel(): void; onConfirm(): void; scope?: keyof typeof DANGER_DIALOGS.bypass.scope }) {
  const C = DANGER_DIALOGS;
  return (
    <div className="sheet-back" role="presentation" onClick={onCancel}>
      <section className="sheet card-serious" role="alertdialog" aria-modal="true" aria-labelledby="bypass-title" data-testid="bypass-confirm" onClick={(e) => e.stopPropagation()}>
        <h2 id="bypass-title">{C.bypass.title(C.bypass.scope[scope])}</h2>
        <p>{C.bypass.body}</p>
        <div className="sheet-actions">
          <button type="button" className="btn" autoFocus data-testid="bypass-cancel" onClick={onCancel}>{C.cancel}</button>
          <button type="button" className="btn btn-danger" data-testid="bypass-ok" onClick={onConfirm}>{C.bypass.confirm}</button>
        </div>
      </section>
    </div>
  );
}

export function ago(ms: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.round(s / 60)}m`;
  if (s < 86400) return `${Math.round(s / 3600)}h`;
  return `${Math.round(s / 86400)}d`;
}

export function Section({ title, count, children, action }: { title: string; count?: number; children: ReactNode; action?: ReactNode }) {
  return (
    <section className="section">
      <div className="section-head">
        <h2>{title}{count ? <span className="count">{count}</span> : null}</h2>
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
    <details className="snoozed" data-testid="snoozed">
      <summary data-testid="snoozed-row" title={SNOOZE.copy.rowHint}>{SNOOZE.copy.row(items.length)}</summary>
      <ul className="list">
        {items.map(({ chat, snooze }) => (
          <li key={chat.id} className="row row-snoozed" data-testid="snoozed-chat">
            <a className="row-main" href={hrefFor(chat.id)}>
              <span className="row-title">{chat.title || GLOSSARY.newChat}</span>
              <span className="row-sub">{SNOOZE.copy.phoneState} · {snoozeWhen(snooze)}</span>
            </a>
            <button type="button" className="btn btn-small" data-testid="snooze-wake" onClick={() => void conn.call('snooze.wake', { sessionId: chat.id }).catch(() => undefined)}>{SNOOZE.copy.phoneWake}</button>
          </li>
        ))}
      </ul>
    </details>
  );
}
