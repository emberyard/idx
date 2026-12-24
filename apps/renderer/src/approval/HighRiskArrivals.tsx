import { ShieldAlert } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { CALM_SCREEN } from '@idx/protocol/config-calm-screen';
import { heldShellSteps } from '@idx/protocol/bypass-policy';
import { commandTitle } from '@idx/protocol/command-title';
import { APPROVAL_CARD } from '@idx/protocol/config-approval-card';
import type { Permission } from '../host/rpc';
import { isEditableTarget } from '../lib/dom';
import { askText, riskTier } from '../inbox/inboxModel';
import { useActions, useIdx, useIdxStore } from '../store/context';
import { sessionLabel } from '../store/selectors';
import { SlotItem } from '../chat/slot/Slot';
import { Button, Truncate } from '../ui';
import { judgeContextOf } from './riskWord';

/** ticket 1404: a shell request is named by what it does (the card's own title), never by its raw command. */
function arrivalText(who: string, p: Permission): string {
  const command = p.tool === 'Bash' && typeof (p.input as { command?: unknown } | null)?.command === 'string' ? (p.input as { command: string }).command : null;
  if (!command) return `${who} wants ${askText(p)}`;
  const held = p.held ? heldShellSteps(command, { cwd: '/', home: '/' }).map((h) => h.text) : [];
  return APPROVAL_CARD.copy.arrival(who, commandTitle(command, judgeContextOf(p), held));
}

interface Arrival { id: string; chatId: string; text: string }

/**
 * Ticket 1183 (UX-57), 1949: a high-risk request that arrives in another chat while the person is typing stands in the slot above the box, until
 * it is answered. It does not take focus, does not change the text being typed, and never answers the request. Low and medium risk stay quiet.
 */
export function HighRiskArrivals({ sessionId }: { sessionId: string | null }) {
  const store = useIdxStore();
  const actions = useActions();
  const seen = useRef<Set<string> | null>(null);
  const [arrived, setArrived] = useState<readonly Arrival[]>([]);
  useEffect(() => {
    const ids = (): Set<string> => {
      const out = new Set<string>();
      for (const list of Object.values(store.getState().permissions)) for (const p of list ?? []) out.add(p.id);
      return out;
    };
    seen.current = ids();
    return store.subscribe(() => {
      const st = store.getState();
      const known = seen.current ?? new Set<string>();
      for (const [sid, list] of Object.entries(st.permissions)) {
        for (const p of list ?? []) {
          if (known.has(p.id)) continue;
          known.add(p.id);
          if (riskTier(p) !== 'high' || !isEditableTarget(document.activeElement)) continue;
          const session = st.sessions[sid];
          const who = session ? sessionLabel(session) : 'A chat';
          setArrived((now) => [...now, { id: p.id, chatId: sid, text: arrivalText(who, p) }]);
        }
      }
      seen.current = known;
    });
  }, [store]);
  const permissions = useIdx((s) => (arrived.length > 0 ? s.permissions : null));
  const waiting = arrived.filter((a) => a.chatId !== sessionId && permissions?.[a.chatId]?.some((p) => p.id === a.id));
  return (
    <>
      {waiting.map((a) => (
        <SlotItem key={a.id} rank="request" order={2} line={CALM_SCREEN.slot.risk}>
          <div role="status" data-testid="high-risk-arrival" className="mb-2 flex min-w-0 items-center gap-2 px-3">
            <ShieldAlert aria-hidden className="size-icon-sm shrink-0 text-attn-text" />
            <Truncate text={a.text} className="min-w-0 flex-1 type-meta text-foreground" />
            <Button size="sm" variant="secondary" onClick={() => { const s = store.getState().sessions[a.chatId]; if (s) void actions.openChat(s.projectId, a.chatId); }}>{CALM_SCREEN.slot.reviewRequest}</Button>
          </div>
        </SlotItem>
      ))}
    </>
  );
}
