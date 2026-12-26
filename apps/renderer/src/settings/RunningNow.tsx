import { useEffect, useRef, useState } from 'react';
import { AGENT_UPDATES, CHAT_PROCESSES, CLI_MARK, UNITS, WORDS } from '#config';
import type { RunningProcess, RunningProcesses } from '../host/rpc';
import { formatBytes, formatDuration } from '../lib/format';
import { RUN_WATCH } from '@idx/protocol/config-run-watch';
import { useActions, useClient } from '../store/context';
import { Button, toast } from '../ui';
import { Card, Row } from './parts';
import { RunWatchRows } from './RunWatchRows';
import type { RunList } from '../host/rpc';
import { useCatchUp } from '../store/resync';

// ticket 712: the CLI names come from the one CLI_MARK table.
const P = CLI_MARK.products;
const AGENT: Record<RunningProcess['kind'], string> = { claude: P.claude, codex: P.codex, gemini: P.gemini, grok: P.grok, cursor: P.cursor, kimi: P.kimi, opencode: P.opencode, dsh: P.dsh, agy: P.antigravity, probe: 'Model list check', pty: 'Terminal', other: 'Process' };
const gbWords = (n: number): string => (n >= UNITS.kb ** 3 ? `${Math.round(n / UNITS.kb ** 3)} GB` : formatBytes(n));
const minutesLabel = (m: number): string => (m === 0 ? 'Never' : m < UNITS.minutesPerHour ? `${m} min` : `${m / UNITS.minutesPerHour} h`);

/** ticket 164: the limit and the idle time in plain words, from the machine's memory. */
export function budgetSentence(d: RunningProcesses): string {
  const b = d.budget;
  const idle = d.idleStopMinutes === 0 ? 'Idle chats never stop on their own.' : `Idle chats stop after ${minutesLabel(d.idleStopMinutes)}`;
  const tail = d.idleStopMinutes === 0 ? idle
    : b.pressure !== 'normal' ? `${idle} because memory is tight right now.`
    : b.automatic ? `${idle} while memory is plentiful.` : `${idle}.`;
  if (b.totalBytes <= 0) return `At most ${d.maxLive} chats run at once; starting another stops the one used longest ago. ${tail}`;
  const terms = b.agentTerminals ? ` ${CHAT_PROCESSES.terminalsShare(b.agentTerminals)}` : ''; // ticket 1446
  return `Up to ${d.maxLive} ${d.maxLive === 1 ? 'chat' : 'chats'} can stay live on this Mac (using about ${gbWords(b.maxBytes)} of ${gbWords(b.totalBytes)}).${terms} ${tail}`;
}

/**
 * ticket 157, 1928: Settings ▸ This Mac ▸ Running now: each CLI process the app runs, with its chat, agent, memory (the CLI and its
 * children) and idle time, and a Stop that frees it (the conversation stays; the next message resumes it). The idle
 * stop setting is the row above it. Refreshes while open.
 */
export function RunningNow() {
  const client = useClient();
  const actions = useActions();
  const [data, setData] = useState<RunningProcesses | null>(null);
  const [failed, setFailed] = useState(false);
  // ticket 1604: the host's one list of everything running. Null or Off = the process rows below stay as they were.
  const [run, setRun] = useState<RunList | null>(null);
  const stoppingRef = useRef(new Set<string>());
  const [stopping, setStopping] = useState<ReadonlySet<string>>(() => new Set());
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    client.call('processes.list', {}).then((r) => { if (live) { setData(r); setFailed(false); } }, () => { if (live) setFailed(true); });
    void Promise.resolve().then(() => client.call('running.list', {})).then((l) => { if (live && l && Array.isArray(l.items)) setRun(l); }, () => undefined);
    const off = client.on('running.changed', () => { setTick((n) => n + 1); });
    const t = setTimeout(() => setTick((n) => n + 1), CHAT_PROCESSES.diagnosticsRefreshMs);
    return () => { live = false; clearTimeout(t); off(); };
  }, [client, tick]);
  useCatchUp('running-now', () => setTick((n) => n + 1));

  const stop = async (p: RunningProcess) => {
    if (!p.sessionId || stoppingRef.current.has(p.sessionId)) return;
    // Several Stops can be in flight. Remembering only the latest one re-enabled the others, so a second click stopped the same chat twice.
    stoppingRef.current.add(p.sessionId);
    setStopping(new Set(stoppingRef.current));
    try {
      await client.call('processes.stop', { sessionId: p.sessionId });
    } catch (e) {
      toast({ title: "Couldn't stop it", description: e instanceof Error ? e.message : String(e), tone: 'error' });
    } finally {
      stoppingRef.current.delete(p.sessionId);
      setStopping(new Set(stoppingRef.current));
      setTick((n) => n + 1);
    }
  };
  if (!data) return <p className="text-xs text-muted-foreground">{failed ? `${WORDS.engine.name} did not answer.` : 'Reading…'}</p>;
  return (
    <div className="flex flex-col gap-2" data-testid="running-now">
      {/* ticket 1792: the calm page for the programs chats started. */}
      <Button look="text" variant="quiet" size="sm" data-testid="running-now-open-page" className="self-start" onClick={() => actions.openRunning()}>{RUN_WATCH.view.copy.diagnosticsLink}</Button>
      {run && run.enabled ? (
        <RunWatchRows list={run} now={Date.now()} rss={new Map(data.processes.flatMap((p) => (p.sessionId ? [[p.sessionId, p.rssBytes] as const] : [])))} onChanged={() => setTick((n) => n + 1)} />
      ) : null}
      <Card>
        {run && run.enabled ? null : data.processes.length === 0 ? (
          <Row label={CHAT_PROCESSES.noneRunning} description={CHAT_PROCESSES.noneHint} compact><span /></Row>
        ) : data.processes.map((p) => (
          <Row key={p.pid} compact
            label={p.title ?? AGENT[p.kind]}
            description={[AGENT[p.kind], p.projectName, p.idleMs !== undefined ? (p.busy ? p.busy : `idle ${formatDuration(p.idleMs)}`) : undefined, p.startedVersion ? AGENT_UPDATES.running.startedOn(p.startedVersion) : undefined, p.processCount > 1 ? `${p.processCount} processes` : undefined].filter(Boolean).join(' · ')}>
            <span className="flex items-center gap-2">
              <span className="shrink-0 text-right type-meta tabular-nums text-muted-foreground">{formatBytes(p.rssBytes)}</span>
              {p.sessionId ? (
                <Button size="xs" variant="ghost" disabled={stopping.has(p.sessionId)} onClick={() => void stop(p)}
                  aria-label={`Stop ${p.title ?? AGENT[p.kind]}`}>Stop</Button>
              ) : null}
            </span>
          </Row>
        ))}
        {data.terminals.count > 0 ? (
          <Row label={`Terminal tabs (${data.terminals.count})`} description="Live while their tab is open" compact>
            <span className="shrink-0 text-right type-meta tabular-nums text-muted-foreground">{formatBytes(data.terminals.rssBytes)}</span>
          </Row>
        ) : null}
        <Row label="Total" description={budgetSentence(data)} compact>
          {data.totalRssBytes > 0 ? <span className="shrink-0 text-right type-meta tabular-nums text-muted-foreground" data-testid="running-total">{formatBytes(data.totalRssBytes)}</span> : <span data-testid="running-total" />}
        </Row>
      </Card>
    </div>
  );
}
