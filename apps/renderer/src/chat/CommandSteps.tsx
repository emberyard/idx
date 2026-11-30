import { APPROVAL_CARD, STEP_TAGS } from '@idx/protocol/config-approval-card';
import type { CommandDescription, CommandStep } from '@idx/protocol/command-steps';
import { Check, Copy, TriangleAlert } from 'lucide-react';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { cn } from '../lib/cn';
import { copyText } from '../lib/clipboard';
import { Button, IconButton, Tooltip } from '../ui';

/**
 * ticket 660: the command of an approval, shown ONCE: one row per step (split at `;` `&&` `||` `|`). Long lists fold after `APPROVAL_CARD.collapsedSteps` rows (a single long step after `collapsedLines` lines) with Show all;
 * Copy copies the exact command. Red is only the risk mark of a step that deletes or can spend money.
 */
const BYPASS_HELD_PINNED = APPROVAL_CARD.copy.heldPinned;
const OP_SHOWN: Readonly<Record<string, string>> = { '&&': '&&', '||': '||', '|': '|', '&': '&' };

/**
 * ticket 1183: no tag chips (reads, writes, AWS · reads…). The only mark a step can carry is one red risk mark when it deletes or can spend
 * money; its words are in the tooltip and the accessible name. Everything else is the command, plain.
 */
export function RiskMark({ step }: { step: CommandStep }) {
  const t = STEP_TAGS[step.tag];
  if (!t.danger) return null;
  return (
    <Tooltip label={t.hint}>
      <span data-step-risk={step.tag} role="img" aria-label={t.label} className="inline-flex h-5 shrink-0 items-center text-danger-text"><TriangleAlert aria-hidden className="size-icon-sm" /></span>
    </Tooltip>
  );
}

/** ticket 1179 (polish A6): Copy is one icon at the command's right end (never a word that wraps under a long command); its tooltip says what it copies. */
function CopyButton({ copied, onCopy, className }: { copied: boolean; onCopy: () => void; className?: string }) {
  return (
    <Tooltip label={copied ? APPROVAL_CARD.copy.copied : APPROVAL_CARD.copy.copyTitle} {...(className ? { className } : {})}>
      <IconButton size="xs" variant="quiet" label={APPROVAL_CARD.copy.copyTitle} data-copy-command className="shrink-0" onClick={onCopy}>
        {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
      </IconButton>
    </Tooltip>
  );
}

/**
 * A command breaks at its spaces, never inside a flag ("--reporter=verbose" stays whole). A word longer than a line still breaks anywhere,
 * so nothing is ever cut. The text itself is unchanged (Copy and selection read the same characters).
 */
export function wrapWords(text: string): ReactNode[] {
  return text.split(/(\s+)/).map((w, i) => (w === '' || /^\s+$/.test(w) || w.length > APPROVAL_CARD.wrapWordMax ? w : <span key={i} className="whitespace-nowrap">{w}</span>));
}

/** Copy the command; Copied shows only after the write succeeds, and each new copy restarts its own timer (a late one cannot cut it short). */
function useCommandCopy(text: string): { copied: boolean; copy: () => Promise<void> } {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | null>(null);
  useEffect(() => () => { if (timer.current !== null) window.clearTimeout(timer.current); }, []);
  const copy = async (): Promise<void> => {
    if (!(await copyText(text, 'Command'))) return;
    setCopied(true);
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => { timer.current = null; setCopied(false); }, APPROVAL_CARD.copiedMs);
  };
  return { copied, copy };
}

/**
 * ticket 1259 (design v3): one command in the code well. The code surface with its hairline, mono, wrapping (never cut), scrolling past
 * `code-well-max`; Copy is a quiet icon in the well's top-right corner.
 */
export function CodeWell({ text, step, calm = false, className }: { text: string; step?: CommandStep | undefined; /** A Low card carries no danger mark. */ calm?: boolean; className?: string }) {
  const { copied, copy } = useCommandCopy(text);
  return (
    <div data-command data-steps="1" data-code-well className={cn('relative mt-3 rounded-md border border-well-border bg-well text-well-foreground', className)}>
      <div className="code-well flex items-start gap-2 py-2 pl-3 pr-10">
        {step && !calm ? <RiskMark step={step} /> : null}
        <code data-testid="approval-command-text" className="min-w-0 flex-1 whitespace-pre-wrap wrap-anywhere type-code">{wrapWords(text)}</code>
      </div>
      <CopyButton copied={copied} onCopy={() => void copy()} className="absolute right-1 top-1" />
    </div>
  );
}

/** ticket 753: a step Bypass held, shown first with the reason for that exact line. */
export function CommandSteps({ command, d, held, expanded = false, calm = false }: { calm?: boolean; command: string; d: CommandDescription; held?: readonly { text: string; reason: string }[]; /** ticket 916: Review on a serious request shows every step and the whole command. */ expanded?: boolean }) {
  const [openOwn, setOpen] = useState(false);
  const open = openOwn || expanded;
  const { copied, copy } = useCommandCopy(command);
  const reasons = new Map<string, string[]>();
  for (const h of held ?? []) {
    const list = reasons.get(h.text) ?? [];
    list.push(h.reason);
    reasons.set(h.text, list);
  }
  const marked = d.steps.map((s) => {
    const list = reasons.get(s.text);
    const heldReason = list && list.length > 0 ? list.shift()! : null;
    return { step: s, heldReason };
  });
  const readOnly = (s: CommandStep): boolean => s.tag === 'read' || s.trivial;
  const heldRows = marked.filter((s) => s.heldReason);
  const rest = marked.filter((s) => !s.heldReason);
  const ordered = heldRows.length > 0 ? [...heldRows, ...rest.filter((s) => !readOnly(s.step)), ...rest.filter((s) => readOnly(s.step))] : marked;
  const many = d.steps.length > APPROVAL_CARD.collapsedSteps;
  const lines = command.split('\n').length;
  const long = !many && d.steps.length === 1 && (lines > APPROVAL_CARD.collapsedLines || command.length > APPROVAL_CARD.collapsedChars);
  const foldReads = heldRows.length > 0 && ordered.some((s) => !s.heldReason && readOnly(s.step));
  const foldable = foldReads || many || long;
  const shown = !open && foldReads ? ordered.filter((s) => s.heldReason || !readOnly(s.step))
    : !open && many && heldRows.length === 0 ? ordered.slice(0, APPROVAL_CARD.collapsedSteps) : ordered;
  // One short step is a line, not a black well with its own footer.
  if (!foldable && d.steps.length === 1 && !heldRows.length) {
    const row = ordered[0]!;
    return <CodeWell text={row.step.text} step={row.step} calm={calm} />;
  }
  return (
    <div data-command data-steps={d.steps.length} data-open={foldable ? String(open) : undefined} className="mt-3 rounded-md border border-well-border bg-well text-well-foreground">
      <div className="code-well flex items-start">
      <ol aria-label={APPROVAL_CARD.copy.stepsLabel} className="flex min-w-0 flex-1 flex-col gap-1 px-3 py-2">
        {shown.map((row, i) => (
          <li key={i} data-step={i} data-trivial={row.step.trivial || undefined} {...(row.heldReason ? { 'data-held': '' } : {})}
            className={cn('flex min-w-0 flex-wrap items-start gap-2', row.step.trivial && 'text-muted-foreground', row.heldReason && 'rounded-sm px-1.5 py-1 text-foreground-strong')}>
            {calm ? null : <RiskMark step={row.step} />}
            <code className={cn('min-w-0 flex-1 whitespace-pre-wrap wrap-anywhere type-code', long && !open && 'line-clamp-3')}>
              {row.step.op && OP_SHOWN[row.step.op] ? <span aria-hidden className="mr-1.5 text-muted-foreground">{OP_SHOWN[row.step.op]}</span> : null}
              {wrapWords(row.step.text)}
            </code>
            {row.heldReason ? <span data-held-reason className="basis-full pl-0.5 text-sm text-foreground">{row.heldReason}</span> : null}
          </li>
        ))}
      </ol>
      {foldable ? null : (
        <CopyButton copied={copied} onCopy={() => void copy()} className="mr-1 mt-1" />
      )}
      </div>
      {foldable ? (
      <div className="flex items-center gap-1 border-t border-well-border px-2 py-1">
        {!expanded ? (
          <Button size="sm" variant="quiet" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            {open ? APPROVAL_CARD.copy.showLess : many ? APPROVAL_CARD.copy.showAll(d.steps.length) : APPROVAL_CARD.copy.showAllLines}
          </Button>
        ) : null}
        <CopyButton copied={copied} onCopy={() => void copy()} className="ml-auto" />
      </div>
      ) : null}
    </div>
  );
}

/**
 * ticket 1404: the approval card shows the command WHOLE, as the agent wrote it, with its own line breaks: never cut into fragments at `|`
 * (the owner saw "| awk", "| tr -s ' '", "| head -8" as separate rows of one read-only query). A long command folds to its first
 * `collapsedLines` lines with "Show the whole command"; Review (`expanded`) shows it all. One red mark when a step deletes or can spend.
 * ticket 753 kept: in a long line, the step Bypass held is pinned above the command with its own reason, so it is not lost among the
 * read-only ones. `pinHeld` false = the card's reason already covers the whole line (the app's own data): nothing is pinned.
 */
export function WholeCommand({ command, d, held, pinHeld = true, expanded = false, calm = false }: { command: string; d: CommandDescription; held?: readonly { text: string; reason: string }[]; pinHeld?: boolean; expanded?: boolean; calm?: boolean }) {
  const [openOwn, setOpen] = useState(false);
  const open = openOwn || expanded;
  const { copied, copy } = useCommandCopy(command);
  const text = command.replace(/\s+$/, '');
  const long = text.split('\n').length > APPROVAL_CARD.collapsedLines || text.length > APPROVAL_CARD.collapsedChars;
  const danger = calm ? undefined : d.steps.find((s) => STEP_TAGS[s.tag].danger);
  const pinned = pinHeld && d.steps.length > 1 ? (held ?? []).filter((h, i, all) => all.findIndex((x) => x.text === h.text) === i) : [];
  return (
    <div data-command data-whole-command data-steps={d.steps.length} data-open={long ? String(open) : undefined} className="mt-3 rounded-md border border-well-border bg-well text-well-foreground">
      {pinned.length > 0 ? (
        <ul aria-label={BYPASS_HELD_PINNED} className="flex flex-col gap-1 border-b border-well-border px-3 py-2">
          {pinned.map((h) => (
            <li key={h.text} data-step data-held="" className="flex min-w-0 flex-col gap-0.5 text-foreground-strong">
              <code className="min-w-0 whitespace-pre-wrap wrap-anywhere type-code">{wrapWords(h.text)}</code>
              <span data-held-reason className="text-sm text-foreground">{h.reason}</span>
            </li>
          ))}
        </ul>
      ) : null}
      <div className={cn('code-well flex items-start gap-2 py-2 pl-3', long ? 'pr-3' : 'pr-10', !long && 'relative')}>
        {danger ? <RiskMark step={danger} /> : null}
        <code data-testid="approval-command-text" className={cn('min-w-0 flex-1 whitespace-pre-wrap wrap-anywhere type-code', long && !open && 'line-clamp-3')}>{wrapWords(text)}</code>
        {long ? null : <CopyButton copied={copied} onCopy={() => void copy()} className="absolute right-1 top-1" />}
      </div>
      {long ? (
        <div className="flex items-center gap-1 border-t border-well-border px-2 py-1">
          {!expanded ? (
            <Button size="sm" variant="quiet" data-testid="approval-show-command" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
              {open ? APPROVAL_CARD.copy.showLess : APPROVAL_CARD.copy.showCommand}
            </Button>
          ) : null}
          <CopyButton copied={copied} onCopy={() => void copy()} className="ml-auto" />
        </div>
      ) : null}
    </div>
  );
}
