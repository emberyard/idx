import { useEffect, useRef } from 'react';
import { heldShellSteps } from '@idx/protocol/bypass-policy';
import { commandTitle } from '@idx/protocol/command-title';
import { APPROVAL_CARD } from '@idx/protocol/config-approval-card';
import type { Permission } from '../host/rpc';
import { isEditableTarget } from '../lib/dom';
import { askText, riskTier } from '../inbox/inboxModel';
import { useActions, useIdxStore } from '../store/context';
import { sessionLabel } from '../store/selectors';
import { toast } from '../ui';
import { judgeContextOf } from './riskWord';

/** ticket 1404: a shell request is named by what it does (the card's own title), never by its raw command. */
function arrivalText(who: string, p: Permission): string {
  const command = p.tool === 'Bash' && typeof (p.input as { command?: unknown } | null)?.command === 'string' ? (p.input as { command: string }).command : null;
  if (!command) return `${who} wants ${askText(p)}`;
  const held = p.held ? heldShellSteps(command, { cwd: '/', home: '/' }).map((h) => h.text) : [];
  return APPROVAL_CARD.copy.arrival(who, commandTitle(command, judgeContextOf(p), held));
}

/**
 * Ticket 1183 (UX-57): a high-risk request that arrives while the person is typing gets a quiet notice.
 * It does not take focus, does not change the text being typed, and never answers the request.
 * Low and medium risk stay quiet.
 */
export function HighRiskArrivals() {
  const store = useIdxStore();
  const actions = useActions();
  const seen = useRef<Set<string> | null>(null);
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
          if (riskTier(p) !== 'high') continue;
          const el = document.activeElement;
          if (!isEditableTarget(el)) continue;
          const session = st.sessions[sid];
          const who = session ? sessionLabel(session) : 'A chat';
          toast({
            title: arrivalText(who, p),
            tone: 'warning',
            action: {
              label: 'Review',
              onClick: () => {
                if (session) void actions.openChat(session.projectId, sid);
                if (el instanceof HTMLElement) el.focus();
              },
            },
          });
        }
      }
      seen.current = known;
    });
  }, [store, actions]);
  return null;
}
