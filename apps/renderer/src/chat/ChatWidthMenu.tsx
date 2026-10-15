import { CHAT_WIDTH, CHAT_WIDTH_IDS, keysFor } from '#config';
import { MoveHorizontal } from 'lucide-react';
import { useMemo, useState } from 'react';
import { cn } from '../lib/cn';
import { clearChatWidth, type ChatWidthSource, setChatWidth, useChatWidth } from '../lib/readingWidth';
import { DropdownMenu, IconButton, type MenuEntry, Tooltip } from '../ui';

const SCOPE_WORDS: Record<ChatWidthSource, string> = {
  window: 'Only this window',
  project: 'Remembered for this project',
  default: 'From Settings, same everywhere',
};

/**
 * ticket 231: the chat width choices as menu entries (the width button's menu and the chat menu's Chat width list).
 * Picking one applies at once. It is remembered for the project in front; with "Only this window" on it belongs to this window
 * alone (and beats the project's). "Use the Settings default" drops both picks.
 */
export function useChatWidthEntries(): MenuEntry[] {
  const { width, source, projectId } = useChatWidth();
  return useMemo<MenuEntry[]>(() => [
    { kind: 'label', id: 'scope', label: SCOPE_WORDS[source] },
    ...CHAT_WIDTH_IDS.map((id): MenuEntry => ({
      kind: 'item', id: `width-${id}`, label: CHAT_WIDTH.labels[id], description: CHAT_WIDTH.hints[id], checked: id === width,
      onSelect: () => setChatWidth(id, source === 'window' || !projectId ? 'window' : 'project', projectId),
    })),
    { kind: 'separator', id: 'sep-width' },
    {
      kind: 'item', id: 'width-window', label: CHAT_WIDTH.copy.thisWindow, checked: source === 'window',
      onSelect: () => {
        if (source === 'window') {
          // Hand the pick back to the project (or the Settings default), keeping what is on screen.
          clearChatWidth(null);
          if (projectId) setChatWidth(width, 'project', projectId);
        } else setChatWidth(width, 'window', projectId);
      },
    },
    { kind: 'item', id: 'width-default', label: CHAT_WIDTH.copy.useDefault, disabled: source === 'default', onSelect: () => clearChatWidth(projectId) },
  ], [width, source, projectId]);
}

/** The small width control next to the chat menu (or in the message box's toolbar when the chat header is hidden). */
export function ChatWidthButton({ className }: { className?: string | undefined }) {
  const entries = useChatWidthEntries();
  const { width } = useChatWidth();
  const [open, setOpen] = useState(false);
  const tip = `${CHAT_WIDTH.copy.menu}: ${CHAT_WIDTH.labels[width]}`;
  return (
    <DropdownMenu label={CHAT_WIDTH.copy.menu} align="end" entries={entries} open={open} onOpenChange={setOpen}
      trigger={(p) => (
        <Tooltip label={tip} keys={keysFor('chat.width')} side="bottom">
          <IconButton {...p} label={tip} data-testid="chat-width-button" data-width={width} size="xs" variant="ghost-muted" className={cn('shrink-0', className)}><MoveHorizontal /></IconButton>
        </Tooltip>
      )} />
  );
}
