import { ACCOUNTS, type AccountKindId, signInStep } from '#config';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { AccountInfo, AccountStatus, Profile } from '../host/rpc';
import { useClient } from '../store/context';
import { Button, Dialog, Input, toast } from '../ui';
import { copyText } from './AccountFolder';
import { infoRows } from './info';
import { useAccountMeta } from './meta';
import { accountKind, stateLabel } from './parts';
import { kindInfo } from '../store/profiles';
import { useCatchUp } from '../store/resync';

const I = ACCOUNTS.info;

/** A signed-out account opens on what to do about it. */
function InfoStep({ kind }: { kind: AccountKindId }) {
  const step = signInStep(kind);
  return step ? <p data-testid="account-sign-in-step" className="type-ui font-medium text-foreground">{step}</p> : null;
}

/**
 * Ticket 282 the information panel of one account: what the CLI and the app know, in plain words, every value local or "Not reported".
 * The sign-in identity is masked until shown (copying always gives the whole address). The note is the user's own line.
 */
export function AccountInfoPanel({ account, status, open, onClose, children }: { account: Profile; status: AccountStatus | undefined; open: boolean; onClose(): void; /** The account's check, folder and plan bars. */ children?: ReactNode }) {
  const client = useClient();
  const details = useAccountMeta((s) => s.details[account.id]);
  const usage = useAccountMeta((s) => s.usage[account.id]);
  const [info, setInfo] = useState<AccountInfo | undefined>();
  const [reveal, setReveal] = useState(false);
  const [note, setNote] = useState('');
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    setReveal(false);
    let live = true;
    client.call('account.info', { id: account.id }).then((i) => { if (live) { setInfo(i); setNote(i?.note ?? ''); } }, () => undefined);
    return () => { live = false; };
  }, [client, open, account.id]);
  // The note is left alone: it may hold typing.
  useCatchUp('account-info', async () => { if (open) setInfo(await client.call('account.info', { id: account.id })); });
  const saveNote = () => {
    if ((info?.note ?? '') === note.trim()) return;
    client.call('account.setNote', { id: account.id, note }).then(() => setInfo((cur) => (cur ? { ...cur, ...(note.trim() ? { note: note.trim() } : {}) } : cur)), (e: unknown) => toast({ title: "The note wasn't saved", description: e instanceof Error ? e.message : String(e), tone: 'error' }));
  };
  if (!open) return null;
  const rows = infoRows({ account, details, status, usage, info, now: Date.now(), text: { status: status ? `${stateLabel(status, kindInfo(account).agent)}${status.detail ? ` · ${status.detail}` : ''}` : undefined } });
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }} title={`${account.label}`} initialFocusRef={close} description={I.tierNote}>
      <div className="flex flex-col gap-3 p-4">
        {status?.state === 'not-signed-in' || status?.state === 'expired' ? <InfoStep kind={accountKind(account)} /> : null}
        <dl data-testid="account-info" className="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-xs">
          {rows.map((r) => (
            <div key={r.id} data-info-row={r.id} className="contents">
              <dt className="text-muted-foreground">{r.label}</dt>
              <dd className="min-w-0 whitespace-pre-line break-words text-foreground">
                {r.secret ? (
                  <span className="flex flex-wrap items-center gap-2">
                    <span data-testid="info-identity">{reveal ? r.secret.full : r.value}</span>
                    <Button size="sm" variant="ghost" aria-label={reveal ? I.hide : I.reveal} onClick={() => setReveal((v) => !v)}>{reveal ? I.hide : I.reveal}</Button>
                    <Button size="sm" variant="ghost" aria-label={`${I.copy} ${r.label}`} onClick={() => copyText(r.secret!.full)}>{I.copy}</Button>
                  </span>
                ) : r.value}
              </dd>
            </div>
          ))}
          <dt className="text-muted-foreground"><label htmlFor="account-note">{I.rows.note}</label></dt>
          <dd><Input id="account-note" aria-label={I.rows.note} value={note} maxLength={I.noteMax} placeholder="for example: work, 20x" onChange={(e) => setNote(e.target.value)} onBlur={saveNote} /></dd>
        </dl>
        {children}
        <div className="flex justify-end"><Button ref={close} variant="secondary" onClick={() => { saveNote(); onClose(); }}>Close</Button></div>
      </div>
    </Dialog>
  );
}
