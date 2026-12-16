import { COMPOSER, PASTE_CHIP } from '#config';
import { Check, ClipboardList, Copy, FileText, Folder, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { preload } from '../host/preload';
import { formatBytes } from '../lib/format';
import { Button, IconButton, Tooltip, Truncate } from '../ui';
import { ImageChip } from '../chat/ImageChip';
import { revealGroup } from '../ui/Reveal';
import { useAttachmentMenu } from '../attachments/AttachmentMenu';
import { attachmentFromPath, type Attachment, type PathAttachment, type TextAttachment } from './attachments';
import { plural } from '../lib/format';

const PREVIEW_ID = 'composer-paste-preview';

/** ticket 346: "4.2 KB · PDF" for a file chip, "Folder" for a folder; nothing it does not know. */
export function fileFacts(a: { kind: string; name: string; size?: number | undefined }): string {
  if (a.kind === 'dir') return 'Folder';
  const ext = /\.([A-Za-z0-9]{1,6})$/.exec(a.name)?.[1]?.toUpperCase();
  return [a.size !== undefined ? formatBytes(a.size) : null, ext ?? null].filter(Boolean).join(' \u00b7 ');
}

/** ticket 346: a file or folder is a labelled chip: name, size and type; Enter shows it in Finder. ticket 1764: right-click or the ⋯ for Copy, Copy path, Send / Move to another chat. */
function FileChip({ a, onRemove }: { a: PathAttachment; onRemove: () => void }) {
  const menu = useAttachmentMenu<HTMLButtonElement>({ path: a.path, name: a.name, kind: a.kind, size: a.size }, { onMove: onRemove });
  return (
    <>
      <Tooltip label={a.path} className="min-w-0 max-w-full">
        <button ref={menu.ref} onContextMenu={menu.onContextMenu} type="button" data-chip-main aria-description={a.path} aria-label={`${a.name}${fileFacts(a) ? `, ${fileFacts(a)}` : ''}: ${PASTE_CHIP.revealFile(a.name)}`}
          onClick={() => { void preload().revealInFinder(a.path).catch(() => {}); }}
          className="flex min-h-control-sm min-w-0 items-center gap-1.5 rounded-lg pl-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring">
          {a.kind === 'dir'
            ? <Folder aria-hidden className="size-icon-sm shrink-0 text-muted-foreground" />
            : <FileText aria-hidden className="size-icon-sm shrink-0 text-muted-foreground" />}
          <span className="truncate">{a.name}{a.kind === 'dir' ? '/' : ''}</span>
          {fileFacts(a) ? <span className="shrink-0 text-muted-foreground">{fileFacts(a)}</span> : null}
        </button>
      </Tooltip>
      {menu.node}
    </>
  );
}

export function AttachmentStrip({ items, onRemove, onReplace, onInline }: {
  items: Attachment[];
  onRemove: (id: string) => void;
  /** ticket 224: Retry found the picture again: the chip now points at the new copy. */
  onReplace?: (id: string, next: Attachment) => void;
  /** Pasted text back into the message box (the chip goes away). */
  onInline?: (a: TextAttachment) => void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const openRef = useRef(open);
  openRef.current = open;
  const list = useRef<HTMLUListElement>(null);
  if (items.length === 0) return null;
  // ticket 346: Backspace or Delete on a focused chip removes it (Enter on it opens its preview: the chip is a button). Focus moves to the
  // neighbouring chip, or back to the message box when none is left, so a keyboard user never loses their place.
  const onChipKey = (e: React.KeyboardEvent<HTMLLIElement>, id: string) => {
    if ((e.key !== 'Backspace' && e.key !== 'Delete') || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
    const t = e.target as HTMLElement;
    if (!t.matches('[data-chip-main], button[aria-label^="Preview "]')) return;
    e.preventDefault();
    const row = list.current ? [...list.current.querySelectorAll<HTMLElement>('li')] : [];
    const at = row.findIndex((r) => r === e.currentTarget);
    const next = row[at + 1] ?? row[at - 1];
    const form = list.current?.closest('form');
    if (open === id) setOpen(null);
    onRemove(id);
    requestAnimationFrame(() => {
      const target = next?.isConnected ? next.querySelector<HTMLElement>('[data-chip-main], button[aria-label^="Preview "]') : null;
      (target ?? form?.querySelector<HTMLElement>('textarea'))?.focus();
    });
  };
  const expanded = items.find((a): a is TextAttachment => a.kind === 'text' && a.id === open) ?? null;
  return (
    <div className="flex flex-col gap-2 px-3 pt-3">
      <ul ref={list} aria-label={COMPOSER.attachmentsLabel} className="flex flex-wrap gap-2">
        {items.map((a) => (
          <li key={a.id} data-kind={a.kind} {...revealGroup()} onKeyDown={(e) => onChipKey(e, a.id)} className={a.kind === 'image' ? 'group relative flex max-w-full items-center text-xs' : 'group relative flex max-w-full items-center gap-1.5 rounded-lg border border-border bg-muted pr-1 text-xs'}>
            {a.kind === 'text' ? (
              <button
                type="button"
                data-chip-main
                aria-expanded={open === a.id}
                aria-controls={open === a.id ? PREVIEW_ID : undefined}
                aria-label={`${a.name}, ${plural(a.lines, 'line')}: ${open === a.id ? 'hide' : 'show'} preview`}
                onClick={() => setOpen((cur) => (cur === a.id ? null : a.id))}
                className="flex min-h-control-sm min-w-0 items-center gap-1.5 rounded-lg pl-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <ClipboardList aria-hidden className="size-icon-sm shrink-0 text-muted-foreground" />
                <span className="shrink-0 font-medium">{PASTE_CHIP.label(a.lines)}</span>
                <Truncate text={a.preview ?? ''} className="font-mono text-muted-foreground" />
              </button>
            ) : a.kind === 'image' ? (
              <ImageChip path={a.path} name={a.name} source={a.source} failed={a.error} onRemove={() => onRemove(a.id)} attach={a.error === undefined ? { onMove: () => onRemove(a.id) } : undefined}
                onRecovered={(r) => onReplace?.(a.id, attachmentFromPath(r.path, 'image', a.name, a.source))} />
            ) : (
              <FileChip a={a} onRemove={() => onRemove(a.id)} />
            )}
            {a.kind === 'image' ? null : <IconButton label={`Remove ${a.name}`} size="xs" variant="quiet" onClick={() => { if (open === a.id) setOpen(null); onRemove(a.id); }}><X /></IconButton>}
          </li>
        ))}
      </ul>
      {expanded ? (
        <section id={PREVIEW_ID} aria-label={`${expanded.name} preview`} className="rounded-lg border border-border bg-muted">
          <pre className="max-h-composer-max overflow-auto whitespace-pre p-2 type-code text-foreground">{expanded.text}</pre>
          <div className="flex justify-end gap-1 border-t border-border p-1">
            <Button size="sm" variant="quiet" aria-label={PASTE_CHIP.copy} onBlur={() => setCopiedId(null)}
              onClick={() => {
                const id = expanded.id;
                const write = navigator.clipboard?.writeText?.bind(navigator.clipboard);
                if (!write) return;
                void write(expanded.text).then(
                  () => { if (openRef.current === id) setCopiedId(id); },
                  () => { if (openRef.current === id) setCopiedId(null); },
                );
              }}>
              {copiedId === expanded.id ? <Check /> : <Copy />}{copiedId === expanded.id ? PASTE_CHIP.copied : PASTE_CHIP.copyShort}
            </Button>
            {onInline ? (
              <Button variant="quiet" size="sm" onClick={() => { setOpen(null); onInline(expanded); }} className="text-muted-foreground">
                {PASTE_CHIP.inline}
              </Button>
            ) : null}
          </div>
        </section>
      ) : null}
    </div>
  );
}
