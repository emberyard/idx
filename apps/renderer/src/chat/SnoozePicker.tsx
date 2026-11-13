import { PUT_AWAY, SNOOZE } from '#config';
import { useMemo, useRef, useState } from 'react';
import { toLocalInput, pickedWakeAt } from '../lib/snoozeTime';
import { useSnoozePicker } from '../store/useSnooze';
import { usePutAwayOps } from '../store/putAway';
import { Button, Dialog, Input } from '../ui';

/** ticket 698: "Pick a time" for Snooze. One dialog for the whole window, opened by the Snooze menu; the time must be in the future and within `SNOOZE.maxDays`. */
export function SnoozePicker() {
  const sessionId = useSnoozePicker((s) => s.sessionId);
  const close = useSnoozePicker((s) => s.close);
  const putAway = usePutAwayOps();
  const open = sessionId !== null;
  // The clock is read when the dialog opens, not on every render.
  const start = useMemo(() => toLocalInput(Date.now() + SNOOZE.pickDefaultMs), [sessionId]); // eslint-disable-line react-hooks/exhaustive-deps
  const [value, setValue] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const confirm = useRef<HTMLButtonElement>(null);
  const C = SNOOZE.copy;
  const current = value ?? start;
  const done = (): void => { setValue(null); setError(null); close(); };
  const submit = (): void => {
    if (!sessionId) return;
    const r = pickedWakeAt(current, Date.now());
    if (!r.ok) { setError(r.reason); return; }
    putAway.at(sessionId, r.at);
    done();
  };
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) done(); }} title={PUT_AWAY.copy.pickTitle} initialFocusRef={confirm}>
      <form className="flex flex-col gap-3 p-4" data-snooze-picker onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-muted-foreground">{C.pickLabel}</span>
          <Input type="text" inputMode="numeric" name="wake" autoComplete="off" spellCheck={false} placeholder="2026-11-13T09:30" data-snooze-time value={current} onChange={(e) => { setValue(e.target.value); setError(null); }} />
        </label>
        {error ? <p role="alert" data-snooze-error className="text-sm text-error-foreground">{error}</p> : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={done}>{C.cancel}</Button>
          <Button ref={confirm} type="submit" data-snooze-confirm>{PUT_AWAY.copy.pickConfirm}</Button>
        </div>
      </form>
    </Dialog>
  );
}
