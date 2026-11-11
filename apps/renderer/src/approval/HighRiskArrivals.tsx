import { useEffect, useRef } from 'react';
import { isEditableTarget } from '../lib/dom';
import { askText, riskTier } from '../inbox/inboxModel';
import { useActions, useIdxStore } from '../store/context';
import { sessionLabel } from '../store/selectors';
import { toast } from '../ui';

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
            title: `${who} wants ${askText(p)}`,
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
