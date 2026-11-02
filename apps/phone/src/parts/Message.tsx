import { memo, type ReactNode } from 'react';
import { PHONE_CHAT_V2, PHONE_REMOTE, UNITS } from '@idx/protocol/config';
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

/** Every tool result in the chat, by its tool call's id (a step shows "failed" when its result was an error). */
export function resultsOf(messages: readonly Msg[]): Map<string, { isError: boolean }> {
  const out = new Map<string, { isError: boolean }>();
  for (const m of messages) for (const p of m.parts) if (p.type === 'tool_result') out.set(p.id, { isError: p.isError });
  return out;
}
