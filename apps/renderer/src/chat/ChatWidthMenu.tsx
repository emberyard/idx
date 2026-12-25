import { CHAT_WIDTH, CHAT_WIDTH_IDS } from '#config';
import { useMemo } from 'react';
import { clearChatWidth, type ChatWidthSource, setChatWidth, useChatWidth } from '../lib/readingWidth';
import { type MenuEntry } from '../ui';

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
