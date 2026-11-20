import { memo, useState, type ReactNode } from 'react';
import { agentNoteOf, commentRef, reviewCommentsOf, tail } from '@idx/phone-core';
import { PHONE_CHAT_V2, PHONE_REMOTE, UNITS } from '@idx/protocol/config';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { plainToolFailure } from '@idx/protocol/tool-failure';
import type { Message as Msg, Part } from '@idx/protocol/schemas';
import { stepTitle } from '../steps';
import { RichText } from './rich';
import { Button, IconButton, Notice } from '../kit';
import { Icon } from './icons';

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
        {t.hidden > 0 ? <Button small variant="quiet" data-testid="output-all" onClick={() => setAll((v) => !v)}>{all ? O.showLess : O.showAll(total)}</Button> : <span />}
        <IconButton variant="quiet" aria-label={copied ? O.copied : O.copy} data-testid="output-copy" onClick={() => { copyText(output); setCopied(true); }}><Icon name="copy" /></IconButton>
      </div>
    </div>
  );
}

function partView(p: Part, results: Map<string, StepResult>, key: number): ReactNode {
  switch (p.type) {
    case 'text':
      return p.text.trim() ? <RichText key={key} text={p.text} /> : null;
    case 'tool_use': {
      const r = results.get(p.id);
      if (r?.isError) {
        // A failed step leads with one plain sentence; the command and the raw log are behind "Show details".
        const command = typeof (p.input as { command?: unknown } | null)?.command === 'string' ? (p.input as { command: string }).command : undefined;
        return (
          <div key={key} className="step-wrap">
            <p className="step step-failed" data-testid="step">
              <Icon name="x" />
              <span className="step-text" data-testid="step-failed-sentence">{plainToolFailure(r.output, command).sentence}</span>
            </p>
            <details className="fold step-details" data-testid="step-details">
              <summary>{C.showDetails}</summary>
              <p className="step-command">{stepTitle(p.name, p.input)}</p>
              <FailedOutput output={r.output} />
            </details>
          </div>
        );
      }
      return (
        <div key={key} className="step-wrap">
          <p className="step" data-testid="step">
            <span className="step-dot" aria-hidden />
            <span className="step-text">{stepTitle(p.name, p.input)}</span>
          </p>
        </div>
      );
    }
    case 'notice':
      return <Notice key={key} variant={p.tone === 'error' ? 'error' : 'info'}>{p.title}</Notice>;
    case 'files_changed':
      return <Notice key={key}>{A.changedFiles(p.files.length)}</Notice>;
    case 'worked':
      return <Notice key={key}>{A.worked(Math.round(p.durationMs / UNITS.secondMs), p.toolCount)}</Notice>;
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
function agentBody(parts: readonly Part[], results: Map<string, StepResult>, live: boolean): ReactNode[] {
  const out: ReactNode[] = [];
  let tools: Array<{ part: Part; key: number }> = [];
  const flush = () => {
    if (tools.length === 0) return;
    const failed = tools.some((t) => t.part.type === 'tool_use' && results.get(t.part.id)?.isError);
    const n = tools.length;
    const first = tools[0]!.part;
    // One failed step is one line (the X and the word), not a summary that repeats the same title.
    if (n === 1 && failed) {
      out.push(partView(first, results, tools[0]!.key));
      tools = [];
      return;
    }
    const label = PHONE_WEB.copy.work(n);
    out.push(
      <details key={`work-${tools[0]!.key}`} className="work" open={failed} data-testid="work-fold">
        <summary>{label}</summary>
        {tools.map((t) => partView(t.part, results, t.key))}
      </details>,
    );
    tools = [];
  };
  parts.forEach((p, i) => {
    // While the chat works, a step that has not finished is the live line's (present tense, spinner), never a second row.
    if (live && p.type === 'tool_use' && !results.has(p.id)) return;
    if (p.type === 'tool_use' || p.type === 'task') { tools.push({ part: p, key: i }); return; }
    flush();
    const node = partView(p, results, i);
    if (node) out.push(node);
  });
  flush();
  return out;
}

/** One message: the person's text as a bubble; an agent's text, steps and notices in reading order. */
export const MessageView = memo(function MessageView({ m, results, live = false }: { m: Msg; results: Map<string, StepResult>; live?: boolean }) {
  if (m.role === 'tool') return null;
  if (m.role === 'user') {
    const text = m.parts.map((p) => (p.type === 'text' ? p.text : '')).join('\n').trim();
    // IDX-1166: line comments sent from the Mac are one "Review comments (n)" bubble, and the note put in front of a message after a revert is a muted line.
    const comments = reviewCommentsOf(m);
    const note = agentNoteOf(m);
    if (!text && !note) return null;
    return (
      <>
        {note ? (
          <details className="agent-note" data-testid="agent-note">
            <summary>{note.label}</summary>
            <Notice>{note.note}</Notice>
          </details>
        ) : null}
        {text ? (
          <div className="msg msg-user" data-testid="msg-user">
            {comments ? (
              <div className="review-bubble" data-testid="review-comments-bubble">
                <span className="review-label">{comments.label}</span>
                <ul>{comments.items.map((c) => <li key={c.id}><code>{commentRef(c)}</code><span>{c.text}</span></li>)}</ul>
                <details className="fold"><summary>{PHONE_WEB.copy.changes.showFullMessage}</summary><RichText text={text} /></details>
              </div>
            ) : <RichText text={text} />}
            {m.queued ? <span className="msg-meta">{A.queued}</span> : null}
          </div>
        ) : null}
      </>
    );
  }
  const body = agentBody(m.parts, results, live);
  if (body.length === 0) return null;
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
});

/** Every tool result in the chat, by its tool call's id (a step shows "failed" and its last lines when its result was an error). */
export function resultsOf(messages: readonly Msg[]): Map<string, StepResult> {
  const out = new Map<string, StepResult>();
  for (const m of messages) for (const p of m.parts) if (p.type === 'tool_result') out.set(p.id, { isError: p.isError, output: p.output });
  return out;
}
