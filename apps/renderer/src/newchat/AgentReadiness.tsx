import { ACCOUNTS, AGENT_CHOICE_LABEL, CLAUDE_CLI, CODEX_CLI, CURSOR_CLI, DSH_CLI, GEMINI_CLI, GROK_CLI, KIMI_CLI, OPENCODE_CLI, WORDS } from '#config';
import { useEffect } from 'react';
import { rememberStatus, useAccountMeta } from '../accounts/meta';
import { startSignIn } from '../accounts/signin';
import { AccountMark } from '../composer/switcher/AccountChip';
import { preload } from '../host/preload';
import type { Profile } from '../host/rpc';
import { cn } from '../lib/cn';
import { useReadingWidth } from '../lib/readingWidth';
import { useActions, useClient, useIdx } from '../store/context';
import { useResync } from '../store/resync';
import { kindInfo } from '../store/profiles';
import { Button, Tooltip } from '../ui';
import { CARD_BUTTON } from '../ui/cardButton';

type Agent = keyof typeof ACCOUNTS.defaultIds;
/** Always listed, so a first run can say how to get one. The rest show only once they report they are signed in. */
const ALWAYS: readonly Agent[] = ['claude', 'codex', 'gemini'];
const INSTALL: Record<Agent, string> = {
  claude: CLAUDE_CLI.installDocsUrl, codex: CODEX_CLI.installDocsUrl, gemini: GEMINI_CLI.installDocsUrl, grok: GROK_CLI.installUrl,
  cursor: CURSOR_CLI.installDocsUrl, kimi: KIMI_CLI.installDocsUrl, opencode: OPENCODE_CLI.installDocsUrl, dsh: DSH_CLI.installDocsUrl,
};

/**
 * First run: which agents are ready. Only what each agent reports about its own account: signed in, not signed in, not installed, or
 * not checked. A check reads the agent's status; it never starts a sign-in.
 */
export function AgentReadiness() {
  const client = useClient();
  const actions = useActions();
  const profiles = useIdx((s) => s.profiles);
  const status = useAccountMeta((s) => s.status);
  const loaded = useAccountMeta((s) => s.loaded);
  const width = useReadingWidth();
  const rows = (Object.keys(ACCOUNTS.defaultIds) as Agent[]).flatMap((agent) => {
    const profile = profiles.find((p) => p.id === ACCOUNTS.defaultIds[agent]);
    if (!profile || profile.off) return [];
    const state = status[profile.id]?.state;
    if (!ALWAYS.includes(agent) && (profile.available === false || (state !== 'signed-in' && state !== 'configured'))) return [];
    return [{ agent, profile }];
  }).sort((a, b) => Number(ALWAYS.includes(b.agent)) - Number(ALWAYS.includes(a.agent)));
  const sync = useResync('agent-readiness');
  // Every agent that is here is asked, listed or not: one that answers that it is signed in joins the list.
  const ids = loaded ? profiles.filter((p) => !p.off && p.available !== false && Object.values<string>(ACCOUNTS.defaultIds).includes(p.id)).map((p) => p.id).join(',') : '';
  useEffect(() => {
    // A known answer is used as it is; after a reconnect every one is asked again.
    for (const id of ids.split(',').filter(Boolean)) {
      if (sync === 0 && useAccountMeta.getState().status[id]) continue;
      client.call('account.status', { id }).then(rememberStatus, () => undefined);
    }
  }, [client, ids, sync]);
  if (rows.length === 0) return null;
  const signIn = (p: Profile) => { actions.openSettings('profiles'); startSignIn(client, p); };
  return (
    <div data-agent-readiness className={cn('mx-auto w-full px-gutter', width)}>
      <ul className="mt-[calc(var(--spacing)*0.75)] flex flex-col divide-y divide-separator rounded-lg border border-border bg-card px-4">
        {rows.map(({ agent, profile }) => {
          const missing = profile.available === false;
          const state = missing ? 'notInstalled' as const : (() => {
            const s = status[profile.id]?.state;
            return s === 'signed-in' || s === 'configured' ? 'signedIn' as const : s === 'not-signed-in' || s === 'expired' ? 'notSignedIn' as const : 'unknown' as const;
          })();
          return (
            <li key={agent} data-ready-agent={agent} data-state={state} className="flex min-h-11 items-center gap-2">
              <AccountMark profile={profile} />
              <b className="shrink-0 text-sm font-semibold text-foreground">{AGENT_CHOICE_LABEL[kindInfo(profile).agent]}</b>
              {/* An agent with no sign-in in the app says on hover how to sign in from a terminal. */}
              <span className="min-w-0 flex-1 truncate type-meta text-subtle-foreground">{state === 'notSignedIn' && !kindInfo(profile).signIn ? <Tooltip label={kindInfo(profile).description}><span>{WORDS.agent[state]}</span></Tooltip> : WORDS.agent[state]}</span>
              {state === 'notSignedIn' && kindInfo(profile).signIn ? <Button size="sm" variant="secondary" className={CARD_BUTTON} onClick={() => signIn(profile)}>{WORDS.agent.signIn}</Button> : null}
              {missing ? <Button size="sm" variant="secondary" className={CARD_BUTTON} onClick={() => void preload().openExternal(INSTALL[agent])}>{WORDS.agent.howToInstall}</Button> : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
