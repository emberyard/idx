import { ARCHIVE_PAGE, DATA_REMOVAL, PRODUCT_NAME, showInFolderLabel } from '#config';
import { Archive as ArchiveIcon, FolderOpen } from 'lucide-react';
import type { DataPlan } from '@idx/desktop/bridge';
import { useRef, useState } from 'react';
import { preload } from '../host/preload';
import { uiPlatform } from '../lib/format';
import { useAsync } from '../lib/useAsync';
import { useActions, useClient } from '../store/context';
import { AsyncBoundary, Button, Dialog, IconButton, Input, SkeletonList, toast } from '../ui';
import { Card, Row } from './parts';
import { BackupsCard } from './BackupsCard';
import { CopiesCard } from './CopiesCard';
import { SearchIndexCard } from './SearchIndexCard';
import { PastChatsIndexCard } from './PastChatsSettings';
import { YantraDataCard } from '../yantra-import/YantraDataCard';

const C = DATA_REMOVAL.copy;

/**
 * Settings ▸ Data & privacy (Help ▸ Uninstall… opens it): every place the app keeps data, what it never touches,
 * how to uninstall, and "Remove all data". The list comes from main, the same list removal acts on.
 */
export function DataPrivacy() {
  const plan = useAsync(() => preload().dataPlan(), []);
  const actions = useActions();
  return (
    <div className="flex flex-col gap-4">
      <Card>
        <Row label="Archive" description={ARCHIVE_PAGE.settingsIntro}>
          <Button variant="outline" onClick={() => actions.openArchive()}><ArchiveIcon aria-hidden />Open the Archive</Button>
        </Row>
      </Card>
      <AsyncBoundary status={plan.status} error={plan.status === 'error' ? C.listFailedBody : plan.error} onRetry={plan.retry} isEmpty={plan.data === null} empty={null}
        skeleton={<SkeletonList rows={4} />} errorTitle={C.listFailedTitle}>
        {plan.data ? <Locations plan={plan.data} /> : null}
      </AsyncBoundary>
      <SearchIndexCard />
      <PastChatsIndexCard />
      <CopiesCard />
      <BackupsCard />
      <YantraDataCard />
      <Card>
        <Row label={`Not part of ${PRODUCT_NAME} data`} description={`Claude Code's own files (~/.claude), your project folders, sandboxes you kept as a project, and the app in Applications. ${C.button(PRODUCT_NAME)} never touches them.`}>{null}</Row>
      </Card>
      <Card>
        <Row label={`Uninstall ${PRODUCT_NAME}`} description={`${C.button(PRODUCT_NAME)} quits ${PRODUCT_NAME} and deletes everything listed above. Then drag ${PRODUCT_NAME} from Applications to the Bin.`}>
          {plan.data ? <RemoveAllData plan={plan.data} /> : null}
        </Row>
      </Card>
    </div>
  );
}

function Locations({ plan }: { plan: DataPlan }) {
  return (
    <Card>
      {plan.paths.map((p) => (
        <Row key={p.path} label={p.label} compact>
          <div className="flex min-w-0 items-center gap-2">
            <code className="truncate font-mono text-2xs text-muted-foreground" title={p.path}>{p.path}</code>
            {p.exists
              ? <IconButton label={showInFolderLabel(p.label, uiPlatform())} size="sm" onClick={() => void preload().revealInFinder(p.path)}><FolderOpen /></IconButton>
              : <span className="shrink-0 text-2xs text-subtle-foreground">Not created</span>}
          </div>
        </Row>
      ))}
      <Row label="Keychain" description="Encrypts saved API keys; created the first time you save one." compact>
        <code className="truncate font-mono text-2xs text-muted-foreground">{C.keychainItem(plan.keychain.service)}</code>
      </Row>
    </Card>
  );
}

/** The destructive path: a dialog that lists exactly what goes, and only arms once the product name is typed. */
export function RemoveAllData({ plan }: { plan: DataPlan }) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const cancel = useRef<HTMLButtonElement>(null);
  const client = useClient();
  const armed = typed === plan.productName;
  const close = (o: boolean) => { setOpen(o); if (!o) setTyped(''); };
  const confirm = async () => {
    if (!armed) return;
    // Same check as the quit prompt: with chats running, refuse here instead of letting that prompt be cancelled.
    const running = await client.call('session.list', {}).then((l) => l.filter((s) => s.status === 'working' && !s.archived).length, () => 0);
    if (running > 0) { toast({ title: C.failed(plan.productName), description: C.running(running), tone: 'warning' }); return; }
    const r = await preload().removeAllData().catch((e: unknown) => ({ ok: false as const, message: e instanceof Error ? e.message : String(e) }));
    if (!r.ok) toast({ title: C.failed(plan.productName), description: r.message, tone: 'error' });
    close(false);
  };
  return (
    <>
      <Button size="sm" variant="destructive" onClick={() => setOpen(true)}>{C.button(plan.productName)}</Button>
      <Dialog open={open} onOpenChange={close} severity="danger" title={C.title(plan.productName)} description={C.body(plan.productName)} initialFocusRef={cancel}>
        <div className="flex flex-col gap-3 p-4">
          <ul aria-label="Will be deleted" className="flex max-h-licence-text-max flex-col gap-1 overflow-y-auto rounded-lg border border-border bg-well p-3">
            {plan.paths.filter((p) => p.exists).map((p) => (
              <li key={p.path} className="font-mono text-2xs text-well-foreground">{p.path}</li>
            ))}
            <li className="font-mono text-2xs text-well-foreground">{C.keychainItem(plan.keychain.service)}</li>
          </ul>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            {C.typeToConfirm(plan.productName)}
            <Input value={typed} onChange={(e) => setTyped(e.target.value)} aria-label={C.typeToConfirm(plan.productName)} autoComplete="off" spellCheck={false} />
          </label>
          <div className="flex justify-end gap-2">
            <Button ref={cancel} variant="outline" onClick={() => close(false)}>Cancel</Button>
            <Button variant="destructive" disabled={!armed} onClick={() => void confirm()}>{C.confirm}</Button>
          </div>
        </div>
      </Dialog>
    </>
  );
}
