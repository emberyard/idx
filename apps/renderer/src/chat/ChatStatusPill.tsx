import { CHAT_PILL, type ChatPillState } from '#config';
import { CircleAlert, CircleCheck, Hand } from 'lucide-react';
import { cn } from '../lib/cn';
import { Loader } from '../ui/Loader';
import { useIdxOr } from '../store/context';

/** IDX-1158: the chat's state for the header pill, from the host's status. An idle chat shows no pill. */
export function pillState(status: string | undefined): ChatPillState | null {
  return status === 'working' ? 'working' : status === 'needs_you' ? 'needs_you' : status === 'error' ? 'error' : status === 'done' ? 'done' : null;
}

const TONE: Record<ChatPillState, string> = {
  working: 'bg-hover text-status-working',
  needs_you: 'bg-warning-surface text-attn-needs-foreground',
  error: 'bg-error-surface text-attn-error-foreground',
  done: 'bg-success-surface text-success-foreground',
};

/** IDX-1158: Working / Needs you / Error / Done in the chat header. It replaces the bare red "Error" word; the words carry the meaning, the hue only backs them. */
export function ChatStatusPill({ sessionId, className }: { sessionId: string | null; className?: string | undefined }) {
  const state = useIdxOr((s) => (sessionId ? pillState(s.sessions[sessionId]?.status) : null), null);
  if (!state) return null;
  const Icon = state === 'needs_you' ? Hand : state === 'error' ? CircleAlert : CircleCheck;
  return (
    <span data-testid="chat-status-pill" data-state={state} className={cn('inline-flex h-badge shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 text-xs font-medium', TONE[state], className)}>
      {state === 'working' ? <Loader /> : <Icon aria-hidden className="size-icon-status" />}
      {CHAT_PILL.label[state]}
    </span>
  );
}
