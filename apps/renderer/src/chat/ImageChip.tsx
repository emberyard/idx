import { cn } from '../lib/cn';
import { ImageOff, RotateCw, X } from 'lucide-react';
import { useState } from 'react';
import { REASONS } from '../composer/attachments';
import { preload } from '../host/preload';
import { basename, fileUrl } from '../lib/fileUrl';
import { Dialog, IconButton, Tooltip } from '../ui';
import { revealGroup } from '../ui/Reveal';
import { useAttachmentMenu } from '../attachments/AttachmentMenu';

/** ticket 224: what a picture that cannot be shown says (never a blank box). */
export const IMAGE_LOAD_FAILED = "The picture couldn't be loaded";

export interface ImageChipProps {
  path: string;
  /** The name to show (a friendly one in the transcript, the file's own in the composer). */
  name: string;
  /** Show the name beside the thumbnail (transcript bubble); the composer shows the picture alone. */
  showName?: boolean | undefined;
  /** A short status beside the name, such as when the picture stayed on the message. Not a load failure. */
  mark?: string | undefined;
  /** Why the file could not be read when it was attached: there is no picture to try, only the error state. */
  failed?: string | undefined;
  /** The original file, tried again by Retry (the composer keeps it; the transcript falls back to `path`). */
  source?: string | undefined;
  onRemove?: (() => void) | undefined;
  /** ticket 1764: show the attachment menu (right-click and a ⋯): Copy, Copy path, Send to another chat…; `onMove` (a chip not yet sent) adds Move. Left out for a held or failed picture. */
  attach?: { onMove?: (() => void) | undefined } | undefined;
  /** Retry found the picture again, now at this path. */
  onRecovered?: ((r: { path: string; width?: number | undefined; height?: number | undefined }) => void) | undefined;
}

/**
 * ticket 224: one attached or sent picture. A dimension-correct thumbnail (whole picture, its own proportions) that opens
 * a larger preview with the pixel size; if the picture cannot be loaded it becomes an error row with the file name,
 * the reason, Retry (re-reads the original into the app's folder) and Remove: never a silent blank.
 */
export function ImageChip({ path, name, showName = false, mark, failed, source, onRemove, onRecovered, attach }: ImageChipProps) {
  const [shown, setShown] = useState(path);
  const [error, setError] = useState<string | null>(failed ?? null);
  const [nonce, setNonce] = useState(0);
  const [busy, setBusy] = useState(false);
  const [dims, setDims] = useState<{ w: number; h: number } | null>(null);
  const [open, setOpen] = useState(false);
  const menu = useAttachmentMenu<HTMLDivElement>({ path: shown, name, kind: 'image' }, { onMove: attach?.onMove }, 'absolute right-1 top-1 bg-card shadow-menu');
  // A new path from the parent (a re-attach) starts over.
  const [seen, setSeen] = useState(path);
  if (seen !== path) { setSeen(path); setShown(path); setError(failed ?? null); setDims(null); }

  const retry = async () => {
    setBusy(true);
    try {
      const r = (await preload().prepareAttachments([source ?? path]))[0];
      if (r?.ok && r.kind === 'image') {
        setShown(r.sendPath); setError(null); setNonce((n) => n + 1);
        onRecovered?.({ path: r.sendPath, width: r.width, height: r.height });
      } else {
        setError(r && !r.ok ? REASONS[r.reason] : IMAGE_LOAD_FAILED);
      }
    } catch {
      setError(IMAGE_LOAD_FAILED);
    } finally {
      setBusy(false);
    }
  };

  if (error !== null) {
    const where = source ?? path;
    const row = (
      <div role="group" aria-label={mark ? `Couldn't load ${name}, ${mark}` : `Couldn't load ${name}`} aria-description={where || undefined} data-image-error=""
        className="flex min-w-0 max-w-full items-center gap-2 rounded-lg border border-border bg-card py-1 pl-2 pr-1 text-xs">
        <ImageOff aria-hidden className="size-icon-sm shrink-0 text-error-foreground" />
        <span className="min-w-0 truncate font-medium text-foreground">{name}</span>
        {mark ? <span data-image-mark className="shrink-0 text-subtle-foreground">· {mark}</span> : null}
        <span className="min-w-0 truncate text-error-foreground">{error}</span>
        <button type="button" disabled={busy} onClick={() => void retry()}
          className="inline-flex h-control-xs shrink-0 items-center gap-1 rounded-md px-2 text-muted-foreground hover:bg-hover hover:text-foreground focus-ring disabled:text-muted-foreground disabled:opacity-100">
          <RotateCw aria-hidden className="size-icon-sm" />Retry
        </button>
        {onRemove ? <IconButton label={`Remove ${name}`} size="xs" variant="quiet" onClick={onRemove}><X /></IconButton> : null}
      </div>
    );
    return where ? <Tooltip label={where} className="block w-full min-w-0 max-w-full">{row}</Tooltip> : row;
  }

  const label = dims ? `${name} · ${dims.w} × ${dims.h}` : name;
  const previewTip = mark ? `${label} · ${mark}` : label;
  return (
    // ticket 1183 (UX-34): a chip with a remove button is ONE chip, the × inside its edge (like a file chip), not a button floating beside it.
    <div data-image-chip-frame={onRemove ? 'removable' : undefined} className={cn('flex min-w-0 items-center gap-1', onRemove && !mark && 'rounded-lg border border-border bg-card')}>
      <div ref={attach && !mark ? menu.ref : undefined} onContextMenu={attach && !mark ? menu.onContextMenu : undefined} {...revealGroup()} className="relative min-w-0 max-w-full">
      <Tooltip label={previewTip} className="min-w-0 max-w-full">
        <button type="button" aria-label={mark ? `Preview ${name}, ${mark}` : `Preview ${name}`} aria-description={previewTip} onClick={() => setOpen(true)}
          className={mark
            ? 'flex min-w-0 max-w-full items-center gap-1 rounded-md px-1 text-left text-xs text-muted-foreground outline-none transition-quick hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring'
            : cn('flex min-w-0 max-w-full items-center gap-2 rounded-lg p-1 pr-2.5 text-left text-xs outline-none transition-quick hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring', !onRemove && 'border border-border bg-card')}>
          {mark ? null : <img src={nonce > 0 ? `${fileUrl(shown)}?r=${nonce}` : fileUrl(shown)} alt={showName ? '' : name} data-image-chip=""
            onLoad={(e) => setDims({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
            onError={() => setError(IMAGE_LOAD_FAILED)}
            className="block h-attachment w-auto max-w-attachment-max shrink-0 rounded-md bg-well object-contain" />}
          {showName ? <span className="max-w-attachment-name-max truncate text-muted-foreground">{name}</span> : null}
          {showName && mark ? <span data-image-mark className="shrink-0 text-subtle-foreground">· {mark}</span> : null}
        </button>
      </Tooltip>
      {attach && !mark ? menu.node : null}
      </div>
      {onRemove ? <IconButton label={`Remove ${name}`} size="xs" variant="quiet" onClick={onRemove}><X /></IconButton> : null}
      <Dialog open={open} onOpenChange={setOpen} title={basename(name) || 'Image'} {...(dims || mark ? { description: [mark, dims ? `${dims.w} × ${dims.h} px` : ''].filter(Boolean).join(' · ') } : {})} className="w-auto max-w-lightbox-w">
        <div className="p-4 pt-3">
          <img src={nonce > 0 ? `${fileUrl(shown)}?r=${nonce}` : fileUrl(shown)} alt={name} className="max-h-lightbox-h max-w-full rounded-lg object-contain" />
        </div>
      </Dialog>
    </div>
  );
}
