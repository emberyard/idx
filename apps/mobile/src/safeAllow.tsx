import { useCallback, useEffect, useRef, useState } from 'react';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';
import { tapHaptic } from './haptic';
import { Toast } from './kit';

const V = PHONE_V2.copy;

/** Arm an action. It runs after `ms` unless Undo runs first. A buzz marks the arm. */
export function useArmedAction(ms: number) {
  const [note, setNote] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancel = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setNote(null);
  }, []);
  useEffect(() => cancel, [cancel]);
  const arm = useCallback((text: string, run: () => void) => {
    cancel();
    tapHaptic();
    setNote(text);
    timer.current = setTimeout(() => { timer.current = null; setNote(null); run(); }, ms);
  }, [cancel, ms]);
  return { note, cancel, arm };
}

/** The Undo line. Nothing has been sent yet. */
export function UndoToast({ note, onUndo, testID }: { note: string | null; onUndo: () => void; testID: string }) {
  return <Toast variant="undo" note={note} onAction={onUndo} actionLabel={PHONE_WORDS.buttons.undo} testID={testID} />;
}

