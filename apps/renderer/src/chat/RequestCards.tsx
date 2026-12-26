import { CALM_SCREEN } from '@idx/protocol/config-calm-screen';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Permission } from '../host/rpc';
import { PermissionCard, PlanText } from './PermissionCard';
import { OnBox, useRequestDock } from './questionDock';
import { SlotItem } from './slot/Slot';

const isPlan = (p: Permission): boolean => p.elicitation === undefined && p.tool === 'ExitPlanMode';
const lineOf = (p: Permission): string => {
  const C = CALM_SCREEN.slot;
  if (p.elicitation !== undefined) return C.form;
  if (isPlan(p)) return C.plan;
  return p.isQuestion === true || p.tool === 'AskUserQuestion' ? C.question : C.approval;
};

/**
 * ticket 1949, 2032: what this chat waits on, one card at a time on its message box (the others are a line with Show). A plan is read in the thread, where
 * there is room, and answered on the box. Without a message box the cards stay at the end of the thread.
 */
export function RequestCards({ sessionId, pending, focused, entered }: { sessionId: string; pending: readonly Permission[]; focused: boolean; entered: (id: string) => boolean }) {
  const dock = useRequestDock(sessionId);
  // A plan whose place in the thread is off screen cannot be approved until it is back (its card says Read plan).
  const [away, setAway] = useState<Readonly<Record<string, boolean>>>({});
  const seen = useCallback((id: string, on: boolean) => setAway((now) => ((now[id] === true) === !on ? now : { ...now, [id]: !on })), []);
  const texts = useRef(new Map<string, HTMLElement>());
  const cards = pending.map((p) => (
    <SlotItem key={p.id} rank="request" line={lineOf(p)}>
      {(active) => <PermissionCard permission={p} active={active && focused} enter={entered(p.id)}
        {...(dock && isPlan(p) ? { plan: { inView: away[p.id] !== true, read: () => texts.current.get(p.id)?.scrollIntoView({ block: 'start' }) } } : {})} />}
    </SlotItem>
  ));
  if (!dock) return <>{cards}</>;
  return (
    <>
      {pending.filter(isPlan).map((p) => <InThread key={p.id} id={p.id} onSeen={seen} texts={texts.current}><PlanText permission={p} /></InThread>)}
      {createPortal(<OnBox.Provider value>{cards}</OnBox.Provider>, dock)}
    </>
  );
}

/** Says whether any of it is on screen. */
function InThread({ id, onSeen, texts, children }: { id: string; onSeen(id: string, on: boolean): void; texts: Map<string, HTMLElement>; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    texts.set(id, el);
    const io = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver((es) => { const last = es[es.length - 1]; if (last) onSeen(id, last.isIntersecting); });
    io?.observe(el);
    return () => { texts.delete(id); io?.disconnect(); };
  }, [id, onSeen, texts]);
  return <div ref={ref} data-plan-in-thread className="min-w-0">{children}</div>;
}
