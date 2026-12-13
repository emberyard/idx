import { useState } from 'react';
import { SIGNALS } from '#config';
import { useAsync } from '../lib/useAsync';
import { useClient } from '../store/context';
import { Button } from '../ui';
import { Section, SettingRow, SwitchRow } from './row';

const C = SIGNALS.copy;

/** The pending document, formatted, read when the link is opened (never sent from here). */
function PendingDocument() {
  const client = useClient();
  const pending = useAsync(() => client.call('signals.pending', {}), [client]);
  if (pending.status !== 'ready' && pending.status !== 'error') return null;
  const data = pending.status === 'ready' ? pending.data : null;
  const text = !data ? C.seeNone : !data.on ? C.seeOff : data.doc ? JSON.stringify(data.doc, null, 2) : C.seeNone;
  return (
    <div className="flex flex-col gap-1" data-testid="signals-pending">
      <span className="type-meta text-muted-foreground">{C.seeIntro}</span>
      <pre className="max-h-licence-text-max overflow-auto rounded-lg border border-border bg-well p-3 type-code text-well-foreground" data-testid="signals-json">{text}</pre>
    </div>
  );
}

/**
 * Settings ▸ Data ▸ Anonymous usage counts (ticket 1583): the switch (host setting `usageSignals`, on unless turned off) and a link that shows, in place, the
 * exact document that would be sent today. The usage and time ledgers above are local and keep their own switch.
 */
export function UsageSignals() {
  return (
    <Section name="Anonymous usage counts">
      <SwitchRow k="usageSignals" label={C.switchLabel} help={C.switchHelp} testId="usage-signals-switch" />
    </Section>
  );
}

/** ticket 1680: the "see exactly what is sent" row sits under Advanced; the switch stays in view. */
export function UsageSignalsSee() {
  const [open, setOpen] = useState(false);
  return (
    <Section name="Anonymous usage counts" heading={false}>
      <SettingRow label={C.seeLink} help="">
        <Button size="sm" variant="secondary" aria-expanded={open} data-testid="signals-see" onClick={() => setOpen((v) => !v)}>{open ? C.seeHide : C.seeLink}</Button>
      </SettingRow>
      {open ? <PendingDocument /> : null}
    </Section>
  );
}
