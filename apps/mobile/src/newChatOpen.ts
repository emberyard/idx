import { go } from './store';

/** ticket 1904: every way into New chat. `record` opens it already recording (the mic on the Work screen); the page reads it once with `takeRecord`. */
let record = false;
export function openNewChat(o: { projectId?: string; record?: boolean } = {}): void {
  record = o.record === true;
  go({ name: 'new-chat', ...(o.projectId ? { projectId: o.projectId } : {}) });
}
export function takeRecord(): boolean { const r = record; record = false; return r; }
