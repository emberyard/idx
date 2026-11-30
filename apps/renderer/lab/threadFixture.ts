import type { Message, Part } from '../src/host/rpc';
import { makeMessage, textPart } from '../src/test/fixtures';

/**
 * A realistic chat for the thread stories: long asks, an answer with links in prose, a list and a table, a long URL,
 * a step that reads its own screenshot back (a picture in the step log), finished and running background agents, and
 * a background shell. `running` leaves the last turn working.
 */

/** A picture the agent read back: a small drawn screenshot, so the lab needs no file on disk. */
const SHOT = `data:image/svg+xml;utf8,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="800" viewBox="0 0 1280 800">'
  + '<rect width="1280" height="800" fill="#1d1d1c"/><rect width="280" height="800" fill="#232322"/>'
  + '<rect x="24" y="72" width="200" height="14" rx="4" fill="#4a4a48"/><rect x="24" y="104" width="160" height="14" rx="4" fill="#3a3a38"/>'
  + '<rect x="24" y="136" width="180" height="14" rx="4" fill="#3a3a38"/><rect x="420" y="96" width="560" height="18" rx="4" fill="#5a5a57"/>'
  + '<rect x="420" y="132" width="480" height="14" rx="4" fill="#3f3f3d"/><rect x="420" y="160" width="520" height="14" rx="4" fill="#3f3f3d"/>'
  + '<rect x="700" y="220" width="280" height="44" rx="16" fill="#30302e"/><rect x="420" y="300" width="600" height="220" rx="12" fill="#262625" stroke="#3a3a38"/>'
  + '<rect x="400" y="680" width="640" height="72" rx="16" fill="#2b2b29" stroke="#3a3a38"/></svg>',
)}`;

const LONG_URL = 'https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_box_alignment/Box_alignment_in_grid_layout#aligning_items_in_the_inline_axis_with_justify-items_and_justify-self';

const ANSWER = [
  '## What was wrong',
  '',
  'The jump comes from the picture loading **after** the step row has been laid out. The `<img>` had no size until the file arrived, so the rows below it moved down by the picture\'s height. See [the fix in ToolStep](apps/renderer/src/chat/ToolStep.tsx) and the [MDN page on image sizing](https://developer.mozilla.org/en-US/docs/Web/HTML/Element/img#width).',
  '',
  '## What changed',
  '',
  '- The thumbnail box is reserved before the file loads, so nothing below it moves. Background: [aspect-ratio](https://developer.mozilla.org/en-US/docs/Web/CSS/aspect-ratio).',
  '- A picture that cannot load shows a quiet placeholder with its name instead of a broken icon.',
  '- Clicking a thumbnail opens the picture larger in Details.',
  '',
  '| Case | Before | After | Why it matters |',
  '| --- | --- | --- | --- |',
  '| Picture loads late | rows jump 180 px | no movement | You lose your place while reading the step list, and a click can land on the wrong row because it moved under the pointer. |',
  '| Picture missing | broken icon over the text | placeholder, see acme/viewer#271 | A broken icon on top of text hides the words of the next step. |',
  '| Very wide screenshot | ran past the column | bounded to 240 px | The column stays the same width, so nothing else reflows. |',
  '',
  '## The fix',
  '',
  'The tile reserves its box before the file arrives, and a missing file swaps in a quiet placeholder of the same size:',
  '',
  '```tsx',
  'function StepPicture({ path, alt }: { path: string; alt: string }) {',
  '  const [missing, setMissing] = useState(false);',
  '  if (missing) return <MissingTile name={basename(alt)} />;',
  '  return <img src={fileUrl(path)} alt={alt} onError={() => setMissing(true)} className="aspect-[3/2] w-60 object-cover" />;',
  '}',
  '```',
  '',
  'Run the check yourself with `pnpm --dir apps/renderer exec vitest run src/details/images.test.tsx`.',
  '',
  `The grid rule I followed is here: ${LONG_URL}`,
  '',
  'Tracked in https://acme.atlassian.net/browse/VIEW-88; the pull request is https://github.com/acme/viewer/pull/312.',
  '',
  'I ran the renderer tests and they pass. Want me to also check the phone view?',
].join('\n');

const AGENT_REPLY = [
  'Link audit finished. 14 links in the last 30 answers:',
  '',
  '- 11 are web links and open in the Browser panel.',
  '- 3 are file paths; all three exist.',
  '',
  'Nothing is broken. Two links in tables wrapped badly before the fix and now wrap at the slash.',
].join('\n');

type Ts = (n: number) => number;

export function threadMessages(now: number, running: boolean): Message[] {
  const t: Ts = (min) => now - min * 60_000;
  const u = (id: string, text: string, ts: number) => makeMessage({ id, sessionId: 's1', role: 'user', parts: [textPart(text)], ts });
  const a = (id: string, parts: Part[], ts: number, parent?: string) => makeMessage({ id, sessionId: 's1', role: 'assistant', parts, ts, ...(parent ? { parentToolUseId: parent } : {}) });
  const tool = (id: string, output: string, ts: number, extra: Partial<Extract<Part, { type: 'tool_result' }>> = {}, parent?: string) =>
    makeMessage({ id: `tool:${id}`, sessionId: 's1', role: 'tool', parts: [{ type: 'tool_result', id, output, isError: false, ...extra }], ts, ...(parent ? { parentToolUseId: parent } : {}) });
  const sys = (id: string, parts: Part[], ts: number) => makeMessage({ id, sessionId: 's1', role: 'system', parts, ts });
  const usage = (ms: number): Part => ({ type: 'usage', inputTokens: 48_000, outputTokens: 2_100, durationMs: ms, costUsd: 0, totalCostUsd: 0, totalTokens: 50_100 });

  const turn1: Message[] = [
    u('u1', 'The step list jumps when an agent reads a screenshot back, and the picture sometimes shows as a broken icon on top of the next rows. Take a screenshot of the running chat, look at it, and fix the layout so nothing moves or overlaps.', t(42)),
    a('a1', [
      textPart('I\'ll take a screenshot of the running chat first and read it back.'),
      { type: 'tool_use', id: 'b1', name: 'Bash', input: { command: 'screencapture -x -R0,0,1280,800 /tmp/idx-shots/running-chat.png', description: 'Take a screenshot of the running chat' } },
    ], t(41.9)),
    tool('b1', '', t(41.8)),
    a('a2', [{ type: 'tool_use', id: 'r1', name: 'Read', input: { file_path: '/tmp/idx-shots/running-chat.png' } }], t(41.7)),
    tool('r1', '[image]', t(41.6), { images: [{ path: SHOT, mime: 'image/svg+xml' }] }),
    a('a3', [
      { type: 'thinking', text: 'The image has no width or height before it loads, so the list reflows. Reserve the box and give the missing case a placeholder.' },
      { type: 'tool_use', id: 'g1', name: 'Grep', input: { pattern: 'ToolImages', path: 'apps/renderer/src' } },
    ], t(41.5)),
    tool('g1', 'apps/renderer/src/chat/WorkRow.tsx:13\napps/renderer/src/chat/ToolStep.tsx:361', t(41.4)),
    a('a4', [{ type: 'tool_use', id: 'e1', name: 'Edit', input: { file_path: '/private/tmp/idx-lab/repo/apps/renderer/src/chat/ToolStep.tsx', old_string: 'className="block max-h-sent-thumb"', new_string: 'className="block size-full object-contain"' } }], t(41.2)),
    tool('e1', 'The file has been updated.', t(41.1)),
    a('a4b', [{ type: 'tool_use', id: 'r3', name: 'Read', input: { file_path: '/private/tmp/idx-lab/repo/apps/renderer/src/chat/WorkRow.tsx' } }], t(41.08)),
    tool('r3', '1\timport { TURN_ACTUALS, WORK_ROW } from \'#config\';', t(41.07)),
    a('a4c', [{ type: 'tool_use', id: 'e3', name: 'Edit', input: { file_path: '/private/tmp/idx-lab/repo/apps/renderer/src/chat/WorkRow.tsx', old_string: 'className="ml-6"', new_string: 'className={STEP_GRID.body}' } }], t(41.06)),
    tool('e3', 'The file has been updated.', t(41.05)),
    a('a4d', [{ type: 'tool_use', id: 'b4', name: 'Bash', input: { command: 'pnpm --dir apps/renderer typecheck' } }], t(41.04)),
    tool('b4', "src/chat/ToolStep.tsx(371,9): error TS2304: Cannot find name 'basename'.\nExit code 2", t(41.03), { isError: true }),
    a('a4e', [{ type: 'tool_use', id: 'e4', name: 'Edit', input: { file_path: '/private/tmp/idx-lab/repo/apps/renderer/src/chat/ToolStep.tsx', old_string: "import { fileUrl } from '../lib/fileUrl';", new_string: "import { basename, fileUrl } from '../lib/fileUrl';" } }], t(41.02)),
    tool('e4', 'The file has been updated.', t(41.01)),
    a('a4f', [{ type: 'tool_use', id: 'b5', name: 'Bash', input: { command: 'pnpm --dir apps/renderer typecheck' } }], t(41.005)),
    tool('b5', '$ tsc -p tsconfig.json --noEmit', t(41.003)),
    a('a4g', [{ type: 'tool_use', id: 'w1', name: 'WebFetch', input: { url: 'https://developer.mozilla.org/en-US/docs/Web/CSS/aspect-ratio', prompt: 'how does aspect-ratio reserve space' } }], t(41.002)),
    tool('w1', 'aspect-ratio sets a preferred ratio for the box, used to compute auto sizes.', t(41.001)),
    a('a5', [{ type: 'tool_use', id: 'b2', name: 'Bash', input: { command: 'pnpm --dir apps/renderer exec vitest run src/chat/ToolStep.test.tsx src/chat/stepRows.test.tsx', description: 'Run the step row tests' } }], t(41)),
    tool('b2', ' ✓ src/chat/ToolStep.test.tsx (24 tests) 812ms\n ✓ src/chat/stepRows.test.tsx (9 tests) 301ms\n\n Test Files  2 passed (2)\n      Tests  33 passed (33)', t(40)),
    a('a6', [textPart(ANSWER)], t(39.9)),
    sys('turn:r1', [{ type: 'worked', durationMs: 124_000, toolCount: 12 }, usage(124_000)], t(39.8)),
  ];

  const agentTask = (id: string, toolUseId: string, description: string, status: 'running' | 'completed', startedMin: number, endedMin?: number): Part => ({
    type: 'task', taskId: id, toolUseId, taskType: 'local_agent', subagentType: 'Explore', description, status, background: true,
    startedAt: t(startedMin), ...(endedMin !== undefined ? { endedAt: t(endedMin), durationMs: (startedMin - endedMin) * 60_000 } : {}),
    tokens: 31_200, toolUses: status === 'running' ? 6 : 14, lastTool: 'Read',
  });
  const turn2: Message[] = [
    u('u2', 'Good. Now have two background agents audit every link in recent answers and every picture size in the step logs, and keep the dev server running while they work.', t(30)),
    a('a7', [
      textPart('Launching two background agents and the dev server. I\'ll keep going on the composer while they run.'),
      { type: 'tool_use', id: 'ag1', name: 'Agent', input: { description: 'Audit links in recent answers', subagent_type: 'Explore', prompt: 'audit links', run_in_background: true } },
      { type: 'tool_use', id: 'ag2', name: 'Agent', input: { description: 'Check picture sizes in step logs', subagent_type: 'Explore', prompt: 'check sizes', run_in_background: true } },
      { type: 'tool_use', id: 'bg1', name: 'Bash', input: { command: 'pnpm --dir apps/renderer dev', description: 'Start the dev server', run_in_background: true } },
    ], t(29.9)),
    sys('task:ag1', [agentTask('t-ag1', 'ag1', 'Audit links in recent answers', 'completed', 29.8, 26)], t(29.8)),
    sys('task:ag2', [agentTask('t-ag2', 'ag2', 'Check picture sizes in step logs', running ? 'running' : 'completed', 29.8, running ? undefined : 20)], t(29.8)),
    sys('task:bg1', [{ type: 'task', taskId: 't-bg1', toolUseId: 'bg1', taskType: 'local_bash', description: 'Start the dev server', status: 'running', background: true, startedAt: t(29.8) }], t(29.8)),
    a('s1', [{ type: 'tool_use', id: 'sg1', name: 'Grep', input: { pattern: 'https?://', path: 'answers' } }], t(29.5), 'ag1'),
    tool('sg1', '14 matches', t(29.4), {}, 'ag1'),
    tool('ag1', 'Async agent launched successfully.', t(29.7)),
    tool('ag2', 'Async agent launched successfully.', t(29.7)),
    tool('bg1', 'Command running in background with ID: t-bg1. Output is being written to: /tmp/idx-lab/tasks/t-bg1.output', t(29.7)),
    a('a8', [textPart('All three are running. I\'ll report back when the audits finish.')], t(29.6)),
    sys('turn:r2', [{ type: 'worked', durationMs: 18_000, toolCount: 3 }, usage(18_000)], t(29.5)),
    sys('task-done:t-ag1:', [{ type: 'notice', kind: 'task_done', title: 'Background task finished', detail: AGENT_REPLY, taskId: 't-ag1', tone: 'info' }], t(26)),
    a('a9', [textPart('The link audit is back: nothing is broken, and the two table links that wrapped badly now break at the slash.')], t(25.9)),
    sys('turn:r3', [{ type: 'worked', durationMs: 4_000, toolCount: 0 }, usage(4_000)], t(25.8)),
    sys('task-done:t-bg1:', [{ type: 'notice', kind: 'task_done', title: 'Background job ended: pnpm --dir apps/renderer dev', detail: 'Its exit code is not known: it ran in the background, so only its end can be seen.', taskId: 't-bg1', tone: 'info' }], t(14)),
    sys('compact:c1', [{ type: 'notice', kind: 'compact', title: 'Conversation compacted automatically', preTokens: 148_000, postTokens: 21_000 }], t(12)),
  ];

  const turn3: Message[] = running ? [
    u('u3', 'While that runs, make links in answers calmer: no underline until I hover, the same colour in lists and tables, and long URLs must wrap.', t(3)),
    a('a10', [
      textPart('Looking at how links are drawn in answers first.'),
      { type: 'tool_use', id: 'r2', name: 'Read', input: { file_path: '/private/tmp/idx-lab/repo/apps/renderer/src/chat/ChatLinks.tsx' } },
    ], t(2.9)),
    tool('r2', '1\timport { CHAT_LINKS } from \'#config\';\n…', t(2.8)),
    a('a11', [{ type: 'tool_use', id: 'e2', name: 'Edit', input: { file_path: '/private/tmp/idx-lab/repo/apps/renderer/src/chat/ChatLinks.tsx', old_string: 'underline', new_string: 'no-underline hover:underline' } }], t(2.5)),
    tool('e2', 'The file has been updated.', t(2.4)),
    a('a12', [{ type: 'tool_use', id: 'b3', name: 'Bash', input: { command: 'pnpm --dir apps/renderer exec vitest run src/chat/openLinks.test.tsx', description: 'Run the link tests' } }], t(0.2)),
  ] : [];

  return [...turn1, ...turn2, ...turn3];
}
