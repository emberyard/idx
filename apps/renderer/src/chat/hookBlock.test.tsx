import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { Message, Part } from '../host/rpc';
import { makeMessage, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { NoticeRow, taskState } from './AgentActivity';
import { AgentsBlock } from '../agentruns/AgentsBlock';
import { blockOfNotice, hookFileName, isHookDenied, parseHookDenial } from './hookBlock';
import { buildTimeline, type ToolCall } from './timeline';
import { ProjectRootContext, ToolStep } from './ToolStep';
import { workCounts } from './workSummary';

/** The real text from Rahul's screen (project path redacted): the sub-agent call's result, and the notice. */
const MSG = 'Create the Jira sub-task first, then spawn the agent with its key in the prompt.';
const DENIAL = `PreToolUse:Agent hook error: [/repo/.claude/require_subtask.sh]: ${MSG}`;
const notice = (id: string, detail = `PreToolUse:Agent\n${MSG}`, title = 'Blocked by PreToolUse hook'): Message =>
  makeMessage({ id, sessionId: 's1', role: 'system', ts: 3, parts: [{ type: 'notice', kind: 'hook', tone: 'warning', title, detail } as Part] });
const prompt = makeMessage({ id: 'u', sessionId: 's1', role: 'user', ts: 1, parts: [textPart('go')] });
const noticesOf = (msgs: Message[]) => buildTimeline([prompt, ...msgs], false).flatMap((i) => (i.kind === 'notice' ? [i] : []));

describe('ticket 313: a hook that blocked a call', () => {
  it('reads the CLI result: event, tool, hook file name, message', () => {
    expect(parseHookDenial(DENIAL)).toEqual({ event: 'PreToolUse', tool: 'Agent', file: 'require_subtask.sh', message: MSG });
    expect(parseHookDenial('PreToolUse:Bash hook blocking error from command: [node /a b/guard.js --strict]: no')).toMatchObject({ tool: 'Bash', file: 'guard.js', message: 'no' });
    expect(parseHookDenial('Exit code 1\nboom')).toBeNull();
    expect(parseHookDenial(null)).toBeNull();
    expect(hookFileName('/Users/x/Application Support/p/.claude/hooks/check.sh')).toBe('check.sh');
    expect(isHookDenied({ isError: true, output: DENIAL })).toBe(true);
    expect(isHookDenied({ isError: false, output: DENIAL })).toBe(false);
  });

  it('three identical block notices in a row are ONE row with a count', () => {
    const items = noticesOf([notice('h1'), notice('h2'), notice('h3')]);
    expect(items).toHaveLength(1);
    expect(items[0]!.repeat).toBe(3);
    expect(items[0]!.id).toBe('h1-notice');
  });

  it('one block stays a plain row (no count); mixed notices fold only the identical neighbours', () => {
    expect(noticesOf([notice('h1')]).map((i) => i.repeat)).toEqual([undefined]);
    const other = notice('x', 'PreToolUse:Bash\nNo rm -rf here.');
    const mixed = noticesOf([notice('h1'), notice('h2'), other, notice('h3')]);
    expect(mixed.map((i) => i.repeat)).toEqual([2, undefined, undefined]);
  });

  it('the same input builds the same folded row object (the row memo holds)', () => {
    const msgs = [notice('h1'), notice('h2')];
    expect(noticesOf(msgs)[0]).toBe(noticesOf(msgs)[0]);
  });

  it('the row says "Blocked by your hook · 3 times", opens to who blocked it and the message once, and copies it', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const part = { type: 'notice', kind: 'hook', tone: 'warning', title: 'Blocked by PreToolUse hook', detail: `PreToolUse:Agent\n${MSG}` } as never;
    const { container } = render(<NoticeRow id="h1" part={part} repeat={3} />);
    expect(container.textContent).toContain('Blocked by your hook · 3 times');
    expect(container.textContent).not.toMatch(/error|failed/i);
    expect(container.querySelector('[data-hook-block]')).toHaveAttribute('data-repeat', '3');
    await user.click(screen.getByRole('button', { name: /Blocked by your hook/ }));
    expect(container.querySelector('[data-hook-source]')).toHaveTextContent('Your PreToolUse hook blocked this Agent call');
    expect(container.querySelector('[data-hook-source]')).toHaveTextContent('Claude settings');
    expect(screen.getAllByText(MSG)).toHaveLength(1); // the full text, shown once when open
    await user.click(screen.getByRole('button', { name: 'Copy hook message' }));
    expect(writeText).toHaveBeenCalledWith(MSG);
    expect(await screen.findByText('Copied')).toBeInTheDocument();
  });

  it('a single block says it plainly, with the message beside the title while closed', () => {
    const part = { type: 'notice', kind: 'hook', tone: 'warning', title: 'Blocked by PreToolUse hook', detail: `PreToolUse:Agent\n${MSG}` } as never;
    const { container } = render(<NoticeRow id="h9" part={part} />);
    expect(container.textContent).toContain('Blocked by your hook');
    expect(container.textContent).not.toContain('times');
    expect(container.textContent).toContain(MSG);
    expect(blockOfNotice(part)).toMatchObject({ event: 'PreToolUse', tool: 'Agent', message: MSG });
  });

  it('a hook-denied sub-agent call is Blocked, not Failed, and names the hook file', () => {
    expect(taskState(null, false, true, true)).toEqual({ glyph: 'idle', label: 'Blocked' });
    expect(taskState(null, false, true)).toEqual({ glyph: 'error', label: 'Failed' });
    const call: ToolCall = { id: 'toolu_A', name: 'Agent', input: { description: 'Insights sweep across studies', subagent_type: 'Explore' }, output: DENIAL, isError: true };
    const { container } = renderWithIdx(<AgentsBlock sessionId="s1" items={[{ kind: 'agent', id: 'agent:toolu_A', call, task: null, steps: [], live: false } as never]} />);
    // One quiet block: the run is paused by the person's own rule (a neutral note with the rule's message, no red), never "Failed".
    expect(container.querySelector('[data-agents-header]')).toHaveTextContent('1 helper · 1 paused');
    const row = container.querySelector('[data-run-row="toolu_A"]');
    expect(row).toHaveAttribute('data-run-state', 'paused');
    expect(row?.closest('[data-run-frame]')?.querySelector('[data-run-dot]')).toHaveAttribute('aria-label', 'Paused by your own rule');
    expect(container.querySelector('[data-run-line]')).toHaveTextContent(`Paused by your own rule: ${MSG}`);
    expect(container.querySelector('[data-run-line]')).not.toHaveClass('text-danger-text');
    expect(container.querySelector('[data-run-dot] span')).not.toHaveClass('bg-danger');
    expect(container.textContent).not.toContain('Failed');
  });

  it('a blocked tool step reads "blocked" and a blocked call is not counted as a failure in the work row', async () => {
    const blocked: ToolCall = { id: 't1', name: 'Bash', input: { command: 'rm x' }, output: 'PreToolUse:Bash hook error: [/repo/.claude/guard.sh]: no deletes', isError: true };
    const failed: ToolCall = { id: 't2', name: 'Bash', input: { command: 'false' }, output: 'Exit code 1', isError: true };
    expect(workCounts([{ kind: 'tool', call: blocked }, { kind: 'tool', call: blocked }], false)).toMatchObject({ steps: 2, failed: 0 });
    expect(workCounts([{ kind: 'tool', call: blocked }, { kind: 'tool', call: failed }], false)).toMatchObject({ steps: 2, failed: 1 });
    const { container } = render(<ProjectRootContext.Provider value="/repo"><ToolStep call={blocked} live={false} now={0} /></ProjectRootContext.Provider>);
    expect(container.querySelector('[data-tool-step]')).toHaveAttribute('data-status', 'blocked');
    expect(container.querySelector('[data-blocked]')).toHaveTextContent('blocked');
    expect(container.querySelector('[data-failed]')).toBeNull();
    await userEvent.setup().click(screen.getByRole('button', { name: /Ran/ }));
    expect(container.querySelector('[data-hook-blocked]')).toHaveTextContent('Your PreToolUse hook blocked this Bash call: guard.sh');
  });
});
