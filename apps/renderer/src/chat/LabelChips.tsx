import { jiraBrowseUrl } from '@idx/protocol/jira-links';
import { useEffect, useMemo, useState } from 'react';
import { CHAT_LABELS, chatDidLine } from '#config';
import { preload } from '../host/preload';
import type { ChatLabels, PrInfo } from '../host/rpc';
import { cn } from '../lib/cn';
import { useActions, useClient, useIdx } from '../store/context';
import { usePrefs } from '../theme/prefs';
import { toast } from '../ui';

/** The labels as a stable string, so a header re-renders only when a fact changed (the session object is replaced on every event). */
const keyOf = (l: ChatLabels | undefined): string => (l ? JSON.stringify(l) : '');

/**
 * ticket 702 / 819: small chips for what the host read from this chat by rules: ticket, branch, area, PR. Nothing shows until there is a fact.
 * Every chip is a button: ticket opens Jira (copies the key without a Jira site), branch copies its name, area opens the Changes tab, PR opens
 * its page (copies the number when the address is not known). The tooltip says where the label came from and what a click does. Settings can hide them all.
 * The "did" line sits in the tooltip of the group. CLI and model are not repeated here (the composer shows both).
 */
export function LabelChips({ sessionId, className, hideTicket, pr }: { sessionId: string; className?: string | undefined; hideTicket?: string | undefined; pr?: PrInfo | null | undefined }) {
  const client = useClient();
  const actions = useActions();
  const on = usePrefs((p) => p.chatHeaderLabels !== false);
  const key = useIdx((s) => keyOf(s.sessions[sessionId]?.labels));
  const labels = useMemo<ChatLabels | undefined>(() => (key ? (JSON.parse(key) as ChatLabels) : undefined), [key]);
  const [site, setSite] = useState<string | null>(null);
  const wantsSite = on && !!labels?.ticket;
  useEffect(() => {
    if (!wantsSite) return;
    let alive = true;
    client.call('jira.status', {}).then((r) => { if (alive) setSite(r.configured ? r.site : null); }, () => undefined);
    return () => { alive = false; };
  }, [client, wantsSite]);
  if (!on || !labels) return null;
  const c = CHAT_LABELS.copy;
  const copy = (text: string, what: string): void => {
    void navigator.clipboard?.writeText(text).then(() => toast({ title: c.copied(what) }), () => toast({ title: c.copyFailed, tone: 'error' }));
  };
  const open = (url: string): void => { void preload().openExternal(url); };
  const chips: Array<{ id: string; text: string; tip: string; act: () => void }> = [];
  // ticket 726: a ticket the chat is tagged with has its own clickable chip beside this group.
  if (labels.ticket && labels.ticket !== hideTicket) {
    const k = labels.ticket;
    const url = site ? jiraBrowseUrl(site, k) : null;
    chips.push({ id: 'ticket', text: k, tip: url ? c.ticketOpenTip(k) : c.ticketCopyTip(k), act: () => (url ? open(url) : copy(k, k)) });
  }
  if (labels.branch) {
    const b = labels.branch;
    chips.push({ id: 'branch', text: b, tip: c.branchTip(b), act: () => copy(b, b) });
  }
  for (const a of labels.areas ?? []) {
    if (CHAT_LABELS.areaNotShown.includes(a.split('/')[0]!.toLowerCase())) continue;
    chips.push({ id: `area:${a}`, text: a, tip: c.areaTip(a), act: () => actions.openPanel('diff') });
  }
  if (labels.pr !== undefined) {
    const n = labels.pr;
    const url = pr && pr.number === n && pr.url ? pr.url : null;
    chips.push({ id: 'pr', text: c.pr(n), tip: url ? c.prOpenTip(n) : c.prCopyTip(n), act: () => (url ? open(url) : copy(c.pr(n), c.pr(n))) });
  }
  if (chips.length === 0) return null;
  const did = chatDidLine(labels);
  return (
    <span data-testid="label-chips" role="group" aria-label={c.chipsLabel} title={[did, c.derived].filter(Boolean).join(' · ')}
      className={cn('flex min-w-0 shrink items-center gap-1 overflow-hidden', className)}>
      {chips.map((x) => (
        <button key={x.id} type="button" data-label={x.id.split(':')[0]} title={x.tip} aria-label={`${x.text}. ${x.tip}`} onClick={x.act}
          className="inline-flex h-control-xs min-w-0 max-w-40 shrink items-center rounded-md bg-hover px-1.5 text-xs text-muted-foreground transition-quick hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <span className="truncate">{x.text}</span>
        </button>
      ))}
    </span>
  );
}
