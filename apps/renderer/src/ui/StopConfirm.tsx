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
  const ask = useCallback(() => setAsking(true), []);
  const close = useCallback(() => { setAsking(false); requestAnimationFrame(() => trigger.current?.focus()); }, []);
  return { asking, ask, close, trigger };
}

export function StopConfirm({ question, onConfirm, onCancel, className }: { question: string; onConfirm: () => void; onCancel: () => void; className?: string | undefined }) {
  const stop = useRef<HTMLButtonElement>(null);
  useEffect(() => { stop.current?.focus(); }, []);
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    // Esc answers this question only; it must not also reach the turn's own "Stop this turn?" or the message box.
    e.preventDefault(); e.stopPropagation(); e.nativeEvent.stopImmediatePropagation();
    onCancel();
  };
  return (
    <div role="group" aria-label={question} data-stop-confirm onKeyDown={onKeyDown} className={`flex min-w-0 flex-wrap items-center gap-2 text-xs text-muted-foreground ${className ?? ''}`}>
      <span>{question}</span>
      <Button ref={stop} size="xs" variant="outline" onClick={onConfirm}>{STOP_CONFIRM.stop}</Button>
      <Button size="xs" variant="ghost-muted" onClick={onCancel}>{STOP_CONFIRM.cancel}</Button>
    </div>
  );
}
