import { DETAILS, CHECKLIST, FILE_OPEN } from '#config';
import { Code, Copy, Download, Eye } from 'lucide-react';
import { type ReactNode, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChecklistItemRow } from '../chat/ChatStatus';
import { liveOutputNote } from '../chat/liveOutput';
import { LazyMarkdown as Markdown } from '../chat/LazyMarkdown';
import { chatChecklist } from '../chat/checklist';
import { projectRelative } from '../chat/paths';
import type { ToolCall } from '../chat/timeline';
import { formatElapsed, resultFormat, stepElapsed, stepStatus, str, toolSummary, toolTitle } from '../chat/toolSteps';
import { editLines, ProjectRootContext } from '../chat/ToolStep';
import { diffCounts } from '../panel/diff';
import { UnifiedLines } from '../panel/DiffLines';
import { copyText } from '../lib/clipboard';
import { cn } from '../lib/cn';
import { useEditor } from '../lib/editor';
import { plural } from '../lib/format';
import { useNow } from '../lib/useNow';
import { useIdx } from '../store/context';
import { EMPTY_MESSAGES } from '../store/store';
import { Button, Meter, StatusGlyph } from '../ui';
import { agentTickMs } from './agentFacts';
import { OpenChip } from './OpenChip';
import { LinesViewer, saveCopy } from './LinesViewer';
import { outputFacts, outputText, saveName } from './outputFacts';

function Header({ title, status, facts, children }: { title: string; status?: ReactNode; facts?: string[]; children?: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <div className="flex min-w-0 items-center gap-2">
        <h2 data-testid="item-title" className="min-w-0 truncate card-title">{title}</h2>
        {status ? <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">{status}</span> : null}
      </div>
      {children}
      {facts && facts.length > 0 ? <p className="text-xs text-muted-foreground tabular-nums">{facts.join(' · ')}</p> : null}
    </div>
  );
}

/** ticket 1899: a command keeps its own line breaks, three lines of it; a longer one opens on a click. */
function Command({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const [long, setLong] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || open) return undefined;
    const measure = () => setLong(el.scrollHeight > el.clientHeight + 1);
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [text, open]);
  const can = long || open;
  const toggle = () => setOpen((o) => !o);
  // One element either way, so what is measured stays on screen.
  return (
    <div data-testid="output-summary" className={cn('min-w-0 text-sm text-muted-foreground', can && 'cursor-pointer focus-ring')}
      {...(can ? { role: 'button', tabIndex: 0, 'aria-expanded': open, onClick: toggle, onKeyDown: (e: { key: string; preventDefault(): void }) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } } } : {})}>
      <span ref={ref} className={cn('type-code-inline block whitespace-pre-wrap wrap-anywhere', !open && 'line-clamp-3')}>{text}</span>
    </div>
  );
}

/**
 * ticket 261: the full output of one tool call. Search (matching lines, any case), Wrap, Errors only (failing lines with the frames right
 * under them), Copy and Save a copy (the one place a download makes sense: there is no file). Stack frames fold into one row; the first
 * failing line is tinted. A huge log shows 2,000 lines at a time, so the panel never freezes. Reads from the transcript; no model call.
 */
export function OutputView({ call, live, chat }: { call: ToolCall; live: boolean; chat: string }) {
  const root = useContext(ProjectRootContext);
  const kind = useIdx((s) => s.sessions[chat]?.kind);
  const status = stepStatus(call, live);
  const running = status === 'running';
  const now = useNow(agentTickMs(running));
  const text = outputText(call);
  const facts = useMemo(() => outputFacts(call), [call]);
  const elapsed = stepElapsed(call, status, now);
  const failed = facts.failed;
  const factLine = [
    facts.exit !== null ? `exit ${facts.exit}` : null,
    plural(facts.lines, 'line'),
    elapsed !== null ? formatElapsed(elapsed) : null,
  ].filter((x): x is string => x !== null);
  const command = call.name === 'Bash' ? str(call.input, 'command') : undefined;
  // ticket 944: a result written as markdown opens formatted; "Show plain text" gives the lines with search and save.
  const markdown = !failed && !running && resultFormat(call.name, text) === 'markdown';
  const [plain, setPlain] = useState(false);
  return (
    <div data-testid="output-view" data-status={status} className="flex min-w-0 flex-col gap-3 p-3">
      <Header title={`${toolTitle(call.name, call.input)}`} facts={factLine}
        status={<><StatusGlyph kind={running ? 'working' : failed ? 'error' : 'done'} label={running ? 'Running' : failed ? 'Failed' : 'Done'} />{running ? 'Running' : failed ? 'Failed' : 'Done'}</>}>
        {command ? null : <p data-testid="output-summary" className="text-sm text-muted-foreground wrap-anywhere">{toolSummary(call.name, call.input, (p) => projectRelative(root, p))}</p>}
        {command ? <Command key={call.id} text={command} /> : null}
      </Header>
      {facts.failing ? <p data-testid="output-failing" className="rounded-md border border-well-border bg-well px-2 py-1.5 type-code text-danger-text wrap-anywhere">{facts.failing}</p> : null}
      {markdown ? <Button size="sm" variant="secondary" className="self-start" aria-pressed={plain} onClick={() => setPlain(!plain)}>{plain ? DETAILS.copy.formatted : DETAILS.copy.rawText}</Button> : null}
      {running && text.trim() === '' ? <p data-testid="output-waiting" className="text-sm text-muted-foreground">{liveOutputNote(kind)}</p> : null}
      {markdown && !plain ? <div data-output-markdown className="min-w-0"><Markdown text={text} /></div> : <LinesViewer key={call.id} text={text} failed={failed} saveAs={saveName(call)} running={running} />}
    </div>
  );
}

/** ticket 262: one Edit / Write as a diff at full size (the thread keeps a 16-line preview). */
export function DiffItemView({ call, chat }: { call: ToolCall; chat?: string | undefined }) {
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
        status={counts ? <span data-counts className="tabular-nums"><span className="text-ok-text">+{counts.add}</span>{counts.del > 0 ? <span className="ml-1 text-diff-del">−{counts.del}</span> : null}</span> : null} />
      <div className="flex flex-wrap items-center gap-1.5">
        {path ? <Button size="sm" variant="quiet" onClick={() => editor.open(path)}><Code />{DETAILS.copy.diff.openEditor}</Button> : null}
        {path ? <Button size="sm" variant="quiet" onClick={() => void copyText(path, 'the path')}><Copy />{DETAILS.copy.diff.copyPath}</Button> : null}
        {path && chat ? <OpenChip item={{ kind: 'file', id: path }} label={FILE_OPEN.copy.chipTitle(rel)}><Eye aria-hidden />{DETAILS.copy.open}</OpenChip> : null}
      </div>
      {failed && call.output ? <p className="text-xs text-danger-text wrap-anywhere">{call.output.split('\n')[0]}</p> : null}
      {lines ? (
        <div className="overflow-x-auto rounded-md border border-well-border bg-well py-1 type-code text-well-foreground">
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
            <Button size="sm" variant="quiet" onClick={() => void copyText(plan, 'the plan')}><Copy />{DETAILS.copy.plan.copy}</Button>
            <Button size="sm" variant="quiet" onClick={() => void saveCopy('plan.md', plan)}><Download />{DETAILS.copy.saveCopy}</Button>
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
        <Meter tone="neutral" value={pct} label={DETAILS.copy.todos.progress(list.done, list.items.length)} />
      </Header>
      <ul data-testid="todos-list">
        {list.items.map((i) => <ChecklistItemRow key={i.id} text={i.text} activeText={i.activeText} status={i.status} blocked={i.blockedBy.some((b) => list.items.find((x) => x.id === b && x.status !== 'completed') !== undefined)} />)}
      </ul>
    </div>
  );
}

