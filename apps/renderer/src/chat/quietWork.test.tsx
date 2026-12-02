import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { makeMessage, makeProfile, makeProject, makeSession, textPart } from '../test/fixtures';
import { resetUsageAnnouncements, useAccountMeta } from '../accounts/meta';
import { renderWithIdx } from '../test/render';
import { UsageWarning } from '../accounts/UsageWarning';
import type { Part } from '../host/rpc';
import { NoticeRow } from './AgentActivity';
import { bashHeadline, bashTitle, failureReason, retryReason, toolUseError } from './toolSteps';
import { buildTimeline, type ToolCall } from './timeline';
import { ProjectRootContext, ToolStep } from './ToolStep';

const call = (o: Partial<ToolCall>): ToolCall => ({ id: 't', name: 'Bash', input: {}, output: null, isError: false, ...o });
const step = (c: Partial<ToolCall>) => render(<ProjectRootContext.Provider value="/repo"><ToolStep call={call(c)} live={false} now={0} /></ProjectRootContext.Provider>);
const msg = (id: string, role: 'user' | 'assistant' | 'system', ts: number, parts: Part[]) => makeMessage({ id, sessionId: 's1', role, ts, parts });
const think = (text: string): Part => ({ type: 'thinking', text });
const tool = (id: string): Part => ({ type: 'tool_use', id, name: 'Bash', input: { command: 'ls' } });
const result = (id: string): Part => ({ type: 'tool_result', id, output: 'ok', isError: false });

describe('ticket 222: quiet work blocks', () => {
  it('consecutive Thinking blocks fold into ONE row; a tool between them keeps two', () => {
    const t = buildTimeline([
      msg('u', 'user', 1, [textPart('go')]),
      msg('a1', 'assistant', 2, [think('first thought'), think('second thought'), tool('t1')]),
      msg('r1', 'user', 3, [result('t1')]),
      msg('a2', 'assistant', 4, [think('third'), think(''), think('fourth')]),
    ], false);
    const work = t.find((i) => i.kind === 'work');
    expect(work?.kind === 'work' && work.entries.map((e) => e.kind)).toEqual(['thinking', 'tool', 'thinking']);
    expect(work?.kind === 'work' && work.entries[0]).toMatchObject({ text: 'first thought\n\nsecond thought' });
    expect(work?.kind === 'work' && work.entries[2]).toMatchObject({ text: 'third\n\nfourth' });
  });

  it('a Bash script shows one line in the header (first meaningful line), the rest opens clamped', async () => {
    const script = '#!/bin/bash\nset -e\ncd /repo\n' + Array.from({ length: 20 }, (_, i) => `echo step ${i}`).join('\n');
    expect(bashHeadline({ command: script })).toBe('cd /repo …');
    expect(bashHeadline({ command: 'pnpm test' })).toBe('pnpm test');
    const user = userEvent.setup();
    const { container } = step({ input: { command: script, description: 'Run the build' }, output: 'done' });
    // IDX-1599: the row is named by the agent's description; the script never becomes the title.
    expect(container.querySelector('[data-step-label]')).toHaveTextContent('Run the build');
    expect(bashTitle({ command: script })).toMatchObject({ title: 'cd /repo …', described: false, showCommand: true });
    expect(bashTitle({ command: 'pnpm test' })).toMatchObject({ title: 'pnpm test', described: false, showCommand: true });
    expect(container.textContent).not.toContain('echo step 19');
    await user.click(screen.getByRole('button', { name: /Run the build/ }));
    expect(container.querySelector('[data-part="what-ran"] pre')?.textContent).toContain('#!/bin/bash'); // plain text, never markdown
    expect(screen.queryByText(/echo step 19/)).toBeNull(); // clamped
    await user.click(screen.getByRole('button', { name: /^Show \d+ more lines/ }));
    expect(screen.getByText(/echo step 19/)).toBeInTheDocument();
  });

  it('a call that never ran (tool_use_error) is a quiet "Tool call failed, retried" row; the raw text is one click away, untagged', async () => {
    const raw = '<tool_use_error>Error: No such tool available: bash</tool_use_error>';
    expect(toolUseError(raw)).toBe('Error: No such tool available: bash');
    expect(toolUseError('plain')).toBeNull();
    const user = userEvent.setup();
    const { container } = step({ name: 'bash', input: { command: 'ls' }, output: raw, isError: true });
    expect(container.querySelector('[data-tool-step]')).toHaveAttribute('data-status', 'retried');
    expect(container.textContent).toContain("Didn't run: No such tool available: bash. Claude retried."); // IDX-392: what and why
    expect(container.textContent).not.toContain('tool_use_error');
    expect(container.querySelector('[data-failed]')).toBeNull();
    expect(screen.queryByText('Error: No such tool available: bash')).toBeNull(); // the raw text is closed by default (the header has the short reason)
    await user.click(screen.getByRole('button', { name: /bash/ }));
    expect(screen.getByText('Error: No such tool available: bash')).toBeInTheDocument();
    expect(container.textContent).not.toContain('<tool_use_error>');
  });

  it('"Approaching your weekly limit" is not an inline row; it shows once, above the composer; a reached limit stays inline', () => {
    const warn = msg('w', 'system', 2, [{ type: 'notice', kind: 'limit', title: 'Approaching your weekly limit · 80% used', limitStatus: 'allowed_warning', tone: 'warning', resetsAt: Date.now() + 3 * 3600_000 }]);
    const hit = msg('h', 'system', 3, [{ type: 'notice', kind: 'limit', title: 'Usage limit reached · weekly limit', limitStatus: 'rejected', tone: 'error' }]);
    const prompt = msg('u', 'user', 1, [textPart('go')]);
    expect(buildTimeline([prompt, warn], false).filter((i) => i.kind === 'notice')).toHaveLength(0);
    expect(buildTimeline([prompt, hit], false).filter((i) => i.kind === 'notice')).toHaveLength(1);
    resetUsageAnnouncements();
    const soon = Date.now() + 3 * 3600_000;
    useAccountMeta.setState({ usage: { personal: { accountId: 'personal', updatedAt: Date.now(), windows: [{ id: 'seven_day', percent: 70, resetsAt: soon }] } } });
    renderWithIdx(<UsageWarning profileId="personal" sessionId="s1" />, { state: { sessions: { s1: makeSession({ id: 's1', projectId: 'p1', profileId: 'personal' }) }, profiles: [makeProfile({ id: 'personal', label: 'Personal' })], projects: { p1: makeProject({ id: 'p1' }) }, messages: { s1: [prompt, warn] } } });
    expect(screen.queryByTestId('usage-warning')).toBeNull();
    act(() => useAccountMeta.setState({ usage: { personal: { accountId: 'personal', updatedAt: Date.now(), windows: [{ id: 'seven_day', percent: 96, resetsAt: soon }] } } }));
    expect(screen.getAllByText(/Approaching your weekly limit/)).toHaveLength(1);
    expect(screen.getByTestId('usage-warning')).not.toHaveTextContent(/\d+%/);
    expect(screen.getByTestId('usage-warning')).toHaveTextContent(/Resets in/);
    expect(screen.getByTestId('usage-warning')).not.toHaveTextContent('80%');
  });

  it('a hook that failed names itself, reads calm, and opens to the hook\'s own message plus where it comes from', async () => {
    const part: Part = { type: 'notice', kind: 'hook', tone: 'error', title: 'SessionStart hook error', detail: 'SessionStart:resume\nHook output looks like a JSON object but is not valid JSON' };
    const user = userEvent.setup();
    const { container } = render(<NoticeRow part={part as never} group={[part as never, { ...(part as object), tone: 'info', title: 'hello', detail: 'SessionStart:resume\nhello' } as never]} />);
    expect(container.textContent).toContain('SessionStart hooks');
    expect(container.textContent).toContain('SessionStart:resume reported a problem');
    expect(container.textContent).not.toMatch(/\berror\b/);
    await user.click(screen.getByRole('button', { name: /SessionStart hooks/ }));
    await user.click(screen.getAllByRole('button', { name: /SessionStart:resume reported a problem/ }).at(-1)!);
    expect(screen.getByText(/not valid JSON/)).toBeInTheDocument();
    expect(container.querySelector('[data-hook-source]')).toHaveTextContent('Claude settings');
  });
});

vi.mock('../host/preload', async (orig) => orig());
describe('ticket 222: a markdown table is a real, aligned table that scrolls sideways', async () => {
  const { Markdown } = await import('./Markdown');
  const TABLE = '| Name | Qty | Notes |\n| :--- | ---: | :---: |\n| apples | 3 | a rather long note about how these apples were picked on a wet Tuesday morning |\n| pears | 12 | ok |\n';
  it('renders th/td with alignment inside a focusable, horizontally scrolling region', () => {
    const { container } = render(<Markdown text={`Here is the table:\n\n${TABLE}\nAnd after.`} />);
    expect(container.querySelectorAll('table')).toHaveLength(1);
    expect([...container.querySelectorAll('th')].map((h) => h.textContent)).toEqual(['Name', 'Qty', 'Notes']);
    expect(container.querySelectorAll('tbody tr')).toHaveLength(2);
    expect(container.querySelector('td[align="right"], td[style*="right"]')).not.toBeNull();
    const region = screen.getByRole('region', { name: 'Table' });
    expect(region).toHaveClass('overflow-x-auto');
    expect(region).toHaveAttribute('tabindex', '0');
    expect(region.querySelector('table')).not.toBeNull();
    // Not left as tab/pipe separated text.
    expect(container.textContent).not.toContain('| Name |');
  });
});

describe('IDX-392: step headers say what happened', () => {
  it('failureReason: the last line that names an error, else the last line; null without output', () => {
    expect(failureReason('Exit code 1\ncodec ok\nffprobe: clip_8.mov: Invalid data found when processing input\ncodec ok')).toBe('ffprobe: clip_8.mov: Invalid data found when processing input');
    expect(failureReason('Exit code 2\nsomething odd\nlast words')).toBe('last words');
    expect(failureReason(null)).toBeNull();
    expect(failureReason('Exit code 1')).toBeNull();
    expect(failureReason(`Exit code 1\nerror: ${'x'.repeat(300)}`)!.length).toBeLessThanOrEqual(140);
  });
  it('retryReason: the tool\'s sentence in one line, without the lead-in', () => {
    expect(retryReason('<tool_use_error>InputValidationError: Read failed due to the following issue:\nAn unexpected parameter `bogus` was provided</tool_use_error>')).toBe('An unexpected parameter `bogus` was provided');
    expect(retryReason('<tool_use_error>Error: No such tool available: bash</tool_use_error>')).toBe('No such tool available: bash');
  });
  it('a Bash call started in the background says so instead of "exit 0"', () => {
    const { container } = step({ input: { command: 'npm run dev', description: 'Dev server', run_in_background: true }, output: 'Command running in background with ID: x' });
    // IDX-1599: a background start has no result yet: hollow mark, "result not known", never a tick.
    expect(container.querySelector('[data-result-mark="unknown"]')).not.toBeNull();
    expect(container.querySelector('[data-result-words]')).toHaveTextContent('result not known');
    expect(container.querySelector('[data-result-mark="passed"]')).toBeNull();
    expect(container.querySelector('[data-exit]')).toBeNull();
  });
  it('a failed Bash step opens to its output once (no reason line above the same text); closed, it says why in one line', async () => {
    const user = userEvent.setup();
    const { container } = step({ input: { command: 'ls nope', description: 'List' }, output: 'Exit code 2\nls: nope: No such file or directory', isError: true });
    expect(container.querySelector('[data-step-output] [data-part="last-lines"] pre')).toHaveTextContent('ls: nope: No such file or directory');
    expect(container.querySelector('[data-failure-reason]')).toBeNull();
    await user.click(screen.getByRole('button', { name: /List/ }));
    expect(container.querySelector('[data-failure-reason]')).toHaveTextContent('ls: nope: No such file or directory');
  });
});
