import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hostCall } from '@idx/mcp';
import { CLI_BRIDGE } from '@idx/protocol/config';
import { CONTROL_GROUPS } from '@idx/protocol/config-control';
import { createRpcClient, type RpcClient } from '@idx/protocol/rpc';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { startHost, type RunningHost } from '../src/index.js';
import { FakeDriver } from '../src/testing.js';

/**
 * IDX-932: the CLI server against a REAL host in a throwaway data folder (fake chat driver, no CLI, no sign-in), through the CLI server's own
 * host client: lockfile → token → `mcp.call` → host methods. Proves the tools do what the same clicks in the app do. (The MCP framing on top
 * is covered by packages/mcp's tests and the stdio live check.)
 */
let dataDir: string;
let host: RunningHost | null = null;
let app: RpcClient | null = null;
const drivers = new Map<string, FakeDriver>();
beforeEach(() => { dataDir = realpathSync(mkdtempSync(join(tmpdir(), 'idx-ctl-e2e-'))); });
afterEach(async () => {
  app?.close(); app = null;
  await host?.close(); host = null;
  rmSync(dataDir, { recursive: true, force: true });
});

type Out = { ok: true; data: unknown } | { ok: false; error: string; code?: string | undefined };
async function rig(callerChat?: string) {
  host = await startHost({
    dataDir, eagerResume: 0, log: () => undefined,
    drivers: { claude: (id) => { const d = new FakeDriver(id, { autoReply: true, holdPrefix: 'hold:' }); drivers.set(id, d); return d; } },
  });
  app = createRpcClient(new WebSocket(host.url));
  await app.ready;
  const bridge = hostCall(dataDir, callerChat);
  const call = (name: string, args: Record<string, unknown> = {}): Promise<Out> => bridge(name, args) as Promise<Out>;
  const data = async (name: string, args: Record<string, unknown> = {}): Promise<Record<string, unknown>> => {
    const r = await call(name, args);
    expect(r.ok, `${name}: ${JSON.stringify(r)}`).toBe(true);
    return (r as { data: Record<string, unknown> }).data;
  };
  const code = async (name: string, args: Record<string, unknown> = {}): Promise<string> => {
    const r = await call(name, args);
    expect(r.ok, name).toBe(false);
    return (r as { code: string }).code;
  };
  // IDX-1334: the same tools through a FULL-token caller. Only the app's own helpers hold that token; agents go through `call` (scoped), which
  // refuses the tools that approve, change settings or a chat's mode. These checks keep the bridge logic behind those tools covered.
  const app2 = app;
  const full = (name: string, args: Record<string, unknown> = {}): Promise<Out> => app2.call('mcp.call', { tool: name, args }) as Promise<Out>;
  const fdata = async (name: string, args: Record<string, unknown> = {}): Promise<Record<string, unknown>> => {
    const r = await full(name, args);
    expect(r.ok, `${name}: ${JSON.stringify(r)}`).toBe(true);
    return (r as { data: Record<string, unknown> }).data;
  };
  const fcode = async (name: string, args: Record<string, unknown> = {}): Promise<string> => {
    const r = await full(name, args);
    expect(r.ok, name).toBe(false);
    return (r as { code: string }).code;
  };
  return { app, call, data, code, fdata, fcode };
}
const switches = (on: Array<keyof typeof CONTROL_GROUPS>) => Object.fromEntries(on.map((g) => [CONTROL_GROUPS[g].setting, true]));

describe('IDX-932 CLI control surface on a real host', { timeout: 30_000 }, () => {
  it('on when unset; an explicit off refuses everything; run chats is on by default and an explicit off is refused', async () => {
    const r = await rig();
    expect(await r.data('idx_status')).toMatchObject({ projects: 0, chats: 0 });
    // IDX-1747: "Change settings" is on when unset, and an agent may change an ordinary setting; a person-only one stays refused.
    await r.data('idx_settings_set', { key: 'composerVim', value: true });
    expect((await r.app.call('settings.get', {})).composerVim).toBe(true);
    expect(await r.code('idx_settings_set', { key: 'workingRulesEnabled', value: false })).toBe('not_allowed');
    // IDX-1646: Run chats is on when unset (the switch lets the call through; the made-up project is what fails), and a stored Off is refused.
    expect(await r.code('idx_chat_create', { projectId: '11111111-1111-4111-8111-111111111111', cli: 'claude' })).toBe('not_found');
    await r.app.call('settings.set', { mcpControlChats: false });
    expect(await r.code('idx_chat_create', { projectId: '11111111-1111-4111-8111-111111111111', cli: 'claude' })).toBe('switch_off');
    await r.app.call('labs.set', { id: CLI_BRIDGE.labId, state: 'off' });
    expect(await r.code('idx_status')).toBe('off');
  });

  it('starts a chat, sends, waits, reads status; answers an approval only with "Act for me"; archive and Undo; show on the Mac', async () => {
    const r = await rig();
    await r.app.call('labs.set', { id: CLI_BRIDGE.labId, state: 'on' });
    await r.app.call('settings.set', switches(['chats', 'chatText']));
    const project = await r.app.call('project.createSandbox', { name: 'Control demo' });
    const opened: unknown[] = [];
    r.app.on('ui.openChat', (p) => opened.push(p));

    const made = await r.data('idx_chat_create', { projectId: project.id, cli: 'claude', mode: 'ask', title: 'Helper', message: 'hello there', idempotencyKey: 'once' });
    const again = await r.data('idx_chat_create', { projectId: project.id, cli: 'claude', mode: 'ask', title: 'Helper', message: 'hello there', idempotencyKey: 'once' });
    expect(again).toMatchObject({ chatId: made.chatId, replayed: true });
    expect((await r.app.call('session.list', { projectId: project.id })).length).toBe(1);
    const chatId = String(made.chatId);
    expect(await r.data('idx_chat_wait', { chatId, timeoutSec: 10 })).toMatchObject({ timedOut: false, state: 'idle', title: 'Helper' });

    await r.data('idx_chat_send', { chatId, text: 'pick one' });
    expect(await r.data('idx_chat_wait', { chatId, timeoutSec: 10 })).toMatchObject({ timedOut: false, state: 'idle' });
    // The agent asks the person a question (never answered by the app itself).
    drivers.get(chatId)!.requestPermission({ id: 'q1', tool: 'AskUserQuestion', isQuestion: true, input: { questions: [{ question: 'Which colour?', options: [{ label: 'Red' }, { label: 'Blue' }] }] } });
    expect(await r.data('idx_chat_wait', { chatId, timeoutSec: 10 })).toMatchObject({ state: 'needs_you', questionsWaiting: 1 });
    const list = await r.data('idx_approvals_list');
    const approvals = list.approvals as Array<{ approvalId: string; kind: string; questions?: Array<{ question: string; options: string[] }> }>;
    expect(approvals).toEqual([expect.objectContaining({ approvalId: 'q1', kind: 'question', questions: [{ question: 'Which colour?', options: ['Red', 'Blue'], multiSelect: false }] })]);
    const answer = { chatId, approvalId: 'q1', decision: 'allow', answers: { 'Which colour?': 'Blue' } };
    expect(await r.fcode('idx_approval_answer', answer)).toBe('switch_off');
    await r.app.call('settings.set', switches(['dangerous']));
    // IDX-1334: an agent's tool server never answers an approval, even with "Act for me" on.
    expect(await r.code('idx_approval_answer', answer)).toBe('not_allowed');
    expect((await r.data('idx_approvals_list')).approvals).toHaveLength(1);
    expect(await r.fdata('idx_approval_answer', answer)).toMatchObject({ answered: 'allow' });
    expect((await r.data('idx_approvals_list')).approvals).toEqual([]);

    const arch = await r.data('idx_chat_archive', { chatId });
    expect((await r.app.call('session.list', { projectId: project.id })).length).toBe(0);
    expect(await r.code('idx_undo', { changeId: arch.changeId })).toBe('not_allowed');
    await r.fdata('idx_undo', { changeId: arch.changeId });
    expect((await r.app.call('session.list', { projectId: project.id })).map((s) => s.id)).toEqual([chatId]);

    await r.data('idx_chat_open', { chatId });
    await new Promise((res) => setTimeout(res, 50));
    expect(opened).toEqual([expect.objectContaining({ projectId: project.id, sessionId: chatId })]);
    const log = (await r.app.call('mcp.state', {})).changes.map((c) => c.tool);
    expect(log).toEqual(['idx_chat_open', 'idx_chat_archive', 'idx_approval_answer', 'idx_chat_send', 'idx_chat_create']);
  });

  it('interrupts a working chat; a chat cannot steer itself', async () => {
    const r0 = await rig();
    await r0.app.call('labs.set', { id: CLI_BRIDGE.labId, state: 'on' });
    await r0.app.call('settings.set', switches(['chats']));
    const project = await r0.app.call('project.createSandbox', { name: 'Hold demo' });
    const made = await r0.data('idx_chat_create', { projectId: project.id, cli: 'claude', message: 'hold: long task' });
    const chatId = String(made.chatId);
    expect(await r0.data('idx_chat_wait', { chatId, timeoutSec: 1 })).toMatchObject({ state: 'working', timedOut: true });
    expect(await r0.data('idx_chat_interrupt', { chatId })).toMatchObject({ stopped: true });
    expect(await r0.data('idx_chat_wait', { chatId, timeoutSec: 10 })).toMatchObject({ timedOut: false });
    // The same app, a server that says it runs inside that chat.
    const r = await hostCall(dataDir, chatId)('idx_chat_send', { chatId, text: 'loop' });
    expect(r).toMatchObject({ ok: false, code: 'not_allowed' });
  });

  it('settings: set, reset and undo land in the real settings table; hidden switches stay out of reach', async () => {
    const r = await rig();
    await r.app.call('labs.set', { id: CLI_BRIDGE.labId, state: 'on' });
    await r.app.call('settings.set', switches(['settings']));
    // IDX-1747: an agent's tool server changes an ordinary setting; a person-only one, phone alerts and an Undo of a change it did not make are refused.
    const seen: unknown[] = [];
    r.app.on('settings.changed', (p) => seen.push(p));
    expect(await r.data('idx_settings_set', { key: 'composerVim', value: true })).toMatchObject({ changed: true });
    expect((await r.app.call('settings.get', {})).composerVim).toBe(true);
    for (const [tool, args] of [['idx_settings_set', { key: 'usageTracking', value: false }], ['idx_settings_reset', { key: 'notifyAttention' }], ['idx_alerts_set', {}], ['idx_undo', { changeId: 'x' }]] as const) {
      expect(await r.code(tool, args), tool).toBe(tool === 'idx_undo' ? 'not_found' : 'not_allowed');
    }
    expect((await r.app.call('settings.get', {})).usageTracking).toBeUndefined();
    await new Promise((res) => setTimeout(res, 50));
    expect(seen).toContainEqual(expect.objectContaining({ keys: ['composerVim'], settings: expect.objectContaining({ composerVim: true }) }));
    expect((await r.app.call('settings.get', {})).keepAwake).toBeUndefined();
    const set = await r.fdata('idx_settings_set', { key: 'keepAwake', value: 'never' });
    expect((await r.app.call('settings.get', {})).keepAwake).toBe('never');
    await r.fdata('idx_undo', { changeId: set.changeId });
    expect((await r.app.call('settings.get', {})).keepAwake).toBeUndefined();
    await r.fdata('idx_settings_set', { key: 'keepAwake', value: 'always' });
    await r.fdata('idx_settings_reset', { key: 'keepAwake' });
    expect((await r.app.call('settings.get', {})).keepAwake).toBeUndefined();
    expect(await r.fcode('idx_settings_set', { key: 'mcpDangerous', value: true })).toBe('not_allowed');
    expect((await r.app.call('settings.get', {})).mcpDangerous).toBeUndefined();
    const listed = (await r.data('idx_settings_list')).settings as Array<{ key: string }>;
    expect(listed.some((x) => x.key.startsWith('mcp'))).toBe(false);
  });
});
