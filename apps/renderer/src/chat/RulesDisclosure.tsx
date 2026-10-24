import { WORKING_RULES } from '#config';
import { useEffect, useState } from 'react';
import { useActions, useClient, useIdx } from '../store/context';
import type { ChatRules } from '@idx/protocol/schemas';
import { Button, Dialog } from '../ui';

/**
 * ticket 547: the "rules: on (view)" chip in the chat header. Shows whether the working rules reach this chat and, on request,
 * exactly what was (or will be) handed to the CLI. Read-only: changing them happens in Settings.
 */
export function RulesDisclosure({ sessionId, className }: { sessionId: string; className?: string | undefined }) {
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
  if (!rules.enabled) return <span data-rules-disclosure="off" className={className}>{D.off}</span>;
  return (
    <span data-rules-disclosure="on" className={className}>
      {D.on}
      <button type="button" aria-label={`${D.view}: ${D.title}`} onClick={() => setOpen(true)}
        className="ml-1 rounded-sm underline underline-offset-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{D.view}</button>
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
