import { OPENCODE_FAILURE, openCodeFailureOf, refusalOf } from '#config';
import type { Session } from '../host/rpc';
import { type Resend, switcherScope, useSwitcher } from '../composer/switcher/ModelSwitcher';
import { useActions, useIdx, useIdxStore } from '../store/context';
import { visibleOutgoing } from '../store/outgoing';
import { selectActiveSessionId } from '../store/selectors';
import { EMPTY_MESSAGES } from '../store/store';

/**
 * ticket 1906: "Try with another model", on the chat's own card and in the look beside the column. It only opens the model list (starred and recent
 * models first); the person's pick is what sends, once: the same message, or Continue when the turn had already done something. Nothing here ever
 * changes a model or sends by itself.
 */
export const wantsOtherModel = (s: Pick<Session, 'status' | 'lastError' | 'lastStop'> | undefined): 'refusal' | 'failure' | null => {
  if (s?.status !== 'error') return null;
  if ((s.lastStop ?? refusalOf(s.lastError))?.kind === 'refusal') return 'refusal';
  const f = openCodeFailureOf(s.lastError);
  return f && OPENCODE_FAILURE.otherModel.includes(f.kind) ? 'failure' : null;
};

export function useOtherModel(sessionId: string, turn: { lastPromptId: string | null; worked: boolean }): { why: 'refusal' | 'failure' | null; carriesOn: boolean; /** The newest message never left: the bubble above has its own Retry. */ unsent: boolean; open(): void } {
  const actions = useActions();
  const store = useIdxStore();
  const why = useIdx((s) => wantsOtherModel(s.sessions[sessionId]));
  const projectId = useIdx((s) => s.sessions[sessionId]?.projectId);
  // A refused message is what has to go again; after any other failure the steps already done are kept.
  const unsentId = useIdx((s) => visibleOutgoing(s.outgoing[sessionId], s.messages[sessionId] ?? EMPTY_MESSAGES).find((o) => o.state === 'failed')?.id);
  const carriesOn = turn.worked && why !== 'refusal' && unsentId === undefined;
  const open = (): void => {
    if (projectId === undefined) return;
    const resend: Resend = { sessionId, promptId: turn.lastPromptId, carryOn: carriesOn, ...(unsentId !== undefined ? { unsentId } : {}) };
    const st = store.getState();
    const here = st.view === 'chat' && selectActiveSessionId(st) === sessionId;
    void Promise.resolve(here ? undefined : actions.openChat(projectId, sessionId)).then(() => useSwitcher.getState().openToSend(switcherScope(sessionId, projectId), resend));
  };
  return { why, carriesOn, unsent: unsentId !== undefined, open };
}
