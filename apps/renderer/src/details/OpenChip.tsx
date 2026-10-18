import { DETAILS, shortcutInfo } from '#config';
import { PanelRight } from 'lucide-react';
import { type KeyboardEvent, type MouseEvent } from 'react';
import { cn } from '../lib/cn';
import { matchShortcut } from '../keys/shortcuts';
import { useChatScope } from '../store/chatScope';
import { useIdxOr } from '../store/context';
import { selectActiveSessionId } from '../store/selectors';
import { Button } from '../ui';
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

/**
 * The chat a leaf row belongs to: its column's chat, else the focused chat; null when it is rendered on its own (no store, as in a
 * unit test of one tool step), where there is nothing to open into.
 */
export function useMaybeChat(): string | null {
  const scope = useChatScope();
  const active = useIdxOr(selectActiveSessionId, null);
  return scope ? scope.sessionId : active;
}

function OpenChipIn({ chat, item, label = DETAILS.copy.openIn, className, children, bare = false, onToggle }: { onToggle?: (() => void) | undefined; chat: string; item: ItemRef; label?: string; className?: string | undefined; children?: React.ReactNode; bare?: boolean }) {
  const { toggle, open, isActive } = useDetails(chat);
  const focusComposer = useFocusComposer();
  const active = isActive(item);
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key !== 'Enter' && openKeys.some((k) => matchShortcut(e, k))) { e.preventDefault(); e.stopPropagation(); open(item, 'keyboard'); return; }
    if (dismissKeys.some((k) => matchShortcut(e, k)) && !active) { e.preventDefault(); e.stopPropagation(); focusComposer(); }
  };
  if (bare) {
    return (
      <button type="button" data-detail-chip={itemKey(item)} data-chat={chat} data-active={active || undefined} aria-pressed={active} aria-label={label} title={`${active ? 'Close' : DETAILS.copy.open} in Details`}
        className={cn('rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', className)}
        onClick={(e: MouseEvent) => { e.stopPropagation(); toggle(item, e.detail === 0 ? 'keyboard' : 'mouse'); onToggle?.(); }} onKeyDown={onKeyDown}>
        {children}
      </button>
    );
  }
  return (
    <Button size="xs" variant="ghost-muted" data-detail-chip={itemKey(item)} data-chat={chat} data-active={active || undefined} aria-pressed={active}
      title={`${active ? 'Close' : DETAILS.copy.open} in Details`} aria-label={label}
      className={cn('shrink-0', active && 'bg-hover text-foreground', className)}
      onClick={(e: MouseEvent) => { e.stopPropagation(); toggle(item, e.detail === 0 ? 'keyboard' : 'mouse'); onToggle?.(); }} onKeyDown={onKeyDown}>
      {children ?? <><PanelRight aria-hidden />{DETAILS.copy.open}</>}
    </Button>
  );
}
