import { PROJECTS_PAGE, ACTION_COPY, keysFor } from '#config';
import { FolderPlus } from 'lucide-react';
import { useActions } from '../store/context';
import { Button, Card, Dialog, Tooltip } from '../ui';
import { FoundFoldersPanel } from './FoundFolders';

/**
 * ticket 1165 (wave 4): Add project. A folder is only ever added when you choose it: Choose a folder… opens the system picker, a dropped folder is
 * handled by the window, and each "Found on this Mac" row has its own Add. The list is the one the app already scans (`found.list`); opening this
 * dialog adds nothing and scans nowhere else.
 */
export function AddProjectDialog({ open, onClose }: { open: boolean; onClose(): void }) {
  const actions = useActions();
  const D = PROJECTS_PAGE.addDialog;
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }} title={D.title} closeLabel={D.close} className="max-w-dialog-wide" description={PROJECTS_PAGE.addProjectHint}>
      <div data-testid="projects-add-dialog" className="flex min-h-0 flex-1 flex-col gap-3 px-4 pb-4">
        <div className="flex flex-wrap items-center gap-3">
          <Tooltip label={ACTION_COPY.addFolderAsProject} keys={keysFor('project.open')}>
            <Button variant="primary" size="sm" onClick={() => { onClose(); void actions.addFolder(); }}><FolderPlus aria-hidden />{D.choose}</Button>
          </Tooltip>
          <p className="text-sm text-muted-foreground">{D.drop}</p>
        </div>
        <h3 className="group-label text-muted-foreground">{D.found}</h3>
        <Card padded={false} className="flex max-h-[50vh] flex-col overflow-hidden">
          <FoundFoldersPanel compact />
        </Card>
      </div>
    </Dialog>
  );
}
