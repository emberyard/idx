import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { create } from 'zustand';
import { lastActive, needsYou, workOf, type Connection, type HelperLink, type NeedsYouFacts, type WorkLists } from '@idx/phone-core';
import { WORDS } from '@idx/protocol/config';
import { splitSteps } from '@idx/protocol/command-steps';
import { PHONE_WORK } from '@idx/protocol/config-phone-work';
import { useNeedsFacts } from './attention';
import { attentionMark, loadWaiting } from './net';
import { loadHelperLinks, useReview } from './review';
import { isAnswering, onAnswerSettled, useDealtWith } from './safeAllow';
import { useApp, type AppState } from './store';

/**
 * ticket 1904: what the Work screen lists, and when it may move. News is taken in at most every `rebuildMs`, a new request at once, and nothing at all while his
 * finger is on the list. What he does himself (a fold, a swipe) shows at once.
 */
type Facts = Pick<AppState, 'sessions' | 'attention' | 'projects' | 'snoozes'>;
interface Snap extends Facts { links: readonly HelperLink[]; needs: NeedsYouFacts; /** Answered just now: they leave the list like any news, never under a second tap. */ dealt: ReadonlySet<string> }
const factsOf = (s: AppState): Facts => ({ sessions: s.sessions, attention: s.attention, projects: s.projects, snoozes: s.snoozes });

/**
 * Rows he has just dealt with. `gone`: out of the list while its Undo runs and until the Mac has it; it is back when the chat has something new to say (its mark
 * changed), when Undo is pressed, or when the Mac refused. `last`: requests he put off, by the time they were asked: they stay in Needs you, at its end.
 */
interface Aside { gone: Readonly<Record<string, { mark: string; sent: boolean }>>; last: Readonly<Record<string, number>> }
export const useAside = create<Aside>(() => ({ gone: {}, last: {} }));
const markOf = (id: string): string => attentionMark(useApp.getState().attention, id);
/** The chat still says what it said when he swiped it. */
export const sameAsSwiped = (id: string): boolean => useAside.getState().gone[id]?.mark === markOf(id);
const without = (drop: (id: string, sent: boolean) => boolean): void => useAside.setState((s) => ({ gone: Object.fromEntries(Object.entries(s.gone).filter(([id, g]) => !drop(id, g.sent))) }));
export const hideRows = (ids: readonly string[]): void => useAside.setState((s) => ({ gone: { ...s.gone, ...Object.fromEntries(ids.map((id) => [id, { mark: markOf(id), sent: false }])) } }));
/** Undo: everything that was not sent is back. */
export const undoHidden = (): void => without((_id, sent) => !sent);
export const showRows = (ids: readonly string[]): void => without((id) => ids.includes(id));
/** Its Undo is over: the answer queue has it now. */
export const markSent = (id: string): void => useAside.setState((s) => (s.gone[id] ? { gone: { ...s.gone, [id]: { ...s.gone[id], sent: true } } } : {}));
// Ticket 2010: whichever list he swiped on, a row comes out of hiding once its action has settled.
onAnswerSettled(() => without((id, sent) => sent && !isAnswering(id)));
export const putLast = (id: string, since: number): void => useAside.setState((s) => ({ last: { ...s.last, [id]: since } }));

/** The Inbox's groups, and the touch handlers that hold them still. */
export function useWorkLists(): { lists: WorkLists; hold: () => void; release: () => void } {
  // Ticket 1970: the same facts as the tab's number and Chats' marks (failing checks too).
  const needs = useNeedsFacts();
  const links = useReview((x) => x.links);
  const dealt = useDealtWith();
  const outside = useRef({ links, needs, dealt });
  outside.current = { links, needs, dealt };
  const read = useCallback((): Snap => ({ ...factsOf(useApp.getState()), links: outside.current.links, dealt: outside.current.dealt, needs: outside.current.needs }), []);
  const [snap, setSnap] = useState<Snap>(read);
  const t = useRef({ at: 0, due: false, timer: null as ReturnType<typeof setTimeout> | null, held: false, free: null as ReturnType<typeof setTimeout> | null });
  const take = useCallback(() => {
    const x = t.current;
    if (x.timer) clearTimeout(x.timer);
    x.timer = null;
    if (x.held) { x.due = true; return; }
    x.due = false;
    x.at = Date.now();
    setSnap(read());
  }, [read]);
  const news = useCallback((now: boolean) => {
    const x = t.current;
    const wait = PHONE_WORK.rebuildMs - (Date.now() - x.at);
    if (now || wait <= 0) take(); else x.timer ??= setTimeout(take, wait);
  }, [take]);
  useEffect(() => {
    // What changed between the first draw and now.
    news(true);
    const off = useApp.subscribe((s, was) => {
      if (s.attention !== was.attention || s.homeAt !== was.homeAt) news(true);
      else if (s.sessions !== was.sessions || s.projects !== was.projects || s.snoozes !== was.snoozes) news(false);
    });
    const x = t.current;
    return () => { off(); if (x.timer) clearTimeout(x.timer); if (x.free) clearTimeout(x.free); x.timer = null; x.free = null; };
  }, [news]);
  useEffect(() => { news(true); }, [links, needs, dealt, news]);

  const free = useCallback((ms: number) => {
    const x = t.current;
    if (x.free) clearTimeout(x.free);
    x.free = setTimeout(() => { x.free = null; x.held = false; if (x.due) take(); }, ms);
  }, [take]);
  const hold = useCallback(() => { t.current.held = true; free(PHONE_WORK.hold.maxMs); }, [free]);
  const release = useCallback(() => { if (t.current.held) free(PHONE_WORK.hold.afterMs); }, [free]);

  const gone = useAside((x) => x.gone);
  const last = useAside((x) => x.last);
  const lists = useMemo((): WorkLists => {
    const all = workOf(snap, { links: snap.links, facts: snap.needs });
    const here = (x: { session: { id: string } }): boolean => { const g = gone[x.session.id]; return !g || g.mark !== attentionMark(snap.attention, x.session.id); };
    const off = (r: WorkLists['needs'][number]): boolean => last[r.session.id] === r.item.since;
    const needs = all.needs.filter((r) => !snap.dealt.has(r.session.id));
    return {
      needs: [...needs.filter((r) => !off(r)), ...needs.filter(off)],
      review: all.review.filter(here), working: all.working.filter(here),
    };
  }, [snap, gone, last]);
  return { lists, hold, release };
}

/** The Inbox reads what the rows need from the Mac: who works for whom, and what each waiting chat asks (again whenever that may have changed). */
export function useWorkReads(conn: Connection | undefined): void {
  useEffect(() => {
    if (!conn) return undefined;
    // Another connection: what was hidden for the last one is not known to be dealt with.
    useAside.setState({ gone: {}, last: {} });
    const online = (): boolean => useApp.getState().conn === 'online';
    const asks = (): void => {
      const ids = needsYou(useApp.getState()).map((r) => r.session.id);
      // Nobody waits: a request answered long ago must not show for a moment when its chat asks again.
      if (ids.length === 0) { if (Object.keys(useApp.getState().waiting).length > 0) useApp.setState({ waiting: {} }); } else if (online()) void loadWaiting(conn, ids);
    };
    const helpers = (): void => { if (online()) void loadHelperLinks(conn); };
    const chats = (s: AppState): number => Object.keys(s.sessions).length;
    asks();
    helpers();
    const offs = [
      useApp.subscribe((s, was) => {
        const back = s.conn !== was.conn || s.homeAt !== was.homeAt;
        if (back || s.attention !== was.attention) asks();
        if (back || (s.sessions !== was.sessions && chats(s) !== chats(was))) helpers();
      }),
      onAnswerSettled(asks),
      conn.on?.('session.event', (e) => { if (e.event.type === 'permission') asks(); }),
    ];
    return () => { for (const off of offs) off?.(); };
  }, [conn]);
}

/** One timer per pace, however many rows read it, and none when there are none. */
const clocks = new Map<number, { subs: Set<(now: number) => void>; timer: ReturnType<typeof setInterval> }>();
export function useClock(ms: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let k = clocks.get(ms);
    if (!k) {
      const subs = new Set<(n: number) => void>();
      k = { subs, timer: setInterval(() => { const n = Date.now(); subs.forEach((f) => f(n)); }, ms) };
      clocks.set(ms, k);
    }
    const mine = k;
    mine.subs.add(setNow);
    return () => { mine.subs.delete(setNow); if (mine.subs.size === 0) { clearInterval(mine.timer); clocks.delete(ms); } };
  }, [ms]);
  return now;
}

/** What a finished result says on its row: what the answer says it did, how many files it changed and how many checks failed. Read once per result, only for rows that are drawn. */
export interface ResultFacts { files: number; failed: number; /** The check's name, when exactly one failed. */ failedName: string | undefined; said: string | null }
/** `last`: the newest result read for each chat, with when that chat had last done something then. */
const useResults = create<{ by: Readonly<Record<string, ResultFacts>>; last: Readonly<Record<string, { active: number; said: string | null }>> }>(() => ({ by: {}, last: {} }));
const asking = new Set<string>();
export function useResultFacts(conn: Connection | undefined, id: string, at: number): ResultFacts | undefined {
  const key = `${id}:${at}`;
  const online = useApp((x) => x.conn === 'online');
  const facts = useResults((x) => x.by[key]);
  useEffect(() => {
    if (!conn || !online || asking.has(key) || useResults.getState().by[key]) return;
    asking.add(key);
    const chat = useApp.getState().sessions[id];
    const active = chat ? lastActive(chat) : null;
    void conn.call('session.result', { id, detail: true }).then((r) => {
      if (!r) return;
      const failed = r.detail?.checks.filter((c) => !c.ok) ?? [];
      const said = r.spokenSummary ?? null;
      useResults.setState((x) => ({ by: { ...x.by, [key]: { files: r.files.count, failed: failed.length, failedName: failed.length === 1 ? failed[0]!.label : undefined, said } }, last: active === null ? x.last : { ...x.last, [id]: { active, said } } }));
    }, () => undefined).finally(() => asking.delete(key));
  }, [conn, online, id, key]);
  return facts;
}

/** A row's or a card's age in the one short form (`WORDS.age`: "now", "1 min", "1 hr", "3 days"). */
export function rowAge(at: number, now: number = Date.now()): string {
  const min = Math.floor(Math.max(0, now - at) / 60_000);
  return min < 1 ? WORDS.age.now : min < 60 ? WORDS.age.minutes(min) : min < 24 * 60 ? WORDS.age.hours(Math.floor(min / 60)) : WORDS.age.days(Math.floor(min / (24 * 60)));
}

/** A flag and its value stay together up to this many characters, so a line breaks between options. */
const PAIR_CHARS = 36;
/**
 * A command as a card draws it: each step of a chain (`&&`, `||`, `;`) on its own line, and a flag beside its value. Drawing only: what is read out
 * and what is answered is the command itself. A command the split cannot give back character for character (blank space aside) is drawn as it is.
 */
export function drawnCommand(command: string): string {
  const steps = splitSteps(command);
  const bare = (t: string): string => t.replace(/\s+/g, '');
  const chain = steps.map((s, i) => `${s.text}${steps[i + 1]?.op && steps[i + 1]!.op !== '\n' ? `${steps[i + 1]!.op === ';' ? '' : ' '}${steps[i + 1]!.op}` : ''}`).join('\n');
  const lines = bare(chain) === bare(command) && !command.includes('\n') ? chain : command;
  return lines.replace(/(^| )(--[\w-]+) (?=([^\s-]\S*))/gm, (all, lead: string, flag: string, value: string) => (flag.length + value.length < PAIR_CHARS ? `${lead}${flag}\u00a0` : all));
}

/** What a chat's last answer says it did, only where the phone has already read it and the chat has done nothing since. Never asks the Mac. */
export function useHeldSaid(id: string, active: number): string | undefined {
  return useResults((x) => (x.last[id]?.active === active ? x.last[id]!.said ?? undefined : undefined));
}
