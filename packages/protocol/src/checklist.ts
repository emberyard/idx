import type { Message } from './schemas/entities.js';

/*
 * ticket 243: the agent's own checklist, read from the chat's tool calls: Claude's TaskCreate / TaskUpdate / TaskList / TaskGet
 * (sdk-tools.d.ts: input `subject`, `activeForm`, `taskId`, `status` incl. "deleted", `addBlockedBy`; results `{ task: { id, subject } }` /
 * `{ tasks: [...] }`, kept on the result part as `data`), TodoWrite (`todos[]`, the whole list each time) and Gemini's checklist (mapped by
 * its adapter to a TodoWrite step; its statuses add cancelled and blocked). Main-thread calls only: a subagent has its own list.
 * Pure: the same messages always give the same list, so a reload, a resume or a different window shows the same checklist.
 */
export type ItemStatus = 'pending' | 'in_progress' | 'completed' | 'cancelled' | 'blocked';
export interface ChecklistItem { id: string; text: string; activeText?: string | undefined; status: ItemStatus; blockedBy: string[] }
export interface Checklist { items: ChecklistItem[]; done: number; current: ChecklistItem | undefined }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);
const STATUSES: readonly string[] = ['pending', 'in_progress', 'completed', 'cancelled', 'blocked'];
const status = (v: unknown): ItemStatus => (typeof v === 'string' && STATUSES.includes(v) ? (v as ItemStatus) : 'pending');
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

/** The id of a created task: the structured result, else the first number in the text, else null (the creation order decides). */
function createdId(result: { output: string; data?: unknown } | undefined): string | null {
  const d = result?.data;
  if (isObj(d) && isObj(d.task) && (typeof d.task.id === 'string' || typeof d.task.id === 'number')) return String(d.task.id);
  const m = result ? /#?\b(\d+)\b/.exec(result.output) : null;
  return m?.[1] ?? null;
}

export function chatChecklist(messages: readonly Message[]): Checklist {
  const results = new Map<string, { output: string; isError: boolean; data?: unknown }>();
  for (const m of messages) {
    if (m.parentToolUseId !== undefined) continue;
    for (const p of m.parts) if (p.type === 'tool_result') results.set(p.id, { output: p.output, isError: p.isError, ...(p.data === undefined ? {} : { data: p.data }) });
  }
  let items: ChecklistItem[] = [];
  let seq = 0;
  const find = (id: string): ChecklistItem | undefined => items.find((i) => i.id === id);
  const put = (next: ChecklistItem): void => { items = find(next.id) ? items.map((i) => (i.id === next.id ? next : i)) : [...items, next]; };
  for (const m of messages) {
    if (m.parentToolUseId !== undefined) continue;
    for (const p of m.parts) {
      if (p.type !== 'tool_use') continue;
      const input = isObj(p.input) ? p.input : {};
      const res = results.get(p.id);
      if (res?.isError) continue;
      switch (p.name) {
        case 'TodoWrite': {
          const todos = Array.isArray(input.todos) ? input.todos : [];
          items = todos.filter(isObj).map((t, i) => ({ id: String(i + 1), text: str(t.content) ?? str(t.subject) ?? '', activeText: str(t.activeForm), status: status(t.status), blockedBy: [] }));
          break;
        }
        case 'TaskCreate': {
          seq += 1;
          if (!res) break; // not created yet
          const id = createdId(res) ?? String(seq);
          put({ id, text: str(input.subject) ?? '', activeText: str(input.activeForm), status: 'pending', blockedBy: [] });
          break;
        }
        case 'TaskUpdate': {
          const id = str(input.taskId);
          const cur = id ? find(id) : undefined;
          if (!id || !cur) break;
          if (input.status === 'deleted') { items = items.filter((i) => i.id !== id); break; }
          put({
            ...cur, text: str(input.subject) ?? cur.text, activeText: str(input.activeForm) ?? cur.activeText,
            status: input.status === undefined ? cur.status : status(input.status),
            blockedBy: [...new Set([...cur.blockedBy, ...strs(input.addBlockedBy)])],
          });
          break;
        }
        case 'TaskList': {
          const list = isObj(res?.data) && Array.isArray(res.data.tasks) ? res.data.tasks.filter(isObj) : null;
          if (!list) break;
          // The CLI's own list is the truth: it replaces ours, keeping the spinner wording we learned.
          items = list.map((t) => {
            const id = String(t.id ?? '');
            return { id, text: str(t.subject) ?? find(id)?.text ?? '', activeText: find(id)?.activeText, status: status(t.status), blockedBy: strs(t.blockedBy) };
          });
          break;
        }
        case 'TaskGet': {
          const t = isObj(res?.data) && isObj(res.data.task) ? res.data.task : null;
          if (!t) break;
          const id = String(t.id ?? '');
          const cur = find(id);
          put({ id, text: str(t.subject) ?? cur?.text ?? '', activeText: cur?.activeText, status: status(t.status), blockedBy: strs(t.blockedBy) });
          break;
        }
        default: break;
      }
    }
  }
  const real = items.filter((i) => i.text !== '');
  return { items: real, done: real.filter((i) => i.status === 'completed').length, current: real.find((i) => i.status === 'in_progress') };
}
