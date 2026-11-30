import { describe, expect, it } from 'vitest';
import * as cursorMap from '@idx/adapter-cursor';
import * as geminiMap from '@idx/adapter-gemini';
import * as grokMap from '@idx/adapter-grok';
import { CHAT_MEMORY } from '@idx/protocol/config';
import { ContextSource, type Message, type Part, type Permission } from '@idx/protocol/schemas';
import { extractChatContext, isGoalText, type ExtractInput } from '../src/context/context-extract.js';

/*
 * IDX-460 A1: the memory record's rules on one transcript per CLI shape. Claude's parts are what the Agent SDK driver stores;
 * Gemini, Grok and Cursor parts are made by each adapter's OWN mapping functions (presentTool, toolOutput, fileChanges,
 * planAsTodos) from ACP tool calls, so a change in an adapter's shape shows up here.
 */

const ROOT = '/work/app';
let seq = 0;
const msg = (role: Message['role'], parts: Part[], o: Partial<Message> = {}): Message => ({ id: `m${++seq}`, sessionId: 's1', role, parts, ts: 1_000 + seq * 10, ...o });
const user = (text: string): Message => msg('user', [{ type: 'text', text }]);
const reply = (text: string): Message => msg('assistant', [{ type: 'text', text }]);
const session = (kind: ExtractInput['session']['kind'], o: Partial<ExtractInput['session']> = {}): ExtractInput['session'] => ({ id: 's1', kind, title: 'Chat', status: 'done', model: 'm-1', lastEventAt: 9_999, ...o });

/** A finished, an open and a failing step, an edit, a PR link: the same story told in each CLI's shape. */
function claudeTranscript(): { messages: Message[]; permissions: Permission[] } {
  const messages: Message[] = [
    user('ok'),
    user('Build the IDX-460 memory record for every chat'),
    msg('assistant', [{ type: 'text', text: 'Planning.' }, { type: 'tool_use', id: 'plan1', name: 'ExitPlanMode', input: { plan: 'Add a ledger table\nThen a view' } }]),
    msg('assistant', [{ type: 'tool_use', id: 't1', name: 'TaskCreate', input: { subject: 'Write the table', activeForm: 'Writing the table' } }]),
    msg('tool', [{ type: 'tool_result', id: 't1', output: 'Task #1 created', isError: false, data: { task: { id: '1', subject: 'Write the table' } } }]),
    msg('assistant', [{ type: 'tool_use', id: 't2', name: 'TaskCreate', input: { subject: 'Write the view' } }]),
    msg('tool', [{ type: 'tool_result', id: 't2', output: 'Task #2 created', isError: false, data: { task: { id: '2', subject: 'Write the view' } } }]),
    msg('assistant', [{ type: 'tool_use', id: 't3', name: 'TaskUpdate', input: { taskId: '1', status: 'completed' } }]),
    msg('tool', [{ type: 'tool_result', id: 't3', output: 'ok', isError: false }]),
    msg('assistant', [{ type: 'tool_use', id: 'b1', name: 'Bash', input: { command: 'git commit -m "IDX-460: table"' } }]),
    msg('tool', [{ type: 'tool_result', id: 'b1', output: '[feat 1a2b] IDX-460: table', isError: false }]),
    msg('assistant', [{ type: 'tool_use', id: 'b2', name: 'Bash', input: { command: 'ls -la' } }]),
    msg('tool', [{ type: 'tool_result', id: 'b2', output: 'a b', isError: false }]),
    msg('system', [{ type: 'files_changed', files: [{ path: `${ROOT}/apps/host/a.ts`, add: 3, del: 1 }] }]),
    msg('system', [{ type: 'files_changed', files: [{ path: `${ROOT}/apps/host/a.ts`, add: 2, del: 0 }, { path: `${ROOT}/b.md`, add: 1, del: 1 }] }]),
    msg('system', [{ type: 'task', taskId: 'bg1', taskType: 'local_bash', description: 'pnpm dev server', status: 'running', background: true, startedAt: 1 }], { id: 'task:bg1' }),
    reply('Opened https://github.com/emberyard/idx/pull/472 for review.'),
    user('now run the tests'),
    msg('assistant', [{ type: 'tool_use', id: 'b3', name: 'Bash', input: { command: 'pnpm test' } }]),
    msg('tool', [{ type: 'tool_result', id: 'b3', output: 'FAIL apps/host/test/x.test.ts\n1 failed', isError: true }]),
    reply('The tests fail in x.test.ts; I will look next.'),
  ];
  const planMsg = messages[2]!;
  const permissions: Permission[] = [
    { id: 'p1', sessionId: 's1', tool: 'ExitPlanMode', input: { plan: 'Add a ledger table\nThen a view' }, toolUseId: 'plan1', resolvedAs: 'allow', ts: planMsg.ts },
    { id: 'p2', sessionId: 's1', tool: 'Bash', input: { command: 'git push' }, resolvedAs: 'deny', ts: 2_000 },
    { id: 'p3', sessionId: 's1', tool: 'Bash', input: { command: 'rm -rf x' }, resolvedAs: 'cancelled', ts: 2_001 },
    { id: 'p4', sessionId: 's1', tool: 'AskUserQuestion', input: { questions: [{ question: 'Which theme?' }] }, isQuestion: true, ts: 2_002 },
  ];
  return { messages, permissions };
}

type Acp = { presentTool: (t: never) => { name: string; input: Record<string, unknown> }; toolOutput: (c: never) => string; fileChanges: (t: never, cwd: string) => Array<{ path: string; add: number; del: number }> };

/** The same story over ACP: each tool call goes through the adapter's own presentTool / toolOutput / fileChanges. */
function acpTranscript(map: Acp, opts: { shellCall: (cmd: string, id: string) => Record<string, unknown>; editCall: Record<string, unknown>; plan?: (id: string, entries: Array<{ content: string; status: string }>) => { use: Message; result: Message } }): { messages: Message[]; permissions: Permission[] } {
  const call = (t: Record<string, unknown>, isError = false): Message[] => {
    const p = map.presentTool(t as never);
    const id = String(t.toolCallId);
    const files = map.fileChanges(t as never, ROOT);
    return [
      msg('assistant', [{ type: 'tool_use', id, name: p.name, input: p.input }]),
      msg('tool', [{ type: 'tool_result', id, output: map.toolOutput((t.content ?? []) as never), isError }]),
      ...(files.length ? [msg('system', [{ type: 'files_changed', files }])] : []),
    ];
  };
  const plan = opts.plan?.('plan-x', [{ content: 'Write the table', status: 'completed' }, { content: 'Write the view', status: 'in_progress' }]);
  const messages: Message[] = [
    user('Build the IDX-460 memory record for every chat'),
    ...(plan ? [plan.use, plan.result] : []),
    ...call(opts.shellCall('git commit -m "IDX-460: table"', 'sh1')),
    ...call(opts.editCall),
    reply('Opened https://github.com/emberyard/idx/pull/472 for review.'),
    user('now run the tests'),
    ...call({ ...opts.shellCall('pnpm test', 'sh2'), content: [{ type: 'content', content: { type: 'text', text: 'FAIL x.test.ts' } }] }, true),
    reply('The tests fail in x.test.ts; I will look next.'),
  ];
  return { messages, permissions: [] };
}

const fixtures: Record<string, () => { kind: ExtractInput['session']['kind']; messages: Message[]; permissions: Permission[] }> = {
  claude: () => ({ kind: 'claude', ...claudeTranscript() }),
  gemini: () => ({
    kind: 'gemini', ...acpTranscript(geminiMap as unknown as Acp, {
      shellCall: (cmd, id) => ({ toolCallId: `run_shell_command__run_shell_command_${id}_1`, title: cmd, kind: 'execute' }),
      editCall: { toolCallId: 'replace__replace_1_1', title: 'apps/host/a.ts', kind: 'edit', content: [{ type: 'diff', path: `${ROOT}/apps/host/a.ts`, oldText: 'a\n', newText: 'a\nb\nc\n' }] },
      plan: (id, entries) => geminiMap.planAsTodos(id, entries, 's1', 1_005) as unknown as { use: Message; result: Message },
    }),
  }),
  grok: () => ({
    kind: 'grok', ...acpTranscript(grokMap as unknown as Acp, {
      shellCall: (cmd, id) => ({ toolCallId: id, title: 'Run Command', kind: 'execute', rawInput: { command: cmd }, _meta: { 'x.ai/tool': { name: 'run_terminal_command' } } }),
      editCall: { toolCallId: 'ed1', title: 'Edit', kind: 'edit', _meta: { 'x.ai/tool': { name: 'search_replace' } }, content: [{ type: 'diff', path: `${ROOT}/apps/host/a.ts`, oldText: 'a\n', newText: 'a\nb\nc\n' }] },
      plan: (id, entries) => grokMap.planAsTodos(id, entries, 's1', 1_005) as unknown as { use: Message; result: Message },
    }),
  }),
  cursor: () => ({
    kind: 'cursor', ...acpTranscript(cursorMap as unknown as Acp, {
      shellCall: (cmd, id) => ({ toolCallId: id, title: `\`${cmd}\``, kind: 'execute' }),
      editCall: { toolCallId: 'ed1', title: 'Edit `a.ts`', kind: 'edit', content: [{ type: 'diff', path: `${ROOT}/apps/host/a.ts`, oldText: 'a\n', newText: 'a\nb\nc\n' }] },
    }),
  }),
};

describe('IDX-460 memory record: rules (pure)', () => {
  it('goals skip acknowledgements and slash commands', () => {
    for (const t of ['ok', 'Thanks!', 'go ahead', '/compact', '  ', 'LGTM']) expect(isGoalText(t), t).toBe(false);
    expect(isGoalText('Build the record')).toBe(true);
  });

  for (const [cli, make] of Object.entries(fixtures)) {
    it(`${cli}: goals, commands with outcomes, files, links, open items and state, every line sourced`, () => {
      const f = make();
      const out = extractChatContext({ session: session(f.kind), messages: f.messages, permissions: f.permissions, root: [ROOT] });
      const byId = new Map(f.messages.map((m) => [m.id, m]));
      // Every line has a source that parses, and a message source points at a real message of the chat.
      for (const o of out) {
        expect(ContextSource.safeParse(o.source).success, o.key).toBe(true);
        if (o.source.kind === 'message' || o.source.kind === 'tool') expect(o.source.messageId, o.key).toBeDefined();
        if (o.source.messageId !== undefined) expect(byId.has(o.source.messageId), `${o.key} -> ${o.source.messageId}`).toBe(true);
        expect(CHAT_MEMORY.kinds).toContain(o.kind);
      }
      const of = (k: string) => out.filter((o) => o.kind === k);
      // Goals: the first real ask and the latest, verbatim, linked to their own message.
      expect(of('goal').map((o) => o.text)).toEqual(['Build the IDX-460 memory record for every chat', 'now run the tests']);
      expect(byId.get(of('goal')[0]!.source.messageId!)!.role).toBe('user');
      // Commands: notable only, with the recorded outcome; sourced to the tool call.
      const cmds = of('command');
      expect(cmds.map((c) => [c.text, c.detail?.outcome])).toEqual([['git commit -m "IDX-460: table"', 'ok'], ['pnpm test', 'failed']]);
      expect(cmds.every((c) => c.source.kind === 'tool' && byId.get(c.source.messageId!)!.parts.some((p) => p.type === 'tool_use' && p.id === c.source.id))).toBe(true);
      // Files: relative to the chat folder, summed per path.
      const file = of('file').find((o) => o.text === 'apps/host/a.ts');
      expect(file?.detail?.path).toBe(`${ROOT}/apps/host/a.ts`);
      expect(file!.detail!.add).toBeGreaterThan(0);
      // Links: the PR where it appeared. A ticket key the person only wrote in a message is no "Ticket" line (a chat's ticket is its label).
      expect(of('link').map((o) => o.text)).toEqual(expect.arrayContaining([CHAT_MEMORY.copy.pr('https://github.com/emberyard/idx/pull/472')]));
      expect(of('link').map((o) => o.text)).not.toContain(CHAT_MEMORY.copy.ticket('IDX-460'));
      // Open: the failed last step (and the unfinished to-do where the CLI keeps a checklist).
      expect(of('open').some((o) => o.text.startsWith(CHAT_MEMORY.copy.openError('').trim()) && o.text.includes('FAIL'))).toBe(true);
      if (f.kind !== 'cursor') expect(of('open').map((o) => o.text)).toContain('Write the view');
      expect(of('open').map((o) => o.text)).not.toContain('Write the table');
      // State: the newest reply, verbatim.
      expect(of('state')[0]?.text).toBe('The tests fail in x.test.ts; I will look next.');
    });
  }

  it('claude: decisions come only from answered approvals (plan accepted, denied); cancelled and questions are not decisions; a waiting question is open', () => {
    const f = claudeTranscript();
    const out = extractChatContext({ session: session('claude'), messages: f.messages, permissions: f.permissions, root: [ROOT] });
    const decisions = out.filter((o) => o.kind === 'decision');
    expect(decisions.map((d) => d.text)).toEqual([`${CHAT_MEMORY.copy.planAccepted}: Add a ledger table`, CHAT_MEMORY.copy.decisionDenied('Bash git push')]);
    expect(decisions[0]!.source).toMatchObject({ kind: 'permission', id: 'p1', messageId: f.messages[2]!.id });
    expect(decisions[1]!.source.messageId).toBeUndefined(); // no tool call stored for it: the approval itself is the source
    const open = out.filter((o) => o.kind === 'open').map((o) => o.text);
    expect(open).toContain(CHAT_MEMORY.copy.openQuestion('Which theme?'));
    expect(open).toContain(CHAT_MEMORY.copy.openRunning('pnpm dev server'));
    expect(out.find((o) => o.kind === 'file' && o.text === 'apps/host/a.ts')?.detail).toMatchObject({ add: 5, del: 1 });
    expect(out.some((o) => o.kind === 'command' && o.text === 'ls -la')).toBe(false);
  });

  it('is deterministic, has stable keys, keeps the person\'s words verbatim and caps long text at a code point', () => {
    const long = `Build ${'🙂'.repeat(CHAT_MEMORY.textMaxChars)}`;
    const messages = [user(long), reply('done')];
    const a = extractChatContext({ session: session('claude'), messages, permissions: [], root: [ROOT] });
    const b = extractChatContext({ session: session('claude'), messages, permissions: [], root: [ROOT] });
    expect(a).toEqual(b);
    const goal = a.find((o) => o.kind === 'goal')!;
    expect(Array.from(goal.text).length).toBe(CHAT_MEMORY.textMaxChars);
    expect(goal.text.endsWith('…')).toBe(true);
    expect(goal.text.startsWith('Build 🙂')).toBe(true);
  });

  it('a branch or ticket known only from the IDX-702 labels is sourced to the label, never to a made-up message', () => {
    const out = extractChatContext({ session: session('claude', { labels: { branch: 'feat/IDX-9-x', ticket: 'IDX-9' } }), messages: [user('tidy up')], permissions: [], root: [ROOT] });
    expect(out.filter((o) => o.kind === 'link').map((o) => [o.text, o.source.kind, o.source.id, o.source.messageId])).toEqual([
      [CHAT_MEMORY.copy.ticket('IDX-9'), 'label', 'ticket', undefined], [CHAT_MEMORY.copy.branch('feat/IDX-9-x'), 'label', 'branch', undefined],
    ]);
  });

  it('IDX-1530: a ticket key in the text of a message (a pasted prompt) is not the chat\'s ticket; only its label is', () => {
    const out = extractChatContext({ session: session('claude'), messages: [user('Please review IDX-4242 and ROS-9, pasted from the board')], permissions: [], root: [ROOT] });
    expect(out.filter((o) => o.kind === 'link')).toEqual([]);
  });

  it('an empty chat records nothing', () => {
    expect(extractChatContext({ session: session('claude'), messages: [], permissions: [], root: [] })).toEqual([]);
  });
});
