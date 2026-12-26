import { SMART_TITLES, cleanSmartTitle, sameTopic, type SmartTitleEngine } from '@idx/protocol/config';
import { ChatSmart, type ChatSmart as Smart, type Message, type Session } from '@idx/protocol/schemas';

/** What an engine returns, or null when it should not write. */
export interface SmartEngine {
  complete(input: string): Promise<string | null>;
}

export interface TurnLine { role: 'user' | 'assistant'; text: string; tool?: string | undefined }

export function isChatActive(s: Pick<Session, 'status' | 'lastActivityAt' | 'lastEventAt'>, now: number, focused: boolean): boolean {
  if (focused) return true;
  if (s.status === 'working' || s.status === 'needs_you') return true;
  const at = s.lastActivityAt ?? s.lastEventAt;
  return now - at <= SMART_TITLES.activeWindowMs;
}

export function decideUpdate(o: {
  engine: SmartTitleEngine;
  onDemand: boolean;
  active: boolean;
  assistantTurns: number;
  sinceLastMs: number | null;
  dailyCount: number;
  busy: boolean;
  /** The quiet timer fired, so fewer than K new replies is enough. */
  quietReady?: boolean;
}): 'run' | 'off' | 'idle' | 'interval' | 'capped' | 'busy' | 'few' {
  if (o.engine === 'off') return 'off';
  if (o.busy) return 'busy';
  if (o.dailyCount >= SMART_TITLES.dailyCap) return 'capped';
  if (o.onDemand) return 'run';
  if (!o.active) return 'idle';
  if (o.sinceLastMs !== null && o.sinceLastMs < SMART_TITLES.minIntervalMs) return 'interval';
  if (o.assistantTurns < 1) return 'few';
  if (o.assistantTurns < SMART_TITLES.turnsBeforeUpdate && o.quietReady !== true) return 'few';
  return 'run';
}

/** Previous summary plus only the turns since the last update. Tool output is one line. */
export function rollingInput(previous: string | undefined, turns: readonly TurnLine[]): string {
  const lines: string[] = [];
  if (previous?.trim()) lines.push(`Previous summary:\n${clip(previous.trim(), SMART_TITLES.turnClip)}`);
  lines.push('New turns:');
  const slice = turns.slice(-SMART_TITLES.maxNewTurns);
  for (const t of slice) {
    const body = t.tool ? `${t.tool}: ${clip(t.text, SMART_TITLES.toolLine)}` : clip(t.text, SMART_TITLES.turnClip);
    if (!body.trim()) continue;
    lines.push(`${t.role === 'user' ? 'Person' : 'Assistant'}: ${body.trim()}`);
  }
  lines.push(SMART_TITLES.copy.promptAsk);
  let text = lines.join('\n');
  if (text.length > SMART_TITLES.maxInputChars) text = text.slice(text.length - SMART_TITLES.maxInputChars);
  return text;
}

export function turnsOf(messages: readonly Message[]): TurnLine[] {
  const out: TurnLine[] = [];
  for (const m of messages) {
    if (m.parentToolUseId) continue;
    if (m.role !== 'user' && m.role !== 'assistant') continue;
    const texts: string[] = [];
    const tools: string[] = [];
    for (const p of m.parts) {
      if (p.type === 'text' && p.text.trim()) texts.push(p.text.trim());
      else if (p.type === 'tool_use') tools.push(p.name);
      else if (p.type === 'tool_result') {
        const raw = typeof p.output === 'string' ? p.output : JSON.stringify(p.output ?? '');
        tools.push(clip(raw.replace(/\s+/g, ' '), SMART_TITLES.toolLine));
      }
    }
    const text = texts.join(' ');
    if (!text && tools.length === 0) continue;
    out.push({ role: m.role, text, ...(tools.length > 0 ? { tool: tools.join(', ') } : {}) });
  }
  return out;
}

export interface Proposal { title?: string | undefined; summary: string; tags: string[] }

export function parseProposal(raw: string): Proposal | null {
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  let data: unknown;
  try { data = JSON.parse(raw.slice(start, end + 1)); } catch { return null; }
  if (!data || typeof data !== 'object') return null;
  const o = data as { title?: unknown; summary?: unknown; tags?: unknown };
  const summary = clean(typeof o.summary === 'string' ? o.summary : '', SMART_TITLES.summaryMax);
  if (!summary) return null;
  const title = clean(typeof o.title === 'string' ? o.title : '', SMART_TITLES.titleStoredMax * 3);
  const tags = Array.isArray(o.tags)
    ? [...new Set(o.tags.filter((t): t is string => typeof t === 'string').map((t) => clean(t, SMART_TITLES.tagMax)).filter(Boolean))].slice(0, SMART_TITLES.tagsMax)
    : [];
  if (tags.length < SMART_TITLES.tagsMin) return null;
  return { ...(title ? { title } : {}), summary, tags };
}

/** A stored title worth keeping: not generic, not empty. */
function titleOk(title: string | undefined): title is string {
  if (!title) return false;
  if (title.length < SMART_TITLES.titleMin) return false;
  return !SMART_TITLES.genericTitles.includes(title.toLowerCase());
}

/**
 * IDX-1766: the name to save. A user-owned chat stores none (the typed name wins). The model's title is cleaned first (short, plain);
 * one that cleans to nothing never replaces the saved one, and one on the same topic as the current short name leaves it alone,
 * so a name changes only when the topic did. A current name longer than the cap is replaced by any good short one.
 */
export function chooseTitle(current: string | undefined, proposed: string | undefined, titleSource: Session['titleSource']): string | undefined {
  if (titleSource === 'user') return undefined;
  const next = cleanSmartTitle(proposed);
  const keep = titleOk(current) ? current : undefined;
  if (!next) return keep;
  if (keep && keep.length <= SMART_TITLES.titleMax && sameTopic(next, keep)) return keep;
  return next;
}

/** Keep a good title (see `chooseTitle`) and always take the new summary and tags. */
export function mergeSmart(current: Smart | undefined, proposal: Proposal, titleSource: Session['titleSource'], now: number, throughTs: number): Smart | null {
  const nextTitle = chooseTitle(current?.title, proposal.title, titleSource);
  const history = current
    ? [...(current.history ?? []), { ...(current.title ? { title: current.title } : {}), summary: current.summary, tags: current.tags, at: current.updatedAt }].slice(-SMART_TITLES.historyKeep)
    : undefined;
  const parsed = ChatSmart.safeParse({
    ...(nextTitle ? { title: nextTitle } : {}),
    summary: proposal.summary,
    tags: proposal.tags,
    updatedAt: now,
    throughTs,
    ...(history && history.length > 0 ? { history } : {}),
  });
  return parsed.success ? parsed.data : null;
}

function clip(s: string, n: number): string {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
}

function clean(s: string, n: number): string {
  return s.replace(/\s+/g, ' ').trim().slice(0, n);
}

export interface SmartTitleDeps {
  now(): number;
  engine(): SmartTitleEngine;
  complete: SmartEngine['complete'];
  getSession(id: string): Session | undefined;
  messagesSince(id: string, afterTs: number): Message[];
  save(id: string, smart: Smart): Session;
  index(id: string, text: string, ts: number): void;
  dailyCount(since: number): number;
  focused?(id: string): boolean;
  log(msg: string): void;
}

/** One chat at a time. Automatic updates only for an active chat. Failure writes nothing. */
export class SmartTitles {
  private busy = false;
  /**
   * Ticket 1384: after an engine gave nothing (no Ollama, no suitable model, a model that failed or ran past its time), automatic updates
   * rest for `SMART_TITLES.failureRestMs`, so a missing engine is asked once in a while, never once per reply. Asking by hand still runs.
   */
  private restUntil = 0;
  /** Calls made today. The stored count is of chats, and one chat can be summarised many times. */
  private calls = { day: 0, n: 0 };
  private readonly quiet = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(private readonly d: SmartTitleDeps) {}

  note(id: string): void {
    try {
      if (this.d.engine() === 'off') return;
      const s = this.d.getSession(id);
      if (!s || s.archived || s.kind === 'shell') return;
      if (!isChatActive(s, this.d.now(), this.d.focused?.(id) === true)) return;
      const assistants = turnsOf(this.d.messagesSince(id, s.smart?.throughTs ?? 0)).filter((t) => t.role === 'assistant').length;
      if (assistants >= SMART_TITLES.turnsBeforeUpdate) {
        const waiting = this.quiet.get(id);
        if (waiting) clearTimeout(waiting);
        this.quiet.delete(id);
        void this.run(id, false, false);
        return;
      }
      if (this.quiet.has(id)) return;
      const t = setTimeout(() => { this.quiet.delete(id); void this.run(id, false, true); }, SMART_TITLES.quietPauseMs);
      t.unref?.();
      this.quiet.set(id, t);
    } catch (err) {
      this.d.log(`smart title schedule failed: ${err instanceof Error ? err.name : 'error'}`);
    }
  }

  async summarise(id: string): Promise<{ status: 'ok' | 'off' | 'failed' | 'capped' | 'busy' | 'empty'; session?: Session }> {
    return this.run(id, true, true);
  }

  dispose(): void {
    for (const t of this.quiet.values()) clearTimeout(t);
    this.quiet.clear();
  }

  private async run(id: string, onDemand: boolean, quietReady: boolean): Promise<{ status: 'ok' | 'off' | 'failed' | 'capped' | 'busy' | 'empty'; session?: Session }> {
    const s = this.d.getSession(id);
    if (!s) return { status: 'failed' };
    const engine = this.d.engine();
    const since = s.smart ? this.d.now() - s.smart.updatedAt : null;
    const turns = turnsOf(this.d.messagesSince(id, s.smart?.throughTs ?? 0));
    const assistants = turns.filter((t) => t.role === 'assistant').length;
    const day = this.d.now() - (this.d.now() % SMART_TITLES.dayMs);
    const gate = decideUpdate({
      engine, onDemand, active: isChatActive(s, this.d.now(), this.d.focused?.(id) === true),
      assistantTurns: onDemand ? Math.max(assistants, turns.length > 0 ? 1 : 0) : assistants,
      sinceLastMs: since, dailyCount: Math.max(this.d.dailyCount(day), this.calls.day === day ? this.calls.n : 0), busy: this.busy, quietReady,
    });
    if (gate === 'off') return { status: 'off' };
    if (gate === 'capped') return { status: 'capped' };
    if (gate === 'busy') return { status: 'busy' };
    if (gate !== 'run') return { status: 'empty' };
    if (turns.length === 0) return { status: 'empty' };
    if (!onDemand && this.d.now() < this.restUntil) return { status: 'empty' };
    this.busy = true;
    const rest = () => { if (!onDemand) this.restUntil = this.d.now() + SMART_TITLES.failureRestMs; };
    try {
      this.calls = { day, n: (this.calls.day === day ? this.calls.n : 0) + 1 };
      const raw = await this.d.complete(rollingInput(s.smart?.summary, turns));
      if (!raw) { rest(); return { status: 'failed' }; }
      const proposal = parseProposal(raw);
      if (!proposal) { rest(); return { status: 'failed' }; }
      const through = this.d.messagesSince(id, s.smart?.throughTs ?? 0).reduce((n, m) => Math.max(n, m.ts), s.smart?.throughTs ?? 0);
      const merged = mergeSmart(s.smart, proposal, s.titleSource, this.d.now(), through);
      if (!merged) { rest(); return { status: 'failed' }; }
      const saved = this.d.save(id, merged);
      const bits = [merged.title, merged.summary, ...merged.tags].filter(Boolean).join('\n');
      try { this.d.index(id, bits, merged.updatedAt); } catch { /* search can catch up later */ }
      return { status: 'ok', session: saved };
    } catch (err) {
      rest();
      this.d.log(`smart title failed: ${err instanceof Error ? err.name : 'error'}`);
      return { status: 'failed' };
    } finally {
      this.busy = false;
    }
  }
}
