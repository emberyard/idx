import { ACCOUNTS, MODELS, checkModelId } from '#config';
import { X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import type { Profile } from '../host/rpc';
import { errorMessage } from '../lib/useAsync';
import { accountKind } from '../accounts/parts';
import { Button, Dialog, IconButton, Input } from '../ui';

/** ticket 97: the plain billing line under the input, by how the account pays for messages. */
export function customModelNote(account: Pick<Profile, 'kind' | 'provider'>): string {
  const kind = accountKind(account);
  const N = MODELS.custom.note;
  return kind === 'gemini-api-key' ? N.apiKey : kind === 'gemini-vertex' ? N.cloud : N.other;
}

/** ticket 97: the ids to save after adding / removing one (order kept, de-duplicated, capped like the host). */
export function nextCustomList(saved: readonly string[], change: { add?: string; remove?: string }): string[] {
  const out = saved.filter((id) => id !== change.remove);
  if (change.add !== undefined && !out.includes(change.add)) out.push(change.add);
  return out.slice(0, ACCOUNTS.custom.modelsMax);
}

/**
 * ticket 97: type a model id the Gemini CLI does not list (yet). It is saved on the account and then picked exactly like a
 * listed model. Basic checks only; whether Gemini knows the id shows on the first message.
 */
export function CustomModelDialog({ open, account, saved, listed, onClose, onSave }: {
  open: boolean;
  account: Profile;
  saved: readonly string[];
  /** Ids the CLI already lists (picking one of those needs no saving). */
  listed: readonly string[];
  onClose(): void;
  /** Saves the new list; `use` is the id to switch to (absent when only removing). */
  onSave(list: string[], use?: string): Promise<void>;
}) {
  const C = MODELS.custom;
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const noteId = useId();
  const errorId = useId();
  useEffect(() => { if (open) { setValue(''); setError(null); } }, [open]);

  const run = async (list: string[], use: string | undefined, close: boolean) => {
    setBusy(true);
    try {
      await onSave(list, use);
      if (close) onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const submit = async () => {
    const r = checkModelId(value);
    if (!r.ok) { setError(r.error); return; }
    // A listed id is just picked; a new one is saved on the account first.
    await run(listed.includes(r.id) ? [...saved] : nextCustomList(saved, { add: r.id }), r.id, true);
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }} title={C.dialogTitle} initialFocusRef={input}>
      <form className="flex flex-col gap-2 px-4 pt-1" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-muted-foreground">{C.inputLabel}</span>
          <Input ref={input} value={value} placeholder={C.placeholder} spellCheck={false} autoCapitalize="off" autoCorrect="off"
            data-testid="custom-model-input" maxLength={C.maxChars * 2}
            aria-invalid={error !== null || undefined} aria-describedby={error ? `${errorId} ${noteId}` : noteId}
            onChange={(e) => { setValue(e.target.value); setError(null); }} className="font-mono" />
        </label>
        {error ? <p id={errorId} role="alert" className="text-xs text-error-foreground">{error}</p> : null}
        <p id={noteId} data-testid="custom-model-note" className="text-xs text-muted-foreground">{customModelNote(account)}</p>
        {saved.length > 0 ? (
          <div className="flex flex-col gap-1 pt-1">
            <span className="text-xs font-medium text-muted-foreground">{C.savedLabel}</span>
            <ul className="flex flex-col gap-0.5" data-testid="custom-model-saved">
              {saved.map((id) => (
                <li key={id} className="flex items-center gap-1 text-sm">
                  <span className="min-w-0 flex-1 truncate type-code" title={id}>{id}</span>
                  <IconButton label={`${C.remove} ${id}`} size="xs" variant="quiet" onClick={() => void run(nextCustomList(saved, { remove: id }), undefined, false)}><X /></IconButton>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <div className="flex justify-end gap-2 py-4">
          <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={busy} data-testid="custom-model-save">{C.save}</Button>
        </div>
      </form>
    </Dialog>
  );
}
