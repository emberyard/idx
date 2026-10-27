import { CHAT_LINKS } from '#config';
import { preload, type PathInfo } from '../host/preload';

/*
 * ticket 634: "is a readable file or folder there?" for chat links, answered by main (stat only). Requests made in the same tick
 * go as one batched call; answers (yes and no) are cached for CHAT_LINKS.existsCacheMs so a re-render never asks twice.
 * `undefined` means this main cannot check (an older build, unit tests): the caller falls back to its own check.
 */

type Answer = PathInfo | null | undefined;
const cache = new Map<string, { at: number; answer: Promise<Answer> }>();
let queue: { path: string; done: (a: Answer) => void }[] = [];
let scheduled = false;

export function clearPathLookupCache(): void { cache.clear(); }

function flush(): void {
  scheduled = false;
  const batch = queue;
  queue = [];
  for (let i = 0; i < batch.length; i += CHAT_LINKS.statBatch) {
    const part = batch.slice(i, i + CHAT_LINKS.statBatch);
    preload().pathInfo(part.map((q) => q.path)).then(
      (res) => { part.forEach((q, n) => q.done(res === null ? undefined : (res[n] ?? null))); },
      () => { part.forEach((q) => q.done(null)); },
    );
  }
}

export function lookupPath(path: string, now = Date.now()): Promise<Answer> {
  const hit = cache.get(path);
  if (hit && now - hit.at <= CHAT_LINKS.existsCacheMs) return hit.answer;
  const answer = new Promise<Answer>((done) => { queue.push({ path, done }); });
  cache.set(path, { at: now, answer });
  if (!scheduled) { scheduled = true; queueMicrotask(flush); }
  return answer;
}
