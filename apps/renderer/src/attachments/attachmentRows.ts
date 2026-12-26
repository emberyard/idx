import { ATTACH_MOVE } from '@idx/protocol/config-move-attachment';
import { Copy, CornerUpRight, Link2, MoveRight } from 'lucide-react';
import { preload } from '../host/preload';
import { copyText } from '../lib/clipboard';
import { toast, type MenuEntry } from '../ui';
import { openAttachPicker, type AttachItem } from './attachPicker';

const C = ATTACH_MOVE.copy;

/** A picture goes on the clipboard as an image, any other file as a file reference (a folder cannot be copied this way). */
export async function copyAttachment(item: AttachItem): Promise<boolean> {
  const as = item.kind === 'image' ? 'image' : 'file';
  const r = await preload().copyFileToClipboard(item.path, as).catch(() => ({ ok: false as const, reason: 'unsupported' as const }));
  if (r.ok) { toast({ title: C.copied(item.name), tone: 'success' }); return true; }
  const why = { missing: C.copyMissing, 'not-a-file': C.copyNotFile, 'unreadable-image': C.copyBadPicture, unsupported: C.copyUnsupported }[r.reason];
  toast({ title: C.copyFailed, description: why, tone: 'error' });
  return false;
}

export interface AttachmentMenuOptions {
  /** A chip not yet sent: also offers Move, which removes it from this box once it lands in the other chat. */
  onMove?: (() => void) | undefined;
  /** The surface already has a Copy path row (the shared file menu does). */
  withoutCopyPath?: boolean;
}

/** The rows every surface shows for one attachment: Copy, Copy path, Send to another chat…, and Move to another chat… for a chip. */
export function attachmentEntries(item: AttachItem, opts: AttachmentMenuOptions = {}): MenuEntry[] {
  return [
    ...(item.kind === 'dir' ? [] : [{ kind: 'item' as const, id: 'attachment-copy', label: C.copy, icon: Copy, onSelect: () => { void copyAttachment(item); } }]),
    ...(opts.withoutCopyPath ? [] : [{ kind: 'item' as const, id: 'attachment-copy-path', label: C.copyPath, icon: Link2, onSelect: () => { void copyText(item.path, 'Path'); } }]),
    { kind: 'item', id: 'attachment-send-to', label: C.sendTo, icon: CornerUpRight, onSelect: () => openAttachPicker({ items: [item], moving: false, onLanded: undefined }) },
    ...(opts.onMove ? [{ kind: 'item' as const, id: 'attachment-move-to', label: C.moveTo, icon: MoveRight, onSelect: () => openAttachPicker({ items: [item], moving: true, onLanded: opts.onMove }) }] : []),
  ];
}
