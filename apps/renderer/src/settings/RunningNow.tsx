import { useEffect, useState } from 'react';
import { CHAT_PROCESSES, CLI_MARK, UNITS } from '#config';
import type { RunningProcess, RunningProcesses } from '../host/rpc';
import { formatBytes, formatDuration } from '../lib/format';
import { useClient } from '../store/context';
import { Button, Segmented, toast } from '../ui';
import { Card, Row } from './parts';

// ticket 712: the CLI names come from the one CLI_MARK table.
const P = CLI_MARK.products;
const AGENT: Record<RunningProcess['kind'], string> = { claude: P.claude, gemini: P.gemini, grok: P.grok, cursor: P.cursor, kimi: P.kimi, opencode: P.opencode, dsh: P.dsh, agy: P.antigravity, probe: 'Model list check', pty: 'Terminal', other: 'Process' };
const AUTO = String(CHAT_PROCESSES.idleStopAutomatic);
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
  return `Up to ${d.maxLive} chats can stay live on this Mac (using about ${gbWords(b.maxBytes)} of ${gbWords(b.totalBytes)}). ${tail}`;
}

/**
 * ticket 157 Settings ▸ Diagnostics ▸ Running now: each CLI process the app runs, with its chat, agent, memory (the CLI and its
 * children) and idle time, and a Stop that frees it (the conversation stays; the next message resumes it). The idle
 * stop setting sits under the list. Refreshes while open.
 */
export function RunningNow() {
  const client = useClient();
  const [data, setData] = useState<RunningProcesses | null>(null);
  const [failed, setFailed] = useState(false);
  const [stopping, setStopping] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    client.call('processes.list', {}).then((r) => { if (live) { setData(r); setFailed(false); } }, () => { if (live) setFailed(true); });
    const t = setTimeout(() => setTick((n) => n + 1), CHAT_PROCESSES.diagnosticsRefreshMs);
    return () => { live = false; clearTimeout(t); };
  }, [client, tick]);

  const stop = async (p: RunningProcess) => {
    if (!p.sessionId) return;
    setStopping(p.sessionId);
    try {
      await client.call('processes.stop', { sessionId: p.sessionId });
    } catch (e) {
      toast({ title: "Couldn't stop it", description: e instanceof Error ? e.message : String(e), tone: 'error' });
    } finally {
      setStopping(null);
      setTick((n) => n + 1);
    }
  };
  const setIdle = async (minutes: number) => {
    try {
      await client.call('settings.set', { chatIdleStopMinutes: minutes });
      setTick((n) => n + 1);
    } catch (e) {
      toast({ title: "Couldn't save the setting", description: e instanceof Error ? e.message : String(e), tone: 'error' });
    }
  };

  if (!data) return <p className="text-xs text-muted-foreground">{failed ? 'The background service did not answer.' : 'Reading…'}</p>;
  const idle = data.idleStopMinutes;
  const auto = data.budget.automatic;
  const choices = auto || CHAT_PROCESSES.idleStopMinutesChoices.includes(idle) ? CHAT_PROCESSES.idleStopMinutesChoices : [...CHAT_PROCESSES.idleStopMinutesChoices, idle];
  return (
    <div className="flex flex-col gap-2" data-testid="running-now">
      <Card>
        {data.processes.length === 0 ? (
          <Row label="No chat is running" description="A chat starts its CLI when you send to it." compact><span /></Row>
        ) : data.processes.map((p) => (
          <Row key={p.pid} compact
            label={p.title ?? AGENT[p.kind]}
            description={[AGENT[p.kind], p.projectName, p.idleMs !== undefined ? (p.busy ? p.busy : `idle ${formatDuration(p.idleMs)}`) : undefined, p.processCount > 1 ? `${p.processCount} processes` : undefined].filter(Boolean).join(' · ')}>
            <span className="flex items-center gap-2">
              <span className="shrink-0 text-right font-mono text-xs tabular-nums text-muted-foreground">{formatBytes(p.rssBytes)}</span>
              {p.sessionId ? (
                <Button size="sm" variant="outline" disabled={stopping === p.sessionId} onClick={() => void stop(p)}
                  aria-label={`Stop ${p.title ?? AGENT[p.kind]}`}>Stop</Button>
              ) : null}
            </span>
          </Row>
        ))}
        {data.terminals.count > 0 ? (
          <Row label={`Terminal tabs (${data.terminals.count})`} description="Live while their tab is open" compact>
            <span className="shrink-0 text-right font-mono text-xs tabular-nums text-muted-foreground">{formatBytes(data.terminals.rssBytes)}</span>
          </Row>
        ) : null}
        <Row label="Total" description={budgetSentence(data)} compact>
          <span className="shrink-0 text-right font-mono text-xs tabular-nums text-muted-foreground" data-testid="running-total">{formatBytes(data.totalRssBytes)}</span>
        </Row>
        <Row label="Stop idle chats after" description="Never mid-turn, while it waits for you or runs a background task. The next message resumes it. Your choice always wins over Automatic." compact>
          <Segmented label="Stop idle chats after" value={auto ? AUTO : String(idle)} onValueChange={(v) => void setIdle(Number(v))}
            options={[{ value: AUTO, label: 'Automatic (recommended)' }, ...choices.map((m) => ({ value: String(m), label: minutesLabel(m) }))]} />
        </Row>
      </Card>
    </div>
  );
}
