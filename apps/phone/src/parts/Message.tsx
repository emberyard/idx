import { memo, useState, type ReactNode } from 'react';
import { parseMarkdown, type Inline, type ListItem } from '@idx/phone-core';
import { PHONE_CHAT_V2, PHONE_REMOTE, UNITS } from '@idx/protocol/config';
import type { Message as Msg, Part } from '@idx/protocol/schemas';
import { stepTitle } from '../steps';

const A = PHONE_REMOTE.app;
const C = PHONE_CHAT_V2.copy;

function copyText(text: string): void {
  const clip = navigator.clipboard;
  if (clip?.writeText) void clip.writeText(text).catch(() => undefined);
}

function Inlines({ items }: { items: Inline[] }) {
  return (
    <>
      {items.map((part, i) => {
        if (part.t === 'text') return <span key={i}>{part.s}</span>;
        if (part.t === 'strong') return <strong key={i}>{part.s}</strong>;
        if (part.t === 'em') return <em key={i}>{part.s}</em>;
        if (part.t === 'code') return <code key={i} className="md-inline">{part.s}</code>;
        if (part.t === 'link') return <a key={i} href={part.href} target="_blank" rel="noreferrer">{part.s}</a>;
        if (part.t === 'url') return <a key={i} href={part.href} target="_blank" rel="noreferrer" className="md-mono">{part.href}</a>;
        return <button key={i} type="button" className="md-path" onClick={() => copyText(part.s)}>{part.s}</button>;
      })}
    </>
  );
}

function Items({ items }: { items: ListItem[] }) {
  if (items.length === 0) return null;
  const ordered = items[0]?.ordered === true;
  const Tag = ordered ? 'ol' : 'ul';
  return (
    <Tag className="md-list">
      {items.map((item, i) => (
        <li key={i} className={item.task === null ? undefined : item.task ? 'md-task md-task-on' : 'md-task'}>
          {item.task === null ? null : <span className="md-box" aria-hidden>{item.task ? '☑' : '☐'}</span>}
          <Inlines items={item.in} />
          {item.children.length > 0 ? <Items items={item.children} /> : null}
        </li>
      ))}
    </Tag>
  );
}

function Code({ text, lang, open }: { text: string; lang: string; open: boolean }) {
  const [copied, setCopied] = useState(false);
  const wide = text.split('\n').some((l) => l.length > 48);
  return (
    <div className="md-code" data-testid="code-block">
      <div className="md-code-head">
        <span data-testid="code-lang">{lang.trim() || C.codeLang}{open ? ' …' : ''}</span>
        <button type="button" data-testid="code-copy" onClick={() => { copyText(text); setCopied(true); }}>{copied ? C.copied : C.copyCode}</button>
      </div>
      <pre className="md-pre"><code>{text}</code></pre>
      {wide ? <p className="md-hint">{C.scrollHint}</p> : null}
    </div>
  );
}

function Table({ head, rows }: { head: Inline[][]; rows: Inline[][][] }) {
  return (
    <div className="md-table" data-testid="md-table">
      <table>
        <thead><tr>{head.map((cell, i) => <th key={i} className={i === 0 ? 'md-sticky' : undefined}><Inlines items={cell} /></th>)}</tr></thead>
        <tbody>
          {rows.map((row, r) => (
            <tr key={r}>{row.map((cell, i) => <td key={i} className={i === 0 ? 'md-sticky' : undefined}><Inlines items={cell} /></td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Markdown for a chat turn. An unclosed fence stays a code block. Nothing is injected as HTML. */
export function RichText({ text }: { text: string }) {
  const blocks = parseMarkdown(text);
  return (
    <div className="rich md">
      {blocks.map((b, i) => {
        if (b.t === 'code') return <Code key={i} text={b.text} lang={b.lang} open={b.open} />;
        if (b.t === 'h') { const Tag = (`h${b.level}` as const); return <Tag key={i}><Inlines items={b.in} /></Tag>; }
        if (b.t === 'quote') return <blockquote key={i}><Inlines items={b.in} /></blockquote>;
        if (b.t === 'list') return <Items key={i} items={b.items} />;
        if (b.t === 'table') return <Table key={i} head={b.head} rows={b.rows} />;
        return <p key={i}><Inlines items={b.in} /></p>;
      })}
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
