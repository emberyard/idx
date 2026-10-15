import { ACCOUNTS, LIST_CAPS } from '#config';
import { useEffect, useMemo, useState } from 'react';
import type { AccountStatus } from '../host/rpc';
import { useActions, useClient, useIdx } from '../store/context';
import { isMetered } from '../store/profiles';
import { AccountIcon, StatusLine } from './parts';
import { ShowAllButton, useCappedList } from '../ui/ListControls';
import type { Profile } from '../host/rpc';

const accountText = (a: Profile): string => a.label;

const builtIn = new Set<string>(Object.values(ACCOUNTS.defaultIds));

/**
 * ticket 68 Home: each added account's sign-in, compactly, under the Claude / Gemini pre-flight. Nothing for a user with
 * only the built-in accounts (their status is the pre-flight above). A signed-out account offers its own Sign in.
 */
export function HomeAccounts() {
  const client = useClient();
  const actions = useActions();
  const profiles = useIdx((s) => s.profiles);
  const added = useMemo(() => profiles.filter((p) => !builtIn.has(p.id)), [profiles]);
  const nonce = useIdx((s) => s.claudeCheckNonce);
  const [statuses, setStatuses] = useState<Record<string, AccountStatus>>({});
  const ids = added.map((a) => a.id).join(',');
  useEffect(() => {
    let live = true;
    for (const id of ids.split(',').filter(Boolean)) {
      client.call('account.status', { id }).then((st) => { if (live) setStatuses((cur) => ({ ...cur, [id]: st })); }, () => undefined);
    }
    return () => { live = false; };
  }, [client, ids, nonce]);
  // ticket 76: a few accounts on Home; many = "Show all N" (Settings ▸ Accounts has the full, filterable list).
  const list = useCappedList(added, { cap: LIST_CAPS.homeAccounts, text: accountText, filterOver: added.length });
  if (added.length === 0) return null;
  return (
    <>
    <ul aria-label="Accounts" data-testid="home-accounts" className="mt-1 flex w-full max-w-chat flex-col items-center gap-0.5">
      {list.shown.map((a) => {
        const st = statuses[a.id];
        return (
          <li key={a.id} data-account={a.id} className="flex max-w-full items-center gap-1.5 text-xs text-muted-foreground">
            <AccountIcon account={a} className="size-icon-sm" />
            <span className="shrink-0 text-foreground/80">{a.label}{isMetered(a) ? ` · ${ACCOUNTS.copy.meteredBadge}` : ''}</span>
            <StatusLine status={st} pending={!st} compact />
            {st?.state === 'not-signed-in' || st?.state === 'expired' ? (
              <button type="button" className="shrink-0 underline decoration-muted-foreground/50 underline-offset-2" onClick={() => void actions.signInAccount(a.id)}>Sign in</button>
            ) : null}
          </li>
        );
      })}
    </ul>
    <ShowAllButton list={list} noun="accounts" />
    </>
  );
}
