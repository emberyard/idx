import { PRODUCT_NAME, TERMINAL_PARITY_UI } from '#config';
import { type ReactNode, useCallback, useId, useRef, useState } from 'react';
import { Button } from '../ui/Button';
import { Check } from '../ui/Check';
import { Dialog } from '../ui/Dialog';

export const HANDOFF_TITLE = 'Open in terminal?';
export const HANDOFF_BODY =
  `The chat waits while the terminal has it (one place at a time). Return to chat, or close the terminal tab, and ${PRODUCT_NAME} brings back what the terminal added.`;

/** Storage can be missing or refuse (private window, blocked site data): then the heads-up simply shows each time. */
export function handoffConfirmSkipped(): boolean {
  try { return window.localStorage.getItem(TERMINAL_PARITY_UI.handoffConfirmSkipKey) === '1'; } catch { return false; }
}
function skipHandoffConfirm(): void {
  try { window.localStorage.setItem(TERMINAL_PARITY_UI.handoffConfirmSkipKey, '1'); } catch { /* shown again next time */ }
}

/**
 * ticket 63: a short heads-up before a chat is handed to a terminal (one writer at a time). `confirm(run)` runs `run` at
 * once when the user chose Don't show again, else after "Open in terminal". Render `dialog` next to the trigger.
 */
export function useOpenInTerminalConfirm(): { confirm: (run: () => void) => void; dialog: ReactNode } {
  const [pending, setPending] = useState<(() => void) | null>(null);
  const [dontShow, setDontShow] = useState(false);
  const dontShowId = useId();
  const openBtn = useRef<HTMLButtonElement>(null);
  const confirm = useCallback((run: () => void) => {
    if (handoffConfirmSkipped()) { run(); return; }
    setDontShow(false);
    setPending(() => run);
  }, []);
  const close = () => setPending(null);
  const proceed = () => {
    const run = pending;
    if (dontShow) skipHandoffConfirm();
    setPending(null);
    run?.();
  };
  const dialog = (
    <Dialog open={pending !== null} onOpenChange={(o) => { if (!o) close(); }} title={HANDOFF_TITLE} description={HANDOFF_BODY} initialFocusRef={openBtn}>
      <div className="flex items-center gap-2 p-4">
        <div className="mr-auto flex items-center gap-1 text-sm text-muted-foreground">
          <Check id={dontShowId} checked={dontShow} onChange={(e) => setDontShow(e.target.checked)} />
          <label htmlFor={dontShowId}>Don't show again</label>
        </div>
        <Button variant="secondary" onClick={close}>Cancel</Button>
        <Button ref={openBtn} onClick={proceed}>Open in terminal</Button>
      </div>
    </Dialog>
  );
  return { confirm, dialog };
}
