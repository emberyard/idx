import { PERMISSION_ANSWER } from '#config';
import { useLayoutEffect, useRef } from 'react';
import { create } from 'zustand';

/*
 * ticket 2032: one place to type. While a card waits on the message box, the words in the box can go with the answer: the card's own button says
 * so ("Deny and send", "Send answer", "Keep planning and send") and takes them. The box keeps them until the answer is delivered, so words are
 * never lost with a failed one. Typing by itself answers nothing.
 */
export interface TakenWords { text: string; /** The answer was delivered: the box lets go of exactly these words. */ sent(): void }
interface Box { take(): TakenWords; focus(): void }

const boxes = new Map<string, Box>();
/** What Return in the box does while a question's own answer is being typed there (picked on the card by the person). */
const returns = new Map<string, () => void>();
interface BoxState { /** Chats whose box holds words an answer can carry. */ words: Readonly<Record<string, true>>; /** Chats whose box is the open question's answer field. */ answers: Readonly<Record<string, true>> }
const useBox = create<BoxState>(() => ({ words: {}, answers: {} }));
const mark = (key: keyof BoxState, id: string, on: boolean): void => {
  if ((useBox.getState()[key][id] === true) === on) return;
  useBox.setState((s) => { const { [id]: _was, ...rest } = s[key]; return { [key]: on ? { ...rest, [id]: true as const } : rest } as Partial<BoxState>; });
};

/** Words an answer can carry: something typed, and no longer than an answer may be. */
export const fitsAnswer = (text: string): boolean => { const n = text.trim().length; return n > 0 && n <= PERMISSION_ANSWER.messageMaxChars; };

/** The message box offers its words. `has` = plain words only (no files, no shell command, no history search). */
export function useOfferWords(sessionId: string | null | undefined, has: boolean, box: Box): void {
  const live = useRef(box);
  live.current = box;
  useLayoutEffect(() => {
    if (!sessionId) return undefined;
    const mine: Box = { take: () => live.current.take(), focus: () => live.current.focus() };
    boxes.set(sessionId, mine);
    return () => { if (boxes.get(sessionId) === mine) { boxes.delete(sessionId); mark('words', sessionId, false); } };
  }, [sessionId]);
  useLayoutEffect(() => { if (sessionId) mark('words', sessionId, has); }, [sessionId, has]);
}

/** Does the box under this card hold words the answer can carry? */
export const useBoxHasWords = (sessionId: string, on: boolean): boolean => useBox((s) => on && s.words[sessionId] === true);
/** The words as they are now, or null when the box has none to give. */
export function takeWords(sessionId: string): TakenWords | null {
  if (useBox.getState().words[sessionId] !== true) return null;
  const taken = boxes.get(sessionId)?.take() ?? null;
  return taken && fitsAnswer(taken.text) ? taken : null;
}
export const focusBoxOf = (sessionId: string): void => boxes.get(sessionId)?.focus();

/** The question card, while its own-answer row is picked: Return in the box answers it. */
export function useAnswerInBox(sessionId: string, on: boolean, answer: () => void): void {
  const live = useRef(answer);
  live.current = answer;
  useLayoutEffect(() => {
    if (!on) return undefined;
    const run = (): void => live.current();
    returns.set(sessionId, run);
    mark('answers', sessionId, true);
    return () => { if (returns.get(sessionId) === run) { returns.delete(sessionId); mark('answers', sessionId, false); } };
  }, [sessionId, on]);
}
export const useBoxAnswers = (sessionId: string | null | undefined): boolean => useBox((s) => !!sessionId && s.answers[sessionId] === true);
/** True when the question took it. */
export function answerFromBox(sessionId: string): boolean {
  const run = returns.get(sessionId);
  if (!run) return false;
  run();
  return true;
}
