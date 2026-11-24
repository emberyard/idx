import { CHANGED_FILES } from '#config';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { parityA, parityB, parityC } from '../test/parityTranscripts';
import { renderWithIdx } from '../test/render';
import { buildTimeline, type ToolCall, type TimelineItem } from './timeline';
import { ProjectRootContext, ToolStep } from './ToolStep';
import { WorkRow } from './WorkRow';

/** The turn's one work line (its header button): it reads as verbs ("Ran 2 commands · 1m 34s"), so it is found by place, not by a word. */
const workLine = (): HTMLElement => { const b = document.querySelector<HTMLElement>('[data-work-head] button'); if (!b) throw new Error('no work line'); return b; };

const call = (o: Partial<ToolCall>): ToolCall => ({ id: 't', name: 'Bash', input: {}, output: null, isError: false, ...o });
const step = (c: Partial<ToolCall>, opts: { live?: boolean; now?: number; root?: string } = {}) =>
  render(
    <ProjectRootContext.Provider value={opts.root ?? '/repo'}>
      <ToolStep call={call(c)} live={opts.live ?? false} now={opts.now ?? 0} />
    </ProjectRootContext.Provider>,
  );
const header = (name: string) => screen.getByRole('button', { name: new RegExp(name) });

describe('ToolStep: one readable step per tool (ticket 64, parity gap 8)', () => {
  it('Bash: command in the header, exit code, elapsed; output opens with Show more', async () => {
    const user = userEvent.setup();
    const output = Array.from({ length: 30 }, (_, i) => `row ${i + 1}`).join('\n');
    const { container } = step({ input: { command: 'seq 30', description: 'Count to 30' }, output, startedAt: 1000, endedAt: 3500 });
    // One line: "Ran" and the command in mono; the description is the row's hover title and the well's first line.
    expect(container.querySelector('[data-step-label]')).toHaveTextContent('Ran');
    expect(container.querySelector('[data-tool-summary]')).toHaveTextContent('seq 30');
    expect(container.querySelector('[data-tool-summary]')?.className).toContain('type-code');
    expect(container.querySelector('[data-exit]')).toBeNull();
    expect(container.querySelector('[data-elapsed]')).toHaveTextContent('2.5s');
    await user.click(header('Ran'));
    // The command and its output in ONE well, no second fold inside the open step.
    expect(screen.queryByRole('button', { name: 'Command' })).toBeNull();
    const well = container.querySelector('[data-step-output] pre') as HTMLElement;
    expect(well.textContent).toMatch(/^# Count to 30\n\$ seq 30\nrow 1/);
    expect(screen.getByText(/row 6$/m)).toBeInTheDocument();
    expect(screen.queryByText(/row 7$/m)).toBeNull();
    expect(screen.queryByText(/row 30/)).toBeNull();
    await user.click(screen.getByRole('button', { name: /Show 24 more lines/ }));
    expect(screen.getByText(/row 30/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Show fewer' }));
    expect(screen.queryByText(/row 30/)).toBeNull();
  });
  it('a failed Bash step opens by default and reads as an error with its exit code', () => {
    const { container } = step({ input: { command: 'ls nope' }, output: 'Exit code 2\nls: nope: No such file or directory', isError: true });
    expect(container.querySelector('[data-tool-step]')).toHaveAttribute('data-status', 'error');
    expect(container.querySelector('[data-exit="2"]')).toHaveTextContent('exit 2');
    expect(screen.queryByText('failed')).toBeNull();
    const out = container.querySelector('[data-output][data-error]');
    expect(out).toHaveTextContent('ls: nope: No such file or directory');
    expect(out).not.toHaveTextContent('Exit code 2');
  });
  it('Read: path relative to the project, line range, an Open button', async () => {
    const user = userEvent.setup();
    const { container } = step({ name: 'Read', input: { file_path: '/repo/src/app.ts', offset: 10, limit: 20 }, output: '    10\tconst a = 1' });
    expect(container.querySelector('[data-tool-summary]')).toHaveTextContent('app.ts');
    expect(screen.getByText('lines 10–29')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Open \/repo\/src\/app.ts in/ })).toBeInTheDocument();
    await user.click(header('Read'));
    expect(screen.getByText(/const a = 1/)).toBeInTheDocument();
  });
  it('Edit: +N −M in the header, the red/green diff only once the step is opened (ticket 1161)', async () => {
    const user = userEvent.setup();
    const { container } = step({ name: 'Edit', input: { file_path: '/repo/a.ts', old_string: 'const a = 1\nconst b = 2', new_string: 'const a = 1\nconst b = 3' }, output: 'ok' });
    expect(container.querySelectorAll('[data-testid="diff-row"]')).toHaveLength(0);
    await user.click(header('Edit'));
    const rows = [...container.querySelectorAll('[data-testid="diff-row"]')].map((r) => `${r.getAttribute('data-kind')}:${r.textContent}`);
    expect(rows).toEqual(['ctx: const a = 1', 'del:−const b = 2', 'add:+const b = 3']);
    expect(container.querySelector('[data-counts]')).toHaveTextContent('+1−1');
    // One honest count: the step's own size shows on hover only, and says it is this edit's, so it never sits beside the turn total.
    expect(container.querySelector('[data-counts]')).toHaveAttribute('title', CHANGED_FILES.thisEdit);
    expect(container.querySelector('[data-counts]')).toHaveAttribute('data-reveal-in'); // ticket 1339: joins the step's row on hover or focus
    expect(container.querySelector('[data-count-scope]')).toBeNull();
  });
  it('MultiEdit and Write diffs; a long Write shows more on demand', async () => {
    const user = userEvent.setup();
    const content = Array.from({ length: 40 }, (_, i) => `line ${i}`).join('\n');
    const { container } = step({ name: 'Write', input: { file_path: '/repo/new.txt', content }, output: 'File created' });
    expect(container.querySelectorAll('[data-testid="diff-row"]')).toHaveLength(0);
    expect(container.querySelector('[data-counts]')).toHaveTextContent('+40');
    await user.click(header('Wrote'));
    expect(container.querySelectorAll('[data-testid="diff-row"][data-kind="add"]')).toHaveLength(16);
    await user.click(screen.getByRole('button', { name: /Show 24 more lines/ }));
    expect(container.querySelectorAll('[data-testid="diff-row"][data-kind="add"]')).toHaveLength(40);
  });
  it('Grep and Glob: pattern plus match count; results open on click', async () => {
    const user = userEvent.setup();
    step({ name: 'Grep', input: { pattern: 'TODO', path: '/repo/src' }, output: 'Found 2 files\nsrc/a.ts\nsrc/b.ts' });
    expect(screen.getByText('TODO src')).toBeInTheDocument();
    expect(screen.getByText('2 files')).toBeInTheDocument();
    await user.click(header('Searched'));
    expect(screen.getByText(/src\/b\.ts/)).toBeInTheDocument();
  });
  it('WebFetch: URL and the result summary; WebSearch: query, result count and links', async () => {
    const user = userEvent.setup();
    const { unmount } = step({ name: 'WebFetch', input: { url: 'https://example.com/docs', prompt: 'What is new?' }, output: 'Version 2 adds X.' });
    expect(screen.getByText('example.com/docs')).toHaveAttribute('title', 'https://example.com/docs');
    await user.click(header('Fetched'));
    expect(screen.getByText('What is new?')).toBeInTheDocument();
    expect(screen.getByText('Version 2 adds X.')).toBeInTheDocument();
    unmount();
    step({ name: 'WebSearch', input: { query: 'vite 8' }, output: 'Links: [{"title":"Vite 8 is out","url":"https://vite.dev/blog"}]\n\nSummary' });
    expect(screen.getByText('1 result')).toBeInTheDocument();
    await user.click(header('Searched the web'));
    expect(screen.getByText('Vite 8 is out')).toBeInTheDocument();
    expect(screen.getByText('vite.dev')).toBeInTheDocument();
  });
  it('MCP: server · tool with an MCP tag, arguments as key/value, raw JSON one click away', async () => {
    const user = userEvent.setup();
    const { container } = step({ name: 'mcp__yantra__task_update', input: { task_id: 'task-1', status: 'done' }, output: 'Task updated' });
    expect(screen.getByText('yantra · task_update')).toBeInTheDocument();
    expect(screen.queryByText('MCP')).toBeNull();
    await user.click(header('yantra'));
    const kv = container.querySelector('[data-kv]')!;
    expect(within(kv as HTMLElement).getByText('task_id')).toBeInTheDocument();
    expect(within(kv as HTMLElement).getByText('done')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Raw JSON' }));
    expect(kv).toHaveTextContent('"task_id": "task-1"');
    expect(screen.getByText('Task updated')).toBeInTheDocument();
  });
  it('unknown tools: tidy key/value view too', async () => {
    const user = userEvent.setup();
    step({ name: 'FutureTool', input: { mode: 'fast', retries: 3 } });
    await user.click(header('FutureTool'));
    expect(screen.getByText('retries')).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();
  });
  it('running step: status glyph and elapsed time while the turn is live', () => {
    const { container } = step({ input: { command: 'sleep 5' }, startedAt: 1000 }, { live: true, now: 4200 });
    expect(container.querySelector('[data-tool-step]')).toHaveAttribute('data-status', 'running');
    expect(screen.getByRole('img', { name: 'Running' })).toBeInTheDocument();
    expect(container.querySelector('[data-elapsed]')).toHaveTextContent('3.2s');
  });
  it('a running step shows how long it has run when the row has no clock of its own', () => {
    const { container } = step({ input: { command: 'npm test' }, output: null, startedAt: Date.now() - 5000 }, { live: true, now: 0 });
    expect(container.querySelector('[data-elapsed]')?.textContent).toMatch(/5\.0s|4\.\ds|5\.\ds/);
  });
  it('very long output is capped even after Show more', async () => {
    const user = userEvent.setup();
    step({ input: { command: 'yes' }, output: `${'y'.repeat(100_050)}\nlast` });
    await user.click(header('Ran'));
    await user.click(screen.getByRole('button', { name: /^Show (\d|more)/ }));
    expect(screen.getByText(/more characters not shown/)).toBeInTheDocument();
  });
});

const workItems = (items: TimelineItem[]) => items.filter((i): i is Extract<TimelineItem, { kind: 'work' }> => i.kind === 'work');

describe('recorded parity transcripts render as readable steps', () => {
  it('session A: MCP task tools, Write diff, Bash, Read and an Agent step, with "Worked for" kept', async () => {
    const user = userEvent.setup();
    // IDX-661: the agent talked between its steps, so the turn is several runs of steps, each with its own "Worked for".
    const all = buildTimeline(parityA, false);
    const works = workItems(all.slice(0, all.findIndex((i, k) => k > 0 && i.kind === 'user')));
    expect(works.length).toBe(2);
    // between them, the sentence the agent wrote is a row of its own, in the flow (not inside a fold)
    expect(all.some((i) => i.kind === 'text' && i.interim === true && /Appended "there"/.test(i.text))).toBe(true);
    const { container } = renderWithIdx(<ProjectRootContext.Provider value="/repo">{works.map((w) => <WorkRow key={w.id} item={w} now={0} />)}</ProjectRootContext.Provider>);
    const heads = [...container.querySelectorAll<HTMLElement>('[data-work-head] button')];
    expect(heads).toHaveLength(works.length);
    for (const h of heads) await user.click(h);
    const names = [...container.querySelectorAll('[data-tool-step]')].map((s) => s.getAttribute('data-tool-step'));
    expect(names).toContain('mcp__yantra__task_create');
    expect(names).toContain('Write');
    expect(names).toContain('Bash');
    expect(names).toContain('Read');
    expect(screen.getAllByText('yantra · task_create').length).toBeGreaterThan(0);
    // Write of notes.txt shows as a diff, path relative to the project.
    const write = container.querySelector('[data-tool-step="Write"]')!;
    expect(write.querySelector('[data-tool-summary]')).toHaveTextContent('notes.txt');
    // ticket 1161: one line per step: the size is in the header, the lines wait behind the click.
    expect(write.querySelector('[data-counts]')).toHaveTextContent('+1');
    expect(write.querySelector('[data-edit-diff]')).toBeNull();
    // Every step got an elapsed time from the recorded message timestamps.
    expect(container.querySelectorAll('[data-elapsed]').length).toBeGreaterThan(3);
    // No raw JSON dumps in the header rows.
    for (const s of container.querySelectorAll('[data-tool-summary]')) expect(s.textContent).not.toMatch(/^\{"/);
  });
  it('session B: the denied ExitPlanMode step shows the plan as Markdown, failed', async () => {
    const user = userEvent.setup();
    const [work] = workItems(buildTimeline(parityB, false));
    const { container } = renderWithIdx(<WorkRow item={work!} now={0} />);
    await user.click(workLine());
    const plan = container.querySelector('[data-tool-step="ExitPlanMode"]')!;
    expect(plan).toHaveAttribute('data-status', 'error');
    expect(await within(plan as HTMLElement).findByRole('heading', { name: 'Context' }, { timeout: 5000 })).toBeInTheDocument();
    expect(plan).toHaveTextContent('You denied this.'); // design review: plain words, not the instruction sent to Claude
  });
  it('session C: Bash with its real output', async () => {
    const user = userEvent.setup();
    const [work] = workItems(buildTimeline(parityC, false));
    renderWithIdx(<WorkRow item={work!} now={0} />);
    await user.click(workLine());
    expect(screen.queryByText('exit 0')).toBeNull();
    await user.click(within(document.querySelector('[data-steps]') as HTMLElement).getByRole('button', { name: /Ran/ }));
    expect(screen.getByText(/\?\? perm-test\.txt/)).toBeInTheDocument();
  });
});
