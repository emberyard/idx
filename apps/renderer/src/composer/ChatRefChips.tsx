import { X } from 'lucide-react';
import { CHAT_LINK, chatRefsIn, chatTextParts } from '#config';
import { ChatRefLink, useNamedChats } from '../chat/ChatRefLink';
import { sessionLabel } from '../store/selectors';
import { IconButton } from '../ui';

/**
 * ticket 1758 / ticket 1884: a chat named in the message is one chip with its name and CLI mark; click opens it, Remove takes the reference
 * out of the draft. The draft keeps the link, which is what lets the agent read that chat. A linked chat this Mac does not have keeps
 * the link's own title, dimmed.
 */
export function ChatRefChips({ text, onRemove }: { text: string; onRemove: (id: string) => void }) {
  const named = useNamedChats(chatRefsIn(text));
  const chips = new Map<string, string | null>();
  for (const p of chatTextParts(text, (id) => !!named.get(id))) if (p.kind === 'chat' && !chips.has(p.id)) chips.set(p.id, p.label);
  if (chips.size === 0) return null;
  return (
    <ul data-testid="chat-ref-chips" aria-label={CHAT_LINK.copy.chipLabel} className="flex flex-wrap gap-2 px-3 pt-3">
      {[...chips].map(([id, label]) => {
        const row = named.get(id);
        const title = row ? sessionLabel(row) : label ?? CHAT_LINK.copy.fallbackText;
        return (
          <li key={id} data-chat-ref-chip={id} className="flex max-w-full min-w-0 items-center gap-1 text-xs">
            <ChatRefLink id={id} quiet>{title}</ChatRefLink>
            <IconButton size="xs" variant="quiet" label={CHAT_LINK.copy.chipRemove(title)} onClick={() => onRemove(id)}><X /></IconButton>
          </li>
        );
      })}
    </ul>
  );
}
