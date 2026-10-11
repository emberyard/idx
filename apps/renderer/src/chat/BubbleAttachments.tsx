import { useState } from 'react';
import { basename, fileUrl } from '../lib/fileUrl';
import { Dialog } from '../ui';

/**
 * Images sent with a prompt, as a compact chip row inside the user bubble: a square thumbnail and the file
 * name (never the full-size image, which used to take over the transcript). A chip opens the image in a preview.
 */
export function BubbleAttachments({ paths }: { paths: string[] }) {
  const [open, setOpen] = useState<string | null>(null);
  if (paths.length === 0) return null;
  return (
    <>
      <ul aria-label="Attached images" className="flex flex-wrap gap-2">
        {paths.map((p) => (
          <li key={p} className="min-w-0">
            <button type="button" aria-label={`Preview ${basename(p)}`} onClick={() => setOpen(p)} title={basename(p)}
              className="flex min-w-0 items-center gap-2 rounded-lg border border-border bg-card p-1 pr-2.5 text-left text-xs transition-quick hover:bg-hover">
              <img src={fileUrl(p)} alt="" className="size-attachment shrink-0 rounded-md bg-well object-cover" />
              <span className="max-w-attachment-name-max truncate text-muted-foreground">{basename(p)}</span>
            </button>
          </li>
        ))}
      </ul>
      <Dialog open={open !== null} onOpenChange={(o) => { if (!o) setOpen(null); }} title={open ? basename(open) : 'Image'}
        className="w-auto max-w-lightbox-w">
        {open ? (
          <div className="p-4 pt-3">
            <img src={fileUrl(open)} alt={basename(open)} className="max-h-lightbox-h max-w-full rounded-lg object-contain" />
          </div>
        ) : null}
      </Dialog>
    </>
  );
}
