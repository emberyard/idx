import { INTERRUPT } from '#config';
import { type KeyboardEvent, useEffect, useRef } from 'react';
import { useSessionActions } from '../store/sessionActions';
import { Button, Kbd } from '../ui';
import { useStopConfirm } from './stopState';

export type StopChoice = 'stop' | 'stop-only' | 'keep';

/**
 * ticket 221: the small confirm Esc opens right above the composer while a turn runs. The primary button takes the keyboard
 * (↵ stops), Esc is "Keep going" (the safe direction, so Esc twice by mistake stops nothing), a typed character dismisses it
 * into the message box, and focus always returns to the composer. With messages queued, ↵ stops and sends them (the claude
 * CLI does the same) and S stops only, taking them back into the message box.
 */
export function StopConfirm({ sessionId, queued, focusComposer }: { sessionId: string; queued: number; focusComposer: () => void }) {
  const sa = useSessionActions();
  const root = useRef<HTMLDivElement>(null);
  const primary = useRef<HTMLButtonElement>(null);
  /** The keyboard is inside the confirm (tracked, because a removed element no longer reports focus). */
  const hadFocus = useRef(false);
  const close = useStopConfirm((s) => s.close);
  useEffect(() => {
    primary.current?.focus({ preventScroll: true });
    // Unmounting with the keyboard inside (the turn ended by itself): the composer gets it back, never <body>.
    return () => { if (hadFocus.current) focusComposer(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const resolve = (choice: StopChoice) => {
    hadFocus.current = false;
    close();
    focusComposer();
    if (choice === 'stop') void sa.stopTurn(sessionId, 'send');
    else if (choice === 'stop-only') void sa.stopTurn(sessionId, queued > 0 ? 'keep-in-box' : 'send');
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); resolve('keep'); return; }
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      const buttons = Array.from(root.current?.querySelectorAll('button') ?? []);
      const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
      buttons[(at + (e.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length]?.focus();
      return;
    }
    if (queued > 0 && e.key.toLowerCase() === INTERRUPT.stopOnlyKey.toLowerCase() && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); resolve('stop-only'); return; }
    // Typing: the confirm steps aside as "Keep going" and the character lands in the message box (focus moves before the key's input).
    if (e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) { hadFocus.current = false; close(); focusComposer(); }
  };
  const c = INTERRUPT.copy;
  return (
    <div ref={root} role="group" aria-label={queued > 0 ? c.titleQueued(queued) : c.title} data-testid="stop-confirm" onKeyDown={onKeyDown}
      onFocus={() => { hadFocus.current = true; }} onBlur={(e) => { if (e.relatedTarget) hadFocus.current = false; }}
      className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-border bg-muted px-3 py-2 text-sm text-foreground">
      <span className="min-w-0 flex-1 font-medium">{queued > 0 ? c.titleQueued(queued) : c.title}</span>
      <span className="flex shrink-0 items-center gap-1.5">
        <Button ref={primary} size="sm" variant="primary" data-choice="stop" onClick={() => resolve('stop')}>
          {queued > 0 ? c.stopAndSend : c.stop}<Kbd keys="enter" tone="on-primary" />
        </Button>
        {queued > 0 ? (
          <Button size="sm" variant="secondary" data-choice="stop-only" title={c.stopOnlyDetail} onClick={() => resolve('stop-only')}>
            {c.stopOnly}<Kbd keys={INTERRUPT.stopOnlyKey.toLowerCase()} />
          </Button>
        ) : null}
        <Button size="sm" variant="outline" data-choice="keep" onClick={() => resolve('keep')}>
          {c.keepGoing}<Kbd keys="esc" />
        </Button>
      </span>
    </div>
  );
}
