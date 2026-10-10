import { FileText, X } from 'lucide-react';
import { IconButton } from '../ui';
import type { Attachment } from './attachments';

export function AttachmentStrip({ items, onRemove }: { items: Attachment[]; onRemove: (id: string) => void }) {
  if (items.length === 0) return null;
  return (
    <ul aria-label="Attachments" className="flex flex-wrap gap-2 px-3 pt-3">
      {items.map((a) => (
        <li key={a.id} className="group relative flex items-center gap-1.5 rounded-lg border border-border bg-card pr-1 text-xs">
          {a.previewUrl ? (
            <img src={a.previewUrl} alt={a.name} className="size-attachment rounded-lg object-cover" />
          ) : (
            <span className="flex h-control-sm items-center gap-1.5 pl-2"><FileText aria-hidden className="size-icon-sm text-muted-foreground" />{a.name}</span>
          )}
          <IconButton label={`Remove ${a.name}`} size="xs" variant="ghost-muted" onClick={() => onRemove(a.id)}><X /></IconButton>
        </li>
      ))}
    </ul>
  );
}
