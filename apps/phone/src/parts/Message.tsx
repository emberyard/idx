import { quietGoal } from '@idx/protocol/config-goal';
import { memo, useEffect, useState, type ReactNode } from 'react';
import { agentNoteOf, commentRef, cutOf, imagePreviewParams, previewDataUri, reviewCommentsOf, taskLabel, type OutputCut } from '@idx/phone-core';
import { PHONE_CHAT_V2, PHONE_REMOTE, STOP_ERROR, UNITS } from '@idx/protocol/config';
import { plainToolFailure } from '@idx/protocol/tool-failure';
import { PHONE_OUTPUT } from '@idx/protocol/config-phone-output';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import type { Message as Msg, Part } from '@idx/protocol/schemas';
import { stepTitle } from '../steps';
import { RichText } from './rich';
import { Disclosure, IconButton, LinkButton, Notice } from '../kit';
import { Icon } from './icons';
import { elapsed } from './ui';
import { ConnContext } from '../app';
import { useContext } from 'react';

const A = PHONE_REMOTE.app;
const C = PHONE_CHAT_V2.copy;

function copyText(text: string): void {
  const clip = navigator.clipboard;
  if (clip?.writeText) void clip.writeText(text).catch(() => undefined);
}

export { RichText };

export interface StepResult { isError: boolean; output: string; cut?: OutputCut | undefined }

/**
 * IDX-922: a failed step's output, open: the last lines (where a test run says what failed), wrapped, never sideways. Show all opens
 * the rest in place; Copy takes all of it.
 */
export function FailedOutput({ output, command, cut }: { output: string; command?: string; cut?: OutputCut | undefined }) {
  const O = PHONE_WEB.copy.output;
  const conn = useContext(ConnContext);
  const [full, setFull] = useState<string | null>(null);
  const [load, setLoad] = useState<'idle' | 'loading' | 'failed'>('idle');
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const mapped = plainToolFailure(full ?? output, command);
  // IDX-1899: the Mac sent only the end; the rest comes on a click.
  const loadAll = (): void => {
    if (!cut || !conn || load === 'loading') return;
    setLoad('loading');
    void conn.call('session.toolOutput', cut.ask).then((r) => { setFull(r.output); setLoad('idle'); }, () => setLoad('failed'));
  };
  if (!mapped.detail.trim()) return null;
  return (
    <div className="output output-failed" data-testid="failed-output">
      {open ? (
        <div className="output-head">
          <pre><code>{mapped.detail}</code></pre>
          <IconButton variant="quiet" aria-label={copied ? O.copied : O.copy} data-testid="output-copy" onClick={() => { copyText(mapped.detail); setCopied(true); }}><Icon name="copy" /></IconButton>
        </div>
      ) : null}
      {open && cut && full === null ? <LinkButton data-testid="output-all" disabled={load === 'loading'} onClick={loadAll}>{load === 'loading' ? PHONE_OUTPUT.copy.loading : PHONE_OUTPUT.copy.showAll(cut.lines)}</LinkButton> : null}
      {open && load === 'failed' ? <p className="msg-meta" role="status">{PHONE_OUTPUT.copy.failed}</p> : null}
      <LinkButton data-testid="output-details" aria-expanded={open} onClick={() => setOpen((v) => !v)}>{open ? STOP_ERROR.hideDetail : STOP_ERROR.showDetail}</LinkButton>
    </div>
  );
}

/** Ticket 1827: one picture of a message, asked of the Mac (`session.image`); a Mac that cannot serve it leaves a quiet line. */
function Picture({ sessionId, messageId, index }: { sessionId: string; messageId: string; index: number }) {
  const conn = useContext(ConnContext);
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    if (!conn) { setFailed(true); return undefined; }
    void conn.call('session.image', { id: sessionId, messageId, index }).then((r) => { if (live) setSrc(previewDataUri(r)); }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [conn, sessionId, messageId, index]);
  if (failed) return <p className="msg-meta" data-testid="picture-missing">{PHONE_WEB.copy.picture.unavailable}</p>;
  if (!src) return <span className="picture picture-loading" data-testid="picture-loading" aria-hidden />;
  return <img className="picture" data-testid="picture" src={src} alt={PHONE_WEB.copy.picture.alt} />;
}

/** The pictures of one message, in order; nothing when it has none or the chat is unknown. */
function Pictures({ m, sessionId }: { m: Msg; sessionId: string | undefined }) {
  if (!sessionId) return null;
  const calls = imagePreviewParams(sessionId, m);
  if (calls.length === 0) return null;
  return <div className="pictures" data-testid="pictures">{calls.map((c) => <Picture key={c.index} sessionId={sessionId} messageId={c.messageId} index={c.index} />)}</div>;
}

function partView(p: Part, results: Map<string, StepResult>, key: number, hideTools?: ReadonlySet<string>): ReactNode {
  switch (p.type) {
    case 'text':
      return p.text.trim() ? <RichText key={key} text={p.text} /> : null;
    case 'tool_use': {
      if (hideTools?.has(p.id)) return null;
      const r = results.get(p.id);
      const command = p.name === 'Bash' && typeof p.input === 'object' && p.input !== null && typeof (p.input as { command?: unknown }).command === 'string'
        ? (p.input as { command: string }).command : undefined;
      const mapped = r?.isError ? (r.cut?.failure ? { sentence: r.cut.failure } : plainToolFailure(r.output, command)) : null;
      const summarized = mapped !== null && mapped.sentence.replace(/\.$/, '') !== r!.output.trim();
      const failedLine = summarized ? mapped.sentence : null;
      return (
        <div key={key} className="step-wrap">
          <p className={`step${r?.isError ? ' step-failed' : ''}`} data-testid="step">
            {r?.isError ? <Icon name="x" /> : <span className="step-dot" aria-hidden />}
            <span className="step-text">{failedLine ?? `${stepTitle(p.name, p.input)}${r?.isError ? ` · ${A.toolFailed}` : ''}`}</span>
          </p>
          {r?.isError ? <FailedOutput output={r.output} cut={r.cut} {...(command ? { command } : {})} /> : null}
        </div>
      );
    }
    case 'notice':
      return quietGoal(p) ? null : <Notice key={key} variant={p.tone === 'error' ? 'error' : 'info'}>{p.title}</Notice>;
    case 'files_changed':
      return <Notice key={key}>{A.changedFiles(p.files.length)}</Notice>;
    case 'worked':
      return <Notice key={key}>{A.worked(Math.round(p.durationMs / UNITS.secondMs), p.toolCount)}</Notice>;
    case 'task':
      return <p key={key} className="step"><span className="step-dot" aria-hidden />{taskLabel(p)}</p>;
    default:
      return null;
  }
}

/**
 * Consecutive tool steps fold into one quiet row (Claude and Codex do this; the answer stays open).
 * A failed step keeps the group open so the error is not hidden.
 */
function agentBody(parts: readonly Part[], results: Map<string, StepResult>, hideTools?: ReadonlySet<string>): ReactNode[] {
  const out: ReactNode[] = [];
  let tools: Array<{ part: Part; key: number }> = [];
  // IDX-1256: the turn's "worked" part names the last fold ("Worked for 1m 04s · 5 steps", the desktop's row) instead of a second line.
  const worked = parts.find((p): p is Extract<Part, { type: 'worked' }> => p.type === 'worked');
  const lastToolIndex = parts.reduce((last, p, i) => (p.type === 'tool_use' || p.type === 'task' ? i : last), -1);
  let workedUsed = false;
  const flush = () => {
    if (tools.length === 0) return;
    const failed = tools.some((t) => t.part.type === 'tool_use' && results.get(t.part.id)?.isError);
    const n = tools.length;
    const first = tools[0]!.part;
    // One failed step is one line (the X and the word), not a summary that repeats the same title.
    if (n === 1 && failed) {
      out.push(partView(first, results, tools[0]!.key, hideTools));
      tools = [];
      return;
    }
    const isLast = tools[tools.length - 1]!.key === lastToolIndex;
    const label = worked && isLast ? PHONE_WEB.copy.workedFor(elapsed(worked.durationMs), n) : PHONE_WEB.copy.work(n);
    if (worked && isLast) workedUsed = true;
    out.push(
      <Disclosure key={`work-${tools[0]!.key}`} className="work" defaultOpen={failed} data-testid="work-fold" summary={label}>
        {tools.map((t) => partView(t.part, results, t.key, hideTools))}
      </Disclosure>,
    );
    tools = [];
  };
  parts.forEach((p, i) => {
    if (p.type === 'tool_use' && hideTools?.has(p.id)) return;
    if (p.type === 'tool_use' || p.type === 'task') { tools.push({ part: p, key: i }); return; }
    flush();
    if (p.type === 'worked' && (workedUsed || i > lastToolIndex && lastToolIndex >= 0)) return;
    const node = partView(p, results, i, hideTools);
    if (node) out.push(node);
  });
  flush();
  return out;
}

/** One message: the person's text as a bubble; an agent's text, steps and notices in reading order. */
export const MessageView = memo(function MessageView({ m, results, hideTools, delivery, sessionId }: { m: Msg; results: Map<string, StepResult>; hideTools?: ReadonlySet<string>; delivery?: string; sessionId?: string }) {
  if (m.role === 'tool') return null;
  if (m.role === 'user') {
    const text = m.parts.map((p) => (p.type === 'text' ? p.text : '')).join('\n').trim();
    // IDX-1166: line comments sent from the Mac are one "Review comments (n)" bubble, and the note put in front of a message after a revert is a muted line.
    const comments = reviewCommentsOf(m);
    const note = agentNoteOf(m);
    const hasPicture = sessionId !== undefined && imagePreviewParams(sessionId, m).length > 0;
    if (!text && !note && !hasPicture) return null;
    return (
      <>
        {note ? (
          <Disclosure className="system-event" summaryTestId="agent-note" summary={<><Icon name="retry" /><span>{note.label}</span></>}>
            <span data-testid="agent-note-detail">{note.note}</span>
          </Disclosure>
        ) : null}
        {!text && hasPicture ? (
          <div className="msg msg-user" data-testid="msg-user"><Pictures m={m} sessionId={sessionId} /></div>
        ) : null}
        {text ? (
          <div className="msg msg-user" data-testid="msg-user">
            <Pictures m={m} sessionId={sessionId} />
            {comments ? (
              <div className="review-bubble" data-testid="review-comments-bubble">
                <span className="review-label">{comments.label}</span>
                <ul>{comments.items.map((c) => <li key={c.id}><code>{commentRef(c)}</code><span className="review-text">{c.text}</span></li>)}</ul>
                <Disclosure className="fold" summary={PHONE_WEB.copy.changes.showFullMessage}><RichText text={text} /></Disclosure>
              </div>
            ) : <RichText text={text} />}
            {m.queued ? <span className="msg-meta">{A.queued}</span> : delivery ? <span className="msg-meta" data-testid="msg-delivery">{delivery}</span> : null}
          </div>
        ) : null}
      </>
    );
  }
  const body = agentBody(m.parts, results, hideTools);
  const hasPicture = sessionId !== undefined && imagePreviewParams(sessionId, m).length > 0;
  if (body.length === 0 && !hasPicture) return null;
  const answer = m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('\n').trim();
  return (
    <div className="msg msg-agent" data-testid="msg-agent" onContextMenu={(e) => {
      if (!answer) return;
      e.preventDefault();
      const menu = document.createElement('div');
      menu.className = 'md-menu';
      menu.setAttribute('data-testid', 'answer-menu');
      const add = (label: string, run: () => void) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = label;
        b.addEventListener('click', () => { run(); menu.remove(); });
        menu.append(b);
      };
      add(C.copyAnswer, () => copyText(answer));
      add(C.share, () => { if (navigator.share) void navigator.share({ text: answer }).catch(() => undefined); else copyText(answer); });
      document.body.append(menu);
      const close = () => { menu.remove(); document.removeEventListener('pointerdown', close); };
      setTimeout(() => document.addEventListener('pointerdown', close), 0);
    }}>{body}<Pictures m={m} sessionId={sessionId} /></div>
  );
});

/** Every tool result in the chat, by its tool call's id (a step shows "failed" and its last lines when its result was an error). */
export function resultsOf(messages: readonly Msg[]): Map<string, StepResult> {
  const out = new Map<string, StepResult>();
  for (const m of messages) for (const p of m.parts) if (p.type === 'tool_result' && p.streaming !== true) out.set(p.id, { isError: p.isError, output: p.output, cut: cutOf(m, p) });
  return out;
}
