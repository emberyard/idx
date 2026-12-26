import { errorMessage } from '../lib/useAsync';
import { JIRA_LINKS } from '@idx/protocol/config-jira';
import { isTicketKey, ticketDraftText } from '@idx/protocol/jira-links';
import type { JiraStatus } from '@idx/protocol/schemas';
import { useEffect, useState } from 'react';
import { cn } from '../lib/cn';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { useLab } from '../store/labs';
import { COMPOSER_CLEAR_EVENT, useNewChatText } from '../store/newChatText';
import { Button, Tooltip } from '../ui';
import { useCatchUp } from '../store/resync';

/**
 * ticket 726 (Labs `integrations.jira-pr`): a New chat box that holds only a ticket key (PROJECT-123) offers to load that ticket. One click reads its
 * title and description from Jira (read-only) into the box, in place of the key, and remembers the key so the chat that the first Enter creates
 * is tagged with it. Nothing is loaded or sent by itself; when Jira is not set up it says where to do that. Words: `JIRA_LINKS.copy`.
 */
export function TicketStart() {
  const client = useClient();
  const store = useIdxStore();
  const actions = useActions();
  const lab = useLab(JIRA_LINKS.labId);
  const projectId = useIdx((s) => s.activeProjectId);
  const draftKey = projectId ?? '';
  const live = useNewChatText();
  const text = live.key === draftKey ? live.text.trim() : '';
  const key = isTicketKey(text) ? text : null;
  const allowed = key !== null && lab.allows({ projectId });
  const [status, setStatus] = useState<JiraStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!allowed) { setStatus(null); return; }
    let alive = true;
    client.call('jira.status', {}).then((r) => { if (alive) setStatus(r); }, () => { if (alive) setStatus(null); });
    return () => { alive = false; };
  }, [allowed, client]);
  useCatchUp('jira-status', async () => { if (allowed) setStatus(await client.call('jira.status', {})); });
  useEffect(() => { setError(null); }, [key]);
  // The remembered key goes when the box no longer holds the ticket's text (cleared, replaced, abandoned).
  useEffect(() => {
    const p = store.getState().ticketPending;
    if (p && p.projectId === projectId && live.key === draftKey && !live.text.includes(`${p.key}:`) && !live.text.trim().startsWith(p.key)) {
      if (live.text.trim() === '') return; // the box empties while the first send runs; the send already took the key
      store.setState({ ticketPending: null });
    }
  }, [live.key, live.text, draftKey, projectId, store]);

  if (!allowed || key === null || status === null) return null;
  const load = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const issue = await client.call('jira.issue', { key, projectId });
      window.dispatchEvent(new CustomEvent(COMPOSER_CLEAR_EVENT, { detail: draftKey }));
      store.setState((st) => ({
        ticketPending: projectId ? { projectId, key: issue.key } : null,
        composerPut: { key: draftKey, text: ticketDraftText(issue.key, issue.summary, issue.description), nonce: (st.composerPut?.nonce ?? 0) + 1 },
      }));
    } catch (e) {
      setError(JIRA_LINKS.copy.failed(key, errorMessage(e)));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section aria-label={JIRA_LINKS.copy.cardTitle} data-ticket-start className="mx-auto flex w-full max-w-chat-fluid flex-col gap-1.5 px-gutter pt-2">
      {status.configured ? (
        <div className="flex flex-wrap items-center gap-2">
          <Tooltip label={JIRA_LINKS.copy.loadTicketHelp}>
            <Button size="sm" variant="secondary" disabled={busy} data-ticket-load onClick={() => { void load(); }}>
              {busy ? JIRA_LINKS.copy.loading(key) : JIRA_LINKS.copy.loadTicket(key)}
            </Button>
          </Tooltip>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span>{JIRA_LINKS.copy.notConfigured}</span>
          <Button size="sm" variant="secondary" data-ticket-settings onClick={() => actions.openSettings('connections')}>{JIRA_LINKS.copy.openSettings}</Button>
        </div>
      )}
      {error ? <p role="alert" data-ticket-error className={cn('text-xs text-error-foreground')}>{error}</p> : null}
    </section>
  );
}
