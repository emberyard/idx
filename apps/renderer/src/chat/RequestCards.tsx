import { CALM_SCREEN } from '@idx/protocol/config-calm-screen';
import { createPortal } from 'react-dom';
import type { Permission } from '../host/rpc';
import { PermissionCard } from './PermissionCard';
import { useRequestDock } from './questionDock';
import { SlotItem } from './slot/Slot';

const lineOf = (p: Permission): string => {
  const C = CALM_SCREEN.slot;
  if (p.elicitation !== undefined) return C.form;
  if (p.tool === 'ExitPlanMode') return C.plan;
  return p.isQuestion === true || p.tool === 'AskUserQuestion' ? C.question : C.approval;
};

/**
 * ticket 1949: what this chat waits on, one card at a time in the slot above its message box (the others are a line with Show). Without a message
 * box they stay at the end of the thread. A question draws itself on the box (chat/questionDock).
 */
export function RequestCards({ sessionId, pending, focused, entered }: { sessionId: string; pending: readonly Permission[]; focused: boolean; entered: (id: string) => boolean }) {
  const dock = useRequestDock(sessionId);
  const cards = pending.map((p) => (
    <SlotItem key={p.id} rank="request" line={lineOf(p)}>
      {(active) => <PermissionCard permission={p} active={active && focused} enter={entered(p.id)} />}
    </SlotItem>
  ));
  return dock ? createPortal(cards, dock) : <>{cards}</>;
}
