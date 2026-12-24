import { DATA_PAGE, DATA_REMOVAL, OBSERVABILITY, PRODUCT_NAME, SANDBOX_CLEANUP_CHOICES, SANDBOX_CLEANUP_COPY, YANTRA_IMPORT } from '#config';
import { FolderOpen } from 'lucide-react';
import type { DataPlan } from '@idx/desktop/bridge';
import { useEffect, useRef, useState } from 'react';
import { DISK_SPACE } from '@idx/protocol/config-disk-space';
import { formatBytes } from '../lib/format';
import { preload } from '../host/preload';
import { useAsync } from '../lib/useAsync';
import { useClient } from '../store/context';
import { AsyncBoundary, Button, Dialog, IconButton, Input, SkeletonList, toast, Tooltip, Well } from '../ui';
import { useYantraFound, openYantraPicker } from '../yantra-import/YantraPicker';
import { type Choice, type Encoding, Section, SelectRow, SettingRow, SwitchRow, useHostSettings } from './row';
import { ChatCopies } from './CopiesCard';

const C = DATA_REMOVAL.copy;
const P = DATA_PAGE.copy;

const DAYS: Encoding<string> = { read: (raw) => String(typeof raw === 'number' ? raw : 0), write: (v) => Number(v), default: '0' };

/** Archive rules: when idle sandboxes and blank chats are archived (never deleted). The list itself is Projects ▸ Archived. */
export function ArchiveRules() {
  const host = useHostSettings();
  const saved = host.data?.sandboxCleanupDays ?? 0;
  const days = SANDBOX_CLEANUP_CHOICES.includes(saved) ? SANDBOX_CLEANUP_CHOICES : [...SANDBOX_CLEANUP_CHOICES, saved].sort((x, y) => x - y);
  const options: Choice<string>[] = days.map((d) => ({ value: String(d), label: d === 0 ? SANDBOX_CLEANUP_COPY.never : `${d} days` }));
  return (
    <Section name={P.sections.archive} more={P.archiveMore}>
      <SelectRow<string> k="sandboxCleanupDays" enc={DAYS} options={options} help={P.sandboxHelp} more={saved === 0 ? SANDBOX_CLEANUP_COPY.neverHelp : SANDBOX_CLEANUP_COPY.daysHelp(saved)} />
      <SwitchRow k="tidyEmptyChats" help={P.tidyHelp} more={P.tidyMore} />
    </Section>
  );
}

/** Import: bring projects across from Yantra (the button was on the Projects page). Off when no Yantra data is on this Mac. */
export function ImportRows() {
  const found = useYantraFound();
  return (
    <Section name={P.sections.imports}>
      <SettingRow k="action:importYantra" label={YANTRA_IMPORT.copy.settingsLabel} help={found ? P.importHelp : 'No Yantra data found on this Mac.'} more={`${YANTRA_IMPORT.copy.settingsDescription} ${YANTRA_IMPORT.copy.promise}`}>
        <Button size="sm" variant="secondary" disabled={!found} onClick={openYantraPicker}>{YANTRA_IMPORT.copy.menu}</Button>
      </SettingRow>
    </Section>
  );
}

/** Storage: every place the app keeps data (from main, the same list removal acts on), the Keychain item, then chat copies. */
export function Storage({ plan }: { plan: ReturnType<typeof usePlan> }) {
  return (
    <Section name={P.sections.storage}>
      <AsyncBoundary status={plan.status} error={plan.status === 'error' ? C.listFailedBody : plan.error} onRetry={plan.retry} isEmpty={plan.data === null} empty={null}
        skeleton={<SkeletonList rows={4} />} errorTitle={C.listFailedTitle}
        errorState={<SettingRow label={C.listFailedTitle} help={C.listFailedBody}><Button size="sm" variant="secondary" onClick={plan.retry}>Retry</Button></SettingRow>}>
        {plan.data ? <Locations plan={plan.data} /> : null}
      </AsyncBoundary>
      <ChatCopies />
    </Section>
  );
}

/** ticket 1967: what takes the space, by part, with the data folder one click away. It only says; nothing is cleaned or moved from here. */
export function SpaceUsed({ plan }: { plan: ReturnType<typeof usePlan> }) {
  const figures = useAsync(() => preload().obs.diagnostics().then((d) => d.disk), []);
  const disk = figures.data;
  const measuring = disk?.measuring === true;
  const retry = figures.retry;
  useEffect(() => {
    if (!measuring) return;
    const t = window.setTimeout(retry, OBSERVABILITY.page.measureAgainMs);
    return () => window.clearTimeout(t);
  }, [measuring, disk, retry]);
  const folder = plan.data?.paths?.[0];
  const S = DISK_SPACE.copy;
  if (!disk) return null;
  return (
    <Section name={S.section}>
      <SettingRow label={S.total}>
        <span className="flex items-center gap-2">
          <span className="type-meta text-muted-foreground" data-space-total>{measuring && disk.totalBytes === 0 ? S.measuring : formatBytes(disk.totalBytes)}</span>
          {folder?.exists ? <IconButton label={S.reveal} size="sm" onClick={() => void preload().revealInFinder(folder.path)}><FolderOpen /></IconButton> : null}
        </span>
      </SettingRow>
      {disk.parts.filter((p) => p.bytes >= DISK_SPACE.smallestShownBytes).map((p) => (
        <SettingRow key={p.label} label={p.label}><span className="type-meta text-muted-foreground" data-space-part>{formatBytes(p.bytes)}</span></SettingRow>
      ))}
    </Section>
  );
}

function usePlan() { return useAsync(() => preload().dataPlan(), []); }

function Locations({ plan }: { plan: DataPlan }) {
  return (
    <>
      {(plan.paths ?? []).map((p) => (
        <SettingRow key={p.path} label={p.label}>
          <div className="flex min-w-0 items-center gap-2">
            <Tooltip bare label={p.path}><code className="truncate type-code text-muted-foreground">{p.path}</code></Tooltip>
            {p.exists
              ? <IconButton label={`Show ${p.label} in Finder`} size="sm" onClick={() => void preload().revealInFinder(p.path)}><FolderOpen /></IconButton>
              : <span className="shrink-0 type-meta text-muted-foreground">Not created</span>}
          </div>
        </SettingRow>
      ))}
      <SettingRow label="Keychain" help="Encrypts saved API keys; created when you save one.">
        <code className="truncate type-code text-muted-foreground">{C.keychainItem(plan.keychain.service)}</code>
      </SettingRow>
    </>
  );
}

/**
 * Settings ▸ Data (Help ▸ Uninstall… opens it): Backups, Archive rules, Search, Recorded activity, Import, Storage and "Remove all data", then a closed
 * Advanced fold. `DataPage` (pages/data.tsx) composes these; the list comes from main, the same list removal acts on.
 */
export function useDataPlan() { return usePlan(); }

/** The words under Remove all data: what is never touched, and what the button does. */
export const removalMore = (): string =>
  `Not part of ${PRODUCT_NAME} data: Claude Code's own files (~/.claude), your project folders, scratch folders you kept as a project, and the app in Applications. ${C.button(PRODUCT_NAME)} quits ${PRODUCT_NAME} and deletes everything listed under Storage. Then drag ${PRODUCT_NAME} from Applications to the Bin.`;

/** The destructive path: a dialog that lists exactly what goes, and only arms once the product name is typed. */
export function RemoveAllData({ plan }: { plan: DataPlan }) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const cancel = useRef<HTMLButtonElement>(null);
  const openRef = useRef(false);
  const busyRef = useRef(false);
  const client = useClient();
  const armed = typed === plan.productName;
  const close = (o: boolean) => { openRef.current = o; setOpen(o); if (!o) setTyped(''); };
  const confirm = async () => {
    if (!armed || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      // Same check as the quit prompt: with chats running, refuse here instead of letting that prompt be cancelled.
      let running = 0;
      try {
        const l = await client.call('session.list', {});
        running = l.filter((s) => s.status === 'working' && !s.archived).length;
      } catch (e) {
        if (!openRef.current) return;
        toast({ title: C.failed(plan.productName), description: e instanceof Error ? e.message : String(e), tone: 'error' });
        return;
      }
      // Cancel while the list was in flight must not go on to delete.
      if (!openRef.current) return;
      if (running > 0) { toast({ title: C.failed(plan.productName), description: C.running(running), tone: 'warning' }); return; }
      const r = await preload().removeAllData().catch((e: unknown) => ({ ok: false as const, message: e instanceof Error ? e.message : String(e) }));
      if (!openRef.current) return;
      if (!r.ok) toast({ title: C.failed(plan.productName), description: r.message, tone: 'error' });
      close(false);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };
  return (
    <>
      <Button size="sm" variant="secondary" className="text-danger-text" onClick={() => close(true)}>{C.button(plan.productName)}</Button>
      <Dialog open={open} onOpenChange={close} severity="danger" title={C.title(plan.productName)} description={C.body(plan.productName)} initialFocusRef={cancel}>
        <div className="flex flex-col gap-3 p-4">
          <Well as="ul" aria-label="Will be deleted" className="flex max-h-licence-text-max flex-col gap-1 overflow-y-auto">
            {(plan.paths ?? []).filter((p) => p.exists).map((p) => (
              <li key={p.path} className="type-code text-well-foreground">{p.path}</li>
            ))}
            <li className="type-code text-well-foreground">{C.keychainItem(plan.keychain.service)}</li>
          </Well>
          <label className="flex flex-col gap-1 type-meta text-muted-foreground">
            {C.typeToConfirm(plan.productName)}
            <Input value={typed} onChange={(e) => setTyped(e.target.value)} aria-label={C.typeToConfirm(plan.productName)} autoComplete="off" spellCheck={false} />
          </label>
          <div className="flex justify-end gap-2">
            <Button ref={cancel} variant="primary" onClick={() => close(false)}>Cancel</Button>
            <Button variant="secondary" disabled={!armed || busy} onClick={() => void confirm()}>{C.confirm}</Button>
          </div>
        </div>
      </Dialog>
    </>
  );
}

/** Remove all data: the last section. The button appears once main has answered with the list it would remove. */
export function RemovalSection({ plan }: { plan: DataPlan | null }) {
  return (
    <Section name={P.sections.removal} more={removalMore()}>
      <SettingRow k="action:removeAllData" label={P.sections.removal} help={P.removeHelp}>
        {plan ? <RemoveAllData plan={plan} /> : null}
      </SettingRow>
    </Section>
  );
}
