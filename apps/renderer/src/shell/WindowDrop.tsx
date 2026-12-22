import { FOLDER_DROP } from '#config';
import { FolderInput } from 'lucide-react';
import { useEffect } from 'react';
import { preload } from '../host/preload';
import { dragHasFiles, dragMayBeFolder, dropOwner, filesOf, foldersOf, readDrop, useWindowDrag } from '../lib/dropModel';
import { useActions } from '../store/context';
import { toast } from '../ui/Toast';

/**
 * ticket 390: ONE drop model for the whole window (it used to exist only on the sidebar and Home's Projects, so a folder dropped
 * on the tab strip, top bar, chat or empty space did nothing, or was attached as a file).
 *  - A Finder folder dropped anywhere outside the message box and a terminal opens as a project (and activates it).
 *  - A file dropped there gets a calm hint; the chat column keeps attaching files, the message box attaches anything.
 *  - Every file drag is accepted at the window (dragover preventDefault) so a missed drop can never navigate the page away.
 *  - While a drag that may be a folder is over the window there is one highlight, here.
 * Capture phase: nothing below can swallow the event before this sees it. Surfaces that own their drops are marked
 * `data-drop-owner` and are left alone.
 */
export function WindowDrop() {
  const actions = useActions();
  const over = useWindowDrag((s) => s.folderish);
  useEffect(() => {
    let timer: number | undefined;
    const hide = (): void => { window.clearTimeout(timer); useWindowDrag.setState({ folderish: false }); document.documentElement.removeAttribute('data-file-drag'); };
    const owned = (e: DragEvent): boolean => { const o = dropOwner(e.target); return o === 'composer' || o === 'terminal'; };
    const track = (e: DragEvent): void => {
      if (!dragHasFiles(e.dataTransfer)) return;
      e.preventDefault(); // accept the drag everywhere: the drop then comes to us instead of navigating the page
      // Native title-bar regions swallow drag events; while a file is over the window they step aside (styles.css).
      document.documentElement.setAttribute('data-file-drag', '');
      const folderish = dragMayBeFolder(e.dataTransfer) && !owned(e);
      if (useWindowDrag.getState().folderish !== folderish) useWindowDrag.setState({ folderish });
      window.clearTimeout(timer);
      timer = window.setTimeout(hide, FOLDER_DROP.staleMs);
    };
    const leave = (e: DragEvent): void => { if (e.relatedTarget == null && dragHasFiles(e.dataTransfer)) hide(); };
    const drop = (e: DragEvent): void => {
      if (!dragHasFiles(e.dataTransfer)) return;
      hide();
      e.preventDefault(); // whatever happens next, the window must not load the dropped file
      if (owned(e)) return;
      const dropped = readDrop(e.dataTransfer!, (f) => preload().pathForFile(f));
      const folders = foldersOf(dropped);
      const files = filesOf(dropped);
      if (folders.length > 0) {
        e.stopPropagation();
        void actions.addFolders(folders);
        // The chat column attaches files; a mixed drop there still attaches its files.
        const paths = files.map((f) => f.path).filter((p) => p !== '');
        if (paths.length > 0 && dropOwner(e.target) === 'chat') actions.attachToComposer(paths);
        return;
      }
      const owner = dropOwner(e.target);
      if (owner === 'chat' || owner === FOLDER_DROP.rowOwner) return; // the chat column and a chat row take plain files
      e.stopPropagation();
      if (dropped.length > 0) toast({ title: FOLDER_DROP.fileHint, description: FOLDER_DROP.fileHintDetail, tone: 'neutral', durationMs: FOLDER_DROP.hintMs });
    };
    window.addEventListener('dragenter', track, true);
    window.addEventListener('dragover', track, true);
    window.addEventListener('dragleave', leave, true);
    window.addEventListener('drop', drop, true);
    window.addEventListener('dragend', hide, true);
    return () => {
      window.removeEventListener('dragenter', track, true);
      window.removeEventListener('dragover', track, true);
      window.removeEventListener('dragleave', leave, true);
      window.removeEventListener('drop', drop, true);
      window.removeEventListener('dragend', hide, true);
      hide();
    };
  }, [actions]);
  if (!over) return null;
  return (
    <div data-testid="window-drop-zone" role="status" aria-live="polite"
      className="pointer-events-none fixed inset-1.5 layer-veil flex flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-ring bg-background/75 text-foreground">
      <FolderInput aria-hidden className="size-8 text-ring" />
      <p className="card-title">{FOLDER_DROP.overlay}</p>
      <p className="text-sm text-muted-foreground">{FOLDER_DROP.overlayHint}</p>
    </div>
  );
}
