import { open, stat } from 'node:fs/promises';
import { GOAL } from '@idx/protocol/config-goal';
import type { NoticePartShape } from '@idx/protocol/driver';
import { isObj } from './mapper.js';

/** One `goal_status` row of a transcript, as the notice the chat keeps (`id` is the row's own, so reading it twice stores it once). */
export interface GoalNotice { id: string; ts: number; part: NoticePartShape }

type State = NonNullable<NoticePartShape['goal']>['state'];

/**
 * Rows written by Claude Code 2.1.357: set `{met:false, sentinel:true}`; not yet `{met:false, reason}`; met `{met:true, reason}`;
 * impossible `{met:false, failed:true, reason}`; `/goal clear` `{met:true, sentinel:true}`.
 */
export function goalNotice(line: string, chat: string): GoalNotice | undefined {
  let row: unknown;
  try { row = JSON.parse(line); } catch { return undefined; }
  if (!isObj(row) || row.type !== 'attachment' || row.isSidechain === true || typeof row.uuid !== 'string') return undefined;
  const a = row.attachment;
  if (!isObj(a) || a.type !== GOAL.attachment || typeof a.condition !== 'string') return undefined;
  const state: State = a.failed === true ? 'failed' : a.met === true ? (a.sentinel === true ? 'cleared' : 'met') : a.sentinel === true ? 'set' : 'progress';
  const condition = a.condition.slice(0, GOAL.textChars);
  const reason = typeof a.reason === 'string' ? a.reason.slice(0, GOAL.textChars) : undefined;
  const flat = condition.replace(/\s+/g, ' ').trim();
  const short = flat.length > GOAL.titleChars ? `${flat.slice(0, GOAL.titleChars - 1)}…` : flat;
  const C = GOAL.copy;
  const words = state === 'met' && a.unfinished === true ? C.stopped : C[state];
  const ts = typeof row.timestamp === 'string' ? Date.parse(row.timestamp) : NaN;
  return {
    id: `goal:${chat}:${row.uuid}`,
    ts: Number.isFinite(ts) ? ts : 0,
    part: {
      type: 'notice', kind: 'info', tone: state === 'failed' ? 'warning' : 'info', title: words(short),
      ...(reason === undefined ? {} : { detail: reason }),
      goal: { state, condition, ...(reason === undefined ? {} : { reason }) },
    },
  };
}

const CHUNK = 1 << 20;

/**
 * Follows one chat's transcript for goal rows, reading only what was added since the last look. From before this run started only the
 * newest row is passed on (a goal comes back when a session is resumed). Best effort: an unreadable file says nothing.
 */
export class GoalWatch {
  readonly #chat: string;
  readonly #since: number;
  readonly #emit: (id: string, part: NoticePartShape, ts: number) => void;
  #path: string | undefined;
  #offset = 0;
  #rest = Buffer.alloc(0);
  #reading: Promise<void> = Promise.resolve();
  #later: ReturnType<typeof setTimeout> | undefined;

  constructor(chat: string, since: number, emit: (id: string, part: NoticePartShape, ts: number) => void) {
    this.#chat = chat;
    this.#since = since;
    this.#emit = emit;
  }

  saw(path: unknown): void {
    if (typeof path !== 'string' || path === '') return;
    if (path !== this.#path) { this.#path = path; this.#offset = 0; this.#rest = Buffer.alloc(0); }
    this.#read();
  }

  /** Now, and again once the CLI has had time to write. */
  look(): void {
    this.#read();
    clearTimeout(this.#later);
    this.#later = setTimeout(() => { this.#read(); }, GOAL.settleMs);
    this.#later.unref?.();
  }

  /** Resolves when every look asked for so far has finished. */
  settled(): Promise<void> { return this.#reading; }

  #read(): void {
    this.#reading = this.#reading.then(() => this.#pass()).catch(() => undefined);
  }

  async #pass(): Promise<void> {
    const path = this.#path;
    if (path === undefined) return;
    const { size } = await stat(path);
    if (size <= this.#offset) return;
    const file = await open(path, 'r');
    const found: GoalNotice[] = [];
    let older: GoalNotice | undefined;
    try {
      const buf = Buffer.alloc(CHUNK);
      while (this.#offset < size && this.#path === path) {
        const { bytesRead } = await file.read(buf, 0, Math.min(CHUNK, size - this.#offset), this.#offset);
        if (bytesRead === 0) break;
        this.#offset += bytesRead;
        const data = Buffer.concat([this.#rest, buf.subarray(0, bytesRead)]);
        const end = data.lastIndexOf(10) + 1;
        this.#rest = Buffer.from(data.subarray(end));
        if (!data.subarray(0, end).includes(GOAL.attachment)) continue;
        for (const line of data.toString('utf8', 0, end).split('\n')) {
          const notice = line.includes(GOAL.attachment) ? goalNotice(line, this.#chat) : undefined;
          if (!notice) continue;
          if (notice.ts < this.#since) older = notice;
          else found.push(notice);
        }
      }
    } finally {
      await file.close();
    }
    for (const n of older ? [older, ...found] : found) this.#emit(n.id, n.part, n.ts);
  }
}
