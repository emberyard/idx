import { COCKPIT } from '@idx/protocol/config-cockpit';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useActions, useIdx } from '../store/context';
import { boardRows, defaultScope, handoffText, isGenericStatus, summaryText, visibleRows, type BoardRow, type Scope } from './model';

function liveNote(act: { kind: string; text?: string } | undefined): string | null {
  if (!act || act.kind === 'none') return null;
  if (act.kind === 'note' && act.text) return act.text;
  if (act.kind === 'compacting') return COCKPIT.compacting;
  if (act.kind === 'retry') return COCKPIT.retrying;
  return null;
}

const SCOPES: { id: Scope; key: string }[] = [
  { id: 'needs', key: '1' },
  { id: 'working', key: '2' },
  { id: 'quiet', key: '3' },
  { id: 'all', key: '0' },
];

function RowButton({ row, on, index, total, onPick }: { row: BoardRow; on: boolean; index: number; total: number; onPick: () => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (on) ref.current?.scrollIntoView({ block: 'nearest' }); }, [on]);
  return (
    <button ref={ref} type="button" aria-current={on || undefined} aria-posinset={index + 1} aria-setsize={total} onClick={onPick}
      className={`flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left outline-none transition-quick focus-visible:ring-2 focus-visible:ring-ring ${on ? 'bg-card' : 'hover:bg-hover'}`}>
      <span className={`mt-1.5 size-1.5 shrink-0 rounded-full ${row.lane === 'needs' ? 'bg-attn-needs' : row.lane === 'working' ? 'bg-status-working' : 'bg-status-idle'}`} aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <span className={`min-w-0 flex-1 truncate text-sm text-foreground ${on ? 'font-medium' : ''}`}>{row.title}</span>
          <span className="shrink-0 text-xs tabular-nums text-subtle-foreground">{row.age}</span>
        </span>
        <span className="block truncate text-xs text-muted-foreground">{row.project}</span>
      </span>
    </button>
  );
}

export function CockpitPage() {
  const sessions = useIdx((s) => s.sessions);
  const projects = useIdx((s) => s.projects);
  const attention = useIdx((s) => s.attention);
  const paletteOpen = useIdx((s) => s.paletteOpen);
  const live = useIdx((s) => s.liveUsage);
  const activity = useIdx((s) => s.activity);
  const actions = useActions();
  const rows = useMemo(() => boardRows({
    now: Date.now(),
    waiting: new Set(attention.map((a) => a.sessionId)),
    reasons: Object.fromEntries(attention.filter((a) => a.summary).map((a) => [a.sessionId, a.summary!])),
    projectName: (id) => projects[id]?.name ?? '',
    sessions: Object.values(sessions),
  }), [sessions, projects, attention]);
  const [scope, setScope] = useState<Scope | null>(null);
  const active = scope ?? defaultScope(rows);
  const list = useMemo(() => visibleRows(rows, active), [rows, active]);
  const [cursor, setCursor] = useState(0);
  const [copied, setCopied] = useState<'ok' | 'fail' | null>(null);
  const index = list.length === 0 ? 0 : Math.min(cursor, list.length - 1);
  const row = list[index];

  useEffect(() => { setCopied(null); }, [row?.id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (paletteOpen || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'Escape') { e.preventDefault(); setScope('needs'); setCursor(0); return; }
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      const hit = SCOPES.find((s) => s.key === e.key);
      if (hit) { e.preventDefault(); setScope(hit.id); setCursor(0); return; }
      if (e.key === 'j' || e.key === 'ArrowDown') { e.preventDefault(); setCursor((c) => Math.min(list.length - 1, c + 1)); }
      if (e.key === 'k' || e.key === 'ArrowUp') { e.preventDefault(); setCursor((c) => Math.max(0, c - 1)); }
      if (e.key === 'Enter' && row) { e.preventDefault(); void actions.openChat(row.projectId, row.id); }
      if ((e.key === 'h' || e.key === 'H') && row) {
        e.preventDefault();
        const text = handoffText(row);
        const done = (ok: boolean) => { setCopied(ok ? 'ok' : 'fail'); window.setTimeout(() => setCopied(null), 1600); };
        if (!navigator.clipboard?.writeText) { done(false); return; }
        void navigator.clipboard.writeText(text).then(() => done(true), () => done(false));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [actions, list.length, paletteOpen, row]);

  const counts = {
    needs: rows.filter((r) => r.lane === 'needs').length,
    working: rows.filter((r) => r.lane === 'working').length,
    quiet: rows.filter((r) => r.lane === 'quiet').length,
    all: rows.length,
  };
  const tokens = row ? live[row.id] : undefined;
  const letter = row ? handoffText(row) : '';
  const line = row ? (liveNote(activity[row.id]) ?? summaryText(row)) : '';
  const showLine = row ? !isGenericStatus(row, line) : false;

  return (
    <div data-cockpit className="flex h-full min-h-0 flex-col bg-background text-foreground">
      <header className="flex items-center justify-between gap-4 border-b border-border px-4 py-2">
        <h1 className="text-sm font-medium">{COCKPIT.title}</h1>
        <div role="tablist" aria-label={COCKPIT.title} className="flex gap-1">
          {SCOPES.map((s) => (
            <button key={s.id} type="button" role="tab" aria-selected={active === s.id} onClick={() => { setScope(s.id); setCursor(0); }}
              className={`rounded-md px-2 py-1 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring ${active === s.id ? 'bg-card text-foreground' : 'text-muted-foreground hover:bg-hover'}`}>
              {COCKPIT.scopes[s.id]} <span className="tabular-nums">{counts[s.id]}</span>
            </button>
          ))}
        </div>
      </header>
      {rows.length === 0 ? (
        <div className="flex flex-1 items-center justify-center px-6">
          <p className="max-w-sm text-center text-sm text-muted-foreground">No chats yet. Start one in a project and it will show up here while it works or waits.</p>
        </div>
      ) : (
        <div className={`grid min-h-0 flex-1 grid-cols-1 ${list.length === 0 ? '' : 'md:grid-cols-[16rem_minmax(0,1fr)]'}`}>
          <nav className={`min-h-0 overflow-auto p-2 ${list.length === 0 ? 'hidden' : 'border-b border-border md:border-b-0 md:border-r'}`} aria-label={COCKPIT.scopes[active]}>
            {list.map((r, i) => (
              <RowButton key={r.id} row={r} on={r.id === row?.id} index={i} total={list.length} onPick={() => setCursor(i)} />
            ))}
          </nav>
          <article className="min-h-0 overflow-auto px-6 py-5 md:px-10">
            {!row ? (
              <div className="mx-auto max-w-xl pt-16">
                <h2 className="text-xl font-medium tracking-tight">{COCKPIT.caughtUp}</h2>
                <p className="mt-2 text-sm text-muted-foreground">{COCKPIT.caughtUpMore}</p>
              </div>
            ) : (
              <div className="mx-auto flex max-w-xl flex-col gap-4">
                <p className="text-xs text-muted-foreground">{index + 1} of {list.length} · {row.project} · {row.cli}{row.model ? ` · ${row.model}` : ''}{row.branch ? ` · ${row.branch}` : ''}</p>
                <h2 className="text-xl font-medium tracking-tight">{row.title}</h2>
                {showLine ? <p className="text-sm text-foreground">{line}</p> : null}
                <p className="max-w-prose text-base leading-relaxed text-foreground">{letter}</p>
                {tokens?.inputTokens || tokens?.outputTokens ? <p className="text-xs tabular-nums text-muted-foreground">{tokens.inputTokens ?? 0} in, {tokens.outputTokens ?? 0} out this turn</p> : null}
                {list[index + 1] ? <button type="button" className="self-start rounded-md px-0 py-1 text-left text-xs text-subtle-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring" onClick={() => setCursor(index + 1)}>Next · {list[index + 1].title}</button> : null}
                <div className="flex gap-2">
                  <button type="button" className="rounded-md bg-primary px-3 py-1.5 text-sm text-primary-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => void actions.openChat(row.projectId, row.id)}>{COCKPIT.open}</button>
                  <button type="button" className="rounded-md px-3 py-1.5 text-sm text-muted-foreground outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring" onClick={() => {
                    if (!navigator.clipboard?.writeText) { setCopied('fail'); return; }
                    void navigator.clipboard.writeText(letter).then(() => setCopied('ok'), () => setCopied('fail'));
                  }}>{copied === 'ok' ? COCKPIT.handoffDone : copied === 'fail' ? COCKPIT.handoffFail : COCKPIT.handoff}</button>
                </div>
              </div>
            )}
          </article>
        </div>
      )}
      <p className="border-t border-border px-4 py-1.5 text-xs text-subtle-foreground">{COCKPIT.keys}</p>
    </div>
  );
}
