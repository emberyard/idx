import { AGY_CHAT } from '#config';
import { plainError } from '../lib/plainError';
import { useEffect, useState } from 'react';
import type { Profile } from '../host/rpc';
import { cn } from '../lib/cn';
import { useClient } from '../store/context';
import { Switch, toast } from '../ui';

/** ticket 1350: never raw error text on screen (a stack, a code, JSON). */
const errText = (e: unknown): string => plainError(e);

/**
 * Ticket 830: a personal Antigravity account's own opt-in to the chat view. Off by default; the help text quotes Google's FAQ and
 * the suspension risk. Shown only while the account is not a business one (a business account always uses the chat view).
 * ticket 1259: the same switch sits in Settings ▸ Accounts and on the Antigravity start card of a new chat (`tone="card"`, reading size),
 * so the person finds it where Antigravity says it opens in a terminal.
 */
export function AgyPersonalChatToggle({ account, onChanged, tone = 'settings' }: { account: Profile; onChanged(): void; tone?: 'settings' | 'card' }) {
  const client = useClient();
  const saved = AGY_CHAT.personalChatEnv in account.env;
  const [on, setOn] = useState(saved);
  useEffect(() => setOn(saved), [saved]);
  const set = (want: boolean) => {
    setOn(want);
    client.call('profile.setEnv', { profileId: account.id, name: AGY_CHAT.personalChatEnv, value: want ? AGY_CHAT.personalChatValue : null }).then(onChanged,
      (e: unknown) => { setOn(saved); toast({ title: "The chat view setting wasn't saved", description: errText(e), tone: 'error' }); });
  };
  const card = tone === 'card';
  return (
    <div data-testid="agy-personal-chat-toggle" className={cn('flex items-start gap-3', card ? 'type-ui' : 'text-xs')}>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className={cn('text-foreground', card && 'font-medium')}>{AGY_CHAT.copy.personalChatToggle}</span>
        <span className={cn('text-muted-foreground', card && 'type-meta')}>{AGY_CHAT.copy.personalChatHint}</span>
      </span>
      <Switch checked={on} onChange={(e) => void set(e.target.checked)} aria-label={AGY_CHAT.copy.personalChatToggle} />
    </div>
  );
}
