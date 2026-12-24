import { CHAT_ACTIONS, CLI_FEATURES } from '#config';
import { SIDE_QUESTION } from '@idx/protocol/config-side-question';
import { chatCli, featureState } from '../chat/cliFeatures';
import { chatTerminalTab } from '../chat/chatTerminalTab';
import type { HostClient } from '../host/rpc';
import { errorMessage } from '../lib/useAsync';
import { labs } from '../store/labs';
import { isAntigravityAgent } from '../store/profiles';
import { poppedSession } from '../store/selectors';
import type { IdxState } from '../store/store';
import { clearTyped, typedId } from '../store/typedDrafts';
import { toast } from '../ui';
import { dropAside, openAside, settleAside, useAside } from './store';

/** ticket 1887: why this chat cannot take a side question now, or null. The menu row, the key and /btw all read this. */
export function asideReason(st: IdxState, sessionId: string): string | null {
  const session = st.sessions[sessionId];
  if (!session) return SIDE_QUESTION.copy.notStarted;
  const cli = chatCli(session.kind, session.kind === 'gemini' && isAntigravityAgent(st.profiles.find((p) => p.id === session.profileId)));
  if (cli === null) return CLI_FEATURES.unavailable;
  const feature = featureState(cli, 'sideQuestion');
  if (!feature.supported) return feature.reason;
  if (!labs.allows(SIDE_QUESTION.labId, { projectId: session.projectId })) return SIDE_QUESTION.copy.off;
  if (session.providerSessionId === undefined) return SIDE_QUESTION.copy.notStarted;
  if (chatTerminalTab(st, session.projectId, sessionId) !== undefined) return SIDE_QUESTION.copy.terminalView;
  if (st.windowKind !== 'view' && poppedSession(st, session.projectId, sessionId)) return CHAT_ACTIONS.reasons.inOwnWindow;
  return null;
}

/**
 * Opens the card of a chat and, with a question, asks it. Nothing is added to the chat and the running turn is not touched.
 * False = it cannot be asked here (the reason was said), so the caller keeps the typed text.
 */
export function askAside(client: HostClient, st: IdxState, sessionId: string | null, question = ''): boolean {
  const why = sessionId === null ? SIDE_QUESTION.copy.notStarted : asideReason(st, sessionId);
  if (sessionId === null || why !== null) { toast({ title: why ?? SIDE_QUESTION.copy.notStarted }); return false; }
  const text = question.trim().slice(0, SIDE_QUESTION.maxQuestionChars);
  const history = (useAside.getState().chats[sessionId]?.items ?? []).flatMap((i) => (i.answer === undefined ? [] : [{ question: i.question, response: i.answer }]));
  const requestId = crypto.randomUUID();
  openAside(sessionId, text, requestId);
  if (text === '') return true;
  void client.call('session.sideAsk', { id: sessionId, requestId, question: text, history: history.slice(-SIDE_QUESTION.maxHistory) }, { timeoutMs: SIDE_QUESTION.timeoutMs + SIDE_QUESTION.clientGraceMs }).then(
    (r) => settleAside(sessionId, requestId, r.cancelled ? { note: SIDE_QUESTION.copy.cancelled } : r.answer === null ? { note: SIDE_QUESTION.copy.noAnswer } : { answer: r.answer }),
    (e: unknown) => settleAside(sessionId, requestId, { note: SIDE_QUESTION.copy.failed(errorMessage(e)) }),
  );
  return true;
}

/** Closing drops the questions and answers, and stops one still being answered. */
export function closeAside(client: HostClient, sessionId: string): void {
  const asking = useAside.getState().chats[sessionId]?.items.find((i) => i.state === 'asking');
  dropAside(sessionId);
  clearTyped(typedId.aside(sessionId));
  if (asking) void client.call('session.sideCancel', { id: sessionId, requestId: asking.id }).catch(() => undefined);
}
