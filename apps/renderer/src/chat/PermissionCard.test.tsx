import { useState } from 'react';
import { act, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makePermission, makeSession } from '../test/fixtures';
import { APPROVALS } from '#config';
import { renderWithIdx } from '../test/render';
import { autoModeAvailable, PermissionCard } from './PermissionCard';
import { useClaudeDefaults } from '../store/claudeDefaults';

/** ticket 384: a card ignores keys for APPROVALS.armMs after it appears; tests that press keys let that time pass first. */
const arm = () => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(Date.now() + APPROVALS.armMs + 1); };
afterEach(() => { vi.useRealTimers(); });

const perm = makePermission({ id: 'perm1', sessionId: 's1', tool: 'Bash', input: { command: 'rm -rf dist' } });
const decisions = (calls: { method: string; params: unknown }[]) =>
  calls.filter((c) => c.method === 'session.answerPermission').map((c) => (c.params as { decision: string }).decision);

it('shows the tool and command and answers by click', async () => {
  const { user, client } = renderWithIdx(<PermissionCard permission={perm} active />);
  const card = screen.getByRole('group', { name: 'Permission request' });
  expect(card).toHaveTextContent('Bash');
  expect(card).toHaveTextContent('rm -rf dist');
  await user.click(screen.getByRole('button', { name: /Allow once/ }));
  expect(decisions(client.calls)).toEqual(['allow']);
});
it('answers with keys 2 and 3 but not while typing', () => {
  const { client } = renderWithIdx(<><input aria-label="other" /><PermissionCard permission={perm} active /></>);
  fireEvent.keyDown(screen.getByRole('textbox', { name: 'other' }), { key: '3' });
  expect(decisions(client.calls)).toEqual([]);
  arm();
  fireEvent.keyDown(window, { key: '2' });
  fireEvent.keyDown(window, { key: '3' });
  expect(decisions(client.calls)).toEqual(['always', 'deny']);
});
it('inactive cards ignore keys', () => {
  const { client } = renderWithIdx(<PermissionCard permission={perm} active={false} />);
  fireEvent.keyDown(window, { key: '1' });
  expect(decisions(client.calls)).toEqual([]);
});

it('uses the driver title and hides Always when the tool does not allow it', () => {
  const p2 = makePermission({ id: 'q', sessionId: 's1', title: 'Run the migration?', allowAlways: false });
  const { client } = renderWithIdx(<PermissionCard permission={p2} active />);
  expect(screen.getByText('Run the migration?')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Always allow/ })).toBeNull();
  fireEvent.keyDown(window, { key: '2' });
  expect(client.calls).toHaveLength(0);
});

// ticket 218: Gemini sends the command as the card's title; the card says Allow Bash? and names Gemini, not Claude.
it('a Gemini chat: the card does not repeat the command as its title and says "tell Gemini"', async () => {
  const g = makePermission({ id: 'g1', sessionId: 'gs', tool: 'Bash', input: { command: 'sudo rm -rf x' }, title: 'sudo rm -rf x' });
  const { user } = renderWithIdx(<PermissionCard permission={g} active />, { state: { sessions: { gs: makeSession({ id: 'gs', kind: 'gemini' }) } } });
  const card = screen.getByRole('group', { name: 'Permission request' });
  expect(within(card).getByText('Allow Bash?')).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Deny and tell Gemini why…' }));
  expect(screen.getByRole('textbox', { name: /Tell Gemini why/ })).toBeInTheDocument();
});

// ---- ticket 64 (parity gap 4): deny with reason, plan approval, AskUserQuestion ----
const answers = (calls: { method: string; params: unknown }[]) =>
  calls.filter((c) => c.method === 'session.answerPermission').map((c) => c.params as Record<string, unknown>);

it('"Deny and tell Claude why…" sends the reason as the deny message; Esc closes the box', async () => {
  const { user, client } = renderWithIdx(<PermissionCard permission={perm} active />);
  await user.click(screen.getByRole('button', { name: 'Deny and tell Claude why…' }));
  const box = screen.getByRole('textbox', { name: /Tell Claude why/ });
  expect(box).toHaveFocus();
  fireEvent.keyDown(box, { key: '1' }); // typing in the box: the key is not an answer
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('textbox', { name: /Tell Claude why/ })).toBeNull();
  expect(answers(client.calls)).toEqual([]);
  await user.click(screen.getByRole('button', { name: 'Deny and tell Claude why…' }));
  await user.type(screen.getByRole('textbox', { name: /Tell Claude why/ }), 'Archive it instead{Enter}');
  const [a] = answers(client.calls);
  expect(a).toMatchObject({ decision: 'deny', permissionId: 'perm1' });
  expect(String(a!.message)).toMatch(/The user doesn't want to proceed[\s\S]*\nArchive it instead$/);
});

it('an Edit permission shows the change as a diff; an MCP permission shows its arguments', () => {
  const edit = makePermission({ id: 'e1', tool: 'Edit', input: { file_path: '/repo/a.ts', old_string: 'x = 1', new_string: 'x = 2' } });
  const { unmount, container } = renderWithIdx(<PermissionCard permission={edit} active />);
  expect([...container.querySelectorAll('[data-testid="diff-row"]')].map((r) => r.getAttribute('data-kind'))).toEqual(['del', 'add']);
  unmount();
  const mcp = makePermission({ id: 'm1', tool: 'mcp__yantra__task_create', input: { title: 'Ship it', priority: 'high' } });
  renderWithIdx(<PermissionCard permission={mcp} active />);
  expect(screen.getByText('Allow yantra · task_create?')).toBeInTheDocument();
  expect(screen.getByText('priority')).toBeInTheDocument();
  expect(screen.getByText('Ship it')).toBeInTheDocument();
});

describe('plan approval (ExitPlanMode)', () => {
  const longPlan = ['# Plan: add hello.sh', '', '## Steps', ...Array.from({ length: 40 }, (_, i) => `${i + 1}. Step number ${i + 1}`), '', 'FINAL-LINE'].join('\n');
  const plan = makePermission({ id: 'plan1', sessionId: 's1', tool: 'ExitPlanMode', input: { plan: longPlan }, allowAlways: true });

  it('renders the whole plan as Markdown and offers the terminal choices, never "Always allow"', async () => {
    renderWithIdx(<PermissionCard permission={plan} active />);
    const card = screen.getByRole('group', { name: 'Plan approval' });
    expect(await within(card).findByRole('heading', { name: 'Plan: add hello.sh' }, { timeout: 5000 })).toBeInTheDocument();
    expect(card).toHaveTextContent('FINAL-LINE');
    expect(card).not.toHaveTextContent('{"plan"');
    expect(within(card).getByRole('button', { name: /Approve and switch to Accept edits/ })).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: /Approve and switch to Ask first/ })).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: /Keep planning \(tell Claude what to change\)/ })).toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: /Always/ })).toBeNull();
  });
  it('approve choices allow and switch the mode (accept-edits / ask), by click or keys 1 and 2', async () => {
    const { user, client, unmount } = renderWithIdx(<PermissionCard permission={plan} active />);
    await user.click(screen.getByRole('button', { name: /Approve and switch to Accept edits/ }));
    expect(answers(client.calls)).toEqual([{ sessionId: 's1', permissionId: 'plan1', decision: 'allow', mode: 'accept-edits' }]);
    unmount();
    const r2 = renderWithIdx(<PermissionCard permission={plan} active />);
    arm();
    fireEvent.keyDown(window, { key: '2' });
    expect(answers(r2.client.calls)).toEqual([{ sessionId: 's1', permissionId: 'plan1', decision: 'allow', mode: 'ask' }]);
  });
  it('"Keep planning" (key 3) opens a box; the feedback goes back as a deny message and Claude stays in plan mode', async () => {
    const { user, client } = renderWithIdx(<PermissionCard permission={plan} active />);
    arm();
    fireEvent.keyDown(window, { key: '3' });
    const box = screen.getByRole('textbox', { name: /What should Claude change/ });
    expect(answers(client.calls)).toEqual([]);
    await user.type(box, 'Use a Makefile{Enter}');
    const [a] = answers(client.calls);
    expect(a).toMatchObject({ decision: 'deny', permissionId: 'plan1' });
    expect(a!.mode).toBeUndefined();
    expect(String(a!.message)).toMatch(/keep planning[\s\S]*Use a Makefile$/);
  });
  it('Esc closes the keep-planning box without answering', async () => {
    const { user, client } = renderWithIdx(<PermissionCard permission={plan} active />);
    await user.click(screen.getByRole('button', { name: /Keep planning/ }));
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(answers(client.calls)).toEqual([]);
  });
  it('no auto choice when auto mode is not available', () => {
    renderWithIdx(<PermissionCard permission={plan} active />);
    expect(screen.queryByRole('button', { name: /Approve and switch to Auto/ })).toBeNull();
  });
  it('offers "Approve and switch to Auto" first when Claude Code defaults to auto (key 1 switches to auto)', async () => {
    useClaudeDefaults.setState({ defaults: { permissionMode: 'auto', remoteControlAtStartup: false, showThinkingSummaries: true } });
    const { client } = renderWithIdx(<PermissionCard permission={plan} active />);
    const names = within(screen.getByRole('group', { name: 'Plan approval' })).getAllByRole('button').map((b) => b.textContent);
    expect(names[0]).toMatch(/^Approve and switch to Auto/);
    expect(names[1]).toMatch(/^Approve and switch to Accept edits/);
    arm();
    fireEvent.keyDown(window, { key: '1' });
    expect(answers(client.calls)).toEqual([{ sessionId: 's1', permissionId: 'plan1', decision: 'allow', mode: 'auto' }]);
    useClaudeDefaults.setState({ defaults: null });
  });
  it('with four choices, key 4 opens "Keep planning" and every choice shows its key', () => {
    useClaudeDefaults.setState({ defaults: { permissionMode: 'auto', remoteControlAtStartup: false, showThinkingSummaries: true } });
    renderWithIdx(<PermissionCard permission={plan} active />);
    const card = screen.getByRole('group', { name: 'Plan approval' });
    expect(within(card).getAllByRole('button').filter((b) => b.hasAttribute('data-choice')).map((b) => b.textContent?.slice(-1))).toEqual(['1', '2', '3', '4']);
    arm();
    fireEvent.keyDown(window, { key: '4' });
    expect(screen.getByRole('textbox', { name: /What should Claude change/ })).toBeInTheDocument();
    useClaudeDefaults.setState({ defaults: null });
  });
  it('offers auto when the CLI suggests switching to it', () => {
    const suggested = makePermission({ ...plan, suggestions: [{ type: 'setMode', mode: 'auto', destination: 'session' }] });
    renderWithIdx(<PermissionCard permission={suggested} active />);
    expect(screen.getByRole('button', { name: /Approve and switch to Auto/ })).toBeInTheDocument();
    expect(autoModeAvailable(undefined, null)).toBe(false);
  });
});

describe('AskUserQuestion', () => {
  const questions = [
    { question: 'Which format?', header: 'Format', multiSelect: false, options: [{ label: 'Summary', description: 'Brief' }, { label: 'Detailed', description: 'Long' }] },
    { question: 'Which sections?', header: 'Sections', multiSelect: true, options: [{ label: 'Intro', description: '' }, { label: 'Outro', description: '' }] },
  ];
  const q = makePermission({ id: 'q1', sessionId: 's1', tool: 'AskUserQuestion', isQuestion: true, allowAlways: false, input: { questions } });

  it('shows each question with its options, single and multi select, plus Other; submits the SDK answer shape', async () => {
    const { user, client } = renderWithIdx(<PermissionCard permission={q} active />);
    const card = screen.getByRole('group', { name: 'Question' });
    expect(within(card).getByRole('group', { name: /Which format\?/ })).toBeInTheDocument();
    expect(within(card).getAllByRole('radio')).toHaveLength(3);
    expect(within(card).getAllByRole('checkbox')).toHaveLength(3);
    const submit = within(card).getByRole('button', { name: 'Submit answers' });
    expect(submit).toBeDisabled();
    await user.click(within(card).getByRole('radio', { name: /Detailed/ }));
    await user.click(within(card).getByRole('checkbox', { name: /Intro/ }));
    await user.click(within(card).getByRole('checkbox', { name: /Outro/ }));
    expect(submit).toBeEnabled();
    await user.click(submit);
    expect(answers(client.calls)).toEqual([{ sessionId: 's1', permissionId: 'q1', decision: 'allow', answers: { 'Which format?': 'Detailed', 'Which sections?': ['Intro', 'Outro'] } }]);
  });
  it('"Other" sends the typed text, not the word Other; number keys pick options', async () => {
    const { user, client } = renderWithIdx(<PermissionCard permission={q} active />);
    arm();
    fireEvent.keyDown(window, { key: '1' }); // question 1 → Summary, moves to question 2
    expect(screen.getByRole('radio', { name: /Summary/ })).toBeChecked();
    await user.type(screen.getByRole('textbox', { name: /Other answer for: Which sections\?/ }), 'Appendix');
    await user.click(screen.getByRole('button', { name: 'Submit answers' }));
    expect(answers(client.calls)[0]!.answers).toEqual({ 'Which format?': 'Summary', 'Which sections?': ['Appendix'] });
  });
  it('has no "Always allow" and can be denied with a reason', async () => {
    const { user, client } = renderWithIdx(<PermissionCard permission={q} active />);
    expect(screen.queryByRole('button', { name: /Always/ })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Deny and tell Claude why…' }));
    await user.type(screen.getByRole('textbox', { name: /Tell Claude why/ }), 'Just pick one{Enter}');
    expect(answers(client.calls)[0]).toMatchObject({ decision: 'deny' });
  });
});

it('says a description once: the driver text and the command description are not repeated, nor a URL the body shows', () => {
  const bash = makePermission({ id: 'b1', tool: 'Bash', description: 'Create empty file x', input: { command: 'touch x', description: 'Create empty file x' } });
  const { unmount } = renderWithIdx(<PermissionCard permission={bash} active />);
  expect(screen.getAllByText('Create empty file x')).toHaveLength(1);
  unmount();
  const web = makePermission({ id: 'w1', tool: 'WebFetch', description: 'https://example.com', input: { url: 'https://example.com', prompt: 'p' } });
  renderWithIdx(<PermissionCard permission={web} active />);
  expect(screen.getAllByText('https://example.com')).toHaveLength(1);
});

describe('question card follow-ups (verifier)', () => {
  const questions = [
    { question: 'Which format?', header: 'Format', multiSelect: false, options: [{ label: 'Summary', description: '' }, { label: 'Detailed', description: '' }] },
    { question: 'Which sections?', header: 'Sections', multiSelect: true, options: [{ label: 'Intro', description: '' }, { label: 'Outro', description: '' }] },
  ];
  const q = makePermission({ id: 'q2', sessionId: 's1', tool: 'AskUserQuestion', isQuestion: true, input: { questions } });
  it('a multi-select "Other" can be unchecked, and its text is then not sent', async () => {
    const { user, client } = renderWithIdx(<PermissionCard permission={q} active />);
    await user.click(screen.getByRole('radio', { name: /Summary/ }));
    await user.click(screen.getByRole('checkbox', { name: /Intro/ }));
    await user.type(screen.getByRole('textbox', { name: /Other answer for: Which sections/ }), 'zzz');
    const other = screen.getAllByRole('checkbox').at(-1)!;
    expect(other).toBeChecked();
    await user.click(other);
    await new Promise((r) => requestAnimationFrame(() => r(null)));
    expect(other).not.toBeChecked();
    await user.click(screen.getByRole('button', { name: 'Submit answers' }));
    expect(answers(client.calls)[0]!.answers).toEqual({ 'Which format?': 'Summary', 'Which sections?': ['Intro'] });
  });
  it('number keys still work while an option (radio / checkbox) has focus', async () => {
    const { user } = renderWithIdx(<PermissionCard permission={q} active />);
    await user.click(screen.getByRole('radio', { name: /Summary/ }));
    expect(screen.getByRole('radio', { name: /Summary/ })).toHaveFocus();
    arm();
    fireEvent.keyDown(screen.getByRole('radio', { name: /Summary/ }), { key: '2' });
    expect(screen.getByRole('checkbox', { name: /Outro/ })).toBeChecked(); // question 1 answered, so keys moved to question 2
  });
});

it('ticket 190: a quiet countdown only when the judge will allow it; none for a request that waits', () => {
  const { unmount } = renderWithIdx(<PermissionCard permission={{ ...perm, autoAllowAt: Date.now() + 24_000 }} active />);
  expect(screen.getByRole('timer')).toHaveTextContent(/auto-allowing in 2[34] s/);
  unmount();
  renderWithIdx(<PermissionCard permission={perm} active />);
  expect(screen.queryByRole('timer')).toBeNull();
});

// ticket 384 (audit S1): a card that arrives while you type must not take the keyboard from the composer, and nothing typed
// before it appeared can press Allow.
describe('a new approval card never steals the keyboard (ticket 384)', () => {
  it('leaves focus in the composer; Space and Enter typed there answer nothing', async () => {
    let show: (v: boolean) => void = () => {};
    const Harness = () => { const [on, set] = useState(false); show = set; return <><textarea aria-label="composer" />{on ? <PermissionCard permission={perm} active /> : null}</>; };
    const { user, client } = renderWithIdx(<Harness />);
    const composer = screen.getByRole('textbox', { name: 'composer' });
    composer.focus();
    act(() => show(true));
    expect(screen.getByRole('group', { name: 'Permission request' })).toBeInTheDocument();
    expect(composer).toHaveFocus();
    await user.keyboard(' {Enter} 1 3');
    expect(decisions(client.calls)).toEqual([]);
    expect(composer).toHaveFocus();
  });

  it('never puts focus on an answer button when nothing else has focus', () => {
    renderWithIdx(<PermissionCard permission={perm} active />);
    const focused = document.activeElement;
    expect(focused === document.body || focused?.getAttribute('data-permission-card') !== null).toBe(true);
    expect(focused?.tagName).not.toBe('BUTTON');
  });

  it('ignores keys 1/2/3 and a keyboard press on Allow for a moment after the card appears', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const { user, client } = renderWithIdx(<PermissionCard permission={perm} active />);
      fireEvent.keyDown(window, { key: '1' });
      screen.getByRole('button', { name: /Allow once/ }).focus();
      await user.keyboard('{Enter}');
      expect(decisions(client.calls)).toEqual([]);
      vi.setSystemTime(Date.now() + APPROVALS.armMs + 1);
      fireEvent.keyDown(window, { key: '3' });
      expect(decisions(client.calls)).toEqual(['deny']);
    } finally { vi.useRealTimers(); }
  });

  it('keys 1/2/3 do nothing while focus sits in another control; they work once you Tab into the card', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const { user, client } = renderWithIdx(<><button>elsewhere</button><PermissionCard permission={perm} active /></>);
      vi.setSystemTime(Date.now() + APPROVALS.armMs + 1);
      screen.getByRole('button', { name: 'elsewhere' }).focus();
      fireEvent.keyDown(screen.getByRole('button', { name: 'elsewhere' }), { key: '1' });
      expect(decisions(client.calls)).toEqual([]);
      await user.tab();
      await user.keyboard('3');
      expect(decisions(client.calls)).toEqual(['deny']);
    } finally { vi.useRealTimers(); }
  });
});

// IDX-585: the host's verdict reaches the card; "Delete build folder?" no longer looks like "Run pnpm test?".
describe('risk level on the card', () => {
  const withRisk = (level: 'safe' | 'caution' | 'serious', reason: string) => makePermission({ id: `r-${level}`, sessionId: 's1', tool: 'Bash', input: { command: 'x' }, risk: { level, reason } });
  it('a serious request shows its reason and the danger treatment', () => {
    renderWithIdx(<PermissionCard permission={withRisk('serious', 'Deletes the whole project folder')} active />);
    const card = screen.getByRole('group', { name: 'Permission request' });
    expect(card).toHaveAttribute('data-risk', 'serious');
    expect(card.className).toMatch(/border-error/);
    expect(card.className).toMatch(/bg-error-surface/);
    expect(card.className).not.toMatch(/warning/);
    const line = within(card).getByText('High risk: Deletes the whole project folder');
    expect(line).toHaveAttribute('data-risk-reason', 'serious');
    expect(line.className).toMatch(/text-error-foreground/);
  });
  it('safe is calm and caution is amber, each with its reason; neither is red', () => {
    const { unmount } = renderWithIdx(<PermissionCard permission={withRisk('safe', 'Runs a project script')} active />);
    let card = screen.getByRole('group', { name: 'Permission request' });
    expect(card).toHaveAttribute('data-risk', 'safe');
    expect(card.className).not.toMatch(/error|warning/);
    expect(card).toHaveTextContent('Low risk: Runs a project script');
    unmount();
    renderWithIdx(<PermissionCard permission={withRisk('caution', 'Sends commits to a remote')} active />);
    card = screen.getByRole('group', { name: 'Permission request' });
    expect(card.className).toMatch(/warning/);
    expect(card.className).not.toMatch(/error/);
    expect(card).toHaveTextContent('Check this: Sends commits to a remote');
  });
  it('the three levels render three different cards', () => {
    const html = (l: 'safe' | 'caution' | 'serious') => { const r = renderWithIdx(<PermissionCard permission={withRisk(l, 'why')} active />); const h = r.container.innerHTML; r.unmount(); return h; };
    expect(new Set([html('safe'), html('caution'), html('serious')]).size).toBe(3);
  });
  it('a request with no verdict keeps the old amber card and no reason line', () => {
    renderWithIdx(<PermissionCard permission={perm} active />);
    const card = screen.getByRole('group', { name: 'Permission request' });
    expect(card.className).toMatch(/border-warning-border/);
    expect(card.querySelector('[data-risk-reason]')).toBeNull();
  });
  it('a serious card still answers only by the safe keys and arming (keys unchanged)', () => {
    const { client } = renderWithIdx(<PermissionCard permission={withRisk('serious', 'x')} active />);
    fireEvent.keyDown(window, { key: '1' });
    expect(decisions(client.calls)).toEqual([]);
  });
});
