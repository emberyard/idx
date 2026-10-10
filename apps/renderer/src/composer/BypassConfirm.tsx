import { useRef } from 'react';
import { Button, Dialog } from '../ui';

export const BYPASS_WARNING = 'Runs every tool without asking. Use only in folders you trust.';

/** The one confirmation before Bypass (asked once per project by the picker, once by Settings). */
export function BypassConfirm({ open, onCancel, onConfirm, scope }: { open: boolean; onCancel(): void; onConfirm(): void; scope: string }) {
  const cancel = useRef<HTMLButtonElement>(null);
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onCancel(); }} title={`Bypass permissions ${scope}?`} description={BYPASS_WARNING}
      initialFocusRef={cancel}>
      <div className="flex justify-end gap-2 p-4">
        <Button ref={cancel} variant="outline" onClick={onCancel}>Cancel</Button>
        <Button variant="destructive" onClick={onConfirm}>Bypass</Button>
      </div>
    </Dialog>
  );
}
