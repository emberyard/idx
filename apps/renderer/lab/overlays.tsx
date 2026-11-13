import { DANGER_DIALOGS, TERMINAL_PARITY_UI } from '#config';
import { useEffect, useState, type ReactNode } from 'react';
import { BypassConfirm } from '../src/composer/BypassConfirm';
import { CustomModelDialog } from '../src/composer/CustomModelDialog';
import { useOpenInTerminalConfirm } from '../src/chat/OpenInTerminalConfirm';
import { installCapturePreload } from '../harness/preloadStub';
import { AddProjectDialog } from '../src/projects/AddProjectDialog';
import { IdxProvider } from '../src/store/context';
import { createIdxStore } from '../src/store/store';
import { createFakeHost } from '../src/test/fakeHost';
import { makeProfile, makeProject } from '../src/test/fixtures';
import { Button, Dialog } from '../src/ui';

function frame(scene: string, ready: boolean, children: ReactNode): ReactNode {
  return (
    <div className="h-full min-h-0 bg-background text-foreground" data-lab-scene={scene} data-lab-wait="" {...(ready ? { 'data-lab-ready': '1' } : {})}>
      {children}
    </div>
  );
}

/** A host and a store, so a dialog that reads settings or actions can open on its own. */
function useLabHost() {
  const [boot] = useState(() => {
    installCapturePreload();
    const project = makeProject({ id: 'p1', name: 'Repo', path: '/tmp/idx-lab/repo', kind: 'repo' });
    const host = createFakeHost({ 'project.list': () => [project] });
    const store = createIdxStore('w1', { connection: 'open', projects: { p1: project }, activeProjectId: 'p1', windowProjectIds: ['p1'] });
    return { host, store };
  });
  return boot;
}

/** The Bypass confirmation, mounted the way the composer opens it. */
export function ConfirmBypass(): ReactNode {
  const boot = useLabHost();
  return frame('confirm-bypass', true, (
    <IdxProvider store={boot.store} client={boot.host}>
      <BypassConfirm open scope="thisProject" onCancel={() => undefined} onConfirm={() => undefined} />
    </IdxProvider>
  ));
}

/** Add project, with the found-folders list empty. */
export function ConfirmAddProject(): ReactNode {
  const boot = useLabHost();
  return frame('confirm-add-project', true, (
    <IdxProvider store={boot.store} client={boot.host}>
      <AddProjectDialog open onClose={() => undefined} />
    </IdxProvider>
  ));
}

/** A model id the CLI does not list. */
export function ConfirmCustomModel(): ReactNode {
  const account = makeProfile({ id: 'personal', label: 'Personal', provider: 'gemini', kind: 'gemini-api-key' });
  return frame('confirm-custom-model', true, (
    <CustomModelDialog open account={account} saved={[]} listed={['gemini-2.5-pro']} onClose={() => undefined} onSave={() => Promise.resolve()} />
  ));
}

/** The heads-up before a chat is handed to a terminal. */
export function ConfirmHandoff(): ReactNode {
  const { confirm, dialog } = useOpenInTerminalConfirm();
  const [ready, setReady] = useState(false);
  useEffect(() => {
    try { localStorage.removeItem(TERMINAL_PARITY_UI.handoffConfirmSkipKey); } catch { /* shown each time */ }
    confirm(() => undefined);
    setReady(true);
  }, [confirm]);
  return frame('confirm-handoff', ready, dialog);
}

/** Remove a project. The folder stays; the chats stay in the Archive. */
export function ConfirmRemove(): ReactNode {
  const C = DANGER_DIALOGS;
  return frame('confirm-remove', true, (
    <Dialog open severity="danger" variant="confirm" onOpenChange={() => undefined} title={C.archiveDelete.removeTitle('Repo')} description={C.archiveDelete.removeLost('/tmp/idx-lab/repo')}>
      <div className="flex justify-end gap-2 p-4">
        <Button variant="secondary" data-dialog-cancel>{C.cancel}</Button>
        <Button variant="danger">{C.archiveDelete.removeConfirm}</Button>
      </div>
    </Dialog>
  ));
}
