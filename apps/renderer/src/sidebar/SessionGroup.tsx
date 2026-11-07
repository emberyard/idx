import type { Session } from '../host/rpc';
import { ChevronDown } from 'lucide-react';
import { useState } from 'react';
import { cn } from '../lib/cn';
import { SessionRow } from './SessionRow';

export interface SessionGroupProps {
  label: string;
  sessions: Session[];
  defaultOpen?: boolean;
  slim?: boolean;
  activeId: string | null;
  now: number;
  onSelect: (id: string) => void;
}
export function SessionGroup({ label, sessions, defaultOpen = true, slim = false, activeId, now, onSelect }: SessionGroupProps) {
  const [open, setOpen] = useState(defaultOpen);
  if (sessions.length === 0) return null;
  return (
    <section className="flex flex-col gap-0.5">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}
        className="flex h-control items-center gap-2 px-2.5 text-xs font-medium text-sidebar-muted-foreground transition-quick hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <span>{`${label} (${sessions.length})`}</span>
        <span aria-hidden className="h-px flex-1 bg-sidebar-border" />
        <ChevronDown aria-hidden className={cn('size-icon-status transition-quick', !open && '-rotate-90')} />
      </button>
      {open ? sessions.map((s) => <SessionRow key={s.id} session={s} slim={slim} now={now} active={s.id === activeId} onSelect={() => onSelect(s.id)} />) : null}
    </section>
  );
}
