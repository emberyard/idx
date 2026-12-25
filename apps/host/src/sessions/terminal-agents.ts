/**
 * Ticket 1986: the agents working under a chat that is in its terminal, from what Claude Code writes: a background agent or a workflow is
 * launched and reported done in the conversation; a workflow's own agents start and finish in its journal. Each file is read from where it
 * was left, and only when the chat's folder was written (no timer of its own). The task rows are the ones a chat-view chat has.
 */
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { AGENT_ACTIVITY, WORKFLOW_ROWS } from '@idx/protocol/config';
import { RECALL } from '@idx/protocol/config-recall';
import type { Part } from '@idx/protocol/schemas';
import { readLinesFrom } from '../recall/lines.js';

export type TaskPart = Extract<Part, { type: 'task' }>;

interface Chat { conversation: string; since: number; offset: number; tasks: Map<string, TaskPart>; journals: Map<string, number> }

const LAUNCH = '"async_launched"';
const NOTICE = '<task-notification>';
const ENDED: Record<string, TaskPart['status']> = { completed: 'completed', failed: 'failed', stopped: 'stopped', killed: 'stopped' };

const obj = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null ? v as Record<string, unknown> : {});
const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);
/** The words of a row that may carry the CLI's notice: a user turn, a queued line or the queue's own record. */
const noticeText = (row: Record<string, unknown>): string => {
  const said = obj(row.message).content ?? obj(row.attachment).prompt ?? row.content;
  return typeof said === 'string' && said.trimStart().startsWith(NOTICE) ? said : '';
};

export class TerminalAgents {
  private readonly chats = new Map<string, Chat>();
  private readonly reading = new Map<string, Promise<void>>();

  constructor(private readonly d: { now: () => number; put: (chatId: string, task: TaskPart) => void }) {}

  /** Something of this chat still runs here: its process is the terminal's, so the chat's own being off says nothing. */
  has(chatId: string): boolean { return this.running(chatId).length > 0; }

  running(chatId: string): TaskPart[] { return [...this.chats.get(chatId)?.tasks.values() ?? []].filter((t) => t.status === 'running'); }

  /** One read at a time per chat. `since`: when the chat went to its terminal; nothing launched before counts. */
  read(chatId: string, folder: string, conversation: string, since: number): Promise<void> {
    const next = (this.reading.get(chatId) ?? Promise.resolve()).catch(() => undefined).then(() => this.readOnce(chatId, folder, conversation, since));
    this.reading.set(chatId, next);
    return next;
  }

  /** The terminal is gone, and what ran in it with it. */
  async end(chatId: string, reason: string): Promise<void> {
    await this.reading.get(chatId)?.catch(() => undefined);
    const chat = this.chats.get(chatId);
    this.chats.delete(chatId);
    this.reading.delete(chatId);
    for (const t of chat?.tasks.values() ?? []) if (t.status === 'running') this.d.put(chatId, { ...t, status: 'stopped', endedAt: this.d.now(), error: reason });
  }

  private async readOnce(chatId: string, folder: string, conversation: string, since: number): Promise<void> {
    let chat = this.chats.get(chatId);
    if (chat?.conversation !== conversation) {
      // `/clear` in the same terminal keeps what was launched before it running.
      chat = { conversation, since, offset: 0, tasks: chat?.tasks ?? new Map(), journals: chat?.journals ?? new Map() };
      this.chats.set(chatId, chat);
    }
    const c = chat;
    const main = join(folder, `${conversation}.jsonl`);
    const size = (await stat(main).catch(() => undefined))?.size;
    if (size !== undefined && size !== c.offset) {
      c.offset = (await readLinesFrom(main, size < c.offset ? 0 : c.offset, (line) => { this.mainLine(chatId, c, line); })).offset;
    }
    for (const t of [...c.tasks.values()]) {
      const run = t.workflow?.runId;
      if (run && t.status === 'running') await this.journal(chatId, c, t.taskId, join(folder, conversation, RECALL.stores.claude.subagents, RECALL.stores.claude.workflows, run, 'journal.jsonl'));
    }
  }

  private set(chatId: string, chat: Chat, task: TaskPart): void {
    chat.tasks.set(task.taskId, task);
    this.d.put(chatId, task);
  }

  private mainLine(chatId: string, chat: Chat, line: string): void {
    const launch = line.includes(LAUNCH);
    if (!launch && !line.includes(NOTICE)) return;
    let row: Record<string, unknown>;
    try { row = obj(JSON.parse(line)); } catch { return; }
    if (row.isSidechain === true) return;
    const at = Date.parse(str(row.timestamp) ?? '');
    if (at < chat.since) return;
    const startedAt = Number.isFinite(at) ? at : this.d.now();
    if (launch) {
      const r = obj(row.toolUseResult);
      if (r.status !== 'async_launched') return;
      const workflow = r.taskType === WORKFLOW_ROWS.taskType;
      const taskId = str(workflow ? r.taskId : r.agentId);
      if (!taskId || chat.tasks.has(taskId)) return;
      const content = obj(row.message).content;
      const toolUseId = str(obj((Array.isArray(content) ? content : []).find((b) => obj(b).type === 'tool_result')).tool_use_id);
      const name = str(r.workflowName);
      const runId = str(r.runId);
      this.set(chatId, chat, {
        type: 'task', taskId, taskType: workflow ? WORKFLOW_ROWS.taskType : 'local_agent', status: 'running', background: true, startedAt,
        description: (workflow ? name ?? str(r.summary) : str(r.description))?.slice(0, AGENT_ACTIVITY.taskSummaryMaxChars) ?? '',
        ...(toolUseId ? { toolUseId } : {}),
        ...(workflow ? { workflow: { ...(name ? { name } : {}), ...(runId ? { runId } : {}) } } : {}),
      });
      return;
    }
    const text = noticeText(row);
    const status = ENDED[/<status>(\w+)<\/status>/.exec(text)?.[1] ?? ''];
    if (!status) return;
    for (const m of text.matchAll(/<task-id>([^<]+)<\/task-id>/g)) {
      const task = chat.tasks.get(m[1]!);
      if (!task || task.status !== 'running') continue;
      this.set(chatId, chat, { ...task, status, endedAt: startedAt });
      // A workflow that is over has no agent of its own still at work.
      for (const child of [...chat.tasks.values()]) if (child.parentTaskId === task.taskId && child.status === 'running') this.set(chatId, chat, { ...child, status, endedAt: startedAt });
    }
  }

  private async journal(chatId: string, chat: Chat, parent: string, file: string): Promise<void> {
    const from = chat.journals.get(file) ?? 0;
    const size = (await stat(file).catch(() => undefined))?.size;
    if (size === undefined || size === from) return;
    const { offset } = await readLinesFrom(file, size < from ? 0 : from, (line) => {
      let row: Record<string, unknown>;
      try { row = obj(JSON.parse(line)); } catch { return; }
      const id = str(row.agentId);
      if (!id) return;
      const known = chat.tasks.get(id);
      if (row.type === 'started' && !known) {
        this.set(chatId, chat, { type: 'task', taskId: id, taskType: 'local_agent', description: str(row.label) ?? str(row.phase) ?? '', status: 'running', background: true, startedAt: this.d.now(), parentTaskId: parent });
      } else if (row.type === 'result' && known?.status === 'running') this.set(chatId, chat, { ...known, status: 'completed', endedAt: this.d.now() });
    });
    chat.journals.set(file, offset);
  }
}
