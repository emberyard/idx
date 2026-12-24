import { COMPOSER, PASTE_CHIP } from '#config';
import { Check, ChevronDown, ChevronRight, Copy, FileText } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import { foldedLongText, splitSentText, type SentBlock } from '../composer/paste';
import { cn } from '../lib/cn';
import { basename } from '../lib/fileUrl';
import { preload } from '../host/preload';
import { Button, Tooltip } from '../ui';
import { useClamped } from '../ui/Truncate';
import { useFindReveal } from '../ui/findReveal';
import { LinkedText } from './LinkedText';

/** Copies text; the label says Copied for a moment and goes back when focus or the pointer leaves. */
function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button size="sm" variant="quiet" aria-label={PASTE_CHIP.copy} onBlur={() => setCopied(false)}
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
    <div data-reveal-group="" data-pasted-block className={cn('group/paste flex min-w-0 flex-col gap-1 rounded-lg border border-border bg-card/60 text-xs', muted && 'opacity-80')}>
      <div className="flex min-w-0 items-center gap-1 pr-1">
        <button type="button" aria-expanded={open} aria-controls={open ? panel : undefined}
          aria-label={`${name}, ${PASTE_CHIP.label(block.lines)}: ${open ? PASTE_CHIP.hide : PASTE_CHIP.show}`}
          onClick={() => setOpen(!open)}
          className="flex h-control-sm min-w-0 flex-1 items-center gap-1.5 rounded-lg pl-2 text-left text-foreground focus-ring">
          {open ? <ChevronDown aria-hidden className="size-icon-sm shrink-0 text-muted-foreground" /> : <ChevronRight aria-hidden className="size-icon-sm shrink-0 text-muted-foreground" />}
          <span className="shrink-0 font-normal">{PASTE_CHIP.label(block.lines)}</span>
          {open ? null : <span className="min-w-0 truncate font-mono text-subtle-foreground">{block.preview}</span>}
        </button>
        <span data-reveal="" className="transition-quick"><CopyButton text={block.text} /></span>
      </div>
      {open ? <pre id={panel} aria-label={`${name} text`} className="whitespace-pre-wrap wrap-anywhere border-t border-border p-2 type-code text-foreground">{block.text}</pre> : null}
    </div>
  );
}

/**
 * Plain words of a sent message. More than `COMPOSER.userFoldLines` lines AS DRAWN (a long paragraph wraps to many lines on a wide window,
 * with few line breaks of its own) fold to that many, with Show all. Never changes what was sent or what Copy takes.
 */
function Words({ text }: { text: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [open, setOpen] = useState(false);
  const clamped = useClamped(ref, [text, open]);
  useFindReveal(ref, clamped && !open, () => setOpen(true)); // ticket 1713: find opens a folded message
  const fold = !open ? { display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: COMPOSER.userFoldLines, overflow: 'hidden' } as const : undefined;
  return (
    <div data-sent-words className="flex min-w-0 flex-col gap-1">
      <p ref={ref} style={fold} className="whitespace-pre-wrap wrap-anywhere"><LinkedText text={text} /></p>
      {clamped || open ? <div><Button size="sm" variant="quiet" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? PASTE_CHIP.showLess : PASTE_CHIP.showMore}</Button></div> : null}
    </div>
  );
}

/** A long message with no marked paste: its first lines, then Show all; Copy always copies everything. */
function LongText({ text, shown, lines }: { text: string; shown: string; lines: number }) {
  const [open, setOpen] = useState(false);
  const rest = useRef<HTMLParagraphElement>(null);
  // ticket 1713: the folded part stays in the page, hidden, so find counts it and opens it (it is reachable: Show all).
  useFindReveal(rest, !open, () => setOpen(true));
  const kept = shown.replace(/\u2026$/, '');
  return (
    <div data-long-text className="flex min-w-0 flex-col gap-1">
      <p className="whitespace-pre-wrap wrap-anywhere">{open ? <LinkedText text={text} /> : <LinkedText text={shown} of={text} />}</p>
      {open ? null : <p ref={rest} hidden aria-hidden data-long-text-rest className="whitespace-pre-wrap wrap-anywhere">{text.slice(kept.length)}</p>}
      <div className="flex items-center gap-1">
        <Button size="sm" variant="quiet" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? PASTE_CHIP.showLess : PASTE_CHIP.showAll(lines)}</Button>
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
            <li key={f} className="min-w-0 max-w-full">
              <Tooltip label={f}>
                <Button type="button" size="sm" variant="secondary" aria-label={`${basename(f)}: ${PASTE_CHIP.revealFile(basename(f))}`} className="max-w-full justify-start" onClick={() => { void preload().revealInFinder(f).catch(() => {}); }}>
                  <FileText aria-hidden /><span className="truncate">{basename(f)}</span>
                </Button>
              </Tooltip>
            </li>
          ))}
        </ul>
      ) : null}
      {words ? <Words text={words} /> : null}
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
  // ticket 1183 (UX-33): files sent with a message are `@/abs/path` lines; every message shows them as chips, never the raw path.
  if (/^@\/\S/m.test(text)) return <Mentions text={text} />;
  const folded = foldedLongText(text);
  if (folded) return <LongText text={text} shown={folded.shown} lines={folded.lines} />;
  return <Words text={text} />;
}
