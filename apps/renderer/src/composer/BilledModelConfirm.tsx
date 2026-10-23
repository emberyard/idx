import { BILLED_MODEL_CONFIRM } from '#config';
import { useRef } from 'react';
import { Button, Dialog } from '../ui';

/** ticket 472: the calm, once-per-project question before a Cursor model that bills per token is used. */
export function BilledModelConfirm({ model, onCancel, onConfirm }: { model: string | null; onCancel(): void; onConfirm(): void }) {
  const cancel = useRef<HTMLButtonElement>(null);
  if (model === null) return null;
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onCancel(); }} title={BILLED_MODEL_CONFIRM.title(model)} initialFocusRef={cancel}>
      <div className="flex flex-col gap-1 px-4 pt-1 text-sm text-muted-foreground">
        <p>{BILLED_MODEL_CONFIRM.body}</p>
      </div>
      <div className="flex justify-end gap-2 p-4">
        <Button ref={cancel} variant="outline" onClick={onCancel}>{BILLED_MODEL_CONFIRM.cancel}</Button>
        <Button onClick={onConfirm}>{BILLED_MODEL_CONFIRM.confirm}</Button>
      </div>
    </Dialog>
  );
}
