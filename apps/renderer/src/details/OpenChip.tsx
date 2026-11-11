import { DETAILS, FILE_OPEN, shortcutInfo } from '#config';
import { PanelRight } from 'lucide-react';
import { type KeyboardEvent, type MouseEvent } from 'react';
import { openFile } from '../files/openFile';
import { useFileDeps } from '../files/useFileDeps';
import { cn } from '../lib/cn';
import { basename } from '../lib/fileUrl';
import { matchShortcut } from '../keys/shortcuts';
import { useMaybeChat } from './useMaybeChat';
import { Button, Tooltip } from '../ui';
import { itemKey, type ItemRef } from './itemRef';
import { useFocusComposer, useDetails } from './useDetails';

const openKeys = shortcutInfo('details.open').keys;
const dismissKeys = shortcutInfo('details.dismiss').keys;

/**
 * ticket 261/262: the small Open button a tool step carries when its result belongs in Details (a long output, an edit, the plan, the
 * to-do list). Same anatomy and keys as the sub-agent chip: a click toggles it (a second click closes it), Enter / O on the focused
 * button open it, Esc comes back from the panel to this button. It never opens by itself and a click never moves focus.
 * Null outside a chat (nothing to open into).
 */
export function OpenChip(props: { item: ItemRef; label?: string; className?: string | undefined; children?: React.ReactNode; /** `bare`: the children are the whole button (a thumbnail), no button chrome. */ bare?: boolean; /** The chat the button belongs to when it is not the one in front (a header chip). */ chat?: string; /** Called after a click opened (or closed) the item: a popup that held the button closes itself. */ onToggle?: () => void }) {
  const inFront = useMaybeChat();
  const { chat: given, ...rest } = props;
  const chat = given ?? inFront;
  return chat ? <OpenChipIn chat={chat} {...rest} /> : null;
}

export { useMaybeChat };

function OpenChipIn({ chat, item, label = DETAILS.copy.openIn, className, children, bare = false, onToggle }: { onToggle?: (() => void) | undefined; chat: string; item: ItemRef; label?: string; className?: string | undefined; children?: React.ReactNode; bare?: boolean }) {
  const { toggle, open, isActive } = useDetails(chat);
  const focusComposer = useFocusComposer();
  const active = isActive(item);
  // ticket 365: a FILE opens the one way every file opens (⌘-click: the editor) and a second click never closes it; closing is the panel's own X / W.
  const deps = useFileDeps({ chat });
  const isFile = item.kind === 'file';
  const press = (e: MouseEvent) => {
    e.stopPropagation();
    const by = e.detail === 0 ? 'keyboard' : 'mouse';
    if (isFile) openFile(deps, { abs: item.id }, { other: e.metaKey, by }); else toggle(item, by);
    onToggle?.();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key !== 'Enter' && openKeys.some((k) => matchShortcut(e, k))) { e.preventDefault(); e.stopPropagation(); open(item, 'keyboard'); return; }
    if (dismissKeys.some((k) => matchShortcut(e, k)) && !active) { e.preventDefault(); e.stopPropagation(); focusComposer(); }
  };
  const tip = isFile ? FILE_OPEN.copy.chipTitle(basename(item.id)) : `${active ? 'Close' : DETAILS.copy.open} in Details`;
  // The visible word is "Open" (or the caller's children). The hover text says where it opens, so it is a tooltip, not a second copy of the label.
  if (bare) {
    return (
      <Tooltip label={tip}>
      <button type="button" data-detail-chip={itemKey(item)} data-chat={chat} data-active={active || undefined} aria-pressed={isFile ? undefined : active} aria-label={label}
        className={cn('rounded-lg focus-ring', className)}
        onClick={press} onKeyDown={onKeyDown}>
        {children}
      </button>
      </Tooltip>
    );
  }
  return (
    <Tooltip label={tip}>
    <Button size="sm" variant="quiet" data-detail-chip={itemKey(item)} data-chat={chat} data-active={active || undefined} aria-pressed={isFile ? undefined : active}
      aria-label={label}
      className={cn('shrink-0', className)}
      onClick={press} onKeyDown={onKeyDown}>
      {children ?? <><PanelRight aria-hidden />{DETAILS.copy.open}</>}
    </Button>
    </Tooltip>
  );
}
