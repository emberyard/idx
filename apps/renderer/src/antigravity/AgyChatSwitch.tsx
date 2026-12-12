import { AGY_CHAT } from '#config';
import type { Profile } from '../host/rpc';
import { cn } from '../lib/cn';
import { useClient } from '../store/context';
import { Switch } from '../ui';
import { useOptimisticFlag } from '../settings/useOptimisticFlag';

/**
 * Ticket 830: a personal Antigravity account's own opt-in to the chat view. On by default (ticket 1705); an explicit Off is stored as `personalChatOffEnv`. Shown only while the account is not a business one (a business account always uses the chat view).
 * ticket 1259: the same switch sits in Settings ▸ Accounts and on the Antigravity start card of a new chat (`tone="card"`, reading size),
 * so the person finds it where Antigravity says it opens in a terminal.
 */
export function AgyPersonalChatToggle({ account, onChanged, tone = 'settings' }: { account: Profile; onChanged(): void; tone?: 'settings' | 'card' }) {
  const client = useClient();
  const saved = !(AGY_CHAT.personalChatOffEnv in account.env);
  const [on, set] = useOptimisticFlag(saved, (want) => client.call('profile.setEnv', { profileId: account.id, name: AGY_CHAT.personalChatOffEnv, value: want ? null : AGY_CHAT.personalChatOffValue }), onChanged, "The chat view setting wasn't saved");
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
