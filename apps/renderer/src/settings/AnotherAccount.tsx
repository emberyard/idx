import { ACCOUNTS, type AccountKindId } from '#config';
import { plainError } from '../lib/plainError';
import { useState } from 'react';
import type { AccountConfig } from '../host/rpc';
import { useClient } from '../store/context';
import { Button, Dialog, Field, Input, toast } from '../ui';
import { useAccountsRefresh } from './Accounts';

/** ticket 1350: never raw error text on screen (a stack, a code, JSON). */
const errText = (e: unknown): string => plainError(e);

/**
 * A second account whose folder is its own. The name is the only field: the host makes the folder and the sign-in stays the agent's command.
 */
export function AnotherAccount({ kind, config, title = 'Another account' }: { kind: AccountKindId; config?: Partial<AccountConfig>; title?: string }) {
  const client = useClient();
  const { refresh } = useAccountsRefresh();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const add = async () => {
    const label = name.trim();
    if (label === '') return;
    setBusy(true);
    setError('');
    try {
      await client.call('account.create', { kind, label, ...(config ? { config } : {}) });
      setOpen(false);
      setName('');
      refresh();
    } catch (e) {
      setError(errText(e));
      toast({ title: 'The account was not added', description: errText(e), tone: 'error' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button size="sm" variant="secondary" data-testid="add-another-account" onClick={() => { setError(''); setOpen(true); }}>{title}</Button>
      <Dialog open={open} onOpenChange={setOpen} title="Another account">
        <form className="flex max-h-[70vh] flex-col gap-3 overflow-y-auto p-4" onSubmit={(e) => { e.preventDefault(); void add(); }}>
          <Field label="Account name" {...(error ? { error } : {})}>
            {(c) => <Input {...c} value={name} maxLength={ACCOUNTS.labelMax} onChange={(e) => setName(e.target.value)} />}
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>
            <Button variant="primary" type="submit" disabled={busy || name.trim() === ''}>Add</Button>
          </div>
        </form>
      </Dialog>
    </>
  );
}
