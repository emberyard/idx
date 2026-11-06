import { PASTE_CHIP } from '#config';
import { Check, ChevronDown, ChevronRight, ClipboardList, Copy, FileText } from 'lucide-react';
import { useId, useState } from 'react';
import { foldedLongText, splitSentText, type SentBlock } from '../composer/paste';
import { cn } from '../lib/cn';
import { basename } from '../lib/fileUrl';
import { Button } from '../ui';

/** Copies text; the label says Copied for a moment and goes back when focus or the pointer leaves. */
function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button size="xs" variant="ghost-muted" aria-label={PASTE_CHIP.copy} onBlur={() => setCopied(false)}
      onClick={() => { void navigator.clipboard?.writeText(text).then(() => setCopied(true), () => setCopied(false)); }}>
      {copied ? <Check /> : <Copy />}{copied ? PASTE_CHIP.copied : 'Copy'}
    </Button>
  );
}

/**
 * ticket 346: one pasted block in a sent message, as the CLI shows it: a labelled chip ("Pasted text · 120 lines" and its first line),
 * closed by default, opened in place, with Copy for the whole text. The agent got the full text; the thread only keeps it out of the way.
 */
function PastedBlock({ block, index, total, muted }: { block: SentBlock; index: number; total: number; muted: boolean }) {
  const [open, setOpen] = useState(false);
  const panel = useId();
  const name = total > 1 ? `${PASTE_CHIP.name} ${index + 1}` : PASTE_CHIP.name;
  return (
    <div data-pasted-block className={cn('group/paste flex min-w-0 flex-col gap-1 rounded-lg border border-border bg-card/60 text-xs', muted && 'opacity-80')}>
      <div className="flex min-w-0 items-center gap-1 pr-1">
        <button type="button" aria-expanded={open} aria-controls={open ? panel : undefined}
          aria-label={`${name}, ${PASTE_CHIP.label(block.lines)}: ${open ? PASTE_CHIP.hide : PASTE_CHIP.show}`}
          onClick={() => setOpen(!open)}
          className="flex h-control-sm min-w-0 flex-1 items-center gap-1.5 rounded-lg pl-2 text-left text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring">
          {open ? <ChevronDown aria-hidden className="size-icon-sm shrink-0 text-muted-foreground" /> : <ChevronRight aria-hidden className="size-icon-sm shrink-0 text-muted-foreground" />}
          <ClipboardList aria-hidden className="size-icon-sm shrink-0 text-muted-foreground" />
          <span className="shrink-0 font-medium">{PASTE_CHIP.label(block.lines)}</span>
          {open ? null : <span className="min-w-0 truncate font-mono text-subtle-foreground">{block.preview}</span>}
        </button>
        <span className="opacity-0 transition-quick group-hover/paste:opacity-100 group-focus-within/paste:opacity-100"><CopyButton text={block.text} /></span>
      </div>
      {open ? <pre id={panel} aria-label={`${name} text`} className="max-h-composer-max overflow-auto whitespace-pre border-t border-border p-2 font-mono text-code-inline text-foreground">{block.text}</pre> : null}
    </div>
  );
}

/** A long message with no marked paste: its first lines, then Show all; Copy always copies everything. */
function LongText({ text, shown, lines }: { text: string; shown: string; lines: number }) {
  const [open, setOpen] = useState(false);
  return (
    <div data-long-text className="flex min-w-0 flex-col gap-1">
      <p className="whitespace-pre-wrap wrap-anywhere">{open ? text : shown}</p>
      <div className="flex items-center gap-1">
        <Button size="xs" variant="ghost-muted" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? PASTE_CHIP.showLess : PASTE_CHIP.showAll(lines)}</Button>
        <CopyButton text={text} />
      </div>
    </div>
  );
}

/** Lines of `@/abs/path` (the files and folders sent with a message) as small file chips; the rest stays as words. */
function Mentions({ text }: { text: string }) {
  const lines = text.split('\n');
  const files = lines.filter((l) => /^@\/\S.*$/.test(l.trim())).map((l) => l.trim().slice(1));
  const words = lines.filter((l) => !/^@\/\S.*$/.test(l.trim())).join('\n').trim();
  return (
    <>
      {files.length > 0 ? (
        <ul aria-label="Attached files" className="flex flex-wrap gap-1.5">
          {files.map((f) => (
            <li key={f} title={f} className="flex min-w-0 max-w-full items-center gap-1.5 rounded-lg border border-border bg-card/60 px-2 py-1 text-xs">
              <FileText aria-hidden className="size-icon-sm shrink-0 text-muted-foreground" /><span className="truncate">{basename(f)}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {words ? <p className="whitespace-pre-wrap wrap-anywhere">{words}</p> : null}
    </>
  );
}

/**
 * ticket 346: the words of a sent message. Pasted blocks (the composer's fenced "Pasted text") become chips; a long message without one
 * folds to its first lines; anything else is the plain paragraph it always was. Never changes what was sent or what Copy takes.
 */
export function SentText({ text, muted = false }: { text: string; muted?: boolean }) {
  if (!text) return null;
  const split = splitSentText(text);
  if (split) {
    const body = split.body.trim();
    return (
      <div className="flex min-w-0 flex-col gap-2">
        {body ? <SentText text={body} /> : null}
        {split.blocks.map((b, i) => <PastedBlock key={i} block={b} index={i} total={split.blocks.length} muted={muted} />)}
        {split.tail ? <Mentions text={split.tail} /> : null}
      </div>
    );
  }
  const folded = foldedLongText(text);
  if (folded) return <LongText text={text} shown={folded.shown} lines={folded.lines} />;
  return <p className="whitespace-pre-wrap wrap-anywhere">{text}</p>;
}
