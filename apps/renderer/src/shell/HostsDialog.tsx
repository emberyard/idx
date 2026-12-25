import { plainError } from '../lib/plainError';
import { useEffect, useState } from 'react';
import { Server } from 'lucide-react';
import { REMOTE_HOST } from '@idx/protocol/config-remote-host';
import { preload } from '../host/preload';
import { stickTo, useHostUi } from '../host/hostSession';
import { useActions } from '../store/context';
import { Button, Dialog, Input, Tooltip } from '../ui';
import { Field } from '../ui/Field';

type Row = { id: string; name: string; kind: 'address' | 'ssh'; address: string; port: number };
type Mode = 'list' | 'address' | 'ssh';

const copy = REMOTE_HOST.copy;

/** ticket 1353: in a compact header (a panel open beside the chat) the chip is its icon only, named by the host, so the header's ⋯ never runs under the panel. */
export function HostChip({ compact = false }: { compact?: boolean } = {}) {
  const label = useHostUi((s) => s.label);
  const setOpen = useHostUi((s) => s.setOpen);
  return (
    <Tooltip label={compact ? `${label} \u00b7 ${copy.signIn}` : copy.signIn}>
      <Button type="button" variant="quiet" size="sm" data-testid="host-chip" data-compact={compact || undefined} aria-label={compact ? label : undefined} className="app-no-drag max-w-40" onClick={() => setOpen(true)}>
        <Server aria-hidden />
        {compact ? null : <span className="truncate">{label}</span>}
      </Button>
    </Tooltip>
  );
}

export function HostsDialog() {
  const open = useHostUi((s) => s.open);
  const setOpen = useHostUi((s) => s.setOpen);
  const currentId = useHostUi((s) => s.hostId);
  const remote = useHostUi((s) => s.remote);
  const [mode, setMode] = useState<Mode>('list');
  const [rows, setRows] = useState<Row[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const actions = useActions();

  useEffect(() => {
    if (!open) return;
    setMode('list');
    setError('');
    const api = preload().hosts;
    if (!api) return;
    void api.list().then(setRows).catch(() => setRows([]));
  }, [open]);

  const refresh = async (): Promise<void> => {
    const api = preload().hosts;
    if (!api) return;
    setRows(await api.list());
  };

  const useHost = async (id: string | null): Promise<void> => {
    const api = preload().hosts;
    if (!api) return;
    setBusy(true);
    setError('');
    stickTo(id);
    try {
      const choice = await api.use(id);
      useHostUi.getState().apply({ label: choice.label, remote: choice.remote, hostId: choice.hostId });
      setOpen(false);
    } catch (err) {
      stickTo(currentId);
      setError(plainError(err, copy.healthDown));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen} title={copy.hosts} size="wide" variant="form">
      <div className="flex max-h-[70vh] flex-col gap-3 overflow-auto">
        <p className="text-sm text-muted-foreground">{copy.signIn}</p>
        {mode === 'list' ? (
          <div className="flex flex-col divide-y divide-border rounded-lg border border-border">
            <div className="flex items-center justify-between gap-3 px-3 py-2">
              <span className="min-w-0 truncate text-sm text-foreground">{copy.thisMac}</span>
              {remote ? <Button type="button" size="sm" variant="secondary" disabled={busy} onClick={() => void useHost(null)}>{copy.use}</Button> : <span className="text-xs text-muted-foreground">{copy.use}</span>}
            </div>
            {rows.map((row) => (
              <div key={row.id} className="flex items-center justify-between gap-3 px-3 py-2">
                <span className="min-w-0">
                  <span className="block truncate text-sm text-foreground">{row.name}</span>
                  <span className="block truncate text-xs text-muted-foreground">{row.kind === 'ssh' ? row.address : `${row.address}:${row.port}`}</span>
                </span>
                <span className="flex shrink-0 gap-1">
                  {currentId === row.id ? null : <Button type="button" size="sm" variant="primary" disabled={busy} onClick={() => void useHost(row.id)}>{copy.use}</Button>}
                  <Button type="button" size="sm" variant="quiet" disabled={busy} onClick={() => void preload().hosts?.remove(row.id).then(refresh).catch((err: unknown) => setError(plainError(err, copy.healthDown)))}>{copy.remove}</Button>
                </span>
              </div>
            ))}
          </div>
        ) : null}
        {mode === 'address' ? <AddressForm busy={busy} onBusy={setBusy} onError={setError} onDone={() => { setMode('list'); void refresh(); }} /> : null}
        {mode === 'ssh' ? <SshForm busy={busy} onBusy={setBusy} onError={setError} onDone={() => { setMode('list'); void refresh(); }} /> : null}
        {error ? <p role="alert" className="text-sm text-danger-text">{error}</p> : null}
        {mode === 'list' ? (
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="secondary" onClick={() => { setError(''); setMode('address'); }}>{copy.addAddress}</Button>
            <Button type="button" size="sm" variant="secondary" onClick={() => { setError(''); setMode('ssh'); }}>{copy.addSsh}</Button>
            <Button type="button" size="sm" variant="quiet" onClick={() => { void actions.openTerminal(); setOpen(false); }}>{copy.openTerminal}</Button>
          </div>
        ) : (
          <Button type="button" size="sm" variant="quiet" onClick={() => { setError(''); setMode('list'); }}>Back</Button>
        )}
      </div>
    </Dialog>
  );
}

function AddressForm({ busy, onBusy, onError, onDone }: { busy: boolean; onBusy: (v: boolean) => void; onError: (v: string) => void; onDone: () => void }) {
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [port, setPort] = useState(String(REMOTE_HOST.defaultPort));
  const [token, setToken] = useState('');
  const submit = async (): Promise<void> => {
    const api = preload().hosts;
    if (!api) return;
    onBusy(true);
    onError('');
    try {
      await api.addAddress({ name, address, port: Number(port), token });
      setToken('');
      onDone();
    } catch (err) {
      onError(err instanceof Error ? err.message : copy.healthDown);
    } finally {
      onBusy(false);
    }
  };
  return (
    <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <Field label={copy.name}>{(c) => <Input {...c} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
      <Field label={copy.address}>{(c) => <Input {...c} value={address} onChange={(e) => setAddress(e.target.value)} autoCapitalize="off" autoCorrect="off" />}</Field>
      <Field label={copy.port}>{(c) => <Input {...c} value={port} onChange={(e) => setPort(e.target.value)} inputMode="numeric" />}</Field>
      <Field label={copy.token}>{(c) => <Input {...c} type="password" value={token} onChange={(e) => setToken(e.target.value)} autoCapitalize="off" autoCorrect="off" />}</Field>
      <p className="text-sm text-muted-foreground">{copy.tokenHelp}</p>
      <Button type="submit" variant="primary" disabled={busy}>{copy.addAddress}</Button>
    </form>
  );
}

function SshForm({ busy, onBusy, onError, onDone }: { busy: boolean; onBusy: (v: boolean) => void; onError: (v: string) => void; onDone: () => void }) {
  const [name, setName] = useState('');
  const [target, setTarget] = useState('');
  const [dataDir, setDataDir] = useState('');
  const [remotePort, setRemotePort] = useState(String(REMOTE_HOST.defaultPort));
  const [identity, setIdentity] = useState('');
  const submit = async (): Promise<void> => {
    const api = preload().hosts;
    if (!api) return;
    onBusy(true);
    onError('');
    try {
      await api.addSsh({
        name, target, dataDir, remotePort: Number(remotePort),
        ...(identity.trim() ? { identity: identity.trim() } : {}),
      });
      onDone();
    } catch (err) {
      onError(err instanceof Error ? err.message : copy.sshFail);
    } finally {
      onBusy(false);
    }
  };
  return (
    <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <Field label={copy.name}>{(c) => <Input {...c} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
      <Field label={copy.sshTarget} help={copy.sshTargetHelp}>{(c) => <Input {...c} value={target} onChange={(e) => setTarget(e.target.value)} autoCapitalize="off" autoCorrect="off" />}</Field>
      <Field label={copy.dataDir}>{(c) => <Input {...c} value={dataDir} onChange={(e) => setDataDir(e.target.value)} autoCapitalize="off" autoCorrect="off" />}</Field>
      <Field label={copy.remotePort}>{(c) => <Input {...c} value={remotePort} onChange={(e) => setRemotePort(e.target.value)} inputMode="numeric" />}</Field>
      <Field label={copy.identity}>{(c) => <Input {...c} value={identity} onChange={(e) => setIdentity(e.target.value)} autoCapitalize="off" autoCorrect="off" />}</Field>
      <p className="text-sm text-muted-foreground">{copy.signIn}</p>
      <Button type="submit" variant="primary" disabled={busy}>{copy.addSsh}</Button>
    </form>
  );
}
