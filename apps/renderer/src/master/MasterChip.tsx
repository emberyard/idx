import { ATTENTION_STATE } from '#config';
import { MASTER_CHAT } from '@idx/protocol/config-master';
import { ArrowRight } from 'lucide-react';
import type { MouseEvent, ReactNode } from 'react';
import { MESSAGE_LINK } from '../chat/ChatLinks';
import { cn } from '../lib/cn';
import { ChatMark } from '../sidebar/marks';
import { useChatAttention } from '../store/attention';
import { lookOf } from '../ui/attentionVisual';

const C = MASTER_CHAT.master.copy;

/**
 * ticket 1587 slice 2: a chat link in a master chat's answer, drawn as "→ title · state · Open chat". The state is the chat's ONE attention state
 * (`useChatAttention`), read live, so it changes while the person reads; the mark and colour come from `lookOf` (only Needs you is amber).
 * It is the same link as everywhere else (`ChatRefLink` handles the click); only its look differs.
 */
export function MasterChip({ id, href, children, onOpen, onAuxOpen, onKeyOpen }: {
  id: string; href: string; children: ReactNode;
  onOpen: (e: MouseEvent<HTMLAnchorElement>) => void; onAuxOpen: (e: MouseEvent<HTMLAnchorElement>) => void; onKeyOpen: (e: React.KeyboardEvent<HTMLAnchorElement>) => void;
}) {
  const attn = useChatAttention(id);
  const look = lookOf(attn);
  const word = ATTENTION_STATE.states[attn.state].word;
  return (
    <a href={href} data-chat-link={id} data-master-chip data-attention={attn.state} draggable={false} className={cn(MESSAGE_LINK, 'inline-flex max-w-full items-center gap-2 rounded-md border border-border bg-muted px-2 py-0.5 no-underline')}
      onClick={onOpen} onAuxClick={onAuxOpen} onDragStart={(e) => e.preventDefault()} onKeyDown={onKeyOpen}>
      <ArrowRight aria-hidden className="size-icon-sm shrink-0" />
      <span className="min-w-0 truncate font-medium text-foreground-strong">{children}</span>
      {word ? (
        <span data-master-chip-state className={cn('inline-flex shrink-0 items-center gap-1 text-xs', look.text ?? 'text-muted-foreground')}>
          <ChatMark kind={look.glyph} label={word} />{word}
        </span>
      ) : null}
      <span className="shrink-0 text-xs underline">{C.openChat}</span>
    </a>
  );
}
