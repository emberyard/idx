import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import type { CompareLane, CompareRun } from '../src/host/rpc';
import { TryPage } from '../src/compare/TryPage';
import { TryRows } from '../src/compare/TryRows';
import { setTryRuns } from '../src/compare/tryHide';
import { IdxProvider } from '../src/store/context';
import { createIdxStore } from '../src/store/store';
import { createFakeHost } from '../src/test/fakeHost';
import { makeMessage, makePermission, makeProject, makeSession, textPart } from '../src/test/fixtures';
import { Row } from '../src/ui';

/**
 * The try page, in the chat column. Lane chats are not rows. The lab crops a sidebar column beside one story
 * so the single try row can be seen with the page. The product draws that row inside the project list.
 */
const meta = { title: 'Screens/Try' } satisfies Meta;
export default meta;
type Story = StoryObj;

const ANSWER = `## The flag

Keep it on for a new session.

| Choice | Result |
| --- | --- |
| On | The session starts ready |
| Off | It asks first |`;

function lane(over: Partial<CompareLane> & Pick<CompareLane, 'n' | 'sessionId' | 'label'>): CompareLane {
  return {
    title: 'Explain the flag', kind: 'claude', model: null, worktree: null, branch: null, port: null,
    state: 'active', status: 'working', answer: null, diff: null,
    tests: { state: 'none', exitCode: null, tail: '', ms: null }, installError: null,
    ms: null, costUsd: null, outTokens: null, risks: [], ...over,
  };
}

type Kind = 'working' | 'needs' | 'done' | 'kept' | 'mixed';

/** IDX-1368: the demo showcase pictures (capture sets localStorage idx.labDemo=1): a fuller task, full answers, steps on the lanes still working. */
const labDemo = (): boolean => { try { return localStorage.getItem('idx.labDemo') === '1'; } catch { return false; } };
const DEMO_TASK = 'How should the listing page keep rows still while new ones arrive?';
const DEMO_ANSWERS: Record<number, string> = {
  1: `## Hold the row under the pointer

Keep the list order fixed while the pointer is inside it, and add new rows above the fold only.

| Option | What you see | Cost |
| --- | --- | --- |
| Hold order on hover | Nothing moves under you | Small: one flag |
| Reserve picture height | No jump when images load | Small: width and height known |
| Animate new rows in | New rows slide in calmly | Medium |

**Recommend:** the first two together. 14 tests cover them.`,
  2: `## Reserve space first

The jump comes from pictures without a height. Give every thumbnail its box before it loads, then the order can stay as it is.

- Set width and height on each thumbnail
- Keep a placeholder while it loads
- Leave the sort order alone

Smaller change, fixes most of the jump.`,
  3: `## Anchor the scroll

Pin the scroll position to the row in view and let new rows push in above it.

1. Remember the first visible row
2. After an update, scroll so it stays in place
3. Show a "3 new" pill at the top

Works with any sort order.`,
};
const demoSteps = (sessionId: string, task: string) => [
  makeMessage({ id: `${sessionId}-q`, sessionId, role: 'user', parts: [textPart(task)] }),
  makeMessage({ id: `${sessionId}-w`, sessionId, role: 'assistant', parts: [
    textPart('Reading the list code and the row component first.'),
    { type: 'tool_use', id: `${sessionId}-r`, name: 'Read', input: { file_path: '/private/tmp/idx-lab/repo/src/listing.ts' } },
    { type: 'tool_result', id: `${sessionId}-r`, output: 'export function rank(list) {', isError: false },
    { type: 'tool_use', id: `${sessionId}-g`, name: 'Grep', input: { pattern: 'onRowsChanged', path: 'src' } },
    { type: 'tool_result', id: `${sessionId}-g`, output: 'src/listing.ts:41\nsrc/row.tsx:12', isError: false },
    { type: 'tool_use', id: `${sessionId}-b`, name: 'Bash', input: { command: 'pnpm test -- listing', description: 'Run the listing tests' } },
  ] as never }),
];

function world(kind: Kind) {
  const lanes: CompareLane[] = kind === 'mixed'
    ? [
      lane({ n: 1, sessionId: 's1', label: 'Claude', kind: 'claude', status: 'done', answer: ANSWER, ms: 12_000, costUsd: 0.29 }),
      lane({ n: 2, sessionId: 's2', label: 'Gemini', kind: 'gemini', status: 'working' }),
      lane({ n: 3, sessionId: 's3', label: 'Cursor', kind: 'cursor', status: 'working' }),
    ]
    : kind === 'kept'
    ? [lane({ n: 1, sessionId: 's1', label: 'Claude', state: 'kept', status: 'done', answer: ANSWER, ms: 12_000, costUsd: 0.29 })]
    : [
      lane({
        n: 1, sessionId: 's1', label: 'Claude', kind: 'claude',
        status: kind === 'working' ? 'working' : kind === 'needs' ? 'needs_you' : 'done',
        answer: kind === 'done' ? ANSWER : null,
        ms: kind === 'done' ? 12_000 : null,
        costUsd: kind === 'done' ? 0.29 : null,
      }),
      lane({ n: 2, sessionId: 's2', label: 'Gemini', kind: 'gemini', status: kind === 'done' ? 'done' : 'working', answer: kind === 'done' ? 'Skip the flag. The default is enough.' : null, ms: kind === 'done' ? 9_000 : null, costUsd: kind === 'done' ? 0.11 : null }),
      lane({ n: 3, sessionId: 's3', label: 'Cursor', kind: 'cursor', status: kind === 'done' ? 'done' : 'working', answer: kind === 'done' ? 'Turn it on only for this folder.' : null, ms: kind === 'done' ? 15_000 : null, costUsd: null }),
    ];
  const demo = labDemo();
  if (demo) for (const l of lanes) { if (l.answer) l.answer = DEMO_ANSWERS[l.n] ?? l.answer; l.title = 'Keep rows still'; }
  const run: CompareRun = {
    id: 'r1', projectId: 'p1', mode: 'research', task: demo ? DEMO_TASK : 'Should the flag be on for a new session?',
    sourceSessionId: null, baseSha: null, createdAt: 1, testCommand: null,
    keptLane: kind === 'kept' ? 1 : null, lanes, agree: [], differ: [],
  };
  const messages = Object.fromEntries(lanes.flatMap((item) => item.answer ? [[item.sessionId, [
    makeMessage({ id: `${item.sessionId}-q`, sessionId: item.sessionId, role: 'user', parts: [textPart(run.task)] }),
    makeMessage({ id: `${item.sessionId}-a`, sessionId: item.sessionId, role: 'assistant', parts: [textPart(item.answer)] }),
  ]]] : demo ? [[item.sessionId, demoSteps(item.sessionId, run.task)]] : []));
  const sessions = {
    s1: makeSession({ id: 's1', projectId: 'p1', title: 'Try 1/3: flag', kind: 'claude', status: lanes[0]!.status === 'needs_you' ? 'needs_you' : lanes[0]!.status === 'done' ? 'done' : 'working' }),
    ...(lanes[1] ? { s2: makeSession({ id: 's2', projectId: 'p1', title: 'Try 2/3: flag', kind: 'gemini', status: lanes[1].status === 'done' ? 'done' : 'working' }) } : {}),
    ...(lanes[2] ? { s3: makeSession({ id: 's3', projectId: 'p1', title: 'Renamed by the agent', kind: 'cursor', status: lanes[2].status === 'done' ? 'done' : 'working' }) } : {}),
    real: makeSession({ id: 'real', projectId: 'p1', title: 'Real chat', status: 'idle' }),
  };
  setTryRuns([{
    id: run.id, projectId: run.projectId, task: run.task, lanes: 3,
    laneSessionIds: ['s1', 's2', 's3'], archived: false, keptLane: run.keptLane, needsYou: kind === 'needs',
  }]);
  const store = createIdxStore('lab', {
    view: 'chat',
    activeProjectId: 'p1',
    projects: { p1: makeProject({ id: 'p1', name: 'Site', kind: 'repo', path: '/private/tmp/idx-lab/site' }) },
    sessions,
    messages,
    permissions: kind === 'needs' ? { s1: [makePermission({ id: 'perm1', sessionId: 's1', tool: 'Bash', input: { command: 'ls -la' }, risk: { level: 'safe', reason: 'Only reads' } })] } : {},
    messagesLoad: Object.fromEntries(lanes.map((item) => [item.sessionId, { status: 'ready' as const, error: null }])),
  });
  const client = createFakeHost({ 'compare.get': async () => run });
  return { store, client };
}

function Frame({ kind, sidebar = false }: { kind: Kind; sidebar?: boolean }) {
  const [boot] = useState(() => world(kind));
  return (
    <IdxProvider store={boot.store} client={boot.client}>
      <div className="flex h-full min-h-0 bg-background text-foreground">
        {sidebar ? (
          <aside className="surface-grain flex w-[280px] shrink-0 flex-col gap-0.5 border-r border-sidebar-border bg-sidebar p-2 text-sidebar-foreground">
            <TryRows projectId="p1" nested={false} />
            <Row variant="list" size="sm" title="Real chat" />
          </aside>
        ) : null}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <TryPage runId="r1" />
        </div>
      </div>
    </IdxProvider>
  );
}

export const Mixed: Story = { render: () => <Frame kind="mixed" /> };
export const Working: Story = { render: () => <Frame kind="working" /> };
export const NeedsYou: Story = { render: () => <Frame kind="needs" /> };
export const Done: Story = { render: () => <Frame kind="done" /> };
export const Kept: Story = { render: () => <Frame kind="kept" /> };
export const WithSidebar: Story = { render: () => <Frame kind="working" sidebar /> };
export const NeedsRow: Story = { render: () => <Frame kind="needs" sidebar /> };
export const Empty: Story = { render: () => <div data-try-empty className="h-full bg-background" /> };
