import { CHANGED_FILES, DETAILS, FOLDS, HOOK_BLOCK, PERMISSION_ANSWER, QUIET_WORK, RENDERER } from '#config';
import { tuned } from '../theme/prefs';
import { Check, Code, Copy, ImageOff, PanelRight } from 'lucide-react';
import { createContext, useContext, useMemo, useState } from 'react';
import { useNow } from '../lib/useNow';
import { cn } from '../lib/cn';
import { useEditor } from '../lib/editor';
import { lineDiff, trimContext, type DiffLine } from '../panel/diff';
import { UnifiedLines } from '../panel/DiffLines';
import { Button, FOLD_HEADER, FoldChevron, IconButton, StatusGlyph, Tooltip, Truncate, useFold } from '../ui';
import { LazyMarkdown as Markdown } from './LazyMarkdown';
import { Disclosure } from './Disclosure';
import { Linkified } from '../links/Linkified';
import { WebLink } from './ChatLinks';
import { diffCounts } from '../panel/diff';
import { fileParts, projectRelative } from './paths';
import { STEP_GRID } from './stepGrid';
import { basename, fileUrl } from '../lib/fileUrl';
import { IMAGE_LOAD_FAILED } from './ImageChip';
import type { ToolCall } from './timeline';

import {
  bashExit, bashOutput, bashTitle, failureReason, isBackgroundBash, retryReason, editPairs, EDIT_TOOLS, formatElapsed, keyValues, matchCount, previewText, readRange, SEARCH_TOOLS,
  closeOpenFence, collapseRepeats, resultFormat, searchLinks, type StepStatus, stepElapsed, stepStatus, str, todos, toolSummary, toolTitle, toolUseError, isPastChatTool, pastChatLine, pastChatCount,
} from './toolSteps';
import { plural } from '../lib/format';
import { useFoldDefault } from './detailLevel';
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
export function OutputBlock({ text: raw, error = false, label, lines = tuned('toolOutputLines'), chipFor, markdown = false }: { text: string; error?: boolean; label?: string | undefined; lines?: number; chipFor?: ToolCall | undefined; /** ticket 944: a result written as markdown (a web page, an MCP tool's text, a helper's reply) renders as markdown in the flow. */ markdown?: boolean }) {
  const chat = useMaybeChat();
  const [full, setFull] = useState(false);
  const text = useMemo(() => collapseRepeats(raw), [raw]);
  const { head, hiddenLines, cut } = useMemo(() => previewText(text, lines, RENDERER.toolOutputPreviewChars), [text, lines]);
  const shown = full ? text.slice(0, RENDERER.toolOutputMaxChars) : head;
  const omitted = full && text.length > RENDERER.toolOutputMaxChars ? text.length - RENDERER.toolOutputMaxChars : 0;
  return (
    <div data-output data-error={error || undefined} className="min-w-0">
      {label ? <p className="mb-1 text-xs text-muted-foreground">{label}</p> : null}
      {markdown && !error ? (
        // ticket 944: formatted, in the normal flow (no well, no inner scroll); the head is cut by lines like any output, with its fence closed.
        <div data-output-markdown className="min-w-0 rounded-md border border-border bg-card px-3 py-2">
          <Markdown text={closeOpenFence(shown)} />
          {omitted > 0 ? <p className="text-xs text-muted-foreground">… {plural(omitted, 'more character', 'more characters')} not shown</p> : null}
        </div>
      ) : (
        <pre className={cn(
          // ticket 1175 (polish X1): the output is a well by class (the global dark rule that painted every pre black is gone): 12 px of text inset, radius md.
          'rounded-md bg-well px-3 py-2 whitespace-pre-wrap wrap-anywhere type-code',
          error ? 'border border-well-border text-error-foreground' : 'text-muted-foreground',
        )}>
          <Linkified text={shown} />
          {omitted > 0 ? `\n… ${plural(omitted, 'more character', 'more characters')} not shown` : null}
        </pre>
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
  if (lines === null) return <KeyValueView input={input} />;
  const sentence = isEditSentence(name, input);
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
  // ticket 1161: a new file (a Write) is all additions, so a long one is a slab. It shows a short preview and the rest opens in the panel.
  const inChat = useMaybeChat() !== null;
  const newFile = (name === 'Write' || name === 'NotebookEdit') && panel != null && inChat;
  const shown = full ? lines : lines.slice(0, newFile ? RENDERER.newFileDiffPreviewLines : tuned('toolDiffLines'));
  const hidden = lines.length - shown.length;
  return (
    <div data-edit-diff data-new-file={newFile || undefined} className="min-w-0">
      <div className="overflow-x-auto overflow-y-hidden rounded-md border border-well-border bg-well py-1 type-code text-well-foreground">
        <UnifiedLines lines={shown} numbers={false} />
      </div>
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
    const n = searchLinks(output).length;
    return n > 0 ? <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{plural(n, 'result')}</span> : null;
  }
  if (EDIT_TOOLS.includes(name)) {
    const lines = editLines(name, input);
    // The card says "this turn". The step says "this edit", so the two numbers are not the same total.
    if (!lines) return null;
    const { add, del } = diffCounts(lines);
    return (
      <span data-counts title={CHANGED_FILES.thisEdit} className="hidden shrink-0 text-xs tabular-nums group-hover/step:inline group-focus-within/step:inline">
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

/** ticket 392: a Bash command behind a "Command" fold with Copy; closed until asked for. */
export function CommandSection({ command }: { command: string }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const copy = () => { void navigator.clipboard.writeText(command).then(() => setCopied(true), () => setCopied(false)); };
  return (
    <div data-command-section className="group/cmd min-w-0">
      <div className="flex items-center gap-1">
        <Button variant="quiet" size="sm" aria-expanded={open} onClick={() => setOpen(!open)} className={cn('justify-start font-normal text-muted-foreground min-w-0', STEP_GRID.button)}>
          <FoldChevron open={open} className={STEP_GRID.chevron} /><span>{QUIET_WORK.commandLabel}</span>
        </Button>
        <Button size="sm" variant="quiet" aria-label={QUIET_WORK.copyCommand} onClick={copy} onBlur={() => setCopied(false)} className="opacity-0 transition-quick group-hover/cmd:opacity-100 group-focus-within/cmd:opacity-100">
          {copied ? <Check /> : <Copy />}{copied ? QUIET_WORK.copiedCommand : null}
        </Button>
      </div>
      {open ? <div className={STEP_GRID.body}><OutputBlock text={`$ ${command}`} lines={QUIET_WORK.commandPreviewLines} /></div> : null}
    </div>
  );
}

/** What opens under a step. */
export function ToolDetail({ call, status }: { call: ToolCall; status: StepStatus }) {
  const { name, input, output, isError } = call;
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
    ? <p data-denied className="text-xs text-error-foreground">{denied ? `You denied this: ${denied}` : 'You denied this.'}</p>
    : shownOutput !== null && shownOutput.trim() !== '' ? <OutputBlock text={shownOutput} error={err} {...(err ? { label: 'Error' } : {})} chipFor={call} markdown={resultFormat(name, shownOutput) === 'markdown'} /> : null;
  if (name === 'Bash') {
    const out = bashOutput(output);
    const title = bashTitle(input);
    return (
      <div className="flex flex-col gap-2">
        {/* ticket 392: the title is in the header; the command is behind "Command" (never printed twice) and a one-line command that IS the header is not repeated. */}
        {title.showCommand ? <CommandSection command={str(input, 'command') ?? ''} /> : null}
        {out.trim() !== '' ? <OutputBlock text={out} error={err} {...(err ? { label: 'Output · failed' } : {})} chipFor={call} /> : null}
      </div>
    );
  }
  if (EDIT_TOOLS.includes(name)) return <div className="flex flex-col gap-2"><EditDiff name={name} input={input} panel={refOfCall(call)} />{err ? result : null}</div>;
  if (name === 'Read') return result ?? (call.images && call.images.length > 0 ? null : <p className="text-xs text-muted-foreground">{output === null ? 'Reading…' : 'Empty'}</p>);
  if (name === 'WebSearch') {
    const links = searchLinks(output).slice(0, RENDERER.toolSearchLinksShown);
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

/** The first word of a step's description and the rest of it. */
function splitLead(title: string): { lead: string; rest: string } {
  const at = title.indexOf(' ');
  return at < 0 ? { lead: title, rest: '' } : { lead: title.slice(0, at), rest: title.slice(at) };
}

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
  if (elapsed === null) return null;
  return <span data-elapsed className="shrink-0 text-xs text-subtle-foreground tabular-nums">{formatElapsed(elapsed)}</span>;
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
  const fold = useFold(call.id, failedStep || followToolDefault(useFollow(), call.id, levelOpen));
  const open = fold.open;
  const rel = useRel();
  const elapsed = stepElapsed(call, status, now);
  const detailsItem = useMemo(() => refOfCall(call), [call.name, call.input, call.output, call.isError]); // eslint-disable-line react-hooks/exhaustive-deps
  const bash = call.name === 'Bash' ? bashTitle(call.input) : null;
  const showVerb = !(bash && bash.described && !unrun);
  // A described shell step starts with its own verb ("Run the tests"): that word is bold like the verb of every other row.
  const described = splitLead(bash?.title ?? '');
  const verb = QUIET_WORK.stepVerb[call.name as keyof typeof QUIET_WORK.stepVerb] ?? toolTitle(call.name, call.input);
  // ticket 392: what was retried and why, in the header (the tool's own words, one line); the full text stays in the detail.
  const retriedText = unrun ? [call.name === 'Bash' ? bash?.title : toolSummary(call.name, call.input, rel), QUIET_WORK.toolRetried(retryReason(call.output))].filter(Boolean).join(' · ') : '';
  const reason = status === 'error' && !unrun && !blocked && call.name === 'Bash' ? failureReason(call.output) : null;
  const filePath = FILE_TOOLS.includes(call.name) ? str(call.input, 'file_path') ?? str(call.input, 'notebook_path') : null;
  const shownFile = filePath ? fileParts(rel(filePath), CHANGED_FILES.elide) : null;
  const headClass = cn(FOLD_HEADER, 'w-auto shrink rounded-md py-1', STEP_GRID.button, SOFT, 'hover:text-foreground');
  const head = (
    <>
      <FoldChevron open={open} className={cn(STEP_GRID.chevron, 'text-foreground')} />
      {/* A described shell step already starts with its own verb ("Run the tests"): no second one before it. */}
      <span className={cn('type-verb shrink-0 text-foreground', !showVerb && 'sr-only')}>{verb}</span>
      {/* The summary is always sans. A shell command with no description shows a short phrase, and the command in mono under it. The file name leads; its parent is quieter. */}
      <span className="type-ui min-w-0 text-foreground">
        {shownFile && !unrun ? <span data-tool-summary className="truncate">{shownFile.name}{shownFile.dir ? <span data-tool-dir className="text-muted-foreground">{` ${shownFile.dir}`}</span> : null}</span> : unrun ? <span data-tool-summary className="truncate">{retriedText}</span> : bash && !bash.described ? (
          <span data-tool-summary className="flex min-w-0 flex-col">
            <span className="truncate">{QUIET_WORK.unnamedCommand}</span>
            <span data-command-preview className="truncate type-code text-muted-foreground">{str(call.input, 'command') ?? ''}</span>
          </span>
        ) : bash ? <span data-tool-summary className="truncate"><span data-step-lead className="type-verb">{described.lead}</span>{described.rest}</span> : <span data-tool-summary className="truncate">{isPastChatTool(call.name) ? pastChatLine(call.name, call.input, call.output) : toolSummary(call.name, call.input, rel)}</span>}
      </span>
      <StepFact call={call} />
      {status === 'error' && !unrun && !blocked && bashExit(call.output, call.isError) === null ? <span data-failed className="shrink-0 text-xs text-error-foreground">failed</span> : null}
      {blocked ? <span data-blocked className="shrink-0 text-xs text-muted-foreground">{HOOK_BLOCK.copy.blocked.toLowerCase()}</span> : null}
      {status === 'running' ? (
        <span data-running className="flex shrink-0 items-center"><StatusGlyph kind="working" label="Running" /></span>
      ) : null}
      {/* ticket 1161: a step's own duration is not part of the line; it shows on hover or focus (the reply's total stays on the Worked line). */}
      {elapsed !== null && elapsed >= RENDERER.toolElapsedHideBelowMs ? <span data-elapsed className="shrink-0 text-xs text-subtle-foreground tabular-nums invisible group-hover/step:visible group-focus-within/step:visible">{formatElapsed(elapsed)}</span> : null}
    </>
  );
  return (
    <div data-tool-step={call.name} data-status={unrun ? 'retried' : blocked ? 'blocked' : status} className="group/step min-w-0">
      <div className="flex min-w-0 items-center gap-2 rounded-md hover:bg-hover">
        <button {...fold.buttonProps} className={headClass}>{head}</button>
        {/* ticket 1177 T4: the row's actions sit 8 px after its text and show on hover or focus only (opacity, so nothing reflows). */}
        {filePath || detailsItem ? (
          <span data-step-actions className="flex shrink-0 items-center gap-1 opacity-0 transition-quick group-focus-within/step:opacity-100 group-hover/step:opacity-100">
            {filePath ? <OpenFile path={filePath} /> : null}
            {detailsItem ? <OpenChip item={detailsItem} /> : null}
          </span>
        ) : null}
        {/* The rest of the row toggles too, so the whole line stays one target. */}
        <span aria-hidden className="min-h-control-sm min-w-0 flex-1 self-stretch" onClick={fold.toggle} />
      </div>
      {reason ? <Truncate text={reason} data-failure-reason className={cn('mb-1 block text-xs text-error-foreground', STEP_GRID.body)} /> : null}
      <ToolImages call={call} />
      {/* Output starts on the step-label column. Command pulls its chevron back onto the step column. */}
      <Disclosure open={open}><div {...fold.panelProps} data-step-output className={cn('mb-2 mt-0.5 min-w-0', STEP_GRID.body)}><ToolDetail call={call} status={status} /></div></Disclosure>
    </div>
  );
}
