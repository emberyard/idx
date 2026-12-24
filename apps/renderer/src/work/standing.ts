import { type RefObject, useEffect, useLayoutEffect, useRef } from 'react';
import { create } from 'zustand';
import { WORK_COLUMN } from '@idx/protocol/config-work-column';
import { prefersReducedMotion, slide } from '../lib/flip';

/*
 * ticket 1903: which chats the work groups draw right now, and how those rows move.
 * - A chat is listed once: while it belongs to a group (drawn, under "n more" or in a folded one), the lists below leave it out (ticket 1923).
 * - Rows settle: nothing in the groups changes while the pointer moves over the column, and what then changes slides to its new place, also from one group to another.
 */
export type WorkGroupId = 'needs' | 'review' | 'working';
type Groups = Readonly<Record<WorkGroupId, readonly string[]>>;
const EMPTY: Groups = { needs: [], review: [], working: [] };
interface Standing { drawn: Groups; members: Groups; all: ReadonlySet<string> }
const useStanding = create<Standing>(() => ({ drawn: EMPTY, members: EMPTY, all: new Set() }));

export function setDrawn(group: WorkGroupId, ids: readonly string[]): void {
  const { drawn } = useStanding.getState();
  if (drawn[group].join() !== ids.join()) useStanding.setState({ drawn: { ...drawn, [group]: ids } });
}
function setMembers(group: WorkGroupId, ids: readonly string[]): void {
  const was = useStanding.getState().members;
  if (was[group].join() === ids.join()) return;
  const members = { ...was, [group]: ids };
  useStanding.setState({ members, all: new Set([...members.needs, ...members.review, ...members.working]) });
}
/** Every chat that belongs to one of the groups on this screen. The lists below leave these out. */
export const useListedAbove = (): ReadonlySet<string> => useStanding((s) => s.all);

const useMoving = create<{ moving: boolean; /** Rows in use (`useHoldColumn`). */ held: number }>(() => ({ moving: false, held: 0 }));
/** Is the pointer moving over the column? True until it rests, presses or leaves, so a row is never exchanged for another on the way to a click. */
function useColumnPointer(ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    let timer = 0;
    let x = -1;
    let y = -1;
    const set = (moving: boolean): void => { if (useMoving.getState().moving !== moving) useMoving.setState({ moving }); };
    const still = (): void => { window.clearTimeout(timer); set(false); };
    const move = (e: PointerEvent): void => {
      if (e.clientX === x && e.clientY === y) return; // the page moved, not the hand
      x = e.clientX; y = e.clientY;
      set(true);
      window.clearTimeout(timer);
      timer = window.setTimeout(still, WORK_COLUMN.settle.restMs);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerdown', still);
    el.addEventListener('pointerleave', still);
    return () => { still(); el.removeEventListener('pointermove', move); el.removeEventListener('pointerdown', still); el.removeEventListener('pointerleave', still); };
  }, [ref]);
}
/** A row with its menu or name field open, or with words typed in its look, keeps every row where it is: a chat that finishes would take what was typed with it. */
export function useHoldColumn(on: boolean): void {
  useEffect(() => {
    if (!on) return undefined;
    useMoving.setState((s) => ({ held: s.held + 1 }));
    return () => useMoving.setState((s) => ({ held: s.held - 1 }));
  }, [on]);
}
/** The value as it was when the pointer began to move or a row was held; the latest one as soon as it rests. */
export function useWhileStill<T>(value: T): T {
  const wait = useMoving((s) => s.moving || s.held > 0);
  const last = useRef(value);
  if (!wait) last.current = value;
  return last.current;
}

/** Where an element stands in the column, whatever is scrolled and whatever slide still runs. */
function topOf(el: HTMLElement, root: HTMLElement): number {
  let top = 0;
  for (let e: HTMLElement | null = el; e && e !== root && root.contains(e); e = e.offsetParent as HTMLElement | null) top += e.offsetTop;
  return top;
}
/** Every `[data-settle]` part of the column slides from where it stood when the drawn rows change; a row that was not there fades in. Transform and opacity only. */
function useSettle(ref: RefObject<HTMLElement | null>, resized: RefObject<HTMLElement | null>): void {
  const drawn = useStanding((s) => s.drawn);
  const tops = useRef(new Map<string, number>());
  const last = useRef(drawn);
  const since = useRef(0);
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    if (since.current === 0) since.current = performance.now();
    const parts = [...root.querySelectorAll<HTMLElement>('[data-settle]')];
    const now = new Map(parts.map((p) => [p.dataset.settle!, topOf(p, root)]));
    const before = tops.current;
    const changed = last.current !== drawn;
    tops.current = now;
    last.current = drawn;
    // The rows a window opens with are just there.
    if (!changed || performance.now() - since.current < WORK_COLUMN.settle.afterStartMs || prefersReducedMotion()) return;
    for (const p of parts) {
      const was = before.get(p.dataset.settle!);
      if (was === undefined) p.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: WORK_COLUMN.settle.fadeMs, easing: 'ease-out' });
      else if (Math.abs(was - now.get(p.dataset.settle!)!) >= 1) slide(p, { y: was - now.get(p.dataset.settle!)! }, { ms: 'base', curve: 'standard' });
    }
  }, [ref, drawn]);
  // A line that joined above the lists moved them without a change of the groups: read the places again, so the next slide starts from the right one.
  useEffect(() => {
    const root = ref.current;
    if (!root || !resized.current || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => { tops.current = new Map([...root.querySelectorAll<HTMLElement>('[data-settle]')].map((p) => [p.dataset.settle!, topOf(p, root)])); });
    ro.observe(resized.current);
    return () => ro.disconnect();
  }, [ref, resized]);
}
/** Mounted once beside the groups: work rows wait while the pointer is on its way, then slide to their new places. Draws nothing. */
export function ColumnSettle({ column, lists }: { column: RefObject<HTMLElement | null>; lists: RefObject<HTMLElement | null> }): null {
  useColumnPointer(column);
  useSettle(column, lists);
  return null;
}
/** Keeps a group's chats and drawn rows known; an empty or absent group has none. */
export function useDrawn(group: WorkGroupId, ids: readonly string[], drawn: readonly string[]): void {
  const key = drawn.join();
  const all = ids.join();
  useLayoutEffect(() => { setDrawn(group, drawn); }, [group, key]); // eslint-disable-line react-hooks/exhaustive-deps -- `key` is `drawn` by value
  useLayoutEffect(() => { setMembers(group, ids); }, [group, all]); // eslint-disable-line react-hooks/exhaustive-deps -- `all` is `ids` by value
  useLayoutEffect(() => () => { setDrawn(group, []); setMembers(group, []); }, [group]);
}
