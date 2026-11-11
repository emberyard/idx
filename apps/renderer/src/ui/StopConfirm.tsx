import { STOP_CONFIRM } from '#config';
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Button } from './Button';

/**
 * ticket 632: "Stop this agent?" asked inline, under the control that was clicked. The hook holds the open state and puts focus back on
 * the Stop control when the question closes; `StopConfirm` is the one line. Enter on [Stop] confirms, Esc and Cancel keep it running.
 */
export function useStopConfirm<T extends HTMLElement = HTMLButtonElement>() {
  const [asking, setAsking] = useState(false);
  const trigger = useRef<T>(null);
  const back = useRef(0);
  const ask = useCallback(() => { cancelAnimationFrame(back.current); setAsking(true); }, []);
  const close = useCallback(() => { setAsking(false); back.current = requestAnimationFrame(() => trigger.current?.focus()); }, []);
  return { asking, ask, close, trigger };
}

export const STOP_CONFIRM_VARIANTS = ['confirm', 'destructive'] as const;
export function StopConfirm({ question, onConfirm, onCancel, className, initialFocus = 'confirm', destructive = false }: {
  question: string; onConfirm: () => void; onCancel: () => void; className?: string | undefined;
  /** ticket 756: a background job focuses Cancel, so Enter does not stop it. Other questions still open on Stop. */
  initialFocus?: 'confirm' | 'cancel';
  /** The confirming button uses the destructive style. */
  destructive?: boolean;
}) {
  const stop = useRef<HTMLButtonElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => { (initialFocus === 'cancel' ? cancel : stop).current?.focus(); }, [initialFocus]);
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      // Esc answers this question only; it must not also reach the turn's own "Stop this turn?" or the message box.
      e.preventDefault(); e.stopPropagation(); e.nativeEvent.stopImmediatePropagation();
      onCancel();
      return;
    }
    // Enter confirms only when Stop itself is focused. A job's question opens on Cancel.
    if (e.key === 'Enter' && e.target !== stop.current) {
      if (e.target !== cancel.current) { e.preventDefault(); e.stopPropagation(); }
    }
  };
  return (
    <div role="group" aria-label={question} data-stop-confirm data-kit="stop-confirm" data-variant={destructive ? 'destructive' : 'confirm'} onKeyDown={onKeyDown} className={`flex min-w-0 flex-wrap items-center gap-2 text-xs text-muted-foreground ${className ?? ''}`}>
      <span>{question}</span>
      <Button ref={stop} size="xs" variant={destructive ? 'destructive' : 'outline'} onClick={onConfirm}>{STOP_CONFIRM.stop}</Button>
      <Button ref={cancel} size="xs" variant="ghost-muted" onClick={onCancel}>{STOP_CONFIRM.cancel}</Button>
    </div>
  );
}
