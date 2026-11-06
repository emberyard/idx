import { COCKPIT } from '@idx/protocol/config-cockpit';
import { useEffect, useMemo, useState } from 'react';
import { useActions, useIdx } from '../store/context';
import { beats, boardRows, handoffText, summaryText, type BoardRow, type Lane } from './model';

const LANES: Lane[] = ['needs', 'working', 'quiet'];

function RowButton({ row, on, onPick }: { row: BoardRow; on: boolean; onPick: () => void }) {
  return (
    <button type="button" aria-current={on || undefined} onClick={onPick}
      className={`flex w-full flex-col gap-0.5 rounded-md border-l-2 px-2.5 py-1.5 text-left outline-none transition-quick focus-visible:ring-2 focus-visible:ring-ring ${on ? 'border-foreground bg-card' : 'border-transparent hover:bg-hover'} ${row.lane === 'needs' ? 'border-attn-needs' : ''}`}>
      <span className="flex items-baseline justify-between gap-2">
        <span className="truncate text-sm font-medium text-foreground">{row.title}</span>
        <span className="shrink-0 text-xs tabular-nums text-subtle-foreground">{row.age}</span>
      </span>
      <span className="truncate text-xs text-muted-foreground">{row.project} · {row.cli}{row.model ? ` · ${row.model}` : ''}</span>
    </button>
  );
}

export function CockpitPage() {
  const sessions = useIdx((s) => s.sessions);
  const projects = useIdx((s) => s.projects);
  const attention = useIdx((s) => s.attention);
  const live = useIdx((s) => s.liveUsage);
  const actions = useActions();
  const rows = useMemo(() => boardRows({
    now: Date.now(),
    waiting: new Set(attention.map((a) => a.sessionId)),
    projectName: (id) => projects[id]?.name ?? '',
    sessions: Object.values(sessions),
  }), [sessions, projects, attention]);
  const [cursor, setCursor] = useState(0);
  const [showSummary, setShowSummary] = useState(true);
  const [copied, setCopied] = useState(false);
  const index = rows.length === 0 ? 0 : Math.min(cursor, rows.length - 1);
  const row = rows[index];

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.key === 'j' || e.key === 'ArrowDown') { e.preventDefault(); setCursor((c) => Math.min(rows.length - 1, c + 1)); }
      if (e.key === 'k' || e.key === 'ArrowUp') { e.preventDefault(); setCursor((c) => Math.max(0, c - 1)); }
      if (e.key === 'Enter' && row) { e.preventDefault(); void actions.openChat(row.projectId, row.id); }
      if ((e.key === 'h' || e.key === 'H') && row) {
        e.preventDefault();
        void navigator.clipboard?.writeText(handoffText(row)).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1600); });
      }
      if (e.key === 's' || e.key === 'S') { e.preventDefault(); setShowSummary((v) => !v); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [actions, row, rows.length]);

  const counts = {
    needs: rows.filter((r) => r.lane === 'needs').length,
    working: rows.filter((r) => r.lane === 'working').length,
    quiet: rows.filter((r) => r.lane === 'quiet').length,
  };
  const tokens = row ? live[row.id] : undefined;

  return (
    <div data-cockpit className="flex h-full min-h-0 flex-col bg-background text-foreground">
      <header className="flex items-end justify-between gap-6 border-b border-border px-5 py-3">
        <div>
          <h1 className="text-base font-medium tracking-tight">{COCKPIT.title}</h1>
          <p className="text-sm text-muted-foreground">{COCKPIT.lead}</p>
        </div>
        <p role="status" className="flex gap-3 text-xs text-muted-foreground">
          {LANES.map((lane) => (
            <span key={lane}><span className="tabular-nums text-foreground">{counts[lane]}</span> {COCKPIT.ambient[lane]}</span>
          ))}
        </p>
      </header>
      {rows.length === 0 ? (
        <div className="flex flex-1 items-center justify-center px-6">
          <p className="max-w-sm text-center text-sm text-muted-foreground">No chats yet. Start one in a project and it will show up here while it works or waits.</p>
        </div>
      ) : (
      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[minmax(0,22rem)_1fr]">
        <div className="min-h-0 overflow-auto border-b border-border lg:border-b-0 lg:border-r">
          {LANES.map((lane) => {
            const list = rows.filter((r) => r.lane === lane);
            if (list.length === 0) return null;
            return (
              <section key={lane} aria-label={COCKPIT.lanes[lane]} className="px-2 py-2">
                <h2 className="px-2 pb-1 text-xs font-medium text-subtle-foreground">{COCKPIT.lanes[lane]}</h2>
                {list.map((r) => (
                  <RowButton key={r.id} row={r} on={r.id === row?.id} onPick={() => setCursor(rows.findIndex((x) => x.id === r.id))} />
                ))}
              </section>
            );
          })}
        </div>
        <aside className="min-h-0 overflow-auto p-5">
          {row ? (
            <div className="flex flex-col gap-4">
              <div>
                <p className="text-sm font-medium">{row.title}</p>
                <p className="text-xs text-muted-foreground">{row.project}</p>
              </div>
              {showSummary ? <p className="text-sm leading-relaxed text-foreground">{summaryText(row)}</p> : null}
              <div>
                <h3 className="text-xs font-medium text-subtle-foreground">{COCKPIT.timeline}</h3>
                <ol className="mt-2 flex flex-col gap-1">
                  {beats(row).map((b) => (
                    <li key={b.label} className={`text-sm ${b.on ? 'text-foreground' : 'text-subtle-foreground'}`}>{b.on ? '●' : '○'} {b.label}</li>
                  ))}
                </ol>
              </div>
              <div>
                <h3 className="text-xs font-medium text-subtle-foreground">{COCKPIT.context}</h3>
                <p className="mt-1 text-sm text-muted-foreground">{[row.cli, row.model, row.branch].filter(Boolean).join(' · ') || 'No extra context yet.'}</p>
              </div>
              <div>
                <h3 className="text-xs font-medium text-subtle-foreground">{COCKPIT.usage}</h3>
                <p className="mt-1 text-sm tabular-nums text-muted-foreground">
                  {row.files ? `${row.files} files  +${row.add}  −${row.del}` : 'No file counts yet.'}
                  {tokens?.inputTokens || tokens?.outputTokens ? ` · ${tokens.inputTokens ?? 0} in / ${tokens.outputTokens ?? 0} out` : ''}
                </p>
              </div>
              <div className="flex gap-2">
                <button type="button" className="rounded-md bg-primary px-3 py-1.5 text-sm text-primary-foreground" onClick={() => void actions.openChat(row.projectId, row.id)}>{COCKPIT.open}</button>
                <button type="button" className="rounded-md border border-border px-3 py-1.5 text-sm" onClick={() => { void navigator.clipboard?.writeText(handoffText(row)); setCopied(true); }}>{copied ? COCKPIT.handoffDone : COCKPIT.handoff}</button>
              </div>
            </div>
          ) : null}
        </aside>
      </div>
      )}
      <p className="border-t border-border px-5 py-2 text-xs text-subtle-foreground">{COCKPIT.keys}</p>
    </div>
  );
}
