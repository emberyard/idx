import { PERMISSION_ANSWER } from '#config';
import { useLayoutEffect, useRef } from 'react';
import { create } from 'zustand';

/*
 * ticket 2032: one place to type. While a card waits on the message box, the words in the box can go with the answer: the card's own button says
 * so ("Deny and send", "Send answer", "Keep planning and send") and takes them. The box keeps them until the answer is delivered, so words are
 * never lost with a failed one. Typing by itself answers nothing.
 */
export interface TakenWords { text: string; /** The answer was delivered: the box lets go of exactly these words. */ sent(): void }
interface Box { take(): TakenWords; bring(): void }

const boxes = new Map<string, Box>();
/** What Return in the box does while the words in it are the open question's answer. */
const returns = new Map<string, () => void>();
/** The open question's answer field is the box: what its button is called, and whether the person picked "Other" for it (then anything typed is the answer, a path too). `after` = the question has its answer already, so typed words are a message for after it. */
export interface BoxAnswer { label: string; own: boolean; after?: boolean }
interface BoxState { /** Chats whose box holds words an answer can carry. */ words: Readonly<Record<string, true>>; answers: Readonly<Record<string, BoxAnswer>> }
const useBox = create<BoxState>(() => ({ words: {}, answers: {} }));
const mark = <K extends keyof BoxState>(key: K, id: string, value: BoxState[K][string] | null): void => {
  if (value === null && useBox.getState()[key][id] === undefined) return;
  useBox.setState((s) => { const { [id]: _was, ...rest } = s[key]; return { [key]: value === null ? rest : { ...rest, [id]: value } } as Partial<BoxState>; });
};

/** Words a refusal can carry: something typed, and no longer than its note may be. (An answer to a question has no such limit.) */
export const fitsAnswer = (text: string): boolean => { const n = text.trim().length; return n > 0 && n <= PERMISSION_ANSWER.messageMaxChars; };

/** The message box offers its words. `has` = plain words only (no files, no shell command, no history search). */
export function useOfferWords(sessionId: string | null | undefined, has: boolean, box: Box): void {
  const live = useRef(box);
  live.current = box;
  useLayoutEffect(() => {
    if (!sessionId) return undefined;
    const mine: Box = { take: () => live.current.take(), bring: () => live.current.bring() };
    boxes.set(sessionId, mine);
    return () => { if (boxes.get(sessionId) === mine) { boxes.delete(sessionId); mark('words', sessionId, null); } };
  }, [sessionId]);
  useLayoutEffect(() => { if (sessionId) mark('words', sessionId, has ? true : null); }, [sessionId, has]);
}

/** Does the box under this card hold words the answer can carry? */
export const useBoxHasWords = (sessionId: string, on: boolean): boolean => useBox((s) => on && s.words[sessionId] === true);
/** The words as they are now, or null when the box has none to give. */
export function takeWords(sessionId: string): TakenWords | null {
  if (useBox.getState().words[sessionId] !== true) return null;
  const taken = boxes.get(sessionId)?.take() ?? null;
  return taken && taken.text !== '' ? taken : null;
}
export const focusBoxOf = (sessionId: string): void => boxes.get(sessionId)?.bring();

/** The question or plan card, while the words in the box are its answer ("Other" is picked, words are typed and nothing is picked, or a plan waits): Return in the box gives it. */
export function useAnswerInBox(sessionId: string, on: boolean, { label, own, after = false }: BoxAnswer, answer: () => void): void {
  const live = useRef(answer);
  live.current = answer;
  useLayoutEffect(() => {
    if (!on) return undefined;
    const run = (): void => live.current();
    returns.set(sessionId, run);
    mark('answers', sessionId, { label, own, after });
    return () => { if (returns.get(sessionId) === run) { returns.delete(sessionId); mark('answers', sessionId, null); } };
  }, [sessionId, on, label, own, after]);
}
export const useBoxAnswers = (sessionId: string | null | undefined): BoxAnswer | undefined => useBox((s) => (sessionId ? s.answers[sessionId] : undefined));
/** True when the question took it. */
export function answerFromBox(sessionId: string): boolean {
  const run = returns.get(sessionId);
  if (!run) return false;
  run();
  return true;
}
