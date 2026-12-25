import { plainError } from '../lib/plainError';
import { useState } from 'react';
import { REMOTE_HOST } from '@idx/protocol/config-remote-host';
import { useHostUi } from '../host/hostSession';
import { useActions } from '../store/context';
import { Button, Dialog, Input } from '../ui';
import { Field } from '../ui/Field';

const copy = REMOTE_HOST.copy;

export function CloneDialog() {
  const open = useHostUi((s) => s.cloneOpen);
  const setOpen = useHostUi((s) => s.setCloneOpen);
  const actions = useActions();
  const [url, setUrl] = useState('');
  const [parent, setParent] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (): Promise<void> => {
    setBusy(true);
    setError('');
    try {
      await actions.cloneUrl(url.trim(), parent.trim() || undefined, name.trim() || undefined);
      setUrl('');
      setOpen(false);
    } catch (err) {
      setError(plainError(err, copy.cloneFailed));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen} title={copy.clone} size="wide" variant="form">
      <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <p className="text-sm text-muted-foreground">{copy.cloneHelp}</p>
        <Field label="Git URL">{(c) => <Input {...c} value={url} onChange={(e) => setUrl(e.target.value)} autoCapitalize="off" autoCorrect="off" />}</Field>
        <Field label="Parent folder" help="Absolute path on this host. Leave empty for the usual source folder.">{(c) => <Input {...c} value={parent} onChange={(e) => setParent(e.target.value)} autoCapitalize="off" autoCorrect="off" />}</Field>
        <Field label="Folder name">{(c) => <Input {...c} value={name} onChange={(e) => setName(e.target.value)} autoCapitalize="off" autoCorrect="off" />}</Field>
        {error ? <p role="alert" className="text-sm text-danger-text">{error}</p> : null}
        <Button type="submit" variant="primary" disabled={busy || url.trim().length === 0}>{copy.cloneAction}</Button>
      </form>
    </Dialog>
  );
}
