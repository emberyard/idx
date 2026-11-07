import { COCKPIT, COCKPIT_TIME } from '@idx/protocol/config-cockpit';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useActions, useIdx } from '../store/context';
import { boardRows, changedLine, defaultScope, handoffText, isGenericStatus, summaryText, visibleRows, type BoardRow, type Scope } from './model';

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

function useWideBoard(): boolean {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia(`(min-width: ${COCKPIT_TIME.widePx}px)`);
    const apply = () => setWide(mq.matches);
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, []);
  return wide;
}

function statusLine(row: BoardRow, activity: { kind: string; text?: string } | undefined): string {
  const note = liveNote(activity);
  if (note && row.lane === 'working') return note;
  return summaryText(row);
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
  const copyTimer = useRef(0);

  const markCopied = (ok: boolean) => {
    window.clearTimeout(copyTimer.current);
    setCopied(ok ? 'ok' : 'fail');
    copyTimer.current = window.setTimeout(() => setCopied(null), COCKPIT_TIME.copyMs);
  };

  useEffect(() => () => window.clearTimeout(copyTimer.current), []);
  useEffect(() => { setCopied(null); }, [row?.id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (paletteOpen || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'Escape') { e.preventDefault(); setScope('needs'); setCursor(0); return; }
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      const hit = SCOPES.find((s) => s.key === e.key);
      if (hit) { e.preventDefault(); setScope(hit.id); setCursor(0); return; }
      if (list.length === 0) return;
      if (e.key === 'j' || e.key === 'ArrowDown') { e.preventDefault(); setCursor(Math.min(list.length - 1, index + 1)); }
      if (e.key === 'k' || e.key === 'ArrowUp') { e.preventDefault(); setCursor(Math.max(0, index - 1)); }
      if (e.key === 'Enter' && row) { e.preventDefault(); void actions.openChat(row.projectId, row.id); }
      if ((e.key === 'h' || e.key === 'H') && row) {
        e.preventDefault();
        const text = handoffText(row);
        if (!navigator.clipboard?.writeText) { markCopied(false); return; }
        void navigator.clipboard.writeText(text).then(() => markCopied(true), () => markCopied(false));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [actions, index, list.length, paletteOpen, row]);

  const counts = {
    needs: rows.filter((r) => r.lane === 'needs').length,
    working: rows.filter((r) => r.lane === 'working').length,
    quiet: rows.filter((r) => r.lane === 'quiet').length,
    all: rows.length,
  };
  const tokens = row ? live[row.id] : undefined;
  const jump = (): { label: string; to: Scope } | null => {
    if (list.length > 0) return null;
    if (counts.working > 0 && active !== 'working') return { label: COCKPIT.jumpWorking, to: 'working' };
    if (counts.quiet > 0 && active !== 'quiet') return { label: COCKPIT.jumpSettled, to: 'quiet' };
    return null;
  };
  const nextJump = jump();
  const wide = useWideBoard();
  const split = wide && !!row;

  const head = (
    <header className="flex w-full items-end border-b border-border px-2">
      <div role="tablist" aria-label={COCKPIT.title} className="flex flex-wrap">
        {SCOPES.map((s) => (
          <button key={s.id} type="button" role="tab" aria-selected={active === s.id} aria-keyshortcuts={s.key} onClick={() => { setScope(s.id); setCursor(0); }}
            className={`-mb-px border-b-2 px-2.5 py-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${active === s.id ? 'border-foreground text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'}`}>
            {COCKPIT.scopes[s.id]} <span className="ml-1 tabular-nums text-muted-foreground">{counts[s.id]}</span>
          </button>
        ))}
      </div>
    </header>
  );

  return (
    <div data-cockpit aria-keyshortcuts="j k Enter h 1 2 3 0 Escape" className="flex h-full min-h-0 flex-col bg-background text-foreground">
      {head}
    <div className="flex min-h-0 flex-1">
    <div className={`flex min-h-0 flex-col ${split ? 'w-80 shrink-0 border-r border-border' : 'min-w-0 flex-1'}`}>
      {rows.length === 0 ? (
        <div className="flex flex-1 flex-col items-start justify-center px-5 pb-16">
          <p className="max-w-sm text-sm text-muted-foreground">No chats yet. Start one in a project and it will show up here while it works or waits.</p>
          <button type="button" className="mt-4 rounded-md bg-primary px-3 py-1.5 text-sm text-primary-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => void actions.newChat()}>{COCKPIT.start}</button>
        </div>
      ) : list.length === 0 ? (
        <div className="flex flex-1 flex-col items-start justify-center px-5 pb-16">
          <div className="max-w-sm">
            <h2 className="text-sm font-medium">{active === 'needs' ? COCKPIT.caughtUp : active === 'all' ? COCKPIT.caughtUp : COCKPIT.empty[active]}</h2>
            {nextJump ? (
              <button type="button" className="mt-4 rounded-md bg-primary px-3 py-1.5 text-sm text-primary-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => { setScope(nextJump.to); setCursor(0); }}>
                {nextJump.label}
              </button>
            ) : null}
          </div>
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-auto">
          <div className="flex w-full flex-col pb-8" role="list" aria-label={COCKPIT.scopes[active]}>
            {list.map((r, i) => {
              const on = r.id === row?.id;
              const ask = statusLine(r, activity[r.id]);
              const showAsk = !isGenericStatus(r, ask);
              const meta = [r.project, r.cli].filter(Boolean).join(' · ');
              const mixed = list.some((item) => item.lane !== list[0]?.lane);
              const group = mixed && (i === 0 || list[i - 1]?.lane !== r.lane);
              const closed = wide
                ? (r.error && showAsk ? `Error — ${ask}` : '')
                : (on || !showAsk ? '' : r.error ? `Error — ${ask}` : ask);
              return (
                <div key={r.id} role="listitem">
                  {group ? <p className={`px-3 pb-1 text-xs font-medium text-foreground ${i === 0 ? 'pt-2' : 'pt-5'}`}>{COCKPIT.scopes[r.lane]}</p> : null}
                  <div className={`border-l-2 ${on && !wide ? 'border-foreground' : 'border-transparent'} ${i < list.length - 1 || (on && !wide) ? 'border-b border-border' : ''}`}>
                  <RowButton row={r} on={on} wide={wide} index={i} total={list.length} snippet={closed} onPick={() => setCursor(i)} />
                  {on && !wide ? (
                    <div className="flex flex-col gap-2 pb-3 pl-7 pr-5">
                      {showAsk ? <p className="max-w-prose text-base leading-7">{ask}</p> : null}
                      {changedLine(r) && r.lane === 'needs' ? <p className="text-xs text-muted-foreground">{changedLine(r)}</p> : null}
                      <div className="flex flex-wrap items-center gap-3">
                        {meta ? <p className="text-xs text-muted-foreground">{meta}</p> : null}
                        <button type="button" className="rounded-md bg-primary px-3 py-1.5 text-sm text-primary-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => void actions.openChat(r.projectId, r.id)}>{COCKPIT.open}</button>
                        {copied ? <span aria-live="polite" className="text-xs text-muted-foreground">{copied === 'ok' ? COCKPIT.handoffDone : COCKPIT.handoffFail}</span> : null}
                      </div>
                      {tokens?.inputTokens || tokens?.outputTokens ? <p className="text-xs tabular-nums text-muted-foreground">{tokens.inputTokens ?? 0} in, {tokens.outputTokens ?? 0} out this turn</p> : null}
                    </div>
                  ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
    {split && row ? (
      <aside aria-label={row.title} className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto">
        <div className="mx-auto flex w-full max-w-3xl flex-col px-8 py-5">
          <div className="flex items-start justify-between gap-6">
            <div className="min-w-0">
              <h2 className="truncate text-xl font-medium tracking-tight">{row.title}</h2>
              <p className="mt-1 text-xs text-muted-foreground">{[row.project, row.cli].filter(Boolean).join(' · ')}</p>
            </div>
            <button type="button" className="shrink-0 rounded-md bg-primary px-3 py-1.5 text-sm text-primary-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => void actions.openChat(row.projectId, row.id)}>{COCKPIT.open}</button>
          </div>
          <div className="mt-4 flex flex-col gap-3">
            {!isGenericStatus(row, statusLine(row, activity[row.id])) ? <p className="max-w-prose text-base leading-7">{statusLine(row, activity[row.id])}</p> : null}
            {changedLine(row) && row.lane === 'needs' ? <p className="text-xs text-muted-foreground">{changedLine(row)}</p> : null}
            {tokens?.inputTokens || tokens?.outputTokens ? <p className="text-xs tabular-nums text-muted-foreground">{tokens.inputTokens ?? 0} in, {tokens.outputTokens ?? 0} out this turn</p> : null}
            {copied ? <span aria-live="polite" className="text-xs text-muted-foreground">{copied === 'ok' ? COCKPIT.handoffDone : COCKPIT.handoffFail}</span> : null}
          </div>
        </div>
      </aside>
    ) : null}
    </div>
    </div>
  );
}

function RowButton({ row, on, wide, index, total, snippet, onPick }: { row: BoardRow; on: boolean; wide: boolean; index: number; total: number; snippet: string; onPick: () => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!on) return;
    ref.current?.scrollIntoView({ block: 'nearest' });
    ref.current?.focus({ preventScroll: true });
  }, [on]);
  const detail = wide ? (row.error && snippet ? snippet : '') : snippet;
  return (
    <button ref={ref} type="button" aria-current={on || undefined} aria-expanded={wide ? undefined : on} aria-posinset={index + 1} aria-setsize={total} onClick={onPick}
      className={`flex w-full items-start gap-2 py-1.5 pl-3 pr-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring ${wide ? 'border-l-2' : ''} ${wide && on ? 'border-foreground' : wide ? 'border-transparent' : ''} ${on ? '' : 'hover:bg-hover'}`}>
      <span className={`mt-1.5 size-1.5 shrink-0 rounded-full ${row.error ? 'bg-status-error' : row.lane === 'needs' ? 'bg-attn-needs' : row.lane === 'working' ? 'bg-status-working' : 'bg-status-idle'}`} aria-hidden />
      <span className="min-w-0">
        <span className={wide ? 'flex w-full items-baseline gap-2' : 'inline-flex max-w-full items-baseline gap-2'}>
          <span className={`min-w-0 truncate text-sm ${wide ? 'flex-1' : ''} ${on ? 'font-medium text-foreground' : 'text-muted-foreground'}`}>{row.title}</span>
          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{row.age}</span>
        </span>
        {detail ? <span className="block text-xs text-muted-foreground line-clamp-2">{detail}</span> : null}
      </span>
    </button>
  );
}
