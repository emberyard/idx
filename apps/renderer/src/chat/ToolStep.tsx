import { FINDINGS } from '@idx/protocol/config-findings';
import { plainMcpStep } from '@idx/protocol/job-failure';
import { CHANGED_FILES, DETAILS, FOLDS, HOOK_BLOCK, PERMISSION_ANSWER, QUIET_WORK, RENDERER, STEP_ROWS } from '#config';
import { tuned } from '../theme/prefs';
import { Check, Code, Copy, FilePen, FileText, Globe, ImageOff, type LucideIcon, PanelRight, Search, SquareTerminal, Wrench } from 'lucide-react';
import { createContext, useContext, useMemo, useRef, useState } from 'react';
import { useNow } from '../lib/useNow';
import { cn } from '../lib/cn';
import { useEditor } from '../lib/editor';
import { lineDiff, trimContext, type DiffLine } from '../panel/diff';
import { UnifiedLines } from '../panel/DiffLines';
import { Button, FOLD_HEADER, FoldChevron, IconButton, Reveal, StatusGlyph, Tooltip, Truncate, TruncatePath, useFold, Well } from '../ui';
import { commandTitle } from './commandTitle';
import { findingPlace, readFindings } from './findings';
import { FindingsList } from './FindingsList';
import { liveOutputNote, outputTail } from './liveOutput';
import { commandHint, markedExitCode, stepResult, type StepResult } from './stepResult';
import { LazyMarkdown as Markdown } from './LazyMarkdown';
import { useFindHidden } from '../ui/findReveal';
import { Disclosure } from './Disclosure';
import { Linkified } from '../links/Linkified';
import { WebLink } from './ChatLinks';
import { diffCounts } from '../panel/diff';
import { fileParts, projectRelative } from './paths';
import { STEP_GRID } from './stepGrid';
import { basename, fileUrl } from '../lib/fileUrl';
import { IMAGE_LOAD_FAILED } from './ImageChip';
import type { ToolCall } from './timeline';
import { useIdxOr } from '../store/context';

import {
  bashExit, bashHeadline, bashOutput, bashTitle, failureReason, reasonInLastLines, isBackgroundBash, retryReason, editPairs, EDIT_TOOLS, formatElapsed, keyValues, matchCount, previewText, readRange, SEARCH_TOOLS,
  closeOpenFence, collapseRepeats, resultFormat, searchLinks, type StepStatus, stepElapsed, stepStatus, str, todos, toolSummary, toolTitle, toolUseError, isPastChatTool, pastChatLine, pastChatCount,
} from './toolSteps';
import { plural } from '../lib/format';
import { QuietFailuresContext, useFoldDefault } from './detailLevel';
import { followToolDefault, useFollow } from './follow';
import { isHookDenied, parseHookDenial } from './hookBlock';
import { OpenChip, useMaybeChat } from '../details/OpenChip';
import type { ItemRef } from '../details/itemRef';
import { refOfCall } from '../details/itemKinds';
import { outputFacts } from '../details/outputFacts';


/*
 * ticket 64 (parity gap 8): one readable step per tool call, Claude Desktop style. A one-line header (tool, what it
 * worked on, a fact such as exit code / match count / +N −M, elapsed time, status), and a detail that opens on click:
 * output with "Show more", an inline diff for edits, key/value arguments for MCP and unknown tools (raw JSON one click
 * away). Errors open by default and read in the error colour.
 */

/** The project folder, so paths in steps read relative to it (Transcript provides it). */
export const ProjectRootContext = createContext('');
/** ticket 1656: the chat's CLI kind, so an open running command can say whether its output streams. */
export const ChatKindContext = createContext<string | undefined>(undefined);
/** Tool rows read at foreground/80 (design-language §8 "Tool rows"). */
const SOFT = 'text-muted-foreground';

const useRel = () => {
  const root = useContext(ProjectRootContext);
  return (p: string) => projectRelative(root, p);
};

/**
 * ticket 261: under a long output, in a chat: one Open full output chip (line count, exit code, the first failing line) instead of an
 * unbounded inline "Show more". The full text, search and copy live in Details.
 */
function OutputChip({ call }: { call: ToolCall }) {
  const item = refOfCall(call);
  const facts = outputFacts(call);
  if (!item || item.kind !== 'output') return null;
  const bits = [DETAILS.copy.outputChip(facts.lines), facts.exit !== null && facts.exit !== 0 ? `exit ${facts.exit}` : null].filter((x): x is string => x !== null);
  return (
    <div data-output-chip className="mt-1 flex min-w-0 flex-col gap-0.5">
      <div className="flex min-w-0 items-center gap-2">
        <OpenChip item={item} label={DETAILS.copy.openOutput}><PanelRight aria-hidden />{DETAILS.copy.openOutput}</OpenChip>
        <span className="min-w-0 truncate text-xs text-muted-foreground tabular-nums">{bits.join(' · ')}</span>
      </div>
      {facts.failing ? <p data-testid="output-chip-failing" className="truncate text-xs text-error-foreground">{facts.failing}</p> : null}
    </div>
  );
}

/** Long text in a well: the head, then "Show N more lines" (in a chat, `chipFor` swaps that for the Open chip). Errors read in the error colour. */
export function OutputBlock({ text: raw, error = false, label, lines = tuned('toolOutputLines'), chipFor, markdown = false, fromEnd = false }: { text: string; error?: boolean; label?: string | undefined; lines?: number; chipFor?: ToolCall | undefined; /** ticket 1599: the preview is the NEWEST lines (a result's last lines), not the first. */ fromEnd?: boolean; /** ticket 944: a result written as markdown (a web page, an MCP tool's text, a helper's reply) renders as markdown in the flow. */ markdown?: boolean }) {
  const chat = useMaybeChat();
  const [full, setFull] = useState(false);
  const text = useMemo(() => collapseRepeats(raw), [raw]);
  const { head, hiddenLines, cut } = useMemo(() => {
    if (!fromEnd) return previewText(text, lines, RENDERER.toolOutputPreviewChars);
    const all = text.split('\n');
    const tail = all.slice(-lines).join('\n');
    const tooLong = tail.length > RENDERER.toolOutputPreviewChars;
    return { head: tooLong ? tail.slice(-RENDERER.toolOutputPreviewChars) : tail, hiddenLines: Math.max(0, all.length - lines), cut: all.length > lines || tooLong };
  }, [text, lines, fromEnd]);
  const shown = full ? text.slice(0, RENDERER.toolOutputMaxChars) : head;
  const omitted = full && text.length > RENDERER.toolOutputMaxChars ? text.length - RENDERER.toolOutputMaxChars : 0;
  // ticket 1718: the part of a long output behind Show more is not in the page; find counts it and opens it for a match there.
  const outRef = useRef<HTMLDivElement>(null);
  useFindHidden(outRef, cut && !full, () => (fromEnd ? text.slice(0, Math.max(0, text.length - head.length)) : text.slice(head.length)), () => setFull(true));
  return (
    <div ref={outRef} data-output data-error={error || undefined} className="min-w-0">
      {label ? <p className="mb-1 text-xs text-muted-foreground">{label}</p> : null}
      {markdown && !error ? (
        // ticket 944: formatted, in the normal flow (no well, no inner scroll); the head is cut by lines like any output, with its fence closed.
        <div data-output-markdown className="min-w-0 rounded-md border border-border bg-card px-3 py-2">
          <Markdown text={closeOpenFence(shown)} />
          {omitted > 0 ? <p className="text-xs text-muted-foreground">… {plural(omitted, 'more character', 'more characters')} not shown</p> : null}
        </div>
      ) : (
        <Well as="pre" className={cn('whitespace-pre-wrap wrap-anywhere', error ? 'text-error-foreground' : 'text-muted-foreground')}>
          <Linkified text={shown} />
          {omitted > 0 ? `\n… ${plural(omitted, 'more character', 'more characters')} not shown` : null}
        </Well>
      )}
      {cut && chipFor && chat && refOfCall(chipFor)?.kind === 'output' ? <OutputChip call={chipFor} /> : cut ? (
        <Button size="sm" variant="quiet" className="mt-1" aria-expanded={full} onClick={() => setFull(!full)}>
          {full ? FOLDS.copy.showFewer : hiddenLines > 0 ? `Show ${plural(hiddenLines, 'more line', 'more lines')}` : FOLDS.copy.showMoreBare}
        </Button>
      ) : null}
    </div>
  );
}

/** Tool arguments as rows of name and value; "Raw JSON" swaps to the exact input. */
export function KeyValueView({ input }: { input: unknown }) {
  const [raw, setRaw] = useState(false);
  const rows = keyValues(input);
  return (
    <div data-kv className="min-w-0">
      {raw || rows.length === 0 ? (
        <OutputBlock text={JSON.stringify(input ?? {}, null, 2)} />
      ) : (
        <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
          {rows.map((r) => (
            <div key={r.key} className="contents">
              <dt className="text-muted-foreground">{r.key}</dt>
              <dd className="min-w-0">
                {r.long ? <OutputBlock text={r.value} /> : <span className={cn('type-code-inline wrap-anywhere', SOFT)}>{r.value}</span>}
              </dd>
            </div>
          ))}
        </dl>
      )}
      <Button size="sm" variant="quiet" className="mt-1" aria-pressed={raw} onClick={() => setRaw(!raw)}>{raw ? 'Formatted' : 'Raw JSON'}</Button>
    </div>
  );
}

/** A change of a couple of lines, with no unchanged context: it reads as a sentence, not a diff slab. */
export function isEditSentence(name: string, input: unknown): boolean {
  const lines = editLines(name, input);
  return lines !== null && lines.length > 0 && lines.length <= RENDERER.toolDiffSentenceLines && lines.every((l) => l.kind !== 'ctx');
}

/** An Edit / MultiEdit / Write as red/green rows (the Diff panel's tints), trimmed to the changes, with "Show more". */
export function EditDiff({ name, input, panel }: { name: string; input: unknown; /** ticket 1161: where a new file's diff continues; the preview ends in an "Open in panel" button instead of "Show more". */ panel?: ItemRef | null }) {
  const [full, setFull] = useState(false);
  const lines = useMemo(() => editLines(name, input), [name, input]);
  const inChat = useMaybeChat() !== null;
  const sentence = isEditSentence(name, input);
  // ticket 1161: a new file (a Write) is all additions, so a long one is a slab. It shows a short preview and the rest opens in the panel.
  const newFile = (name === 'Write' || name === 'NotebookEdit') && panel != null && inChat;
  const shown = lines === null ? [] : full || sentence ? lines : lines.slice(0, newFile ? RENDERER.newFileDiffPreviewLines : tuned('toolDiffLines'));
  const hidden = lines === null ? 0 : lines.length - shown.length;
  // ticket 1996: the lines past the preview are not in the page; find counts them and shows them all for a match there.
  const diffRef = useRef<HTMLDivElement>(null);
  useFindHidden(diffRef, hidden > 0, () => (lines ?? []).slice(shown.length).map((l) => l.text).join('\n'), () => setFull(true));
  if (lines === null) return <KeyValueView input={input} />;
  if (sentence) {
    return (
      <p data-edit-sentence className="type-code-inline">
        {lines.map((l, i) => (
          <span key={i} data-kind={l.kind} style={{ color: l.kind === 'add' ? 'var(--idx-diff-add)' : 'var(--idx-diff-del)' }}>
            {i > 0 ? '  ' : ''}{l.kind === 'add' ? '+' : '−'}{l.text}
          </span>
        ))}
      </p>
    );
  }
  return (
    <div ref={diffRef} data-edit-diff data-new-file={newFile || undefined} className="min-w-0">
      <Well flush className="overflow-x-auto overflow-y-hidden py-1">
        <UnifiedLines lines={shown} numbers={false} />
      </Well>
      {newFile && hidden > 0 && panel ? (
        <div className="mt-1 flex items-center gap-2">
          <OpenChip item={panel} label={DETAILS.copy.openInPanel}><PanelRight aria-hidden />{DETAILS.copy.openInPanel}</OpenChip>
          <span className="text-xs text-muted-foreground">{plural(hidden, 'more line', 'more lines')}</span>
        </div>
      ) : hidden > 0 || full ? (
        <Button size="sm" variant="quiet" className="mt-1" aria-expanded={full} onClick={() => setFull(!full)}>
          {full ? FOLDS.copy.showFewer : `Show ${plural(hidden, 'more line', 'more lines')}`}
        </Button>
      ) : null}
    </div>
  );
}

/** Diff rows for an edit call; null when the input is too large to diff inline (then the arguments show instead). */
export function editLines(name: string, input: unknown): DiffLine[] | null {
  const pairs = editPairs(name, input);
  const size = pairs.reduce((n, p) => n + p.before.split('\n').length + p.after.split('\n').length, 0);
  if (pairs.length === 0 || size > RENDERER.toolDiffMaxLines) return null;
  return pairs.flatMap((p, i) => {
    const rows = name === 'Write' || name === 'NotebookEdit'
      ? lineDiff('', p.after)
      : trimContext(lineDiff(p.before, p.after), RENDERER.toolDiffContextLines);
    const sep: DiffLine[] = i > 0 ? [{ kind: 'ctx', text: '…', oldNo: null, newNo: null }] : [];
    return [...sep, ...rows];
  });
}

/** The fact a step's header carries after its summary: exit code, range, match count, +N −M. */
function StepFact({ call }: { call: ToolCall }) {
  const { name, input, output, isError } = call;
  if (isPastChatTool(name)) {
    const n = /search/.test(name) ? pastChatCount(output) : null;
    return n ? <span data-count className="shrink-0 text-xs text-muted-foreground tabular-nums">{n}</span> : null;
  }
  if (name === 'Bash') {
    // ticket 392: a background call's result is "started", not a finished run: no exit code, no 0.0s.
    if (isBackgroundBash(input) && output !== null && !isError) return <span data-background-start className="shrink-0 text-xs text-muted-foreground">{QUIET_WORK.startedInBackground}</span>;
    const code = bashExit(output, isError);
    if (code === null || code === 0) return null;
    return <span data-exit={code} className="shrink-0 text-xs tabular-nums text-error-foreground">exit {code}</span>;
  }
  if (name === 'Read') {
    const range = readRange(input, output);
    return range ? <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{range}</span> : null;
  }
  if (SEARCH_TOOLS.includes(name)) {
    const n = matchCount(name, output, input);
    return n ? <span data-count className="shrink-0 text-xs text-muted-foreground tabular-nums">{n}</span> : null;
  }
  if (name === 'WebSearch') {
    const n = searchLinks(output, call.data).length;
    return n > 0 ? <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{plural(n, 'result')}</span> : null;
  }
  if (EDIT_TOOLS.includes(name)) {
    const lines = editLines(name, input);
    // The card says "this turn". The step says "this edit", so the two numbers are not the same total.
    if (!lines) return null;
    const { add, del } = diffCounts(lines);
    return (
      <span data-counts data-reveal-in="" title={CHANGED_FILES.thisEdit} className="shrink-0 text-xs tabular-nums">
        <span className="text-success-foreground">+{add}</span>{del > 0 ? <span className="ml-1 text-diff-del">−{del}</span> : null}
      </span>
    );
  }
  return null;
}

/**
 * A deny from the permission card comes back as the tool's error: the SDK's instruction to Claude plus the user's reason. The
 * step shows the reason in plain words (null: not a deny from the card; '' : denied with no reason).
 */
export function deniedReason(output: string): string | null {
  const t = output.trim();
  if (t === PERMISSION_ANSWER.denyDefault) return '';
  const at = t.indexOf(PERMISSION_ANSWER.denyReasonPrefix);
  return at < 0 ? null : t.slice(at + PERMISSION_ANSWER.denyReasonPrefix.length).trim();
}

const deniedLine = (reason: string): string => (reason ? `You denied this: ${reason}` : 'You denied this.');

/** ticket 392: a Bash command behind a "Command" fold with Copy; closed until asked for. */
export function CommandSection({ command }: { command: string }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const copy = () => { void navigator.clipboard.writeText(command).then(() => setCopied(true), () => setCopied(false)); };
  return (
    <div data-reveal-group="" data-command-section className="group/cmd min-w-0">
      <div className="flex items-center gap-1">
        <Button variant="quiet" size="sm" aria-expanded={open} onClick={() => setOpen(!open)} className={cn('justify-start font-normal text-muted-foreground min-w-0', STEP_GRID.button)}>
          <FoldChevron open={open} className={STEP_GRID.chevron} /><span>{QUIET_WORK.commandLabel}</span>
        </Button>
        <Button data-reveal="" size="sm" variant="quiet" aria-label={QUIET_WORK.copyCommand} onClick={copy} onBlur={() => setCopied(false)} className="transition-quick">
          {copied ? <Check /> : <Copy />}{copied ? QUIET_WORK.copiedCommand : null}
        </Button>
      </div>
      {open ? <div className={STEP_GRID.body}><OutputBlock text={`$ ${command}`} lines={QUIET_WORK.commandPreviewLines} /></div> : null}
    </div>
  );
}

/** ticket 1599: the one mark of a finished command: calm tick (passed), red cross (failed), hollow ring (result not known). Never a tick for "not known". */
export function ResultMark({ result, className }: { result: StepResult; className?: string }) {
  const label = STEP_ROWS.marks[result];
  const mark = result === 'unknown' ? <StatusGlyph kind="idle" hollow label={label} /> : <StatusGlyph kind={result === 'passed' ? 'done' : 'error'} label={label} />;
  return <span data-result-mark={result} className={cn('inline-flex size-icon shrink-0 items-center justify-center', className)}>{mark}</span>;
}

/**
 * ticket 1599: an opened command step or job in three labelled parts: What ran (the command, once, as plain preformatted text: it never goes
 * through the Markdown renderer), Result (passed, failed with its exit code, or not known) and Last lines (the tail of what it printed).
 */
export function StepParts({ command, result, code, reason, output, chipFor, unknownWhy = false, underHead = false }: { /** ticket 1895: the row above already says the result and its reason: what it printed comes first, then the command, each once. */ underHead?: boolean; command: string | null; result: StepResult; code: number | null; reason?: string | null | undefined; output: string; chipFor?: ToolCall | undefined; unknownWhy?: boolean }) {
  const resultText = result === 'passed' ? STEP_ROWS.result.passed : result === 'failed' ? STEP_ROWS.result.failed(code) : STEP_ROWS.result.unknown;
  const tail = output.trim() === '' ? '' : output.trimEnd();
  const label = 'mb-1 text-xs text-muted-foreground';
  const ran = command ? <div data-part="what-ran"><OutputBlock label={STEP_ROWS.parts.whatRan} text={command} lines={QUIET_WORK.commandPreviewLines} /></div> : null;
  const printed = tail.trim() !== '' ? <div data-part="last-lines"><OutputBlock label={STEP_ROWS.parts.lastLines} text={tail} fromEnd error={result === 'failed'} {...(chipFor ? { chipFor } : {})} lines={QUIET_WORK.stepWellLines} /></div> : null;
  if (underHead && result !== 'unknown') return <div data-step-parts className="flex min-w-0 flex-col gap-2">{result === 'failed' ? <>{printed}{ran}</> : <>{ran}{printed}</>}</div>;
  return (
    <div data-step-parts className="flex min-w-0 flex-col gap-2">
      {ran}
      <div data-part="result">
        <p className={label}>{STEP_ROWS.parts.result}</p>
        <p data-step-result={result} className={cn('type-ui', result === 'failed' ? 'text-danger-text' : 'text-foreground')}>
          {resultText}{result === 'failed' && reason ? <span className="text-muted-foreground">{` \u00b7 ${reason}`}</span> : null}
          {result === 'unknown' && unknownWhy ? <span className="text-muted-foreground">{` \u00b7 ${STEP_ROWS.result.unknownWhy}`}</span> : null}
        </p>
      </div>
      {printed}
    </div>
  );
}

/** ticket 1599: a finished Bash step's result, from its exit code, else from the failure markers in its output. A background start has no result yet. */
export function bashStepResult(call: Pick<ToolCall, 'input' | 'output' | 'isError'>): { result: StepResult; code: number | null } {
  const background = isBackgroundBash(call.input) && call.output !== null && !call.isError;
  const exit = background ? null : bashExit(call.output, call.isError);
  const code = exit ?? markedExitCode(call.output ?? '');
  // An error with no readable code is a failure the CLI itself reported.
  const result = exit === null && call.isError ? 'failed' : stepResult({ exitCode: exit, text: bashOutput(call.output) });
  return { result, code: result === 'failed' ? code : null };
}

/** The text `ToolDetail` draws for a call, piece by piece (its long parts register their own rest with Find). Keep the two in step. */
function drawnWords(call: ToolCall): string[] {
  const { name, input } = call;
  const output = call.output ?? '';
  const err = call.isError && call.output !== null;
  const unrun = err ? toolUseError(output) : null;
  if (unrun !== null) return [unrun];
  if (err && isHookDenied(call)) return [parseHookDenial(output)?.message ?? ''];
  const denied = err ? deniedReason(output) : null;
  const result = denied !== null ? deniedLine(denied) : output;
  if (name === 'Bash') return [(str(input, 'command') ?? '').trim(), bashOutput(call.output)];
  if (EDIT_TOOLS.includes(name)) {
    const given = editLines(name, input)?.map((l) => l.text) ?? keyValues(input).map((r) => r.value);
    return [...given, err ? result : ''];
  }
  if (name === 'WebFetch') return [str(input, 'prompt') ?? '', result];
  if (name === 'ExitPlanMode') return [str(input, 'plan') ?? '', err ? result : ''];
  if (name === 'TodoWrite') return todos(input).map((t) => t.content);
  if (name === 'WebSearch' && !err) {
    const links = searchLinks(call.output, call.data).slice(0, RENDERER.toolSearchLinksShown);
    if (links.length > 0) return links.flatMap((l) => [l.title, hostOf(l.url)]);
  }
  const findings = name === FINDINGS.tool && !err ? readFindings(input) : null;
  if (findings) return findings.flatMap((f) => [f.title, findingPlace(f), f.failure]);
  if (name === 'Read' || name === 'WebSearch' || SEARCH_TOOLS.includes(name)) return [result];
  return [...keyValues(input).map((r) => r.value), result];
}

/**
 * ticket 1962: the words of a step that Find counts while the step is closed: what opening it draws (a command, the lines of an edit, other
 * arguments, what it printed), so every counted match can be shown. A thing the person knows ran is found even though it is not on screen.
 */
export const foundText = (call: ToolCall): string => drawnWords(call).filter(Boolean).join('\n');

/** What opens under a step. */
export function ToolDetail({ call, status }: { call: ToolCall; status: StepStatus }) {
  const { name, input, output, isError } = call;
  const kind = useContext(ChatKindContext);
  const rel = useRel();
  const err = status === 'error';
  const denied = err && output !== null ? deniedReason(output) : null;
  // ticket 222: a call that never ran (the CLI's tool_use_error): the tool's own words, calm, not an error of the chat.
  const unrun = err && output !== null ? toolUseError(output) : null;
  if (unrun !== null) return <OutputBlock text={unrun} label={QUIET_WORK.toolFailedDetailLabel} />;
  // ticket 313: the user's own hook said no: who, in plain words, and the hook's message.
  const hook = err && isHookDenied(call) ? parseHookDenial(output) : null;
  if (hook) {
    return (
      <div data-hook-blocked className="flex flex-col gap-1">
        <p className="text-xs text-muted-foreground">{HOOK_BLOCK.copy.source(hook.event, hook.tool ?? name, hook.file)}</p>
        {hook.message ? <OutputBlock text={hook.message} label={HOOK_BLOCK.copy.messageLabel} /> : null}
      </div>
    );
  }
  // ticket 271: when the pictures are shown as thumbnails, the "[image]" placeholder lines are not text worth showing.
  const shownOutput = output !== null && call.images && call.images.length > 0 ? output.replace(/^\[image\]$/gm, '').trim() : output;
  const result = denied !== null
    ? <p data-denied className="text-xs text-error-foreground">{deniedLine(denied)}</p>
    : shownOutput !== null && shownOutput.trim() !== '' ? <OutputBlock text={shownOutput} error={err} {...(err ? { label: 'Error' } : {})} chipFor={call} markdown={resultFormat(name, shownOutput) === 'markdown'} /> : null;
  if (name === 'Bash') {
    const out = bashOutput(output);
    // ticket 1259 polish: while it runs, the row above already names the command; the well shows only what it has printed so far.
    // ticket 1656: a CLI that streams shows the newest lines; the others say plainly that the output arrives when the command ends.
    if (status === 'running') {
      const shown = out.trim() !== '' ? out : call.partial ?? '';
      return shown.trim() === ''
        ? <p data-live-output-note className="text-xs text-muted-foreground">{liveOutputNote(kind)}</p>
        : <OutputBlock text={outputTail(shown)} fromEnd chipFor={call} lines={QUIET_WORK.stepWellLines} />;
    }
    const { result, code } = bashStepResult(call);
    // ticket 1599: What ran (once), Result, Last lines. No fold inside the open step.
    return <StepParts underHead command={(str(input, 'command') ?? '').trim() || null} result={result} code={code} reason={result === 'failed' ? failureReason(output) : null} output={out} chipFor={call} unknownWhy={isBackgroundBash(input)} />;
  }
  if (EDIT_TOOLS.includes(name)) return <div className="flex flex-col gap-2"><EditDiff name={name} input={input} panel={refOfCall(call)} />{err ? result : null}</div>;
  if (name === 'Read') return result ?? (call.images && call.images.length > 0 ? null : <p className="text-xs text-muted-foreground">{output === null ? 'Reading…' : 'Empty'}</p>);
  if (name === 'WebSearch') {
    const links = searchLinks(output, call.data).slice(0, RENDERER.toolSearchLinksShown);
    return links.length > 0 && !err ? (
      <ul className="flex flex-col gap-1 text-sm">
        {links.map((l) => (
          <li key={l.url} className="min-w-0 truncate"><span className={SOFT}><WebLink url={l.url}>{l.title}</WebLink></span> <span className="text-muted-foreground">{hostOf(l.url)}</span></li>
        ))}
      </ul>
    ) : result;
  }
  if (name === 'WebFetch') {
    const prompt = str(input, 'prompt');
    return <div className="flex flex-col gap-2">{prompt ? <p className="text-sm text-muted-foreground">{prompt}</p> : null}{result}</div>;
  }
  if (name === 'ExitPlanMode') {
    const plan = str(input, 'plan');
    return <div className="flex flex-col gap-2">{plan ? <div className="text-sm"><Markdown text={plan} /></div> : null}{err ? result : null}</div>;
  }
  if (name === 'TodoWrite') {
    return (
      <ul className="flex flex-col gap-0.5 text-sm">
        {todos(input).map((t, i) => (
          <li key={i} data-todo={t.status} className={cn(t.status === 'completed' || t.status === 'cancelled' ? 'text-muted-foreground line-through' : SOFT)}>
            {t.status === 'completed' ? '☑' : t.status === 'in_progress' ? '▸' : t.status === 'cancelled' ? '⊘' : t.status === 'blocked' ? '◌' : '☐'} {t.content}
          </li>
        ))}
      </ul>
    );
  }
  const findings = name === FINDINGS.tool && !err ? readFindings(input) : null;
  if (findings) return <FindingsList findings={findings} />;
  const path = str(input, 'path');
  if (SEARCH_TOOLS.includes(name)) return result ?? (path ? <p className="text-xs text-muted-foreground">in {rel(path)}</p> : null);
  // MCP, Agent, AskUserQuestion and anything else: arguments as key/value, then the result.
  return (
    <div className="flex flex-col gap-2">
      <KeyValueView input={input} />
      {result}
      {isError && !result ? <p className="text-xs text-error-foreground">Failed</p> : null}
    </div>
  );
}

const hostOf = (url: string): string => {
  try { return new URL(url).host; } catch { return ''; }
};


/** Open the file a Read / Edit / Write step touched, in the user's editor. */
function OpenFile({ path }: { path: string }) {
  const editor = useEditor();
  return (
    <Tooltip label={`Open in ${editor.label}`}>
      <IconButton label={`Open ${path} in ${editor.label}`} size="xs" variant="quiet" onClick={() => editor.open(path)}><Code /></IconButton>
    </Tooltip>
  );
}

const FILE_TOOLS: readonly string[] = ['Read', ...EDIT_TOOLS];

/**
 * ticket 271: pictures a tool returned (a Read of a PNG, a screenshot), as thumbnails under the step even while it is closed; one opens in
 * Details at full size (fit, zoom). The files live in the app's image folder, so they survive a restart and a changed original.
 */
/** One picture a step returned: a fixed tile, reserved before the file loads (nothing below moves), cropped from the top like a screenshot; a file that cannot load is a quiet tile with its name. */
function StepPicture({ path, alt }: { path: string; alt: string }) {
  const [missing, setMissing] = useState(false);
  if (missing) {
    return (
      <span data-image-missing title={IMAGE_LOAD_FAILED} className="flex aspect-[3/2] w-[calc(var(--idx-size-sent-thumb)*1.5)] flex-col items-center justify-center gap-1 rounded-lg border border-border bg-well p-2 text-center text-xs text-muted-foreground">
        <ImageOff aria-hidden className="size-icon shrink-0" />
        <span className="line-clamp-2 break-all">{basename(alt)}</span>
      </span>
    );
  }
  return <img src={fileUrl(path)} alt={alt} loading="lazy" decoding="async" onError={() => setMissing(true)} className="block aspect-[3/2] w-[calc(var(--idx-size-sent-thumb)*1.5)] rounded-lg border border-border bg-well object-cover object-top transition-quick hover:border-muted-foreground/50" />;
}

export function ToolImages({ call, className = STEP_GRID.body }: { call: ToolCall; className?: string }) {
  const rel = useRel();
  const chat = useMaybeChat();
  if (!call.images || call.images.length === 0) return null;
  const what = str(call.input, 'file_path') ?? str(call.input, 'url') ?? call.name;
  const picture = (path: string) => <StepPicture path={path} alt={rel(what)} />;
  return (
    <ul data-tool-images aria-label="Pictures from this step" className={cn('mb-1 flex min-w-0 flex-wrap items-start gap-2 pt-1', className)}>
      {call.images.map((img, i) => (
        <li key={img.path} className="min-w-0 shrink-0">
          {chat ? (
            <OpenChip bare item={{ kind: 'file', id: img.path }} label={`${DETAILS.copy.openIn}: ${rel(what)}${call.images!.length > 1 ? ` (${i + 1} of ${call.images!.length})` : ''}`}>{picture(img.path)}</OpenChip>
          ) : picture(img.path)}
        </li>
      ))}
    </ul>
  );
}

/** The elapsed label owns the clock. A parent that passes `now` (tests, a frozen frame) wins; a live row with now 0 ticks only this span. */
function StepClock({ call, status, now }: { call: ToolCall; status: StepStatus; now: number }) {
  const own = status === 'running' && now <= 0;
  const clock = useNow(own && call.startedAt !== undefined ? RENDERER.clockTickMs : 0);
  const elapsed = stepElapsed(call, status, own ? clock : now);
  if (elapsed === null || elapsed < RENDERER.toolElapsedHideBelowMs) return null;
  return <span data-elapsed className="ml-auto shrink-0 pl-2 text-xs tabular-nums text-subtle-foreground">{formatElapsed(elapsed)}</span>;
}

/** A step's icon: what kind of work it was. */
function stepIcon(name: string): LucideIcon {
  if (name === 'Bash') return SquareTerminal;
  if (name === 'Read') return FileText;
  if (EDIT_TOOLS.includes(name)) return FilePen;
  if (name === 'Grep' || name === 'Glob' || name === 'LS' || name === 'WebSearch') return Search;
  if (name === 'WebFetch') return Globe;
  return Wrench;
}

/** The step's detail after its label: the command, path, pattern or address in mono; anything else in plain words. */
function stepDetail(call: ToolCall, rel: (p: string) => string): { text: string; full: string; mono: boolean; path?: true } {
  const { name, input } = call;
  if (name === 'Bash') {
    const cmd = (str(input, 'command') ?? '').trim();
    return { text: bashHeadline(input), full: cmd, mono: true };
  }
  const path = str(input, 'file_path') ?? str(input, 'notebook_path');
  if (path) return { text: rel(path), full: rel(path), mono: true, path: true };
  if (name === 'Grep' || name === 'Glob') {
    const where = str(input, 'path');
    const pattern = str(input, 'pattern') ?? '';
    return { text: where ? `${pattern}  ${rel(where)}` : pattern, full: pattern, mono: true };
  }
  if (name === 'WebFetch') { const url = str(input, 'url') ?? ''; return { text: url.replace(/^https?:\/\//, ''), full: url, mono: true }; }
  const words = isPastChatTool(name) ? pastChatLine(name, input, call.output) : toolSummary(name, input, rel);
  return { text: words, full: words, mono: false };
}

/** The running step in the present tense, one line, for a folded work row ("Running pnpm test"); null when nothing runs. */
export function liveStepText(call: ToolCall): string {
  // an MCP tool is one plain line ("Waiting for a chat to finish", "Using <server> tool"), never its id or arguments.
  const plain = plainMcpStep(call.name);
  if (plain) return plain;
  const verb = QUIET_WORK.stepVerbNow[call.name as keyof typeof QUIET_WORK.stepVerbNow] ?? toolTitle(call.name, call.input);
  const d = stepDetail(call, (p) => p.split('/').slice(-2).join('/'));
  return d.text ? `${verb} ${d.text}` : verb;
}

export function ToolStep({ call, live, now }: { call: ToolCall; live: boolean; now: number }) {
  const status = stepStatus(call, live);
  // ticket 222: a call that never ran is a quiet "Tool call failed, retried" row, closed until clicked.
  const unrun = status === 'error' && toolUseError(call.output) !== null;
  // ticket 313: a call the user's own hook refused is "blocked", a calm word, not a failure.
  const blocked = status === 'error' && isHookDenied(call);
  // The default follows the live status (a step that fails while streaming opens itself); the user's click wins from then on and is
  // remembered per chat under the tool_use id (the same id the detail panel uses).
  const failedStep = status === 'error' && !unrun && !blocked;
  // ticket 1161: one line per step (verb, target, +N −M). An edit's lines, even a two-line one, wait behind the click (they open by default only at Everything).
  const levelOpen = useFoldDefault('tool', { failed: failedStep });
  // ticket 400 (Labs Follow mode): in the running block only the followed step opens by itself; a failed one stays open.
  // ticket 1877: a failed step kept in view beside a closed turn is one line, so the level's own "failed opens" does not apply there.
  const quietFailure = useContext(QuietFailuresContext) && failedStep;
  const followed = followToolDefault(useFollow(), call.id, levelOpen);
  const fold = useFold(call.id, quietFailure ? followed && levelOpen : failedStep || followed);
  // ticket 1259 polish: a running command with nothing printed yet has nothing to show under it, so it does not read as open.
  // A running shell command opens to its tail or to the plain note; any other running step with nothing to show stays closed.
  const open = fold.open && !(status === 'running' && call.name !== 'Bash' && (call.output === null || call.output.trim() === ''));
  // ticket 1718: a closed step's output is not in the page; find counts it from the stored result and opens this step for a match in it.
  const stepRef = useRef<HTMLDivElement>(null);
  useFindHidden(stepRef, !open && foundText(call).trim() !== '', () => foundText(call), () => { if (!fold.open) fold.toggle(); });
  const rel = useRel();
  const detailsItem = useMemo(() => refOfCall(call), [call.name, call.input, call.output, call.isError]); // eslint-disable-line react-hooks/exhaustive-deps
  const bash = call.name === 'Bash' ? bashTitle(call.input) : null;
  const running = status === 'running';
  // ticket 1925: the step the approval card asks about has not run: it says it waits, with no running clock.
  const waiting = useIdxOr((s) => running && Object.values(s.permissions).some((list) => list.some((p) => p.toolUseId === call.id)), false);
  const verbs = running ? QUIET_WORK.stepVerbNow : QUIET_WORK.stepVerb;
  const verb = verbs[call.name as keyof typeof verbs] ?? toolTitle(call.name, call.input);
  // ticket 392: what was retried and why, in the header (the tool's own words, one line); the full text stays in the detail.
  const retriedText = unrun ? [call.name === 'Bash' ? bash?.title : toolSummary(call.name, call.input, rel), QUIET_WORK.toolRetried(retryReason(call.output))].filter(Boolean).join(' · ') : '';
  const reason = status === 'error' && !unrun && !blocked && call.name === 'Bash' ? failureReason(call.output) : null;
  const filePath = FILE_TOOLS.includes(call.name) ? str(call.input, 'file_path') ?? str(call.input, 'notebook_path') : null;
  // One line per step: label (secondary ink, past tense when done, present while running) and the detail in mono primary ink.
  const detail = stepDetail(call, rel);
  const Icon = stepIcon(call.name);
  const failed = status === 'error' && !unrun && !blocked;
  // ticket 1599: a finished shell step reads [mark] [plain name] [time]; the raw command is never the title (the agent's own description is).
  const plainBash = call.name === 'Bash' && !running && !unrun && !blocked;
  const bashResult = bashStepResult(call);
  const bgJob = isBackgroundBash(call.input);
  const bgUnknown = plainBash && bashResult.result === 'unknown';
  // ticket 1656: with no description from the agent the name comes from the command itself (setup like `cd X &&` skipped), so it is never only the first word.
  const named = bash?.described || bgJob ? null : commandTitle(str(call.input, 'command') ?? '');
  const plainName = bash?.described ? bash.title : bgJob ? STEP_ROWS.ranBackgroundJob : named ?? STEP_ROWS.ranCommand;
  const hint = named !== null ? '' : commandHint(str(call.input, 'command') ?? '');
  const head = (
    <>
      {/* ticket 1259 polish: a running step keeps its still icon in primary ink. The live line under the thread ("Working · 13s") is the
          turn's one moving mark; a spinner here as well was a second. */}
      {running ? <Icon aria-label="Running" role="img" data-running className={cn(STEP_GRID.icon, 'text-foreground')} />
        : plainBash ? <ResultMark result={bashResult.result} />
        : <Icon aria-hidden data-step-icon className={cn(STEP_GRID.icon, failed ? 'text-error-foreground' : 'text-muted-foreground')} />}
      {plainBash ? <><span data-step-label className="type-ui min-w-0 shrink truncate text-muted-foreground group-hover/step:text-foreground">{plainName}</span>{hint ? <span data-tool-summary className="type-meta min-w-0 truncate text-subtle-foreground">{hint}</span> : null}{bgUnknown ? <span data-result-words className="shrink-0 text-xs text-muted-foreground">{STEP_ROWS.marks.unknown.toLowerCase()}</span> : null}</> : null}
      {plainBash ? null : <span data-step-label className="type-ui shrink-0 text-muted-foreground">{unrun ? toolTitle(call.name, call.input) : waiting ? QUIET_WORK.stepWaiting : verb}</span>}
      {plainBash ? null : unrun ? <span data-tool-summary className="type-ui min-w-0 truncate text-muted-foreground">{retriedText}</span>
        : detail.path ? <span data-tool-summary className="flex min-w-0"><TruncatePath path={detail.text} className="type-code min-w-0 text-muted-foreground group-hover/step:text-foreground" /></span>
        : detail.mono ? <span data-tool-summary title={detail.full} className="type-code min-w-0 truncate text-muted-foreground group-hover/step:text-foreground">{detail.text}</span>
          : <span data-tool-summary title={detail.full} className="type-ui min-w-0 truncate text-muted-foreground group-hover/step:text-foreground">{detail.text}</span>}
      {plainBash ? (bashResult.result === 'failed' ? <span data-failed className="shrink-0 text-xs text-danger-text">{STEP_ROWS.result.failed(bashResult.code)}</span> : null) : <StepFact call={call} />}
      {!plainBash && failed && bashExit(call.output, call.isError) === null ? <span data-failed className="shrink-0 text-xs text-error-foreground">failed</span> : null}
      {blocked ? <span data-blocked className="shrink-0 text-xs text-muted-foreground">{HOOK_BLOCK.copy.blocked.toLowerCase()}</span> : null}
      <Reveal shown={open} className={STEP_GRID.icon}><FoldChevron open={open} className="text-muted-foreground" /></Reveal>
      {/* A live row passes now 0, so the step keeps its own clock (StepClock) and a running tool still shows its time. */}
      {waiting ? null : <StepClock call={call} status={status} now={now} />}
    </>
  );
  const headButton = <button {...fold.buttonProps} className={cn(FOLD_HEADER, 'min-h-control-sm min-w-0 flex-1 rounded-md', STEP_GRID.row)}>{head}</button>;
  return (
    <div ref={stepRef} data-reveal-group="" data-tool-step={call.name} data-status={unrun ? 'retried' : blocked ? 'blocked' : status} className="group/step min-w-0">
      <div className="relative flex min-w-0 items-center rounded-md hover:bg-hover">
        {bash?.described ? <Tooltip label={bash.title} className="flex min-w-0 flex-1">{headButton}</Tooltip> : headButton}
        {/* ticket 1177 T4: the row's actions show on hover or focus only (opacity, so nothing reflows). */}
        {filePath || detailsItem ? (
          // Over the row's right end (where its time sits) so every step's time stays in one column; shown on hover or focus.
          <span data-reveal="" data-step-actions className="absolute inset-y-0 right-0 flex items-center gap-1 rounded-md bg-hover pl-1 pr-1 transition-quick">
            {filePath ? <OpenFile path={filePath} /> : null}
            {detailsItem ? <OpenChip item={detailsItem} /> : null}
          </span>
        ) : null}
      </div>
      {/* Closed, a failed step says why in one line; open, its well shows the output. ticket 1499: a failed step opens by itself, and when its
          last lines do not hold the error, the reason line stays so the error is on screen once. */}
      {reason && (!open || !reasonInLastLines(bashOutput(call.output), reason, QUIET_WORK.stepWellLines, RENDERER.toolOutputPreviewChars)) ? <Truncate text={reason} data-failure-reason className={cn('mb-1 block text-xs text-error-foreground', STEP_GRID.body)} /> : null}
      <ToolImages call={call} />
      {/* What the step opens starts on the label column: a command and its output in one well, a diff, a list of links. */}
      <Disclosure open={open}><div {...fold.panelProps} data-step-output className={cn('mb-1 mt-0.5 min-w-0', STEP_GRID.body)}><ToolDetail call={call} status={status} /></div></Disclosure>
    </div>
  );
}
