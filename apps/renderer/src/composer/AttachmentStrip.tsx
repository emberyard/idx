import { ClipboardList, FileText, Folder, X } from 'lucide-react';
import { useState } from 'react';
import { IconButton } from '../ui';
import { ImageChip } from '../chat/ImageChip';
import { attachmentFromPath, type Attachment, type TextAttachment } from './attachments';
import { plural } from '../lib/format';

const PREVIEW_ID = 'composer-paste-preview';

export function AttachmentStrip({ items, onRemove, onReplace, onInline }: {
  items: Attachment[];
  onRemove: (id: string) => void;
  /** ticket 224: Retry found the picture again: the chip now points at the new copy. */
  onReplace?: (id: string, next: Attachment) => void;
  /** Pasted text back into the message box (the chip goes away). */
  onInline?: (a: TextAttachment) => void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  if (items.length === 0) return null;
  const expanded = items.find((a): a is TextAttachment => a.kind === 'text' && a.id === open) ?? null;
  return (
    <div className="flex flex-col gap-2 px-3 pt-3">
      <ul aria-label="Attachments" className="flex flex-wrap gap-2">
        {items.map((a) => (
          <li key={a.id} data-kind={a.kind} className={a.kind === 'image' ? 'group relative flex max-w-full items-center text-xs' : 'group relative flex max-w-full items-center gap-1.5 rounded-lg border border-border bg-card pr-1 text-xs'}>
            {a.kind === 'text' ? (
              <button
                type="button"
                aria-expanded={open === a.id}
                aria-controls={open === a.id ? PREVIEW_ID : undefined}
                aria-label={`${a.name}, ${plural(a.lines, 'line')}: ${open === a.id ? 'hide' : 'show'} preview`}
                onClick={() => setOpen((cur) => (cur === a.id ? null : a.id))}
                className="flex h-control-sm min-w-0 items-center gap-1.5 rounded-lg pl-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
              >
                <ClipboardList aria-hidden className="size-icon-sm shrink-0 text-muted-foreground" />
                <span className="shrink-0 font-medium">{a.name}</span>
                <span className="shrink-0 text-muted-foreground">{a.lines} lines</span>
                <span className="min-w-0 truncate font-mono text-subtle-foreground">{a.preview}</span>
              </button>
            ) : a.kind === 'image' ? (
              <ImageChip path={a.path} name={a.name} source={a.source} failed={a.error} onRemove={() => onRemove(a.id)}
                onRecovered={(r) => onReplace?.(a.id, attachmentFromPath(r.path, 'image', a.name, a.source))} />
            ) : (
              <span title={a.path} className="flex h-control-sm min-w-0 items-center gap-1.5 pl-2">
                {a.kind === 'dir'
                  ? <Folder aria-hidden className="size-icon-sm shrink-0 text-muted-foreground" />
                  : <FileText aria-hidden className="size-icon-sm shrink-0 text-muted-foreground" />}
                <span className="truncate">{a.name}{a.kind === 'dir' ? '/' : ''}</span>
              </span>
            )}
            {a.kind === 'image' ? null : <IconButton label={`Remove ${a.name}`} size="xs" variant="ghost-muted" onClick={() => { if (open === a.id) setOpen(null); onRemove(a.id); }}><X /></IconButton>}
          </li>
        ))}
      </ul>
      {expanded ? (
        <section id={PREVIEW_ID} aria-label={`${expanded.name} preview`} className="rounded-lg border border-border bg-card">
          <pre className="max-h-composer-max overflow-auto whitespace-pre p-2 font-mono text-xs text-foreground">{expanded.text}</pre>
          {onInline ? (
            <div className="flex justify-end border-t border-border p-1">
              <button type="button" onClick={() => { setOpen(null); onInline(expanded); }}
                className="rounded-md px-2 py-0.5 text-xs text-muted-foreground outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring/40">
                Paste as text instead
              </button>
            </div>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
