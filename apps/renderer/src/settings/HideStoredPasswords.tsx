import { useEffect, useRef, useState } from 'react';
import { HIDE_STORED } from '@idx/protocol/config-hide-stored';
import type { HideStoredState } from '@idx/protocol/schemas';
import { useAsync } from '../lib/useAsync';
import { useClient } from '../store/context';
import { Button, Dialog, DialogFooter, toast } from '../ui';
import { Section, SettingRow } from './row';

const C = HIDE_STORED.copy;

function line(s: HideStoredState | null): string {
  switch (s?.state) {
    case 'counting': return C.checking(s.looked, s.total);
    case 'counted': return s.found === 0 ? C.none : C.found(s.found);
    case 'hiding': return C.hiding(s.looked, s.total);
    case 'done': return C.done(s.hidden);
    case 'stopped': return C.stopped(s.hidden);
    case 'failed': return C.failed;
    default: return C.help;
  }
}

/** Settings ▸ Data ▸ Hide passwords in stored chats (ticket 1909). Counts first; changes saved text only after the confirm. */
export function HideStoredSection() {
  const client = useClient();
  const first = useAsync(() => client.call('hideStored.status', {}), [client]);
  const [now, setNow] = useState<HideStoredState | null>(null);
  const [asking, setAsking] = useState(false);
  const cancel = useRef<HTMLButtonElement>(null);
  const s = now ?? first.data;
  const running = s?.state === 'counting' || s?.state === 'hiding';

  const run = (method: 'hideStored.count' | 'hideStored.apply' | 'hideStored.stop') => () => {
    setAsking(false);
    client.call(method, {}).then(setNow, (e: unknown) => toast({ title: C.failed, description: e instanceof Error ? e.message : String(e), tone: 'error' }));
  };
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => { client.call('hideStored.status', {}).then(setNow, () => undefined); }, HIDE_STORED.pollMs);
    return () => clearInterval(t);
  }, [client, running]);

  const ready = s?.state === 'counted' && s.found > 0;
  return (
    <Section name={C.section} heading={false}>
      <SettingRow k="action:hideStoredPasswords" label={C.label} help={line(s)} more={C.more}>
        {running
          ? <Button size="sm" variant="secondary" onClick={run('hideStored.stop')}>{C.stop}</Button>
          : ready
            ? <Button size="sm" variant="secondary" onClick={() => setAsking(true)}>{C.hide}</Button>
            : <Button size="sm" variant="secondary" disabled={!s} onClick={run('hideStored.count')}>{C.check}</Button>}
      </SettingRow>
      <span role="status" className="sr-only">{now && !running ? line(s) : ''}</span>
      <Dialog open={asking && ready} onOpenChange={(o) => { if (!o) setAsking(false); }} title={C.confirmTitle} description={ready ? C.confirmBody(s.found) : ''} initialFocusRef={cancel}>
        <p className="type-body text-muted-foreground">{C.confirmKeeps}</p>
        <DialogFooter>
          <Button ref={cancel} variant="primary" onClick={() => setAsking(false)}>{C.cancel}</Button>
          <Button variant="secondary" onClick={run('hideStored.apply')}>{C.confirm}</Button>
        </DialogFooter>
      </Dialog>
    </Section>
  );
}
