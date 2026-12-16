import { X } from 'lucide-react';
import { CHAT_LINK, chatRefsIn } from '#config';
import { useIdx } from '../store/context';
import { CliMark } from '../ui/CliMark';
import { IconButton, Truncate } from '../ui';

/**
 * ticket 1758: a chat named in the message (an `idx://chat/<id>` link, or a pasted chat id of a chat this window knows) shows as a chip with
 * its title and CLI mark. The chip is read from the text, so what is sent is exactly what is typed (the link or id stays in the message, which
 * is also what lets the agent read that chat). Remove takes the reference out of the text. A reference to a chat this window does not know
 * shows no chip and stays as text.
 */
export function ChatRefChips({ text, onRemove }: { text: string; onRemove: (id: string) => void }) {
  const sessions = useIdx((s) => s.sessions);
  const known = chatRefsIn(text).flatMap((id) => { const s = sessions[id]; return s ? [s] : []; });
  if (known.length === 0) return null;
  return (
    <ul data-testid="chat-ref-chips" aria-label={CHAT_LINK.copy.chipLabel} className="flex flex-wrap gap-2 px-3 pt-3">
      {known.map((s) => (
        <li key={s.id} data-chat-ref-chip={s.id} className="flex max-w-full min-w-0 items-center gap-1.5 rounded-lg border border-border bg-muted py-1 pl-2 pr-1 text-xs">
          <CliMark session={s} always />
          <Truncate text={s.title} className="min-w-0" />
          <IconButton size="xs" variant="quiet" label={CHAT_LINK.copy.chipRemove(s.title)} onClick={() => onRemove(s.id)}><X /></IconButton>
        </li>
      ))}
    </ul>
  );
}
