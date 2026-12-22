import { JIRA_LINKS } from '@idx/protocol/config-jira';
import { useEffect, useState } from 'react';
import type { ChatTicket, PrCheck, PrInfo } from '../host/rpc';
import { cn } from '../lib/cn';
import { openLink } from '../links/openLink';
import { useActions, useClient, useIdx } from '../store/context';
import { useLab } from '../store/labs';
import { PrChip } from '../ship/PrChip';
import { setChecksOpen } from '../ship/shipStore';
import { usePr } from '../ship/usePr';
import { Button, Tooltip } from '../ui';
import { useResync } from '../store/resync';

/**
 * ticket 726 / 627 (Labs `integrations.jira-pr`): what sits beside a chat's name: the Jira ticket it was started from (a chip that opens the
 * ticket in the browser) and the pull request of its branch with the state of its checks (read through the person's own `gh`; nothing shows when
 * gh is missing or signed out). The ticket is read once per chat; the PR on open and when the turn ends, then only from the host's `pr` event (ticket 1166; the window no longer polls). Off reads nothing. Words: `JIRA_LINKS.copy`.
 */
export function useChatLinks(sessionId: string | null): { ticket: ChatTicket | null; pr: PrInfo | null; checks: readonly PrCheck[] } {
  const client = useClient();
  const projectId = useIdx((s) => (sessionId ? s.sessions[sessionId]?.projectId ?? null : null));
  const lab = useLab(JIRA_LINKS.labId);
  const allowed = lab.allows({ projectId });
  const status = useIdx((s) => (sessionId ? s.sessions[sessionId]?.status : undefined));
  const [ticket, setTicket] = useState<ChatTicket | null>(null);
  const sync = useResync('chat-ticket');
  useEffect(() => {
    setTicket(null);
    if (!sessionId || !allowed) return;
    let alive = true;
    client.call('jira.chat', { sessionId }).then((r) => { if (alive) setTicket(r); }, () => undefined);
    return () => { alive = false; };
  }, [client, sessionId, allowed, sync]);
  // The ticket is tagged right after the chat is created: ask again once the chat starts working.
  useEffect(() => {
    if (!sessionId || !allowed || ticket !== null || status !== 'working') return;
    let alive = true;
    client.call('jira.chat', { sessionId }).then((r) => { if (alive && r) setTicket(r); }, () => undefined);
    return () => { alive = false; };
  }, [client, sessionId, allowed, ticket, status]);
  // ticket 1166: the pull request and its checks come from the host's `pr` event (the host polls `gh`); this reads once on open and once when the turn ends.
  const { pr, checks } = usePr(sessionId, { ask: allowed, turn: status === 'working' });
  return { ticket, pr: allowed ? pr : null, checks };
}

const chip = 'inline-flex h-control-xs min-w-0 max-w-40 shrink items-center gap-1 rounded-md px-1.5 text-xs text-muted-foreground transition-quick focus-ring';

export function LinkChips({ ticket, pr, checks = [], sessionId, short = true, className }: { ticket: ChatTicket | null; pr: PrInfo | null; checks?: readonly PrCheck[]; sessionId?: string | undefined; /** The check words beside the PR number; the header drops them first when it narrows (ticket 1183). */ short?: boolean; className?: string | undefined }) {
  const actions = useActions();
  if (!ticket && !pr) return null;
  const c = JIRA_LINKS.copy;
  const open = (url: string | null): void => { if (url) void openLink(url); };
  return (
    <span data-testid="link-chips" className={cn('flex min-w-0 shrink items-center gap-1 overflow-hidden', className)}>
      {ticket ? (
        <Tooltip label={c.chipHelp(ticket.key, ticket.summary)}><Button variant="quiet" size="sm" data-link="ticket" disabled={!ticket.url} aria-label={c.chipHelp(ticket.key, ticket.summary)} onClick={() => open(ticket.url)}>
          <span className="truncate">{ticket.key}</span>
        </Button></Tooltip>
      ) : null}
      {pr ? (
        <PrChip sessionId={sessionId ?? ''} pr={pr} checks={checks} short={short}
          {...(sessionId ? { onPress: () => { setChecksOpen(sessionId, true); actions.openPanel('diff'); } } : {})} />
      ) : null}
    </span>
  );
}
