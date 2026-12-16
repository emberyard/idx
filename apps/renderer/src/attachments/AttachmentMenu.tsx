import { ATTACH_MOVE } from '@idx/protocol/config-move-attachment';
import { Ellipsis } from 'lucide-react';
import { type MouseEvent, type ReactNode, type RefObject, useRef, useState } from 'react';
import { DropdownMenu, IconButton, Reveal } from '../ui';
import { attachmentEntries, type AttachmentMenuOptions } from './attachmentRows';
import type { AttachItem } from './attachPicker';


/**
 * ticket 1764: the small menu of one attachment. `ref` and `onContextMenu` go on the chip, `node` anywhere under an element that carries `revealGroup()`. Right-click and the ⋯ open the same rows (`attachmentEntries`).
 */
export function useAttachmentMenu<T extends HTMLElement>(item: AttachItem, opts: AttachmentMenuOptions = {}, buttonClass = ''): { ref: RefObject<T | null>; onContextMenu(e: MouseEvent): void; node: ReactNode } {
  const ref = useRef<T>(null);
  const [open, setOpen] = useState(false);
  return {
    ref,
    onContextMenu: (e) => { e.preventDefault(); setOpen(true); },
    node: (
      <DropdownMenu label={ATTACH_MOVE.copy.moreLabel(item.name)} entries={attachmentEntries(item, opts)} anchorRef={ref} open={open} onOpenChange={setOpen} descriptions="tooltip"
        trigger={(p) => <Reveal shown={open} className={buttonClass}><IconButton {...p} label={ATTACH_MOVE.copy.moreLabel(item.name)} size="xs" variant="quiet" data-testid={ATTACH_MOVE.testIds.more}><Ellipsis /></IconButton></Reveal>} />
    ),
  };
}

/** ticket 1764: a ⋯ that opens a menu somebody else owns (the shared file menu on a sent file), shown on hover and focus like the chip's own. */
export function AttachmentMoreButton({ name, onOpen, className }: { name: string; onOpen: () => void; className?: string }) {
  return (
    <Reveal className={className}><IconButton label={ATTACH_MOVE.copy.moreLabel(name)} size="xs" variant="quiet" aria-haspopup="menu" data-testid={ATTACH_MOVE.testIds.more} onClick={onOpen}><Ellipsis /></IconButton></Reveal>
  );
}
