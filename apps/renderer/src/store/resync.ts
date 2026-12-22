import { useEffect, useRef, useState } from 'react';
import { RESYNC } from '#config';
import type { HostClient } from '../host/rpc';

/**
 * ticket 1876: the one place that catches a window up after the host connection was lost (a socket drop or a new engine). Events sent in
 * between are gone, so everything this window holds that came from the host registers here once, with a name and a way to read it again.
 * It only ever reads: nothing that changes something is sent again from here.
 *
 * No answer can overwrite newer data: the socket is ordered, so an answer already holds every event that arrived before it. A source applies
 * each answer as soon as it has it (never after waiting for another call), and checks `current()` first: a later drop makes this run stale.
 */
export type Current = () => boolean;
export interface SyncTask {
  /** Asked each time a slot frees, so a chat the person opens during a catch-up moves up. */
  priority: () => number;
  run: (current: Current) => unknown;
}
interface Source { name: string; tasks: () => SyncTask[] }

const sources = new Set<Source>();

/** A source whose work is a list decided when a catch-up starts (one task per chat). Returns the unregister. */
export function registerTasks(name: string, tasks: () => SyncTask[]): () => void {
  const source = { name, tasks };
  sources.add(source);
  return () => { sources.delete(source); };
}

/** One source, one read. A throw (or a rejection) is tried again; it never holds up the others. */
export function registerSource(name: string, catchUp: (current: Current) => unknown, priority: number = RESYNC.priority.lists): () => void {
  return registerTasks(name, () => [{ priority: () => priority, run: catchUp }]);
}

export const sourceNames = (): string[] => [...new Set([...sources].map((s) => s.name))].sort();

let generation = 0;
let abandon: (() => void) | null = null;

/** Drops the catch-up in progress: its queued reads and retries never run, and `current()` is false for those in flight. */
export function cancelResync(): void {
  generation += 1;
  abandon?.();
  abandon = null;
}

/** Reads everything again, a few at a time. Resolves when the queue is empty, or when a later drop abandons it. */
export function runResync(): Promise<void> {
  cancelResync();
  const mine = generation;
  const current: Current = () => mine === generation;
  const queue = [...sources].flatMap((source) => source.tasks().map((task) => ({ source, task, attempt: 0 })));
  return new Promise((resolve) => {
    const timers = new Set<ReturnType<typeof setTimeout>>();
    let active = 0;
    abandon = () => { timers.forEach(clearTimeout); resolve(); };
    const take = () => {
      let best = 0;
      for (let i = 1; i < queue.length; i++) if (queue[i]!.task.priority() < queue[best]!.task.priority()) best = i;
      return queue.splice(best, 1)[0]!;
    };
    const pump = (): void => {
      if (!current()) return;
      while (active < RESYNC.parallel && queue.length > 0) {
        const job = take();
        if (!sources.has(job.source)) continue; // unmounted since: it reads again when it mounts
        active += 1;
        void new Promise((done) => { done(job.task.run(current)); }).catch(() => {
          const wait = RESYNC.retryMs[job.attempt];
          if (!current() || wait === undefined) return;
          const timer = setTimeout(() => { timers.delete(timer); queue.push({ ...job, attempt: job.attempt + 1 }); pump(); }, wait);
          timers.add(timer);
        }).then(() => { active -= 1; pump(); });
      }
      if (active === 0 && queue.length === 0 && timers.size === 0) resolve();
    };
    pump();
  });
}

/** The reconnect path: the only listener that starts a catch-up. */
export function watchConnection(client: Pick<HostClient, 'onStatus'>): () => void {
  let lost = false;
  const off = client.onStatus((status) => {
    if (status === 'closed') { lost = true; cancelResync(); }
    else if (status === 'open' && lost) { lost = false; void runResync(); }
  });
  return () => { off(); cancelResync(); };
}

/** For a component or hook that holds a host answer: `catchUp` reads it again (the newest function is used). */
export function useCatchUp(name: string, catchUp: (current: Current) => unknown, priority: number = RESYNC.priority.views): void {
  const latest = useRef(catchUp);
  latest.current = catchUp;
  useEffect(() => registerSource(name, (current) => latest.current(current), priority), [name, priority]);
}

/** For a read that lives inside an effect: add the returned number to its dependencies and it runs again after a reconnect. */
export function useResync(name: string): number {
  const [epoch, setEpoch] = useState(0);
  useCatchUp(name, () => setEpoch((n) => n + 1));
  return epoch;
}
