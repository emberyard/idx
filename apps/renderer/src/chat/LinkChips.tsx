import { JIRA_LINKS } from '@idx/protocol/config-jira';
import { useEffect, useState } from 'react';
import type { ChatTicket, PrInfo } from '../host/rpc';
import { cn } from '../lib/cn';
import { preload } from '../host/preload';
import { useClient, useIdx } from '../store/context';
import { useLab } from '../store/labs';

/**
 * ticket 726 / 627 (Labs `integrations.jira-pr`): what sits beside a chat's name: the Jira ticket it was started from (a chip that opens the
 * ticket in the browser) and the pull request of its branch with the state of its checks (read through the person's own `gh`; nothing shows when
 * gh is missing or signed out). The ticket is read once per chat; the PR on open, when the turn ends and then every `JIRA_LINKS.gh.pollMs`
 * while the window is visible. Off reads nothing. Words: `JIRA_LINKS.copy`.
 */
export function useChatLinks(sessionId: string | null): { ticket: ChatTicket | null; pr: PrInfo | null } {
  const client = useClient();
  const projectId = useIdx((s) => (sessionId ? s.sessions[sessionId]?.projectId ?? null : null));
  const lab = useLab(JIRA_LINKS.labId);
  const allowed = lab.allows({ projectId });
  const status = useIdx((s) => (sessionId ? s.sessions[sessionId]?.status : undefined));
  const [ticket, setTicket] = useState<ChatTicket | null>(null);
  const [pr, setPr] = useState<PrInfo | null>(null);
  useEffect(() => {
    setTicket(null);
    if (!sessionId || !allowed) return;
    let alive = true;
    client.call('jira.chat', { sessionId }).then((r) => { if (alive) setTicket(r); }, () => undefined);
    return () => { alive = false; };
  }, [client, sessionId, allowed]);
  // The ticket is tagged right after the chat is created: ask again once the chat starts working.
  useEffect(() => {
    if (!sessionId || !allowed || ticket !== null || status !== 'working') return;
    let alive = true;
    client.call('jira.chat', { sessionId }).then((r) => { if (alive && r) setTicket(r); }, () => undefined);
    return () => { alive = false; };
  }, [client, sessionId, allowed, ticket, status]);
  useEffect(() => {
    setPr(null);
    if (!sessionId || !allowed) return;
    let alive = true;
    const ask = (): void => {
      if (document.visibilityState === 'hidden') return;
      client.call('pr.status', { sessionId }).then((r) => { if (alive) setPr(r); }, () => { if (alive) setPr(null); });
    };
    ask();
    // A live turn already saturates the host. Read the PR once, then wait until the turn is idle.
    if (status === 'working') return () => { alive = false; };
    const t = window.setInterval(ask, JIRA_LINKS.gh.pollMs);
    return () => { alive = false; window.clearInterval(t); };
  }, [client, sessionId, allowed, status === 'working']);
  return { ticket, pr };
}

const chip = 'inline-flex h-control-xs min-w-0 max-w-40 shrink items-center gap-1 rounded-md px-1.5 text-xs text-muted-foreground transition-quick focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
const checkTone = { passing: 'text-success-foreground', failing: 'text-error-foreground', pending: 'text-muted-foreground', none: 'text-muted-foreground' } as const;

export function LinkChips({ ticket, pr, className }: { ticket: ChatTicket | null; pr: PrInfo | null; className?: string | undefined }) {
  if (!ticket && !pr) return null;
  const c = JIRA_LINKS.copy;
  const open = (url: string | null): void => { if (url) void preload().openExternal(url); };
  return (
    <span data-testid="link-chips" className={cn('flex min-w-0 shrink items-center gap-1 overflow-hidden', className)}>
      {ticket ? (
        <button type="button" data-link="ticket" disabled={!ticket.url} title={c.chipHelp(ticket.key, ticket.summary)} aria-label={c.chipHelp(ticket.key, ticket.summary)}
          onClick={() => open(ticket.url)} className={cn(chip, 'bg-hover hover:text-foreground disabled:cursor-default')}>
          <span className="truncate">{ticket.key}</span>
        </button>
      ) : null}
      {pr ? (
        <button type="button" data-link="pr" data-pr-checks={pr.checks} disabled={!pr.url}
          title={c.prHelp(pr.number, pr.draft ? `${c.states[pr.state]}, ${c.draft}` : c.states[pr.state], c.checks[pr.checks])}
          aria-label={c.prHelp(pr.number, pr.draft ? `${c.states[pr.state]}, ${c.draft}` : c.states[pr.state], c.checks[pr.checks])}
          onClick={() => open(pr.url)} className={cn(chip, 'bg-hover hover:text-foreground disabled:cursor-default')}>
          <span className="truncate">{c.prChip(pr.number)}</span>
          {/* never colour alone: the word is always there */}
          <span className={cn('shrink-0', checkTone[pr.checks])}>{pr.state === 'OPEN' && pr.checks !== 'none' ? c.checks[pr.checks] : c.states[pr.state]}</span>
        </button>
      ) : null}
    </span>
  );
}
