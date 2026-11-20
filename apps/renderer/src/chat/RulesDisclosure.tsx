import { WORKING_RULES } from '#config';
import { ScrollText } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useActions, useClient, useIdx } from '../store/context';
import type { ChatRules } from '@idx/protocol/schemas';
import { Button, Dialog, Tooltip } from '../ui';

/** ticket 632 (H6): what the host says about this chat's working rules (null until known, or with no chat). */
export function useChatRules(sessionId: string | null): ChatRules | null {
  const client = useClient();
  const sent = useIdx((s) => (sessionId ? (s.messages[sessionId] ?? []).some((m) => m.role === 'user') : false));
  const [rules, setRules] = useState<ChatRules | null>(null);
  useEffect(() => {
    let live = true;
    setRules(null);
    if (!sessionId) return;
    client.call('rules.forChat', { sessionId }).then((r) => { if (live) setRules(r); }, () => undefined);
    return () => { live = false; };
  }, [client, sessionId, sent]);
  return rules;
}

/** The text that was (or will be) handed to the CLI, read-only, with a way to Settings. Shared by the chip and the chat menu (ticket 632). */
export function RulesDialog({ rules, open, onOpenChange }: { rules: ChatRules; open: boolean; onOpenChange: (open: boolean) => void }) {
  const D = WORKING_RULES.disclosure;
  const actions = useActions();
  const text = rules.sent?.text ?? rules.pending;
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={D.title}>
      <div className="flex flex-col gap-3 p-4">
        <p className="text-sm text-muted-foreground">{rules.channel === 'system-prompt' ? D.system : D.firstTurn}{rules.sent ? '' : ` ${D.pending}`}</p>
        <pre data-rules-text className="max-h-licence-text-max overflow-y-auto rounded-lg border border-border bg-well p-3 type-code break-words whitespace-pre-wrap text-well-foreground">{text}</pre>
        <div className="flex justify-end">
          <Button variant="secondary" size="sm" onClick={() => { onOpenChange(false); actions.openSettings('rules'); }}>{D.edit}</Button>
        </div>
      </div>
    </Dialog>
  );
}

/**
 * ticket 547: the "rules: on (view)" chip (ticket 632: the chat header now offers it from its menu). Shows whether the working rules reach this chat and, on request,
 * exactly what was (or will be) handed to the CLI. Read-only: changing them happens in Settings.
 */
export function RulesDisclosure({ sessionId, className, compact = false }: { sessionId: string; className?: string | undefined; /** ticket 547: icon only (the words move to the tooltip and the accessible name) so a narrow chat header keeps its room for the title. */ compact?: boolean | undefined }) {
  const D = WORKING_RULES.disclosure;
  const rules = useChatRules(sessionId);
  const [open, setOpen] = useState(false);
  // Nothing to say for a chat that gets no pack (a terminal-only CLI) or before the answer is known.
  if (!rules || rules.channel === 'none') return null;
  if (!rules.enabled) return compact
    ? <Tooltip label={D.off}><span data-rules-disclosure="off" role="img" aria-label={D.off} className={className}><ScrollText aria-hidden /></span></Tooltip>
    : <span data-rules-disclosure="off" className={className}>{D.off}</span>;
  const chip = (
    <span data-rules-disclosure="on" className={className} {...(compact ? { 'aria-description': D.on } : {})}>
      {compact ? null : D.on}
      <button type="button" aria-label={compact ? `${D.on}, ${D.view}: ${D.title}` : `${D.view}: ${D.title}`} onClick={() => setOpen(true)}
        className={compact ? 'inline-flex h-control-xs min-w-control-xs items-center justify-center rounded-sm hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring' : 'ml-1 inline-flex h-control-xs items-center rounded-sm px-1 underline underline-offset-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'}>{compact ? <ScrollText aria-hidden /> : D.view}</button>
      <RulesDialog rules={rules} open={open} onOpenChange={setOpen} />
    </span>
  );
  return compact ? <Tooltip label={D.on}>{chip}</Tooltip> : chip;
}
