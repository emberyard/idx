import { memo, type ReactNode } from 'react';
import { PHONE_REMOTE, UNITS } from '@idx/protocol/config';
import type { Message as Msg, Part } from '@idx/protocol/schemas';
import { stepTitle } from '../steps';

const A = PHONE_REMOTE.app;

/** Plain text with ``` fenced blocks as code; nothing is rendered as HTML. */
export function RichText({ text }: { text: string }) {
  const chunks = text.split(/```[^\n]*\n?/);
  return (
    <div className="rich">
      {chunks.map((c, i) => (i % 2 === 1
        ? <pre key={i}><code>{c.replace(/\n$/, '')}</code></pre>
        : c.trim() ? <p key={i}>{c.trim()}</p> : null))}
    </div>
  );
}

function partView(p: Part, results: Map<string, { isError: boolean }>, key: number): ReactNode {
  switch (p.type) {
    case 'text':
      return p.text.trim() ? <RichText key={key} text={p.text} /> : null;
    case 'tool_use': {
      const r = results.get(p.id);
      return (
        <p key={key} className={`step${r?.isError ? ' step-failed' : ''}`} data-testid="step">
          <span className="step-dot" aria-hidden />{stepTitle(p.name, p.input)}{r?.isError ? ` · ${A.toolFailed}` : ''}
        </p>
      );
    }
    case 'notice':
      return <p key={key} className={`notice${p.tone === 'error' ? ' notice-error' : ''}`}>{p.title}</p>;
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

/** One message: the person's text as a bubble; an agent's text, steps and notices in reading order. */
export const MessageView = memo(function MessageView({ m, results }: { m: Msg; results: Map<string, { isError: boolean }> }) {
  if (m.role === 'tool') return null;
  if (m.role === 'user') {
    const text = m.parts.map((p) => (p.type === 'text' ? p.text : '')).join('\n').trim();
    if (!text) return null;
    return (
      <div className="msg msg-user" data-testid="msg-user">
        <RichText text={text} />
        {m.queued ? <span className="msg-meta">{A.queued}</span> : null}
      </div>
    );
  }
  const body = m.parts.map((p, i) => partView(p, results, i)).filter(Boolean);
  if (body.length === 0) return null;
  return <div className="msg msg-agent" data-testid="msg-agent">{body}</div>;
});

/** Every tool result in the chat, by its tool call's id (a step shows "failed" when its result was an error). */
export function resultsOf(messages: readonly Msg[]): Map<string, { isError: boolean }> {
  const out = new Map<string, { isError: boolean }>();
  for (const m of messages) for (const p of m.parts) if (p.type === 'tool_result') out.set(p.id, { isError: p.isError });
  return out;
}
