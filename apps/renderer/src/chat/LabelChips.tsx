import { useMemo } from 'react';
import { CHAT_LABELS, chatDidLine } from '#config';
import { preload } from '../host/preload';
import type { ChatLabels, PrInfo } from '../host/rpc';
import { cn } from '../lib/cn';
import { useActions, useIdx } from '../store/context';
import { usePrefs } from '../theme/prefs';
import { Button, Tooltip, toast } from '../ui';

/** The labels as a stable string, so a header re-renders only when a fact changed (the session object is replaced on every event). */
const keyOf = (l: ChatLabels | undefined): string => (l ? JSON.stringify(l) : '');

/**
 * ticket 702 / 819: small chips for what the host read from this chat by rules: ticket, branch, area, PR. Nothing shows until there is a fact.
 * Every chip is a button: branch copies its name, area opens the Changes tab, PR (only when the host found it) opens
 * its page. The tooltip says where the label came from and what a click does. Settings can hide them all.
 * The "did" line sits in the tooltip of the group. CLI and model are not repeated here (the composer shows both).
 */
export function LabelChips({ sessionId, className, hideTicket, pr, branch }: { sessionId: string; /** The branch the header's badge already shows: a label naming the same branch is not a second chip (ticket 1183). */ branch?: string | undefined; className?: string | undefined; hideTicket?: string | undefined; pr?: PrInfo | null | undefined }) {
  const actions = useActions();
  const on = usePrefs((p) => p.chatHeaderLabels !== false);
  const key = useIdx((s) => keyOf(s.sessions[sessionId]?.labels));
  const labels = useMemo<ChatLabels | undefined>(() => (key ? (JSON.parse(key) as ChatLabels) : undefined), [key]);
  if (!on || !labels) return null;
  const c = CHAT_LABELS.copy;
  const copy = (text: string, what: string): void => {
    void navigator.clipboard?.writeText(text).then(() => toast({ title: c.copied(what) }), () => toast({ title: c.copyFailed, tone: 'error' }));
  };
  const open = (url: string): void => { void preload().openExternal(url); };
  const chips: Array<{ id: string; text: string; tip: string; act: () => void }> = [];
  // ticket 819: no ticket chip here. A key read from chat text is a guess (an example, a quote); the chat's own verified ticket has its chip beside this group.
  if (labels.branch && labels.branch !== branch) {
    const b = labels.branch;
    chips.push({ id: 'branch', text: b, tip: c.branchTip(b), act: () => copy(b, b) });
  }
  for (const a of labels.areas ?? []) {
    if (CHAT_LABELS.areaNotShown.includes(a.split('/')[0]!.toLowerCase())) continue;
    chips.push({ id: `area:${a}`, text: a, tip: c.areaTip(a), act: () => actions.openPanel('diff') });
  }
  // ticket 819: the PR chip only shows a PR the host's lookup returned for this chat's branch; a number read from chat text is never shown.
  if (pr) chips.push({ id: 'pr', text: c.pr(pr.number), tip: pr.url ? c.prOpenTip(pr.number) : c.prCopyTip(pr.number), act: () => (pr.url ? open(pr.url) : copy(c.pr(pr.number), c.pr(pr.number))) });
  if (chips.length === 0) return null;
  const did = chatDidLine(labels);
  const groupTip = [did, c.derived].filter(Boolean).join(' · ');
  return (
    <Tooltip label={groupTip} className="min-w-0 shrink">
      <span data-testid="label-chips" role="group" aria-label={c.chipsLabel} aria-description={groupTip}
        className={cn('flex min-w-0 max-w-full shrink items-center gap-1 overflow-hidden', className)}>
        {chips.map((x) => (
          <Tooltip key={x.id} label={x.tip} className="min-w-0 max-w-40 shrink">
            <Button variant="quiet" size="sm" data-label={x.id.split(':')[0]} aria-label={`${x.text}. ${x.tip}`} onClick={x.act} className="inline-flex min-w-0 max-w-full shrink items-center text-muted-foreground">
              <span className="truncate">{x.text}</span>
            </Button>
          </Tooltip>
        ))}
      </span>
    </Tooltip>
  );
}
