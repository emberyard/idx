import { WORKING_RULES } from '#config';
import { ScrollText } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useActions, useClient, useIdx } from '../store/context';
import type { ChatRules } from '@idx/protocol/schemas';
import { Button, Dialog } from '../ui';

/**
 * ticket 547: the "rules: on (view)" chip in the chat header. Shows whether the working rules reach this chat and, on request,
 * exactly what was (or will be) handed to the CLI. Read-only: changing them happens in Settings.
 */
export function RulesDisclosure({ sessionId, className, compact = false }: { sessionId: string; className?: string | undefined; /** ticket 547: icon only (the words move to the tooltip and the accessible name) so a narrow chat header keeps its room for the title. */ compact?: boolean | undefined }) {
  const D = WORKING_RULES.disclosure;
  const client = useClient();
  const actions = useActions();
  const sent = useIdx((s) => (s.messages[sessionId] ?? []).some((m) => m.role === 'user'));
  const [rules, setRules] = useState<ChatRules | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let live = true;
    setRules(null);
    client.call('rules.forChat', { sessionId }).then((r) => { if (live) setRules(r); }, () => undefined);
    return () => { live = false; };
  }, [client, sessionId, sent]);
  // Nothing to say for a chat that gets no pack (a terminal-only CLI) or before the answer is known.
  if (!rules || rules.channel === 'none') return null;
  const text = rules.sent?.text ?? rules.pending;
  if (!rules.enabled) return compact
    ? <span data-rules-disclosure="off" role="img" aria-label={D.off} title={D.off} className={className}><ScrollText aria-hidden /></span>
    : <span data-rules-disclosure="off" className={className}>{D.off}</span>;
  return (
    <span data-rules-disclosure="on" className={className} {...(compact ? { title: D.on } : {})}>
      {compact ? null : D.on}
      <button type="button" aria-label={compact ? `${D.on}, ${D.view}: ${D.title}` : `${D.view}: ${D.title}`} onClick={() => setOpen(true)}
        className={compact ? 'inline-flex h-control-xs min-w-control-xs items-center justify-center rounded-sm hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring' : 'ml-1 inline-flex h-control-xs items-center rounded-sm px-1 underline underline-offset-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'}>{compact ? <ScrollText aria-hidden /> : D.view}</button>
      <Dialog open={open} onOpenChange={setOpen} title={D.title}>
        <div className="flex flex-col gap-3 p-4">
          <p className="text-sm text-muted-foreground">{rules.channel === 'system-prompt' ? D.system : D.firstTurn}{rules.sent ? '' : ` ${D.pending}`}</p>
          <pre data-rules-text className="max-h-licence-text-max overflow-y-auto rounded-lg border border-border bg-well p-3 font-mono text-2xs break-words whitespace-pre-wrap text-well-foreground">{text}</pre>
          <div className="flex justify-end">
            <Button variant="outline" size="sm" onClick={() => { setOpen(false); actions.openSettings('rules'); }}>{D.edit}</Button>
          </div>
        </div>
      </Dialog>
    </span>
  );
}
