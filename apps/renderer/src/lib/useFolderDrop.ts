import { type DragEvent, useState } from 'react';
import { preload } from '../host/preload';
import { useActions } from '../store/context';
import { toast } from '../ui/Toast';

const hasFiles = (e: DragEvent) => e.dataTransfer.types.includes('Files');

/**
 * ticket 99: a drop zone that turns folders dragged in from Finder into projects (the sidebar's and Home's Projects).
 * It owns its drags (stops them), so the chat column's "drop to attach" zone around it never claims them; files that
 * are not folders are refused with a toast by `addFolders`, never silently dropped. `over` drives the zone's highlight.
 */
export function useFolderDrop() {
  const actions = useActions();
  // dragenter/leave fire for every child crossed: a depth counter, like the chat column's drop zone.
  const [depth, setDepth] = useState(0);
  const handlers = {
    onDragEnter: (e: DragEvent) => { if (!hasFiles(e)) return; e.stopPropagation(); setDepth((d) => d + 1); },
    onDragLeave: (e: DragEvent) => { if (!hasFiles(e)) return; e.stopPropagation(); setDepth((d) => Math.max(0, d - 1)); },
    onDragOver: (e: DragEvent) => { if (!hasFiles(e)) return; e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'copy'; },
    onDrop: (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.stopPropagation();
      setDepth(0);
      const paths = Array.from(e.dataTransfer.files).map((f) => preload().pathForFile(f)).filter((p) => p !== '');
      if (paths.length === 0) {
        toast({ title: "Couldn't add that as a project", description: 'Drag a folder from Finder.', tone: 'warning' });
        return;
      }
      void actions.addFolders(paths);
    },
  };
  return { over: depth > 0, handlers };
}
