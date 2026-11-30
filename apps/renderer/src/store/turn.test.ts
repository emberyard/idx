import { type AgentChoice, CLI_MARK, TURN } from '#config';
import { describe, expect, it } from 'vitest';
import { sanitizePrefs } from '../theme/prefs';
import { makeMessage, textPart } from '../test/fixtures';
import { flagActive, inTerminal, isBlocker, lastUserAt, matchesTurnFilter, pruneMarks, reminderAt, turnCounts, turnOf, type TurnFacts } from './turn';

const NOW = 1_760_000_100_000;
const facts = (over: Omit<Partial<TurnFacts>, 'session'> & { session?: Partial<TurnFacts['session']> } = {}): TurnFacts => ({
  agent: 'claude', waiting: null, lastUserAt: null, now: NOW, ...over,
  session: { id: 's1', kind: 'claude', status: 'idle', providerSessionId: 'prov', lastEventAt: NOW - 1000, archived: false, ...over.session },
});
const AGENTS: Array<[AgentChoice, TurnFacts['session']['kind']]> = [['claude', 'claude'], ['gemini', 'gemini'], ['grok', 'grok'], ['cursor', 'cursor'], ['antigravity', 'gemini']];

describe('whose turn it is (IDX-502)', () => {
  it.each(AGENTS)('%s in the chat view: working is the AI, a request or an error is yours, a finished reply is yours, never started is nothing', (agent, kind) => {
    const f = (status: TurnFacts['session']['status'], extra: Partial<TurnFacts> = {}) => turnOf(facts({ agent, session: { kind, status }, ...extra }));
    const view = agent === 'antigravity' ? 'quiet' : 'finished'; // Antigravity is only a terminal
    expect(f('working')).toMatchObject({ turn: 'ai', cause: 'working', text: TURN.cli[agent].working });
    expect(f('needs_you', { waiting: 'permission' })).toMatchObject({ turn: 'you', cause: 'approval', text: TURN.cli[agent].approval });
    expect(f('needs_you', { waiting: 'question' })).toMatchObject({ turn: 'you', cause: 'question', text: TURN.cli[agent].question });
    expect(f('error', { waiting: 'error' })).toMatchObject({ turn: 'you', cause: 'error', text: TURN.cli[agent].error });
    // IDX-755: a status with nothing to act on (not in the Needs you list) is never your turn.
    expect(f('error')).toMatchObject({ turn: 'idle', cause: 'error' });
    expect(f('needs_you')?.turn).not.toBe('you');
    expect(f('done')).toMatchObject(agent === 'antigravity' ? { turn: 'unknown', cause: view } : { turn: 'you', cause: view, text: TURN.cli[agent].finished });
    expect(turnOf(facts({ agent, session: { kind, status: 'idle', providerSessionId: undefined } }))).toMatchObject({ turn: 'idle', cause: 'new' });
  });

  it('a chat with messages but no CLI id never says "Nothing said yet" (it would contradict its own transcript)', () => {
    expect(turnOf(facts({ session: { status: 'idle', providerSessionId: undefined, lastActivityAt: NOW - 86_400_000 } }))).toMatchObject({ turn: 'idle', cause: 'nothing' });
  });

  it('names the right CLI in every sentence', () => {
    for (const [agent] of AGENTS) {
      const name = { claude: 'Claude', codex: 'Codex', gemini: 'Gemini', antigravity: 'Antigravity', grok: 'Grok', cursor: 'Cursor', kimi: 'Kimi', opencode: 'OpenCode', dsh: 'DeepSeek Harness', acp: 'Agent' }[agent];
      for (const sentence of Object.values(TURN.cli[agent])) {
        expect(sentence, `${agent}: ${sentence}`).toContain(name);
        for (const other of ['Claude', 'Gemini', 'Antigravity', 'Grok', 'Cursor']) if (other !== name) expect(sentence).not.toContain(other);
      }
    }
  });

  it('a hook-less CLI in a terminal says Not sure once its output stops, and says it is judged from the output; Claude in a terminal stays exact', () => {
    const handoff = { terminalId: 't1', since: NOW - 5000 };
    for (const [agent, kind] of [['gemini', 'gemini'], ['grok', 'grok'], ['cursor', 'cursor']] as const) {
      expect(turnOf(facts({ agent, session: { kind, status: 'done', handoff } }))).toMatchObject({ turn: 'unknown', cause: 'quiet', basis: 'output' });
      expect(turnOf(facts({ agent, session: { kind, status: 'idle', handoff } }))).toMatchObject({ turn: 'unknown', cause: 'quiet' });
      expect(turnOf(facts({ agent, session: { kind, status: 'working', handoff } }))).toMatchObject({ turn: 'ai', basis: 'output' });
      // An approval screen read from the output still needs you (the product already treats it so).
      expect(turnOf(facts({ agent, waiting: 'permission', session: { kind, status: 'needs_you', handoff } }))).toMatchObject({ turn: 'you', cause: 'approval', basis: 'output' });
    }
    expect(turnOf(facts({ session: { status: 'done', handoff } }))).toMatchObject({ turn: 'you', cause: 'finished', basis: 'exact' });
    // The same Grok chat in the chat view is exact.
    expect(turnOf(facts({ agent: 'grok', session: { kind: 'grok', status: 'done' } }))).toMatchObject({ turn: 'you', basis: 'exact' });
    expect(inTerminal({ handoff }, 'grok')).toBe(true);
    expect(inTerminal({}, 'antigravity')).toBe(true);
    expect(inTerminal({}, 'claude')).toBe(false);
  });

  it('a plain shell has no turn', () => {
    expect(turnOf(facts({ agent: null, session: { kind: 'shell', status: 'working' } }))).toBeNull();
  });

  it('a chat cut off by a restart is yours (Continue), a working chat stays the AI\'s', () => {
    expect(turnOf(facts({ session: { restartInterrupt: { at: NOW, was: 'working' } } }))).toMatchObject({ turn: 'you', cause: 'interrupted' });
    expect(turnOf(facts({ session: { status: 'working', restartInterrupt: { at: NOW, was: 'working' } } }))).toMatchObject({ turn: 'ai' });
  });

  it('Mark as handled closes a finished reply until something new happens', () => {
    const done = { status: 'done' as const, lastEventAt: NOW - 1000 };
    expect(turnOf(facts({ session: done, mark: { handledAt: NOW - 1000 } }))).toMatchObject({ turn: 'idle', cause: 'handled' });
    expect(turnOf(facts({ session: { ...done, lastEventAt: NOW }, mark: { handledAt: NOW - 1000 } }))).toMatchObject({ turn: 'you', cause: 'finished' });
    // A waiting request is never closed out by it.
    expect(turnOf(facts({ session: { status: 'needs_you', lastEventAt: NOW - 1000 }, waiting: 'permission', mark: { handledAt: NOW } }))).toMatchObject({ turn: 'you' });
  });

  it('the flag is sticky until the person writes in the chat, and carries its reminder', () => {
    const mark = { flagAt: NOW - 5000, remindAt: NOW - 1 };
    expect(flagActive(mark, null)).toBe(true);
    expect(flagActive(mark, NOW - 9000)).toBe(true); // wrote before flagging
    expect(flagActive(mark, NOW)).toBe(false); // replied after
    expect(flagActive(undefined, null)).toBe(false);
    expect(turnOf(facts({ mark }))).toMatchObject({ flagged: true, remindAt: NOW - 1, reminderDue: true });
    expect(turnOf(facts({ mark: { flagAt: NOW - 5000, remindAt: NOW + 60_000 } }))).toMatchObject({ flagged: true, reminderDue: false });
    expect(turnOf(facts({ mark, lastUserAt: NOW }))).toMatchObject({ flagged: false, remindAt: null, reminderDue: false });
  });

  it('lastUserAt reads only the person\'s sent messages', () => {
    expect(lastUserAt(undefined)).toBeNull();
    expect(lastUserAt([
      makeMessage({ role: 'user', parts: [textPart('a')], ts: 100 }), makeMessage({ role: 'assistant', parts: [textPart('b')], ts: 300 }),
      makeMessage({ role: 'user', parts: [textPart('c')], ts: 200 }), makeMessage({ role: 'user', parts: [textPart('queued')], ts: 900, queued: true }),
    ])).toBe(200);
  });

  it('counts and filters', () => {
    const list = [
      { info: turnOf(facts({ session: { status: 'done' } }))! }, { info: turnOf(facts({ session: { status: 'working' } }))! },
      { info: turnOf(facts({ mark: { flagAt: NOW } }))! }, { info: turnOf(facts({ session: { status: 'error' }, waiting: 'error' }))! },
      { info: turnOf(facts({ session: { status: 'error' } }))! }, // IDX-755: a dismissed error is not a blocker
    ];
    // ticket 617: only a blocker (approval, question, error) counts as Your turn; a finished reply does not.
    expect(turnCounts(list)).toEqual({ you: 1, ai: 1, flagged: 1 });
    expect(list.filter((x) => matchesTurnFilter(x.info, 'you'))).toHaveLength(1);
    expect(isBlocker(list[0]!.info)).toBe(false);
    expect(isBlocker(list[3]!.info)).toBe(true);
    expect(list.filter((x) => matchesTurnFilter(x.info, 'flagged'))).toHaveLength(1);
    expect(isBlocker(list[4]!.info)).toBe(false);
    expect(list.filter((x) => matchesTurnFilter(x.info, 'all'))).toHaveLength(5);
  });

  it('reminders: none, in an hour, the next 09:00', () => {
    const at = new Date(2026, 9, 24, 14, 30, 0).getTime();
    expect(reminderAt('none', at)).toBeNull();
    expect(reminderAt('nope', at)).toBeNull();
    expect(reminderAt('hour', at)).toBe(at + 3_600_000);
    expect(new Date(reminderAt('morning', at)!)).toEqual(new Date(2026, 9, 25, 9, 0, 0));
    const early = new Date(2026, 9, 24, 7, 0, 0).getTime();
    expect(new Date(reminderAt('morning', early)!)).toEqual(new Date(2026, 9, 24, 9, 0, 0));
  });

  it('stored marks are cleaned: unknown shapes and empty marks drop, the oldest go over the cap, a reminder needs a flag', () => {
    const p = sanitizePrefs({ turnMarks: { a: { flagAt: 10, remindAt: 20 }, b: { remindAt: 5 }, c: 'x', d: { handledAt: 7 }, e: { flagAt: -1 } } });
    expect(p.turnMarks).toEqual({ a: { flagAt: 10, remindAt: 20 }, d: { handledAt: 7 } });
    const many = Object.fromEntries(Array.from({ length: TURN.flag.max + 5 }, (_, i) => [`s${i}`, { flagAt: i + 1 }]));
    const kept = pruneMarks(many);
    expect(Object.keys(kept)).toHaveLength(TURN.flag.max);
    expect(kept[`s${TURN.flag.max + 4}`]).toBeDefined();
    expect(kept.s0).toBeUndefined();
  });
});

describe('the config tables (IDX-502)', () => {
  it('every CLI has a sentence for every cause and a signal for chat and terminal', () => {
    const causes = Object.keys(TURN.cli.claude).sort();
    for (const agent of Object.keys(TURN.signal) as AgentChoice[]) {
      expect(Object.keys(TURN.cli[agent]).sort(), agent).toEqual(causes);
      expect(TURN.signal[agent].terminal, agent).toBeDefined();
    }
    // A new CLI must get a signal row and its own sentences (CLAUDE.md: whose turn it is).
    expect(Object.keys(TURN.signal).sort()).toEqual(Object.keys(CLI_MARK.names).sort());
    expect(Object.keys(TURN.cli).sort()).toEqual(Object.keys(CLI_MARK.names).sort());
    expect(TURN.signal.claude).toEqual({ chat: 'exact', terminal: 'exact' });
    expect(TURN.signal.grok.terminal).toBe('output');
  });
});
