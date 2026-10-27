import { APPROVAL_CARD, STEP_TAGS } from '@idx/protocol/config-approval-card';
import type { CommandDescription, CommandStep } from '@idx/protocol/command-steps';
import { Check, Copy } from 'lucide-react';
import { useState } from 'react';
import { cn } from '../lib/cn';
import { copyText } from '../lib/clipboard';
import { Button } from '../ui';

/**
 * ticket 660: the command of an approval, shown ONCE: one row per step (split at `;` `&&` `||` `|`), each with a tag saying what it
 * does. Long lists fold after `APPROVAL_CARD.collapsedSteps` rows (a single long step after `collapsedLines` lines) with Show all;
 * Copy copies the exact command. Red is only the tag of a step that deletes or can spend money.
 */
const OP_SHOWN: Readonly<Record<string, string>> = { '&&': '&&', '||': '||', '|': '|', '&': '&' };

function TagChip({ step }: { step: CommandStep }) {
  const t = STEP_TAGS[step.tag];
  return (
    <span data-step-tag={step.tag} title={t.hint}
      className={cn('inline-flex h-fit shrink-0 items-center whitespace-nowrap rounded-sm border px-1.5 font-sans text-xs leading-5',
        t.danger ? 'border-attn-error/60 text-attn-error-foreground' : step.tag === 'unknown' ? 'border-attn-needs/60 text-attn-needs-foreground' : 'border-border text-muted-foreground')}>
      {step.provider ? `${step.provider} · ${t.label}` : t.label}
    </span>
  );
}

export function CommandSteps({ command, d }: { command: string; d: CommandDescription }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const many = d.steps.length > APPROVAL_CARD.collapsedSteps;
  const lines = command.split('\n').length;
  const long = !many && d.steps.length === 1 && (lines > APPROVAL_CARD.collapsedLines || command.length > APPROVAL_CARD.collapsedChars);
  const foldable = many || long;
  const shown = foldable && !open && many ? d.steps.slice(0, APPROVAL_CARD.collapsedSteps) : d.steps;
  const copy = async () => { if (await copyText(command, 'Command')) { setCopied(true); setTimeout(() => setCopied(false), APPROVAL_CARD.copiedMs); } };
  return (
    <div data-command data-steps={d.steps.length} data-open={foldable ? String(open) : undefined} className="mt-2 rounded-md bg-well text-well-foreground">
      <ol aria-label={APPROVAL_CARD.copy.stepsLabel} className="flex flex-col gap-1 px-3 py-2">
        {shown.map((s, i) => (
          <li key={i} data-step={i} data-trivial={s.trivial || undefined} className={cn('flex min-w-0 items-start gap-2', s.trivial && 'opacity-70')}>
            {s.trivial ? <span className="w-0 shrink-0" /> : <TagChip step={s} />}
            <code className={cn('min-w-0 flex-1 whitespace-pre-wrap wrap-anywhere font-mono text-code', long && !open && 'line-clamp-3')}>
              {s.op && OP_SHOWN[s.op] ? <span aria-hidden className="mr-1.5 text-muted-foreground">{OP_SHOWN[s.op]}</span> : null}
              {s.text}
            </code>
          </li>
        ))}
      </ol>
      <div className="flex items-center gap-1 border-t border-well-border px-2 py-1">
        {foldable ? (
          <Button size="xs" variant="ghost-muted" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            {open ? APPROVAL_CARD.copy.showLess : many ? APPROVAL_CARD.copy.showAll(d.steps.length) : APPROVAL_CARD.copy.showAllLines}
          </Button>
        ) : null}
        <Button size="xs" variant="ghost-muted" className="ml-auto" title={APPROVAL_CARD.copy.copyTitle} data-copy-command onClick={() => void copy()}>
          {copied ? <Check aria-hidden /> : <Copy aria-hidden />}{copied ? APPROVAL_CARD.copy.copied : APPROVAL_CARD.copy.copy}
        </Button>
      </div>
    </div>
  );
}
