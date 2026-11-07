import { ANSWER_MARKUP, PHONE_CHAT_V2, UNITS } from '@idx/protocol/config';
import { useEffect, useId, useState, type ReactNode } from 'react';
import { parseInline } from '@idx/phone-core';

/** One bundled renderer, loaded only when a diagram fence is on screen. */
let mermaidReady: Promise<typeof import('mermaid').default> | null = null;
let queue: Promise<unknown> = Promise.resolve();

function loadMermaid() {
  mermaidReady ??= import('mermaid').then((mod) => {
    const mermaid = mod.default;
    mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', suppressErrorRendering: true, htmlLabels: false, fontFamily: 'inherit' });
    return mermaid;
  });
  return mermaidReady;
}

type Block =
  | { kind: 'p'; text: string }
  | { kind: 'h'; level: number; text: string }
  | { kind: 'hr' }
  | { kind: 'code'; lang: string; text: string }
  | { kind: 'quote'; text: string }
  | { kind: 'list'; ordered: boolean; items: Item[] }
  | { kind: 'table'; head: string[]; rows: string[][] };

type Item = { text: string; task: 'open' | 'done' | null; children: Item[] };

const FENCE = /^(```+|~~~+)(.*)$/;
const LIST = /^(\s*)([-*+]|\d+\.)\s+(.*)$/;
const TASK = /^\[( |x|X)\]\s*(.*)$/;

function isTableSep(line: string): boolean {
  const cells = line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|');
  return cells.length > 0 && cells.every((c) => /^\s*:?-{3,}:?\s*$/.test(c));
}

function cellsOf(line: string): string[] {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
}

const HEADING = /^(#{1,6})\s+(.*)$/;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;

function blockStart(line: string): boolean {
  return FENCE.test(line) || /^\s*\|/.test(line) || /^>\s?/.test(line) || LIST.test(line) || HEADING.test(line) || RULE.test(line);
}

/** ticket 801: fences, tables, lists, quotes and paragraphs. No HTML from the answer is kept. */
export function blocksOf(src: string): Block[] {
  const lines = src.replace(/\r\n/g, '\n').split('\n');
  const out: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? '';
    const fence = FENCE.exec(line);
    if (fence) {
      const tick = fence[1] ?? '```';
      const lang = (fence[2] ?? '').trim().split(/\s+/)[0] ?? '';
      const body: string[] = [];
      i += 1;
      while (i < lines.length && !(lines[i] ?? '').startsWith(tick)) { body.push(lines[i] ?? ''); i += 1; }
      if (i < lines.length) i += 1;
      out.push({ kind: 'code', lang, text: body.join('\n') });
      continue;
    }
    if (line.trim().startsWith('|') && isTableSep(lines[i + 1] ?? '')) {
      const head = cellsOf(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && (lines[i] ?? '').trim().startsWith('|')) { rows.push(cellsOf(lines[i] ?? '')); i += 1; }
      out.push({ kind: 'table', head, rows });
      continue;
    }
    if (/^>\s?/.test(line)) {
      const q: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i] ?? '')) { q.push((lines[i] ?? '').replace(/^>\s?/, '')); i += 1; }
      out.push({ kind: 'quote', text: q.join('\n') });
      continue;
    }
    if (LIST.test(line)) {
      const items: Item[] = [];
      const ordered = /^\s*\d+\./.test(line);
      while (i < lines.length && LIST.test(lines[i] ?? '')) {
        const m = LIST.exec(lines[i] ?? '')!;
        const depth = Math.floor((m[1] ?? '').length / 2);
        const task = TASK.exec(m[3] ?? '');
        const item: Item = { text: task ? task[2] ?? '' : m[3] ?? '', task: task ? ((task[1] ?? ' ').toLowerCase() === 'x' ? 'done' : 'open') : null, children: [] };
        const pile = depth > 0 && items.length > 0 ? items[items.length - 1]!.children : items;
        (depth > 0 && items.length > 0 ? pile : items).push(item);
        i += 1;
      }
      out.push({ kind: 'list', ordered, items });
      continue;
    }
    if (RULE.test(line)) { out.push({ kind: 'hr' }); i += 1; continue; }
    const heading = HEADING.exec(line);
    if (heading) {
      // #### and deeper read as the smallest heading on a phone (never as raw marks).
      out.push({ kind: 'h', level: Math.min(3, (heading[1] ?? '#').length), text: heading[2] ?? '' });
      i += 1;
      continue;
    }
    if (line.trim() === '') { i += 1; continue; }
    const para: string[] = [line];
    i += 1;
    while (i < lines.length && (lines[i] ?? '').trim() !== '' && !blockStart(lines[i] ?? '')) { para.push(lines[i] ?? ''); i += 1; }
    out.push({ kind: 'p', text: para.join('\n') });
  }
  return out;
}

/**
 * IDX-922: inline runs from the shared phone parser (phone-core `parseInline`, the iPhone app's), so **bold**, *italic*, `code`,
 * links and bare URLs read the same on both phones and never show their marks. Links open in a new tab; only http(s) is ever a link.
 */
function inline(text: string): ReactNode[] {
  // ~~struck~~ is split off first (the shared parser has no strike run); each piece then goes through the shared runs.
  const parts = text.split(/~~([^~\n]+)~~/);
  if (parts.length > 1) return parts.map((t, i) => (i % 2 === 1 ? <del key={`s${i}`}>{runs(t)}</del> : <span key={`s${i}`}>{runs(t)}</span>));
  return runs(text);
}

function runs(text: string): ReactNode[] {
  return parseInline(text).map((r, i) => {
    switch (r.t) {
      case 'strong': return <strong key={i}>{r.s}</strong>;
      case 'em': return <em key={i}>{r.s}</em>;
      case 'code': return <code key={i} className="inline">{r.s}</code>;
      case 'path': return <code key={i} className="inline">{r.s}</code>;
      case 'link': return <a key={i} href={r.href} className="md-link" target="_blank" rel="noopener noreferrer">{r.s}</a>;
      case 'url': return <a key={i} href={r.href} className="md-link" target="_blank" rel="noopener noreferrer">{r.href}</a>;
      default: return r.s;
    }
  });
}

function Items({ items, ordered }: { items: Item[]; ordered: boolean }) {
  const Tag = ordered ? 'ol' : 'ul';
  return (
    <Tag>
      {items.map((item, i) => (
        <li key={i} className={item.task ? 'task' : undefined}>
          {item.task ? <input type="checkbox" disabled checked={item.task === 'done'} /> : null}
          {inline(item.text)}
          {item.children.length > 0 ? <Items items={item.children} ordered={false} /> : null}
        </li>
      ))}
    </Tag>
  );
}

/**
 * IDX-922: a fenced block wraps (no sideways scroll) and a long one opens at its first lines with "Show N more lines" (the iPhone app's
 * limit), so a 300-line paste does not bury the rest of the answer. Copy always takes all of it.
 */
function CodeFence({ lang, text }: { lang: string; text: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return undefined;
    const t = setTimeout(() => setCopied(false), UNITS.secondMs * 2);
    return () => clearTimeout(t);
  }, [copied]);
  const [all, setAll] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(t);
  }, [copied]);
  const lines = text.split('\n');
  const max = PHONE_CHAT_V2.diffMaxLines;
  const cut = !all && lines.length > max;
  return (
    <div className="md-code" data-testid="code-block">
      <div className="md-code-bar">
        <span data-testid="code-lang">{lang || 'text'}</span>
        <button type="button" className="md-copy" aria-live="polite" onClick={() => { void navigator.clipboard?.writeText(text).then(() => setCopied(true), () => setCopied(false)); }}>
          {copied ? ANSWER_MARKUP.copy.copied : ANSWER_MARKUP.copy.copyCode}
        </button>
      </div>
      <pre><code>{cut ? lines.slice(0, max).join('\n') : text}</code></pre>
      {lines.length > max ? (
        <button type="button" className="md-more" data-testid="code-more" onClick={() => setAll((v) => !v)}>
          {all ? PHONE_CHAT_V2.copy.showLess : PHONE_CHAT_V2.copy.showMore(lines.length - max)}
        </button>
      ) : null}
    </div>
  );
}

function Diagram({ code }: { code: string }) {
  const rawId = useId().replace(/[^a-zA-Z0-9]/g, '');
  const [svg, setSvg] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    const job = queue.then(async () => {
      const mermaid = await loadMermaid();
      const { svg: next } = await mermaid.render(`diagram${rawId}${Math.random().toString(ANSWER_MARKUP.idRadix).slice(ANSWER_MARKUP.idSliceFrom, ANSWER_MARKUP.idSliceTo)}`, code);
      return next;
    });
    queue = job.then(() => undefined, () => undefined);
    job.then(
      (next) => { if (live) setSvg(next); },
      () => { if (live) setFailed(true); },
    );
    return () => { live = false; };
  }, [code, rawId]);
  if (!svg || failed) return <CodeFence lang={ANSWER_MARKUP.diagramLang} text={code} />;
  const doc = `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:transparent}svg{display:block;max-width:100%;height:auto}</style></head><body>${svg}</body></html>`;
  return (
    <div className="md-diagram" data-testid="diagram" role="img" aria-label={ANSWER_MARKUP.copy.diagram}>
      <iframe title={ANSWER_MARKUP.copy.diagram} sandbox="" srcDoc={doc} />
    </div>
  );
}

function BlockView({ block }: { block: Block }) {
  if (block.kind === 'code') {
    return block.lang === ANSWER_MARKUP.diagramLang ? <Diagram code={block.text} /> : <CodeFence lang={block.lang} text={block.text} />;
  }
  if (block.kind === 'table' && block.head.length > 2) {
    return (
      <div className="md-records" data-testid="md-table">
        {block.rows.map((row, r) => (
          <div key={r} className="md-record">
            {block.head.map((label, i) => (
              <div key={i} className="md-record-row">
                <span className="md-record-label">{inline(label)}</span>
                <span>{inline(row[i] ?? '')}</span>
              </div>
            ))}
          </div>
        ))}
      </div>
    );
  }
  if (block.kind === 'table') {
    return (
      <div className="md-table" role="region" aria-label={ANSWER_MARKUP.copy.table} tabIndex={0} data-testid="md-table">
        <table>
          <thead><tr>{block.head.map((c, i) => <th key={i} className={i === 0 ? 'md-sticky' : undefined}>{inline(c)}</th>)}</tr></thead>
          <tbody>{block.rows.map((row, r) => <tr key={r}>{row.map((c, i) => <td key={i} className={i === 0 ? 'md-sticky' : undefined}>{inline(c)}</td>)}</tr>)}</tbody>
        </table>
      </div>
    );
  }
  if (block.kind === 'hr') return <hr />;
  if (block.kind === 'h') {
    const Tag = (`h${block.level}` as 'h1' | 'h2' | 'h3');
    return <Tag>{inline(block.text)}</Tag>;
  }
  if (block.kind === 'quote') return <blockquote>{inline(block.text)}</blockquote>;
  if (block.kind === 'list') return <Items items={block.items} ordered={block.ordered} />;
  return <p>{inline(block.text)}</p>;
}

/** An answer on the phone: the same blocks as the desktop chat, without running any HTML from the text. */
export function RichText({ text }: { text: string }) {
  return (
    <div className="rich">
      {blocksOf(text).map((block, i) => <BlockView key={i} block={block} />)}
    </div>
  );
}
