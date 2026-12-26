import { useCallback, useEffect, useRef } from 'react';
import { denyNoteMessage, questionsOf, type Connection } from '@idx/phone-core';
import { APPROVALS, PERMISSION_ANSWER, WORDS } from '@idx/protocol/config';
import type { Permission } from '@idx/protocol/schemas';
import { denyHaptic, allowSentHaptic } from '../haptic';
import { asked } from '../net';
import { sendAnswer, useAnswering } from '../safeAllow';
import { stillAsks, useTypedAnswer } from './Approval';

const B = WORDS.box;

/** What the words in the message box do while something waits. */
export interface BoxAnswer {
  /** What the empty box asks for. */ placeholder: string;
  /** The answer typed words give, as Send names it. Null = they are a message of their own, sent after the answer. */
  answer: { label: string; run: (text: string) => void } | null;
}

/** The refusal with his words, and the plan sent back with them. The Mac takes `messageMaxChars` of either: longer words are a message, never cut. */
const refuse = (text: string): string | null => (`${PERMISSION_ANSWER.denyReasonPrefix}\n${text}`.length > PERMISSION_ANSWER.messageMaxChars ? null : denyNoteMessage(text));
const keepPlanning = (text: string): string | null => {
  const m = `${PERMISSION_ANSWER.keepPlanning}\n${PERMISSION_ANSWER.keepPlanningFeedbackPrefix}\n${text}`;
  return m.length > PERMISSION_ANSWER.messageMaxChars ? null : m;
};

/**
 * Ticket 2039: one place to type. While a request, a question or a plan waits, the words in the message box answer it: they refuse it (never allow it),
 * they are the other answer, or they send the plan back. Null = nothing waits here that typed words can answer: a form, a Mac that is away, or an answer already
 * on its way.
 */
export function useBoxAnswer(id: string, conn: Connection, p: Permission | undefined, online: boolean, text: string): BoxAnswer | null {
  const answering = useAnswering(id);
  const send = useCallback((over: { decision: 'allow' | 'deny'; message?: string; answers?: Record<string, string | string[]>; words: string }) => {
    if (p) sendAnswer(conn, { sessionId: id, permissionId: p.id, ...over }, stillAsks(p));
  }, [conn, id, p]);
  const said = useRef('');
  const typed = useTypedAnswer(p, (answers) => { allowSentHaptic(); send({ decision: 'allow', answers, words: said.current }); });
  if (!p || !online || answering) return null;
  if (questionsOf(p.input).length > 0 && p.isQuestion) {
    return { placeholder: B.question, answer: typed && { label: typed.label, run: (t) => { said.current = t; typed.run(t); } } };
  }
  if (p.elicitation) return null;
  const plan = p.tool === 'ExitPlanMode';
  const message = (plan ? keepPlanning : refuse)(text.trim());
  return {
    placeholder: plan ? B.plan : B.request,
    answer: message === null ? null : { label: plan ? B.keepPlanningAndSend : B.denyAndSend, run: (t) => {
      denyHaptic();
      send({ decision: 'deny', message: (plan ? keepPlanning : refuse)(t) ?? message, words: t });
    } },
  };
}

/**
 * What Send does can change under a finger: a request arrives, or is answered on the Mac. For a moment after such a change a press on it does nothing,
 * so nobody refuses a request with a message meant for the chat.
 */
export function useSteady(what: string): () => boolean {
  const seen = useRef({ what, at: 0 });
  useEffect(() => { if (seen.current.what !== what) seen.current = { what, at: Date.now() }; }, [what]);
  return useCallback(() => Date.now() - seen.current.at >= APPROVALS.armMs, []);
}

/** The request in front, as one word: another request, or the same one asking for something else, is another one. */
export const askKey = (p: Permission | undefined): string => (p ? `${p.id} ${asked(p)}` : '');
