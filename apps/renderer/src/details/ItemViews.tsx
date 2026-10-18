import { DETAILS, CHECKLIST } from '#config';
import { Code, Copy, Download, Search, WrapText, X } from 'lucide-react';
import { type ReactNode, useContext, useMemo, useState } from 'react';
import { ChecklistItemRow } from '../chat/ChatStatus';
import { LazyMarkdown as Markdown } from '../chat/LazyMarkdown';
import { chatChecklist } from '../chat/checklist';
import { projectRelative } from '../chat/paths';
import type { ToolCall } from '../chat/timeline';
import { formatElapsed, stepElapsed, stepStatus, str, toolSummary, toolTitle } from '../chat/toolSteps';
import { editLines, ProjectRootContext } from '../chat/ToolStep';
import { diffCounts } from '../panel/diff';
import { UnifiedLines } from '../panel/DiffLines';
import { preload } from '../host/preload';
import { copyText } from '../lib/clipboard';
import { cn } from '../lib/cn';
import { useEditor } from '../lib/editor';
import { plural } from '../lib/format';
import { useNow } from '../lib/useNow';
import { useIdx } from '../store/context';
import { EMPTY_MESSAGES } from '../store/store';
import { Button, Check, IconButton, Input, StatusGlyph, toast, Tooltip } from '../ui';
import { Linkified } from '../links/Linkified';
import { agentTickMs } from './agentFacts';
import { foldFrames, outputFacts, outputText, numberLines, saveName, selectLines, isFailingLine, type OutLine } from './outputFacts';

function Header({ title, status, facts, children }: { title: string; status?: ReactNode; facts?: string[]; children?: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <div className="flex min-w-0 items-center gap-2">
        <h2 data-testid="item-title" className="min-w-0 truncate text-sm font-medium">{title}</h2>
        {status ? <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">{status}</span> : null}
      </div>
      {children}
      {facts && facts.length > 0 ? <p className="text-xs text-muted-foreground tabular-nums">{facts.join(' · ')}</p> : null}
    </div>
  );
}

async function saveCopy(name: string, text: string): Promise<void> {
  const res = await preload().saveTextFile(name, text).catch((e: unknown) => ({ ok: false as const, message: e instanceof Error ? e.message : String(e) }));
  if (res.ok) toast({ title: DETAILS.copy.saved(res.path), tone: 'success' });
  else if (!('canceled' in res && res.canceled)) toast({ title: DETAILS.copy.saveFailed, ...('message' in res ? { description: res.message } : {}), tone: 'error' });
}

/** A line with the search text marked. */
function Marked({ text, query }: { text: string; query: string }) {
  const q = query.trim();
  if (!q) return <Linkified text={text} />;
  const lower = text.toLowerCase();
  const needle = q.toLowerCase();
  const parts: ReactNode[] = [];
  let at = 0;
  for (let i = lower.indexOf(needle); i >= 0; i = lower.indexOf(needle, at)) {
    if (i > at) parts.push(text.slice(at, i));
    parts.push(<mark key={i} className="rounded-sm bg-selection text-inherit">{text.slice(i, i + needle.length)}</mark>);
    at = i + needle.length;
  }
  parts.push(text.slice(at));
  return <>{parts}</>;
}

/**
 * ticket 261: the full output of one tool call. Search (matching lines, any case), Wrap, Errors only (failing lines with the frames right
 * under them), Copy and Save a copy (the one place a download makes sense: there is no file). Stack frames fold into one row; the first
 * failing line is tinted. A huge log shows 2,000 lines at a time, so the panel never freezes. Reads from the transcript; no model call.
 */
export function OutputView({ call, live, chat }: { call: ToolCall; live: boolean; chat: string }) {
  const [query, setQuery] = useState('');
  const [wrap, setWrap] = useState(true);
  const [errorsOnly, setErrorsOnly] = useState(false);
  const [pages, setPages] = useState(1);
  const [frames, setFrames] = useState<ReadonlySet<number>>(new Set());
  const root = useContext(ProjectRootContext);
  const status = stepStatus(call, live);
  const running = status === 'running';
  const now = useNow(agentTickMs(running));
  const text = outputText(call);
  const facts = useMemo(() => outputFacts(call), [call]);
  const { lines, omittedChars } = useMemo(() => numberLines(text), [text]);
  const filtering = query.trim() !== '' || errorsOnly;
  const picked = useMemo(() => selectLines(lines, query, errorsOnly), [lines, query, errorsOnly]);
  const rows = useMemo(() => (filtering ? picked.map((line) => ({ kind: 'line' as const, line })) : foldFrames(picked)), [picked, filtering]);
  const shown = rows.slice(0, pages * DETAILS.outputPageLines);
  const hidden = rows.length - shown.length;
  const elapsed = stepElapsed(call, status, now);
  const failed = facts.failed;
  const factLine = [
    facts.exit !== null && facts.exit !== 0 ? `exit ${facts.exit}` : facts.exit === 0 ? 'exit 0' : null,
    plural(facts.lines, 'line'),
    elapsed !== null ? formatElapsed(elapsed) : null,
  ].filter((x): x is string => x !== null);
  const command = call.name === 'Bash' ? str(call.input, 'command') : undefined;
  return (
    <div data-testid="output-view" data-status={status} className="flex min-w-0 flex-col gap-3 p-3">
      <Header title={`${toolTitle(call.name, call.input)}`} facts={factLine}
        status={<><StatusGlyph kind={running ? 'working' : failed ? 'error' : 'done'} label={running ? 'Running' : failed ? 'Failed' : 'Done'} />{running ? 'Running' : failed ? 'Failed' : 'Done'}</>}>
        <p data-testid="output-summary" className="text-sm text-muted-foreground wrap-anywhere">{command ? <span className="font-mono text-code-inline">{command}</span> : toolSummary(call.name, call.input, (p) => projectRelative(root, p))}</p>
      </Header>
      {facts.failing ? <p data-testid="output-failing" className="rounded-md border border-well-border bg-well px-2.5 py-1.5 font-mono text-code-inline text-error-foreground wrap-anywhere">{facts.failing}</p> : null}
      <div className="flex min-w-0 flex-wrap items-center gap-1.5" role="toolbar" aria-label="Output controls">
        <div className="relative min-w-40 flex-1">
          <Search aria-hidden className="pointer-events-none absolute left-2 top-1/2 size-icon-sm -translate-y-1/2 text-subtle-foreground" />
          <Input aria-label={DETAILS.copy.search} placeholder={DETAILS.copy.searchPlaceholder} value={query} onChange={(e) => { setQuery(e.target.value); setPages(1); }} className="pl-7 pr-7" />
          {query ? <IconButton label="Clear search" size="xs" variant="ghost-muted" className="absolute right-1 top-1/2 -translate-y-1/2" onClick={() => setQuery('')}><X /></IconButton> : null}
        </div>
        <Tooltip label={DETAILS.copy.wrap}><IconButton label={DETAILS.copy.wrap} size="sm" variant="ghost-muted" aria-pressed={wrap} className={cn(wrap && 'bg-hover text-foreground')} onClick={() => setWrap(!wrap)}><WrapText /></IconButton></Tooltip>
        <label className="flex h-control-sm cursor-pointer select-none items-center gap-1.5 rounded-control px-1.5 text-xs text-muted-foreground hover:text-foreground">
          <Check aria-label={DETAILS.copy.errorsOnly} checked={errorsOnly} onChange={(e) => { setErrorsOnly(e.target.checked); setPages(1); }} className="size-auto" />{DETAILS.copy.errorsOnly}
        </label>
        <Tooltip label={DETAILS.copy.copyOutput}><IconButton label={DETAILS.copy.copyOutput} size="sm" variant="ghost-muted" disabled={text === ''} onClick={() => void copyText(text, 'the output')}><Copy /></IconButton></Tooltip>
        <Tooltip label={DETAILS.copy.saveCopy}><IconButton label={DETAILS.copy.saveCopy} size="sm" variant="ghost-muted" disabled={text === ''} onClick={() => void saveCopy(saveName(call), text)}><Download /></IconButton></Tooltip>
      </div>
      {filtering ? <p data-testid="output-matches" className="text-xs text-muted-foreground tabular-nums">{picked.length === 0 ? DETAILS.copy.noMatches : DETAILS.copy.matches(picked.length, lines.length)}</p> : null}
      {text === '' ? <p className="text-xs text-muted-foreground">{running ? DETAILS.copy.running : DETAILS.copy.noOutput}</p> : (
        <div data-testid="output-lines" data-wrap={wrap || undefined} className={cn('max-w-full rounded-md border border-well-border bg-well py-1.5 font-mono text-code-inline text-well-foreground', wrap ? '' : 'overflow-x-auto')}>
          {shown.map((r, i) => {
            if (r.kind === 'frames') {
              const open = frames.has(r.lines[0]!.no);
              return (
                <div key={`f${r.lines[0]!.no}`}>
                  <button type="button" data-frames aria-expanded={open} onClick={() => setFrames((s) => { const n = new Set(s); if (open) n.delete(r.lines[0]!.no); else n.add(r.lines[0]!.no); return n; })}
                    className="flex w-full items-center gap-3 px-2.5 py-0.5 text-left text-muted-foreground hover:bg-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    <span className="w-10 shrink-0 text-right text-subtle-foreground tabular-nums select-none">{r.lines[0]!.no}</span>
                    <span>{open ? 'Hide' : 'Show'} {DETAILS.copy.frames(r.lines.length)}</span>
                  </button>
                  {open ? r.lines.map((l) => <Row key={l.no} line={l} query={query} wrap={wrap} bad={false} />) : null}
                </div>
              );
            }
            return <Row key={`${r.line.no}-${i}`} line={r.line} query={query} wrap={wrap} bad={failed && isFailingLine(r.line.text)} />;
          })}
          {hidden > 0 ? (
            <div className="px-2.5 pt-1">
              <Button size="xs" variant="ghost-muted" onClick={() => setPages(pages + 1)}>{DETAILS.copy.moreLines(Math.min(hidden, DETAILS.outputPageLines))}</Button>
            </div>
          ) : null}
          {omittedChars > 0 ? <p className="px-2.5 pt-1 text-xs text-muted-foreground">… {plural(omittedChars, 'more character', 'more characters')} not shown</p> : null}
        </div>
      )}
    </div>
  );
}

function Row({ line, query, wrap, bad }: { line: OutLine; query: string; wrap: boolean; bad: boolean }) {
  return (
    <div data-line={line.no} className="flex gap-3 px-2.5">
      <span aria-hidden className="w-10 shrink-0 select-none text-right text-subtle-foreground tabular-nums">{line.no}</span>
      <span className={cn('min-w-0 flex-1', wrap ? 'whitespace-pre-wrap wrap-anywhere' : 'whitespace-pre', bad && 'text-error-foreground')}><Marked text={line.text} query={query} />{'​'}</span>
    </div>
  );
}

/** ticket 262: one Edit / Write as a diff at full size (the thread keeps a 16-line preview). */
export function DiffItemView({ call }: { call: ToolCall }) {
  const root = useContext(ProjectRootContext);
  const editor = useEditor();
  const path = str(call.input, 'file_path') ?? str(call.input, 'notebook_path') ?? '';
  const lines = useMemo(() => editLines(call.name, call.input), [call.name, call.input]);
  const counts = lines ? diffCounts(lines) : null;
  const failed = call.isError;
  const isNew = call.name === 'Write';
  const rel = path ? projectRelative(root, path) : call.name;
  const facts = [call.name === 'MultiEdit' ? 'several edits' : null, isNew ? DETAILS.copy.diff.newFile : null].filter((x): x is string => x !== null);
  return (
    <div data-testid="diff-view" className="flex min-w-0 flex-col gap-3 p-3">
      <Header title={rel} facts={facts}
        status={counts ? <span data-counts className="tabular-nums"><span className="text-success-foreground">+{counts.add}</span>{counts.del > 0 ? <span className="ml-1 text-error-foreground">−{counts.del}</span> : null}</span> : null} />
      <div className="flex flex-wrap items-center gap-1.5">
        {path ? <Button size="xs" variant="ghost-muted" onClick={() => editor.open(path)}><Code />{DETAILS.copy.diff.openEditor}</Button> : null}
        {path ? <Button size="xs" variant="ghost-muted" onClick={() => void copyText(path, 'the path')}><Copy />{DETAILS.copy.diff.copyPath}</Button> : null}
      </div>
      {failed && call.output ? <p className="text-xs text-error-foreground wrap-anywhere">{call.output.split('\n')[0]}</p> : null}
      {lines ? (
        <div className="overflow-x-auto rounded-md border border-well-border bg-well py-1 font-mono text-code-inline text-well-foreground">
          <UnifiedLines lines={lines} numbers={false} />
        </div>
      ) : <p className="text-xs text-muted-foreground">{DETAILS.copy.diff.tooLarge}</p>}
    </div>
  );
}

/** ticket 262: the plan Claude proposed, as a document, with whether it was approved. */
export function PlanView({ call, live }: { call: ToolCall; live: boolean }) {
  const plan = str(call.input, 'plan') ?? '';
  const status = stepStatus(call, live);
  const answered = call.output !== null;
  const label = !answered ? DETAILS.copy.plan.waiting : call.isError ? DETAILS.copy.plan.declined : DETAILS.copy.plan.approved;
  return (
    <div data-testid="plan-view" className="flex min-w-0 flex-col gap-3 p-3">
      <Header title={DETAILS.copy.plan.title} status={<span data-plan-status={!answered ? 'waiting' : call.isError ? 'declined' : 'approved'}><StatusGlyph kind={!answered ? 'working' : call.isError ? 'idle' : 'done'} label={label} /> {label}</span>}
        facts={plan ? [plural(plan.split('\n').filter((l) => /^\s*(\d+[.)]|[-*])\s+\S/.test(l)).length || 1, 'step')] : []} />
      {plan ? (
        <>
          <div data-testid="plan-body" className="text-sm"><Markdown text={plan} /></div>
          <div className="flex gap-1.5">
            <Button size="xs" variant="ghost-muted" onClick={() => void copyText(plan, 'the plan')}><Copy />{DETAILS.copy.plan.copy}</Button>
            <Button size="xs" variant="ghost-muted" onClick={() => void saveCopy('plan.md', plan)}><Download />{DETAILS.copy.saveCopy}</Button>
          </div>
        </>
      ) : <p className="text-xs text-muted-foreground">{status === 'running' ? DETAILS.copy.starting : DETAILS.copy.plan.empty}</p>}
    </div>
  );
}

/** ticket 262: the agent's checklist for the whole chat, live (the same list as the header's To-do chip). */
export function TodosView({ chat }: { chat: string }) {
  const messages = useIdx((s) => s.messages[chat] ?? EMPTY_MESSAGES);
  const list = useMemo(() => chatChecklist(messages), [messages]);
  if (list.items.length === 0) return <div data-testid="todos-view" className="p-3"><p className="text-xs text-muted-foreground">{DETAILS.copy.todos.empty}</p></div>;
  const pct = Math.round((list.done / list.items.length) * 100);
  return (
    <div data-testid="todos-view" className="flex min-w-0 flex-col gap-3 p-3">
      <Header title={CHECKLIST.title} facts={[DETAILS.copy.todos.progress(list.done, list.items.length)]}>
        <div aria-hidden className="h-1 overflow-hidden rounded-full bg-hover"><div className="h-full rounded-full bg-status-working" style={{ width: `${pct}%` }} /></div>
      </Header>
      <ul data-testid="todos-list">
        {list.items.map((i) => <ChecklistItemRow key={i.id} text={i.text} activeText={i.activeText} status={i.status} blocked={i.blockedBy.some((b) => list.items.find((x) => x.id === b && x.status !== 'completed') !== undefined)} />)}
      </ul>
    </div>
  );
}

