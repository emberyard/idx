import { memo, useState, type ReactNode } from 'react';
import { tail } from '@idx/phone-core';
import { ACP_TURN, INTERRUPT, PHONE_CHAT_V2, PHONE_REMOTE, UNITS } from '@idx/protocol/config';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import type { Message as Msg, Part } from '@idx/protocol/schemas';
import { stepTitle } from '../steps';
import { RichText } from './rich';

const A = PHONE_REMOTE.app;
const C = PHONE_CHAT_V2.copy;

function copyText(text: string): void {
  const clip = navigator.clipboard;
  if (clip?.writeText) void clip.writeText(text).catch(() => undefined);
}

export { RichText };

export interface StepResult { isError: boolean; output: string }

/**
 * IDX-922: a failed step's output, open: the last lines (where a test run says what failed), wrapped, never sideways. Show all opens
 * the rest in place; Copy takes all of it.
 */
export function FailedOutput({ output }: { output: string }) {
  const O = PHONE_WEB.copy.output;
  const [all, setAll] = useState(false);
  const [copied, setCopied] = useState(false);
  const t = tail(output, PHONE_WEB.failedTailLines);
  if (t.lines.length === 0) return null;
  const total = t.lines.length + t.hidden;
  return (
    <div className="output output-failed" data-testid="failed-output">
      <pre><code>{all ? output.replace(/\s+$/, '') : t.lines.join('\n')}</code></pre>
      <div className="output-bar">
        {t.hidden > 0 ? <button type="button" className="btn btn-small btn-quiet" data-testid="output-all" onClick={() => setAll((v) => !v)}>{all ? O.showLess : O.showAll(total)}</button> : <span />}
        <button type="button" className="btn btn-small btn-quiet" onClick={() => { copyText(output); setCopied(true); }}>{copied ? O.copied : O.copy}</button>
      </div>
    </div>
  );
}

function partView(p: Part, results: Map<string, StepResult>, key: number, followUp?: { onContinue: () => void; onRetry?: (() => void) | undefined; busy?: boolean | undefined }): ReactNode {
  switch (p.type) {
    case 'text':
      return p.text.trim() ? <RichText key={key} text={p.text} /> : null;
    case 'tool_use': {
      const r = results.get(p.id);
      return (
        <div key={key} className="step-wrap">
          <p className={`step${r?.isError ? ' step-failed' : ''}`} data-testid="step">
            <span className="step-dot" aria-hidden /><span className="step-text">{stepTitle(p.name, p.input)}{r?.isError ? ` · ${A.toolFailed}` : ''}</span>
          </p>
          {r?.isError ? <FailedOutput output={r.output} /> : null}
        </div>
      );
    }
    case 'notice':
      return p.kind === 'stopped'
        ? <div key={key} className="notice notice-stopped" role={followUp ? 'status' : undefined} aria-busy={followUp?.busy || undefined} data-notice="stopped" data-live={followUp ? '' : undefined}><span className="notice-line"><span className="notice-title">{p.title}</span>{followUp ? <button type="button" className="btn btn-small btn-quiet" data-action="continue" aria-keyshortcuts="Alt+Enter" title={INTERRUPT.copy.continueHint} disabled={followUp.busy} onClick={followUp.onContinue}>{INTERRUPT.copy.continue}</button> : null}{followUp?.onRetry ? <button type="button" className="btn btn-small btn-quiet" data-action="retry" disabled={followUp.busy} onClick={followUp.onRetry}>{INTERRUPT.copy.retry}</button> : null}{followUp ? <span className="notice-detail">{INTERRUPT.copy.stoppedDetail}</span> : null}</span></div>
        : <p key={key} className={`notice${p.tone === 'error' ? ' notice-error' : ''}`}>{p.title}</p>;
    case 'files_changed':
      return <p key={key} className="notice">{A.changedFiles(p.files.length)}</p>;
    case 'worked':
      return <p key={key} className="notice">{A.worked(Math.round(p.durationMs / UNITS.secondMs), p.toolCount)}</p>;
    case 'task':
      return <p key={key} className="step"><span className="step-dot" aria-hidden />{p.description ?? p.subagentType ?? p.taskType}</p>;
    default:
      return null;
  }
}

/**
 * Consecutive tool steps fold into one quiet row (Claude and Codex do this; the answer stays open).
 * A failed step keeps the group open so the error is not hidden.
 */
function agentBody(parts: readonly Part[], results: Map<string, StepResult>): ReactNode[] {
  const out: ReactNode[] = [];
  let tools: Array<{ part: Part; key: number }> = [];
  const flush = () => {
    if (tools.length === 0) return;
    const failed = tools.some((t) => t.part.type === 'tool_use' && results.get(t.part.id)?.isError);
    const n = tools.length;
    const first = tools[0]!.part;
    const label = n === 1 && first.type === 'tool_use' ? stepTitle(first.name, first.input) : PHONE_WEB.copy.work(n);
    out.push(
      <details key={`work-${tools[0]!.key}`} className="work" open={failed} data-testid="work-fold">
        <summary>{label}</summary>
        {tools.map((t) => partView(t.part, results, t.key))}
      </details>,
    );
    tools = [];
  };
  parts.forEach((p, i) => {
    if (p.type === 'tool_use' || p.type === 'task') { tools.push({ part: p, key: i }); return; }
    flush();
    const node = partView(p, results, i);
    if (node) out.push(node);
  });
  flush();
  return out;
}

/** One message: the person's text as a bubble; an agent's text, steps and notices in reading order. */
export const MessageView = memo(function MessageView({ m, results, followUp }: { m: Msg; results: Map<string, StepResult>; followUp?: { onContinue: () => void; onRetry?: (() => void) | undefined; busy?: boolean | undefined } | undefined }) {
  if (m.role === 'tool') return null;
  if (m.role === 'user') {
    const text = m.parts.map((p) => (p.type === 'text' ? p.text : '')).join('\n').trim();
    const images = m.parts.flatMap((p) => (p.type === 'image' ? [p.path] : []));
    const warning = m.parts.find((p) => p.type === 'notice' && p.kind === 'info' && p.tone === 'warning');
    const note = warning ?? m.parts.find((p) => p.type === 'notice' && p.kind === 'info');
    const held = warning !== undefined && images.length > 0;
    if (!text && note?.type !== 'notice' && images.length === 0) return null;
    return (
      <div className="msg-user-wrap" data-testid="msg-user">
        {text || (note?.type === 'notice' && !held) || m.queued ? (
          <div className={m.queued ? 'msg msg-user msg-user-queued' : 'msg msg-user'}>
            {text ? <RichText text={text} /> : null}
            {note?.type === 'notice' && !held ? <p className={`msg-note${note.tone === 'error' ? ' msg-note-error' : note.tone === 'warning' ? ' msg-note-warning' : ''}`} data-prompt-note>{note.title}</p> : null}
            {m.queued ? <span className="msg-meta msg-queued">{A.queued}</span> : null}
          </div>
        ) : null}
        {images.map((path) => <div key={path} className="msg-file" data-attachment data-held={held ? '' : undefined}>{path.split(/[/\\]/).pop() || path}{held ? <span className="msg-held"> · {ACP_TURN.pictureMark}</span> : null}</div>)}
      </div>
    );
  }
  const stopAt = followUp ? m.parts.findLastIndex((p) => p.type === 'notice' && p.kind === 'stopped') : -1;
  const body = m.parts.map((p, i) => partView(p, results, i, i === stopAt ? followUp : undefined)).filter(Boolean);
  if (body.length === 0 && !followUp) return null;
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
    }}>{body}</div>
  );
}, (prev, next) => {
  if (prev.m !== next.m) return false;
  for (const p of prev.m.parts) {
    if (p.type !== 'tool_use' && p.type !== 'tool_result') continue;
    if (prev.results.get(p.id) !== next.results.get(p.id)) return false;
  }
  return true;
});

const stepResult = new WeakMap<object, StepResult>();

/** Every tool result in the chat, by its tool call's id (a step shows "failed" and its last lines when its result was an error). */
const resultsCache = new WeakMap<Msg, { len: number; prev: Msg | undefined; last: Msg; map: Map<string, StepResult> }>();

function hasToolResult(m: Msg | undefined): boolean {
  return !!m && m.parts.some((p) => p.type === 'tool_result');
}

export function resultsOf(messages: readonly Msg[]): Map<string, StepResult> {
  const head = messages[0];
  const last = messages[messages.length - 1];
  const len = messages.length;
  const hit = head ? resultsCache.get(head) : undefined;
  const prev = len > 1 ? messages[len - 2] : undefined;
  // A streamed token replaces the last message. Tool results live on earlier rows, so the map stays.
  if (head && hit && last && hit.len === len && prev === hit.prev && (hit.last === last || (!hasToolResult(hit.last) && !hasToolResult(last)))) {
    if (hit.last !== last) resultsCache.set(head, { len, prev, last, map: hit.map });
    return hit.map;
  }
  const out = new Map<string, StepResult>();
  for (const m of messages) for (const p of m.parts) if (p.type === 'tool_result') {
    let row = stepResult.get(p);
    if (!row) { row = { isError: p.isError, output: p.output }; stepResult.set(p, row); }
    out.set(p.id, row);
  }
  if (head && last) resultsCache.set(head, { len, prev, last, map: out });
  return out;
}
