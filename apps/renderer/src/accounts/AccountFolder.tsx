import { ACCOUNTS } from '#config';
import { plainError } from '../lib/plainError';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { AccountFolderState, Profile, RetiredFolder } from '../host/rpc';
import { formatBytes, relativeAge } from '../lib/format';
import { useClient } from '../store/context';
import { Button, Check, Dialog, Input, TextLink, toast } from '../ui';

const C = ACCOUNTS.folder.copy;
/** ticket 1350: never raw error text on screen (a stack, a code, JSON). */
const errText = (e: unknown): string => plainError(e);
const dayText = (at: number): string => new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

/** Copies text and says so (or says why not); never silent. */
export function copyText(text: string): void {
  void navigator.clipboard?.writeText(text).then(() => toast({ title: C.copied }), () => toast({ title: "Couldn't copy", tone: 'error' }));
}

/**
 * ticket 277 the folder tied to an added account: where it is, who made it, Reveal in Finder, Copy path, when it was created, last
 * used and last checked, and the plain-words warnings (a session may be using it; the same sign-in as another account).
 * Facts come from the host; this never reads anything in the folder.
 */
export function AccountFolder({ account, hideSameIdentity = false, facts: full = true }: { account: Profile; hideSameIdentity?: boolean; /** False = only what needs saying (the folder is gone, a warning): the account's row. */ facts?: boolean }) {
  const client = useClient();
  const [state, setState] = useState<AccountFolderState | undefined>();
  const key = `${account.id}|${account.folder ?? ''}|${account.lastCheckedAt ?? 0}`;
  useEffect(() => {
    if (!account.folder) return;
    let live = true;
    client.call('account.folderState', { id: account.id }).then((s) => { if (live) setState(s); }, () => undefined);
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` covers what can change the answer
  }, [client, key]);
  if (!account.folder) return null;
  const reveal = () => client.call('account.revealFolder', { id: account.id }).catch((e: unknown) => toast({ title: "Couldn't open the folder", description: errText(e), tone: 'error' }));
  const warnings = (state?.warnings ?? []).filter((w) => !(hideSameIdentity && w.kind === 'same-identity'));
  const now = Date.now();
  const facts = [
    account.folderOrigin ? C.madeBy[account.folderOrigin] : undefined,
    account.folderCreatedAt !== undefined ? C.created(dayText(account.folderCreatedAt)) : undefined,
    account.lastUsedAt !== undefined ? C.lastUsed(relativeAge(now - account.lastUsedAt)) : C.neverUsed,
    account.lastCheckedAt !== undefined ? C.checked(relativeAge(now - account.lastCheckedAt)) : C.neverChecked,
  ].filter(Boolean);
  const notes = (
    <>
      {state?.exists === false ? <p data-testid="account-folder-missing" className="text-muted-foreground">{C.missing}</p> : null}
      {warnings.map((w) => <p key={w.kind + w.text} data-testid={`account-folder-warning-${w.kind}`} className="text-muted-foreground">{w.text}</p>)}
    </>
  );
  if (!full) return <div className="flex flex-col gap-0.5 type-meta text-muted-foreground empty:hidden">{state?.exists === false || warnings.length > 0 ? notes : null}</div>;
  return (
    <div data-testid="account-folder" className="flex flex-col gap-0.5 text-xs text-muted-foreground">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
        <span className="shrink-0">{C.heading}</span>
        <code data-testid="account-folder-path" className="min-w-0 max-w-full truncate font-mono text-foreground" title={account.folder}>{account.folder}</code>
        <Button size="sm" variant="ghost" aria-label={`${C.reveal}: ${account.label}`} disabled={state?.exists === false} onClick={() => void reveal()}>{C.reveal}</Button>
        <Button size="sm" variant="ghost" aria-label={`${C.copyPath}: ${account.label}`} onClick={() => copyText(account.folder as string)}>{C.copyPath}</Button>
      </div>
      <p data-testid="account-folder-facts" className="truncate" title={facts.join(' · ')}>{facts.join(' · ')}</p>
      {notes}
    </div>
  );
}

/** The Remove dialog's copy and a note that nothing is deleted. */
export const REMOVE = { title: C.removeTitle, body: C.removeBody } as const;

/**
 * ticket 277 "Folders no longer used": folders left behind by removed accounts. Quiet (a closed fold, only when there is
 * something), with Reveal; "Also delete files…" is a separate, typed confirmation. Nothing here deletes by itself.
 */
export function RetiredFolders({ refreshKey }: { refreshKey: unknown }) {
  const client = useClient();
  const [list, setList] = useState<RetiredFolder[]>([]);
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState<RetiredFolder | null>(null);
  const load = useCallback(() => { client.call('account.retiredFolders', {}).then((l) => setList(Array.isArray(l) ? l : []), () => undefined); }, [client]);
  useEffect(() => { load(); }, [load, refreshKey]);
  if (list.length === 0) return null;
  return (
    <section data-testid="retired-folders" className="flex flex-col gap-2">
      <TextLink aria-expanded={open} className="self-start" onClick={() => setOpen((v) => !v)}>
        {C.retiredHeading} ({list.length})
      </TextLink>
      {open ? (
        <div className="flex flex-col gap-2 rounded-md border border-border p-3">
          <p className="text-xs text-muted-foreground">{C.retiredHint}</p>
          {list.map((f) => (
            <div key={f.path} data-testid="retired-folder" className="flex flex-col gap-0.5 border-t border-border pt-2 text-xs first:border-t-0 first:pt-0">
              <p className="font-medium text-foreground">{f.label}</p>
              <code className="truncate font-mono text-muted-foreground" title={f.path}>{f.path}</code>
              <p className="text-muted-foreground">
                {[f.exists ? `${f.sizeComplete === false ? 'more than ' : ''}${formatBytes(f.sizeBytes ?? 0)}` : 'not on disk any more', f.lastUsedAt !== undefined ? C.lastUsed(relativeAge(Date.now() - f.lastUsedAt)) : C.neverUsed, C.madeBy[f.origin]].join(' · ')}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant="ghost" disabled={!f.exists} aria-label={`${C.reveal}: ${f.label}`}
                  onClick={() => void client.call('account.revealRetired', { path: f.path }).catch((e: unknown) => toast({ title: "Couldn't open the folder", description: errText(e), tone: 'error' }))}>{C.reveal}</Button>
                <Button size="sm" variant="ghost" aria-label={`${C.copyPath}: ${f.label}`} onClick={() => copyText(f.path)}>{C.copyPath}</Button>
                {f.exists
                  ? <Button size="sm" variant="quiet" aria-label={`${C.alsoDelete} ${f.label}`} onClick={() => setTarget(f)}>{C.alsoDelete}</Button>
                  : <Button size="sm" variant="quiet" aria-label={`${C.dismiss}: ${f.label}`} onClick={() => void client.call('account.dismissFolder', { path: f.path }).then(load)}>{C.dismiss}</Button>}
              </div>
            </div>
          ))}
        </div>
      ) : null}
      <DeleteFilesDialog target={target} onClose={() => setTarget(null)} onDone={() => { setTarget(null); load(); }} />
    </section>
  );
}

/** The separate, careful "Also delete files": the exact path and size, the account's name typed, a tick for a folder that was the user's own. */
function DeleteFilesDialog({ target, onClose, onDone }: { target: RetiredFolder | null; onClose(): void; onDone(): void }) {
  const client = useClient();
  const [typed, setTyped] = useState('');
  const [made, setMade] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => { setTyped(''); setMade(false); setError(undefined); }, [target?.path]);
  if (!target) return null;
  const size = `${target.sizeComplete === false ? 'more than ' : ''}${formatBytes(target.sizeBytes ?? 0)}`;
  const ready = typed.trim() === target.label && (target.origin !== 'adopted' || made) && !target.inUse;
  const go = () => {
    client.call('account.deleteFolder', { path: target.path, confirmName: typed, ...(made ? { iMadeIt: true } : {}) }).then(
      () => { toast({ title: C.deleted }); onDone(); },
      (e: unknown) => setError(errText(e)),
    );
  };
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }} severity="danger" title={C.deleteTitle(target.label)} initialFocusRef={cancel} description={C.deleteBody(target.path, size)}>
      <div className="flex flex-col gap-3 p-4">
        {target.inUse ? <p className="text-xs text-danger-text">{C.refusedInUse}</p> : null}
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          <span className="text-foreground">{C.deleteType(target.label)}</span>
          <Input aria-label={C.deleteType(target.label)} value={typed} autoComplete="off" spellCheck={false} onChange={(e) => setTyped(e.target.value)} />
        </label>
        {target.origin === 'adopted' ? (
          <label className="flex cursor-pointer items-start gap-2 text-xs">
            <Check className="mt-0.5" checked={made} onChange={(e) => setMade(e.target.checked)} aria-label={C.deleteAdopted} />
            <span>{C.deleteAdopted}</span>
          </label>
        ) : null}
        {error ? <p role="alert" className="text-xs text-danger-text">{error}</p> : null}
        <div className="flex justify-end gap-2">
          <Button ref={cancel} variant="secondary" onClick={onClose}>Cancel</Button>
          <Button variant="danger" solid disabled={!ready} onClick={go}>{C.deleteConfirm}</Button>
        </div>
      </div>
    </Dialog>
  );
}
