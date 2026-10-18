import { describe, expect, it } from 'vitest';
import {
  collapseRepeats,
  argsSummary, bashExit, bashOutput, editPairs, formatElapsed, keyValues, matchCount, mcpName, parseQuestions, plural, previewText, readRange,
  searchLinks, stepElapsed, stepStatus, toolSummary, toolTitle,
} from './toolSteps';
import type { ToolCall } from './timeline';

const call = (o: Partial<ToolCall>): ToolCall => ({ id: 't', name: 'Bash', input: {}, output: null, isError: false, ...o });

describe('tool step wording (ticket 64)', () => {
  it('titles: built-ins as-is, MCP as server · tool, subagents with their type, plan and question named', () => {
    expect(toolTitle('Bash')).toBe('Bash');
    expect(toolTitle('mcp__yantra__task_create')).toBe('yantra · task_create');
    expect(mcpName('mcp__claude_ai_Gmail__send_message')).toEqual({ server: 'claude_ai_Gmail', tool: 'send_message' });
    expect(mcpName('Read')).toBeNull();
    expect(toolTitle('Agent', { subagent_type: 'Explore' })).toBe('Agent · Explore');
    expect(toolTitle('ExitPlanMode')).toBe('Plan');
    expect(toolTitle('AskUserQuestion')).toBe('Question');
  });
  it('summaries per tool, paths relative to the project', () => {
    const rel = (p: string) => p.replace('/repo/', '');
    expect(toolSummary('Bash', { command: 'pnpm test' })).toBe('pnpm test');
    expect(toolSummary('Read', { file_path: '/repo/src/a.ts' }, rel)).toBe('src/a.ts');
    expect(toolSummary('Grep', { pattern: 'TODO', glob: '*.ts', path: '/repo/src' }, rel)).toBe('TODO in *.ts in src');
    expect(toolSummary('Glob', { pattern: '**/*.md' })).toBe('**/*.md');
    expect(toolSummary('WebFetch', { url: 'https://example.com', prompt: 'x' })).toBe('https://example.com');
    expect(toolSummary('WebSearch', { query: 'vite 8 release' })).toBe('vite 8 release');
    expect(toolSummary('ExitPlanMode', { plan: '# Plan: add hello.sh\n1. x' })).toBe('Plan: add hello.sh');
    expect(toolSummary('AskUserQuestion', { questions: [{ question: 'Which DB?' }] })).toBe('Which DB?');
    expect(toolSummary('TodoWrite', { todos: [{}, {}] })).toBe('2 items');
    expect(toolSummary('mcp__yantra__task_update', { task_id: 'task-1', status: 'done' })).toBe('task_id task-1 · status done');
    expect(toolSummary('Mystery', { n: 1 })).toBe('n 1');
  });
  it('Read range from offset/limit, else from the numbered result', () => {
    expect(readRange({ offset: 10, limit: 40 }, null)).toBe('lines 10–49');
    expect(readRange({ offset: 5 }, null)).toBe('from line 5');
    expect(readRange({}, '     1\thi\n     2\tthere\n     3\t!')).toBe('lines 1–3');
    expect(readRange({}, '     7\tone')).toBe('line 7');
    expect(readRange({}, 'Wasted call — file unchanged')).toBeNull();
  });
  it('Grep / Glob match counts from the CLI result text', () => {
    expect(matchCount('Grep', 'Found 3 files\na.ts\nb.ts\nc.ts')).toBe('3 files');
    expect(matchCount('Grep', 'Found 1 file\na.ts')).toBe('1 file');
    expect(matchCount('Grep', 'No matches found')).toBe('0 matches');
    expect(matchCount('Grep', 'a.ts:1:x\na.ts:9:y', { output_mode: 'content' })).toBe('2 matches');
    expect(matchCount('Grep', 'Found 12 total occurrences across 3 files.')).toBe('12 matches');
    expect(matchCount('Glob', 'src/a.md\nsrc/b.md')).toBe('2 files');
    expect(matchCount('Glob', 'No files found')).toBe('0 files');
    expect(matchCount('Glob', null)).toBeNull();
    expect(plural(1, 'match')).toBe('1 match');
  });
  it('Bash exit code: "Exit code N" on failure, 0 on success, unknown while running', () => {
    expect(bashExit('Exit code 2\nls: nope: No such file', true)).toBe(2);
    expect(bashExit('hello', false)).toBe(0);
    expect(bashExit(null, false)).toBeNull();
    expect(bashOutput('Exit code 2\nls: nope')).toBe('ls: nope');
    expect(bashOutput('(Bash completed with no output)')).toBe('');
  });
  it('status and elapsed: running while live with no result, from message times when done', () => {
    expect(stepStatus(call({}), true)).toBe('running');
    expect(stepStatus(call({}), false)).toBe('done');
    expect(stepStatus(call({ output: 'x', isError: true }), false)).toBe('error');
    expect(stepElapsed(call({ startedAt: 1000, endedAt: 3300, output: 'x' }), 'done', 0)).toBe(2300);
    expect(stepElapsed(call({ startedAt: 1000 }), 'running', 1500)).toBeNull(); // under a second: not worth showing
    expect(stepElapsed(call({ startedAt: 1000 }), 'running', 6000)).toBe(5000);
    expect(stepElapsed(call({}), 'done', 0)).toBeNull();
    expect(formatElapsed(2345)).toBe('2.3s');
    expect(formatElapsed(65_000)).toBe('1m 5s');
  });
  it('previews cut by lines and characters and say how much is hidden', () => {
    const text = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join('\n');
    expect(previewText(text, 12, 2000)).toMatchObject({ hiddenLines: 18, cut: true });
    expect(previewText('short', 12, 2000)).toEqual({ head: 'short', hiddenLines: 0, cut: false });
    expect(previewText('x'.repeat(50), 12, 10)).toMatchObject({ head: 'x'.repeat(10), cut: true });
  });
  it('key/values: strings raw, objects as JSON, long values flagged', () => {
    expect(keyValues({ a: 'x', b: 2, c: { d: 1 }, e: 'l1\nl2' })).toEqual([
      { key: 'a', value: 'x', long: false }, { key: 'b', value: '2', long: false },
      { key: 'c', value: '{\n  "d": 1\n}', long: true }, { key: 'e', value: 'l1\nl2', long: true },
    ]);
  });
  it('WebSearch links from the CLI text', () => {
    const out = 'Web search results for query: "x"\n\nLinks: [{"title":"A","url":"https://a.dev/1"},{"title":"B","url":"https://b.dev"}]\n\nsummary';
    expect(searchLinks(out)).toEqual([{ title: 'A', url: 'https://a.dev/1' }, { title: 'B', url: 'https://b.dev' }]);
    expect(searchLinks('no links')).toEqual([]);
  });
  it('edit pairs for Edit, MultiEdit and Write', () => {
    expect(editPairs('Edit', { old_string: 'a', new_string: 'b' })).toEqual([{ before: 'a', after: 'b' }]);
    expect(editPairs('MultiEdit', { edits: [{ old_string: 'a', new_string: 'b' }, { old_string: 'c', new_string: 'd' }] })).toHaveLength(2);
    expect(editPairs('Write', { content: 'x\ny' })).toEqual([{ before: '', after: 'x\ny' }]);
    expect(editPairs('Bash', {})).toEqual([]);
  });
  it('questions parse with their options and multi-select flag', () => {
    expect(parseQuestions({ questions: [{ question: 'Q?', header: 'H', multiSelect: true, options: [{ label: 'A', description: 'a' }] }] }))
      .toEqual([{ question: 'Q?', header: 'H', multiSelect: true, options: [{ label: 'A', description: 'a' }] }]);
    expect(parseQuestions({})).toEqual([]);
  });
});

describe('verifier follow-ups (ticket 64)', () => {
  it('Grep counts every real CLI result shape', () => {
    const page = '[Showing results with pagination = limit: 100]';
    expect(matchCount('Grep', `a.ts:3:foo\nb.ts:9:foo\n\n${page}`, { output_mode: 'content' })).toBe('2 matches');
    expect(matchCount('Grep', 'a.ts-2-ctx\na.ts:3:foo\na.ts-4-ctx\n--\nb.ts-8-ctx\nb.ts:9:foo\nb.ts-10-ctx', { output_mode: 'content', '-C': 1 })).toBe('2 matches');
    expect(matchCount('Grep', 'a.ts:5\nb.ts:7\n\nFound 12 total occurrences across 2 files.', { output_mode: 'count' })).toBe('12 matches');
    expect(matchCount('Grep', 'a.ts:5\nb.ts:7', { output_mode: 'count' })).toBe('12 matches');
    expect(matchCount('Grep', `No entries at this offset. ${page}`)).toBe('0 matches');
    expect(matchCount('Grep', 'Found 3 files\na\nb\nc')).toBe('3 files');
    expect(matchCount('Grep', 'src/a.ts\nsrc/b.ts')).toBe('2 files');
  });
  it('MCP and unknown headers pick the telling argument, never raw JSON or a bare id', () => {
    expect(argsSummary({ width: 1920, height: 1080 })).toBe('width 1920 · height 1080');
    expect(argsSummary({ createIfEmpty: true })).toBe('createIfEmpty true');
    expect(argsSummary({ function: '() => {\n  return 1;\n}' })).toBe('');
    expect(argsSummary({})).toBe('');
    expect(argsSummary({ cloudId: 'only4values.atlassian.net', jql: 'project = IDX ORDER BY created' })).toBe('project = IDX ORDER BY created');
    expect(argsSummary({ fileKey: 'aB3dE9xYz', code: 'figma.currentPage.selection' })).toBe('fileKey aB3dE9xYz · code figma.currentPage.selection');
    expect(argsSummary({ taskId: '3', status: 'completed' })).toBe('taskId 3 · status completed');
    expect(argsSummary({ actions: [{}, {}, {}] })).toBe('actions ×3');
    expect(argsSummary({ title: 'Ship the release' })).toBe('Ship the release');
  });
});

describe('collapseRepeats (ticket 327)', () => {
  it('identical consecutive lines read once with a x count; blank lines and single lines are left alone', () => {
    expect(collapseRepeats('TIME-AUDIT FAILED: 400\nTIME-AUDIT FAILED: 400\nTIME-AUDIT FAILED: 400\ndone')).toBe('TIME-AUDIT FAILED: 400  ×3\ndone');
    expect(collapseRepeats('a\n\n\nb\na')).toBe('a\n\n\nb\na');
    expect(collapseRepeats('one line')).toBe('one line');
    expect(collapseRepeats('x\nx\ny\ny\ny\nx')).toBe('x  ×2\ny  ×3\nx');
  });
});
