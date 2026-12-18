import { BG_AGENTS } from '@idx/protocol/config-bg-agents';
import { SquareTerminal } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { BgAgent, BgAgentsResult } from '../host/rpc';
import { formatAge } from '../lib/format';
import { uid } from '../lib/uid';
import { useClient, useIdx, useIdxStore } from '../store/context';
import { useLab } from '../store/labs';
import { projectLabel } from '../store/selectors';
import { Button, Dialog, toast, Truncate, EmptyState } from '../ui';
import { StopConfirm } from '../ui/StopConfirm';
import { useBgAgentsView } from './state';

const C = BG_AGENTS.copy;

/** Agents of this project first; the rest (other projects, folders that are no project) are only counted. Pure, for tests. */
export function splitForProject(agents: readonly BgAgent[], projectId: string): { mine: BgAgent[]; elsewhere: number } {
  const mine = agents.filter((a) => a.projectId === projectId);
  return { mine, elsewhere: agents.length - mine.length };
}

function Row({ a, now, busy, asking, peeking, peekText, onAsk, onCancel, onStop, onOpen, onPeek }: {
  a: BgAgent; now: number; busy: boolean; asking: boolean; peeking: boolean; peekText: string | null;
  onAsk(): void; onCancel(): void; onStop(): void; onOpen(): void; onPeek(): void;
}) {
  const live = a.status === 'running' || a.status === 'waiting';
  return (
    <li data-bg-agent={a.id} data-bg-status={a.status} className="flex flex-col gap-1 rounded-md px-2 py-1.5 text-sm state-fill">
      <div className="flex min-w-0 items-center gap-2">
        <Truncate text={a.name} className="min-w-0 flex-1 font-medium text-foreground" />
        <span className="shrink-0 text-xs text-muted-foreground" data-bg-started>{a.startedAt === null ? C.startedUnknown : C.startedAgo(formatAge(now - a.startedAt))}</span>
        <span className="w-24 shrink-0 text-xs text-foreground" data-bg-status-word>{C.status[a.status]}</span>
        <Button size="xs" variant="secondary" aria-label={C.peekLabel(a.name)} aria-expanded={peeking} onClick={onPeek}>{C.peek}</Button>
        <Button size="xs" variant="secondary" aria-label={C.openLabel(a.name)} onClick={onOpen}><SquareTerminal className="size-icon-sm" />{C.open}</Button>
        <Button size="xs" variant="secondary" disabled={!live || busy || asking} aria-label={C.stopLabel(a.name)} onClick={onAsk}>{C.stop}</Button>
      </div>
      <Truncate text={a.lastLine ?? C.lastNone} data-bg-last className="block text-xs text-muted-foreground" />
      {asking ? <StopConfirm question={C.stopQuestion(a.name)} initialFocus="cancel" destructive onConfirm={onStop} onCancel={onCancel} /> : null}
      {peeking && peekText !== null ? <pre data-bg-peek={a.id} className="max-h-40 overflow-auto whitespace-pre-wrap rounded-md bg-muted px-2 py-1.5 type-code text-foreground">{peekText}</pre> : null}
    </li>
  );
}

export function BgAgentsDialog() {
  const { projectId, close } = useBgAgentsView();
  const client = useClient();
  const store = useIdxStore();
  const project = useIdx((s) => (projectId ? s.projects[projectId] : undefined));
  const lab = useLab(BG_AGENTS.labId);
  const [res, setRes] = useState<BgAgentsResult | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState<string | null>(null);
  const [peekId, setPeekId] = useState<string | null>(null);
  const [peekText, setPeekText] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const doneBtn = useRef<HTMLButtonElement>(null);
  const seq = useRef(0);
  const busyRef = useRef(false);
  busyRef.current = busy;

  const load = useCallback(async () => {
    const n = ++seq.current;
    try {
      const r = await client.call('bgAgents.list', {});
      if (n === seq.current) { setRes(r); setNow(Date.now()); }
    } catch { if (n === seq.current) setRes((p) => p ?? { enabled: true, state: 'unreadable', agents: [], dropped: 0, claudePath: null, readAt: null }); }
  }, [client]);

  // Read when the view opens and then every refreshMs while it stays open and the switch is not Off. Nothing runs while it is closed.
  useEffect(() => {
    if (!projectId || lab.state === 'off') { setRes(null); setNote(null); setAsking(null); setPeekId(null); setPeekText(null); return undefined; }
    void load();
    const t = setInterval(() => { if (!busyRef.current) void load(); }, BG_AGENTS.refreshMs);
    return () => { clearInterval(t); seq.current++; };
  }, [projectId, lab.state, load]);

  if (!projectId || !project) return null;
  const name = projectLabel(project);
  const { mine, elsewhere } = res ? splitForProject(res.agents, projectId) : { mine: [], elsewhere: 0 };
  const shown = mine.slice(0, BG_AGENTS.maxAgents);

  const stop = async (a: BgAgent) => {
    setAsking(null); setBusy(true); setNote(null);
    try {
      const r = await client.call('bgAgents.stop', { id: a.id });
      setRes(r); setNow(Date.now());
      if (r.stopped === 'stopped') toast({ title: C.stoppedToast(a.name) });
      else setNote(r.stopped === 'not-listed' ? C.stopNotListed : C.stopFailed);
    } catch { setNote(C.stopFailed); } finally { setBusy(false); }
  };
  const peek = async (a: BgAgent) => {
    if (peekId === a.id) { setPeekId(null); setPeekText(null); return; }
    setBusy(true); setNote(null); setPeekId(a.id); setPeekText(null);
    try {
      const r = await client.call('bgAgents.peek', { id: a.id });
      if (r.state === 'ok') setPeekText(r.lines.length === 0 ? C.peekEmpty : r.lines.join('\n'));
      else { setPeekId(null); setPeekText(null); setNote(r.state === 'not-listed' ? C.peekNotListed : C.peekFailed); }
    } catch { setPeekId(null); setPeekText(null); setNote(C.peekFailed); } finally { setBusy(false); }
  };
  const open = (a: BgAgent) => {
    if (!res?.claudePath) return;
    const tab = { id: uid('term'), launch: { type: 'command' as const, file: res.claudePath, args: BG_AGENTS.cli.attachArgs(a.id) } };
    store.setState((s) => ({ terminals: { ...s.terminals, [projectId]: [...(s.terminals[projectId] ?? []), tab] }, rightPanel: { open: true, tab: 'terminal' } }));
    close();
  };
  const message = lab.state === 'off' ? C.off : res?.state === 'no-cli' ? C.unavailable : res?.state === 'unreadable' ? C.unreadable : null;

  return (
    <Dialog open onOpenChange={(o) => { if (!o) close(); }} initialFocusRef={doneBtn} title={C.title(name)} description={C.note}>
      <div className="flex max-h-[70vh] flex-col gap-3 overflow-y-auto p-4" data-bg-agents data-bg-count={shown.length}>
        {message ? <p data-bg-message className="text-sm text-muted-foreground">{message}</p> : null}
        {!message && res && shown.length === 0 ? <div data-bg-empty><EmptyState compact icon={SquareTerminal} title={C.empty} /></div> : null}
        {note ? <p role="status" data-bg-note className="text-sm text-foreground">{note}</p> : null}
        {shown.length > 0 ? (
          <ul className="flex flex-col">
            {shown.map((a) => <Row key={a.id} a={a} now={now} busy={busy} asking={asking === a.id} peeking={peekId === a.id} peekText={peekId === a.id ? peekText : null} onAsk={() => setAsking(a.id)} onCancel={() => setAsking(null)} onStop={() => { void stop(a); }} onOpen={() => open(a)} onPeek={() => { void peek(a); }} />)}
          </ul>
        ) : null}
        {mine.length > shown.length ? <p className="text-xs text-muted-foreground">{C.more(mine.length - shown.length)}</p> : null}
        {elsewhere > 0 ? <p data-bg-elsewhere className="text-xs text-muted-foreground">{C.otherProjects(elsewhere)}</p> : null}
        {shown.length > 0 ? <p data-bg-reply className="text-xs text-muted-foreground">{C.replyNote}</p> : null}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" disabled={busy} onClick={() => { void load(); }}>{C.refresh}</Button>
          <Button ref={doneBtn} variant="secondary" onClick={close}>{C.done_}</Button>
        </div>
      </div>
    </Dialog>
  );
}
