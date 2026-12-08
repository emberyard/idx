import { DATA_PAGE, TIME_LEDGER, USAGE_LEDGER } from '#config';
import { useAsync } from '../lib/useAsync';
import { useClient } from '../store/context';
import { toast } from '../ui';
import { useRef, useState, type ReactNode } from 'react';
import { Button, Dialog, DialogFooter } from '../ui';
import { NumberRow, Section, SettingRow, SwitchRow } from './row';
import { nullableNumber } from './pages/models';
import { USAGE_LEDGER_STORE } from '@idx/protocol/config-usage-ledger';

const U = USAGE_LEDGER.strings;
const T = TIME_LEDGER.copy;
const P = DATA_PAGE.copy;
const CAP_ENC = nullableNumber(USAGE_LEDGER_STORE.capGb.default);

/** A delete with no home key of its own: one button, and a dialog that names exactly what goes. */
function DeleteRow({ label, help, action, title, body, confirm, disabled, run }: { label: string; help: string; action: string; title: string; body: ReactNode; confirm: string; disabled: boolean; run(): unknown }) {
  const [open, setOpen] = useState(false);
  const cancel = useRef<HTMLButtonElement>(null);
  return (
    <SettingRow label={label} help={help}>
      <Button size="sm" variant="secondary" disabled={disabled} className="text-danger-text" onClick={() => setOpen(true)}>{action}</Button>
      <Dialog open={open} onOpenChange={setOpen} title={title} severity="danger" initialFocusRef={cancel}>
        <div className="flex flex-col gap-3 p-4 type-ui">{body}</div>
        <DialogFooter>
          <Button ref={cancel} variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>
          <Button variant="danger" data-testid="danger-confirm" onClick={() => { setOpen(false); void run(); }}>{confirm}</Button>
        </DialogFooter>
      </Dialog>
    </SettingRow>
  );
}

/**
 * Settings ▸ Data ▸ Recorded activity (ticket 1165): the switch that records usage and time, and the two ledgers' delete. Local only; the rows hold counts, ids
 * and names. Export moved to Activity. Each delete names exactly what goes and asks first.
 */
export function RecordedActivity() {
  return (
    <Section name={P.sections.recorded}>
      <SwitchRow k="usageTracking" more={`${U.blurb} ${T.switchNote}`} />
    </Section>
  );
}

/** ticket 1680: the archive size limit and the two deletes sit under Advanced; the switch above stays in view. */
export function LedgerRows() {
  const client = useClient();
  const usage = useAsync(() => client.call('usage.status', {}), [client]);
  const time = useAsync(() => client.call('time.status', {}), [client]);
  const fail = (title: string) => (err: unknown) => { toast({ title, description: err instanceof Error ? err.message : String(err), tone: 'error' }); };
  return (
    <Section name={P.sections.recorded}>
      <NumberRow k="usageArchiveCapGb" enc={CAP_ENC} unit="GB" min={USAGE_LEDGER_STORE.capGb.min} max={USAGE_LEDGER_STORE.capGb.max} placeholder={String(USAGE_LEDGER_STORE.capGb.default)} />
      <DeleteRow label={P.usageDeleteLabel} help={P.usageDeleteHelp(usage.data ? usage.data.rows : null)} action={P.deleteAction}
        title={P.usageDeleteTitle} body={<p>{P.usageDeleteBody}</p>} confirm={P.usageDeleteConfirm} disabled={!usage.data || usage.data.rows === 0}
        run={() => client.call('usage.reset', {}).then(() => { toast({ title: U.resetDone }); usage.retry(); }, fail("Couldn't reset"))} />
      <DeleteRow label={P.timeDeleteLabel} help={P.timeDeleteHelp(time.data ? time.data.rows : null)} action={P.deleteAction}
        title={P.timeDeleteTitle} body={<p>{P.timeDeleteBody}</p>} confirm={P.timeDeleteConfirm} disabled={!time.data || time.data.rows === 0}
        run={() => client.call('time.reset', {}).then(() => { toast({ title: T.resetDone }); time.retry(); }, fail("Couldn't reset"))} />
    </Section>
  );
}
