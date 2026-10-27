import type { ReactNode } from 'react';
import { PHONE_REMOTE } from '@idx/protocol/config';
import type { Session } from '@idx/protocol/schemas';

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
