import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { useState } from 'react';
import { act, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { makePermission, makeProfile, makeSession } from '../test/fixtures';
import { APPROVALS } from '#config';
import { renderWithIdx } from '../test/render';
import { SERIOUS_APPROVAL } from '@idx/protocol/config-approval-card';
import { autoModeAvailable, isSeriousRequest, PermissionCard } from './PermissionCard';
import { useClaudeDefaults } from '../store/claudeDefaults';
import { resetPending } from '../approval/pending';

/** ticket 384: a card ignores keys for APPROVALS.armMs after it appears; tests that press keys let that time pass first. */
const arm = () => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(Date.now() + APPROVALS.armMs + 1); };
afterEach(() => { vi.useRealTimers(); resetPending(); });

const perm = makePermission({ id: 'perm1', sessionId: 's1', tool: 'Bash', input: { command: 'pnpm build' } });
/** A delete with no verdict: serious (IDX-916). */
const rmPerm = makePermission({ id: 'perm2', sessionId: 's1', tool: 'Bash', input: { command: 'rm -rf ~/Documents/archive' } });
const decisions = (calls: { method: string; params: unknown }[]) =>
  calls.filter((c) => c.method === 'session.answerPermission').map((c) => (c.params as { decision: string }).decision);

it('says what the command will do, shows it once, and answers by click', async () => {
  const { user, client } = renderWithIdx(<PermissionCard permission={rmPerm} active />);
  const card = screen.getByRole('group', { name: 'Permission request' });
  // ticket 1259: one plain title; the agent and the risk sit in the small line above it.
  expect(within(card).getByRole('heading')).toHaveTextContent('Delete folders outside this project');
  expect(card.querySelector('[data-kicker]')).toHaveTextContent('Claude·High risk');
  // The code well wraps by word (spans), so count the command in the card's text: it is shown once.
  expect((card.textContent ?? '').split('rm -rf ~/Documents/archive').length - 1).toBe(1);
  expect(card.querySelector('[data-step-tag]')).toBeNull(); // IDX-1183: no "deletes" tag beside the command; the High risk chip is the one red mark
  // IDX-916: a delete with no verdict is serious; Allow is behind Review.
  expect(screen.queryByRole('button', { name: /^Allow/ })).toBeNull();
  await user.click(screen.getByRole('button', { name: /^Deny( 3)?$/ }));
  expect(decisions(client.calls)).toEqual(['deny']);
});
it('an everyday (Low risk) request: Deny then Allow rightmost; Allow waits for its Undo window, then sends', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const low = makePermission({ id: 'ok1', sessionId: 's1', tool: 'Bash', input: { command: 'pnpm test' }, risk: { level: 'safe', reason: 'Runs a test' } });
  const { user, client } = renderWithIdx(<PermissionCard permission={low} active />);
  const buttons = [...screen.getByRole('group', { name: 'Permission request' }).querySelectorAll('button')].filter((b) => !b.closest('[data-command]')).map((b) => b.textContent?.replace(/\s+\d$/, '').trim());
  expect(buttons.slice(0, 2)).toEqual(['Deny', 'Allow']);
  await user.click(screen.getByRole('button', { name: /^Allow/ }));
  expect(decisions(client.calls)).toEqual([]);
  act(() => { vi.advanceTimersByTime(5_100); });
  expect(decisions(client.calls)).toEqual(['allow']);
});
it('answers with keys 2 and 3 but not while typing; a second key after the answer is ignored', () => {
  const { client, unmount } = renderWithIdx(<><input aria-label="other" /><PermissionCard permission={perm} active /></>);
  fireEvent.keyDown(screen.getByRole('textbox', { name: 'other' }), { key: '3' });
  expect(decisions(client.calls)).toEqual([]);
  arm();
  fireEvent.keyDown(window, { key: '2' });
  fireEvent.keyDown(window, { key: '3' });
  expect(decisions(client.calls)).toEqual(['always']);
  unmount();
  const second = renderWithIdx(<PermissionCard permission={makePermission({ id: 'k3', sessionId: 's1', tool: 'Bash', input: { command: 'pnpm build' } })} active />);
  arm();
  fireEvent.keyDown(window, { key: '3' });
  expect(decisions(second.client.calls)).toEqual(['deny']);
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
  expect(within(card).getByRole('heading')).toHaveTextContent('Run as administrator');
  expect(card.querySelector('[data-kicker]')).toHaveTextContent(/^Gemini/);
  expect((card.textContent ?? '').split('sudo rm -rf x').length - 1).toBe(1);
  await user.click(screen.getByRole('button', { name: 'Deny with a note…' }));
  expect(screen.getByRole('textbox', { name: /Tell Gemini why/ })).toBeInTheDocument();
});

// An Antigravity chat is a Gemini-kind chat on an Antigravity account: every card names Antigravity, never Gemini.
describe('an Antigravity chat names Antigravity on its cards', () => {
  const state = { profiles: [makeProfile({ id: 'agy', label: 'Antigravity', provider: 'gemini', kind: 'antigravity-google' })], sessions: { as: makeSession({ id: 'as', kind: 'gemini', profileId: 'agy', providerSessionId: 'agy:x' }) } };
  it('the approval card heading and the note box', async () => {
    const g = makePermission({ id: 'a1', sessionId: 'as', tool: 'Bash', input: { command: 'sudo rm -rf x' }, title: 'sudo rm -rf x' });
    const { user } = renderWithIdx(<PermissionCard permission={g} active />, { state });
    const card = screen.getByRole('group', { name: 'Permission request' });
    expect(within(card).getByRole('heading')).toHaveTextContent('Run as administrator');
    expect(card.querySelector('[data-kicker]')).toHaveTextContent(/^Antigravity/);
    await user.click(screen.getByRole('button', { name: 'Deny with a note…' }));
    expect(screen.getByRole('textbox', { name: /Tell Antigravity why/ })).toBeInTheDocument();
    expect(screen.queryByText(/Gemini/)).toBeNull();
  });
  it('the plan card', () => {
    renderWithIdx(<PermissionCard permission={makePermission({ id: 'pl', sessionId: 'as', tool: 'ExitPlanMode', input: { plan: '' } })} active />, { state });
    expect(screen.getByText('Antigravity did not include a plan.')).toBeInTheDocument();
    expect(screen.queryByText(/Gemini/)).toBeNull();
  });
});

// ---- ticket 64 (parity gap 4): deny with reason, plan approval, AskUserQuestion ----
const answers = (calls: { method: string; params: unknown }[]) =>
  calls.filter((c) => c.method === 'session.answerPermission').map((c) => c.params as Record<string, unknown>);

it('"Deny with a note…" sends the reason as the deny message; Esc closes the box', async () => {
  const { user, client } = renderWithIdx(<PermissionCard permission={perm} active />);
  await user.click(screen.getByRole('button', { name: 'Deny with a note…' }));
  const box = screen.getByRole('textbox', { name: /Tell Claude why/ });
  expect(box).toHaveFocus();
  fireEvent.keyDown(box, { key: '1' }); // typing in the box: the key is not an answer
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('textbox', { name: /Tell Claude why/ })).toBeNull();
  expect(answers(client.calls)).toEqual([]);
  await user.click(screen.getByRole('button', { name: 'Deny with a note…' }));
  await user.type(screen.getByRole('textbox', { name: /Tell Claude why/ }), 'Archive it instead{Enter}');
  const [a] = answers(client.calls);
  expect(a).toMatchObject({ decision: 'deny', permissionId: 'perm1' });
  expect(String(a!.message)).toMatch(/The user doesn't want to proceed[\s\S]*\nArchive it instead$/);
});

it('an Edit permission shows the change as a diff; an MCP permission shows its arguments', () => {
  const edit = makePermission({ id: 'e1', tool: 'Edit', input: { file_path: '/repo/a.ts', old_string: 'x = 1', new_string: 'x = 2' } });
  const { unmount, container } = renderWithIdx(<PermissionCard permission={edit} active />);
  expect([...container.querySelectorAll('[data-edit-sentence] [data-kind]')].map((r) => r.getAttribute('data-kind'))).toEqual(['del', 'add']);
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
    expect(within(card).getByRole('button', { name: /Approve and switch to Edits only/ })).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: /Approve and switch to Ask first/ })).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: /Keep planning \(tell Claude what to change\)/ })).toBeInTheDocument();
    expect(within(card).queryByRole('button', { name: /Always/ })).toBeNull();
  });
  it('approve choices allow and switch the mode (accept-edits / ask), by click or keys 1 and 2', async () => {
    const { user, client, unmount } = renderWithIdx(<PermissionCard permission={plan} active />);
    await user.click(screen.getByRole('button', { name: /Approve and switch to Edits only/ }));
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
    expect(names[1]).toMatch(/^Approve and switch to Edits only/);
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
  it('offers auto when the agent suggests switching to it', () => {
    const suggested = makePermission({ ...plan, suggestions: [{ type: 'setMode', mode: 'auto', destination: 'session' }] });
    renderWithIdx(<PermissionCard permission={suggested} active />);
    expect(screen.getByRole('button', { name: /Approve and switch to Auto/ })).toBeInTheDocument();
    expect(autoModeAvailable(undefined, null)).toBe(false);
  });
});

describe('plan and question cards name the chat\'s agent (IDX-916)', () => {
  const state = { sessions: { gs: makeSession({ id: 'gs', kind: 'gemini' }) } };
  it('a Gemini plan says Gemini, not Claude', () => {
    renderWithIdx(<PermissionCard permission={makePermission({ id: 'pl', sessionId: 'gs', tool: 'ExitPlanMode', input: { plan: '' } })} active />, { state });
    expect(screen.getByText('Review the plan')).toBeInTheDocument();
    expect(document.querySelector('[data-kicker]')).toHaveTextContent(/^Gemini/);
    expect(screen.getByText('Gemini did not include a plan.')).toBeInTheDocument();
    expect(screen.queryByText(/Claude/)).toBeNull();
  });
  it('a Grok question says Grok, not Claude', async () => {
    const q = makePermission({ id: 'qq', sessionId: 'gs', tool: 'AskUserQuestion', input: { questions: [{ question: 'Which?', header: 'h', multiSelect: false, options: [{ label: 'A', description: '' }, { label: 'B', description: '' }] }] } });
    const { user } = renderWithIdx(<PermissionCard permission={q} active />, { state: { sessions: { gs: makeSession({ id: 'gs', kind: 'grok' }) } } });
    expect(screen.getByText('Answer a question')).toBeInTheDocument();
    expect(document.querySelector('[data-kicker]')).toHaveTextContent(/^Grok/);
    // A question has no Deny: it can be skipped, with a note, and the note box names this chat's own CLI.
    expect(screen.queryByRole('button', { name: /Deny/ })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Skip, with a note…' }));
    expect(screen.getByText('Tell Grok what to do instead')).toBeInTheDocument();
  });
});

describe('AskUserQuestion', () => {
  const questions = [
    { question: 'Which format?', header: 'Format', multiSelect: false, options: [{ label: 'Summary', description: 'Brief' }, { label: 'Detailed', description: 'Long' }] },
    { question: 'Which sections?', header: 'Sections', multiSelect: true, options: [{ label: 'Intro', description: '' }, { label: 'Outro', description: '' }] },
  ];
  const q = makePermission({ id: 'q1', sessionId: 's1', tool: 'AskUserQuestion', isQuestion: true, allowAlways: false, input: { questions } });

  it('is the same card family as an approval: raised, an amber stripe, "Question" in words above a one-line title (ticket 1259)', () => {
    renderWithIdx(<PermissionCard permission={q} active />);
    const card = screen.getByRole('group', { name: 'Question' });
    expect(card).toHaveAttribute('data-stripe', 'ask');
    expect(card.className).toMatch(/request-card/);
    expect(card.querySelector('[data-card-kind]')).toHaveTextContent('Question');
    expect(card.querySelector('[data-headline]')?.className).toMatch(/section-title/);
  });
  it('shows each question with its options, single and multi select, plus Other; submits the SDK answer shape', async () => {
    const { user, client } = renderWithIdx(<PermissionCard permission={q} active />);
    const card = screen.getByRole('group', { name: 'Question' });
    expect(within(card).getByRole('group', { name: /Which format\?/ })).toBeInTheDocument();
    expect(within(card).queryByText('Format')).toBeNull();
    const summary = within(card).getByText('Summary').closest('label')!;
    // The key hint reads before the option's words (reading order matches the key order 1, 2, 3).
    const kbd = summary.querySelector('kbd')!;
    expect(kbd.compareDocumentPosition(within(summary).getByText('Summary')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(card).getAllByRole('radio')).toHaveLength(3);
    expect(within(card).getAllByRole('checkbox')).toHaveLength(3);
    const submit = within(card).getByRole('button', { name: 'Submit answers' });
    expect(submit).toHaveAttribute('data-variant', 'primary');
    expect(submit).not.toBeDisabled();
    await user.click(submit);
    expect(answers(client.calls)).toEqual([]);
    // A press with nothing picked says what is missing and puts the cursor on the first unanswered question.
    expect(within(card).getByTestId('question-pick-note')).toHaveTextContent('Pick an answer');
    expect(card.querySelector('[data-question="0"] input')).toHaveFocus();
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
  it('has no "Always allow" and no Deny; it can be skipped with a note', async () => {
    const { user, client } = renderWithIdx(<PermissionCard permission={q} active />);
    expect(screen.queryByRole('button', { name: /Always/ })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Skip, with a note…' }));
    await user.type(screen.getByRole('textbox', { name: /Tell Claude what to do instead/ }), 'Just pick one{Enter}');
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
      screen.getByRole('button', { name: /^Allow/ }).focus();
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
describe('risk level on the card (IDX-660: amber needs-you accent; red only for a delete or a spend)', () => {
  const withRisk = (level: 'safe' | 'caution' | 'serious', reason: string, command = 'x', ruleId?: string) => makePermission({ id: `r-${level}-${command}`, sessionId: 's1', tool: 'Bash', input: { command }, risk: { level, reason, ...(ruleId ? { ruleId } : {}) } });
  const rail = (card: HTMLElement) => card.getAttribute('data-attn-edge');
  it('a command that deletes is red, with its reason', () => {
    renderWithIdx(<PermissionCard permission={withRisk('serious', 'Deletes ~/Documents/archive', 'rm -rf ~/Documents/archive')} active />);
    const card = screen.getByRole('group', { name: 'Permission request' });
    expect(card).toHaveAttribute('data-risk', 'high');
    expect(card).toHaveAttribute('data-accent', 'danger');
    expect(rail(card)).toBeNull(); // IDX-1218: no rail; red stays on the chip
    expect(within(card).getByTestId('approval-risk')).toHaveTextContent('High risk');
    expect(within(card).getByText('Deletes ~/Documents/archive')).toHaveAttribute('data-risk-reason', 'serious');
  });
  it('every High risk request has the red rail and its reason, even when it neither deletes nor spends (sudo)', () => {
    renderWithIdx(<PermissionCard permission={withRisk('serious', 'sudo: runs with admin rights', 'sudo cat /etc/hosts')} active />);
    const card = screen.getByRole('group', { name: 'Permission request' });
    expect(card).toHaveAttribute('data-accent', 'danger');
    expect(rail(card)).toBeNull();
    expect(card).toHaveTextContent('High risk');
    expect(card).toHaveTextContent('sudo: runs with admin rights');
  });
  it('read-only cloud calls are calm amber, never "High risk"', () => {
    renderWithIdx(<PermissionCard permission={withRisk('caution', 'aws ec2 describe-instances: reads from AWS, changes nothing', 'aws ec2 describe-instances; aws ec2 describe-vpcs')} active />);
    const card = screen.getByRole('group', { name: 'Permission request' });
    expect(card).toHaveAttribute('data-accent', 'needs');
    expect(card).not.toHaveTextContent('High risk');
    expect(within(card).getByRole('heading')).toHaveTextContent('Read from AWS');
    // IDX-1183: no step tag chips; a read-only step carries no mark at all
    expect(card.querySelector('[data-step-tag]')).toBeNull();
    expect(card.querySelector('[data-step-risk]')).toBeNull();
  });
  it('IDX-1189: a one-line delete still names "deletes" on the step', () => {
    renderWithIdx(<PermissionCard permission={withRisk('serious', 'terminate', 'aws ec2 terminate-instances --region us-east-1 --instance-ids i-0a3ce1c363920a1d0')} active />);
    const card = screen.getByRole('group', { name: 'Permission request' });
    expect(card.querySelector('[data-step-risk]')).toHaveAttribute('aria-label', 'deletes');
    expect(within(card).getByTestId('approval-risk')).toHaveTextContent('High');
    expect(card).toHaveAttribute('data-accent', 'danger');
  });
  it('IDX-1183: a multi-step command has no tag chips, and only the step that deletes carries one red risk mark', () => {
    renderWithIdx(<PermissionCard permission={withRisk('serious', 'deletes files', 'ls -la; rm -rf build; echo done')} active />);
    const card = screen.getByRole('group', { name: 'Permission request' });
    expect(card.querySelector('[data-step-tag]')).toBeNull();
    expect(card.querySelectorAll('[data-step-risk]')).toHaveLength(1);
    expect(within(card).getByTestId('approval-risk').className).toMatch(/text-danger-text/);
  });
  it('a spend is red', () => {
    renderWithIdx(<PermissionCard permission={withRisk('serious', 'can spend money', 'aws ec2 run-instances --count 1')} active />);
    expect(screen.getByRole('group', { name: 'Permission request' })).toHaveAttribute('data-accent', 'danger');
  });
  it('a non-shell tool: High risk is red by the rail; the delete/spend rule still marks the danger', () => {
    const edit = (ruleId: string) => makePermission({ id: `e-${ruleId}`, sessionId: 's1', tool: 'Write', input: { file_path: '/x/a.txt', content: 'a' }, risk: { level: 'serious', reason: 'x', ruleId } });
    const { unmount } = renderWithIdx(<PermissionCard permission={edit('write.credential')} active />);
    expect(screen.getByRole('group', { name: 'Permission request' })).toHaveAttribute('data-risk', 'high');
    unmount();
    renderWithIdx(<PermissionCard permission={edit('delete.outside')} active />);
    expect(screen.getByRole('group', { name: 'Permission request' })).toHaveAttribute('data-accent', 'danger');
  });
  it('a request with no verdict is the amber needs-you card, no reason line', () => {
    renderWithIdx(<PermissionCard permission={makePermission({ id: 'nv', sessionId: 's1', tool: 'Bash', input: { command: 'ls' } })} active />);
    const card = screen.getByRole('group', { name: 'Permission request' });
    expect(rail(card)).toBeNull();
    expect(card.querySelector('[data-risk-reason]')).toBeNull();
  });
  it('a serious card still answers only by the safe keys and arming (keys unchanged)', () => {
    const { client } = renderWithIdx(<PermissionCard permission={withRisk('serious', 'x')} active />);
    fireEvent.keyDown(window, { key: '1' });
    expect(decisions(client.calls)).toEqual([]);
  });
});

// IDX-916: the primary button of a serious request is the safe one; Allow is behind Review and a hold (like the iPhone app).
describe('serious request: Deny leads, Review, then hold to allow', () => {
  const serious = (command = 'rm -rf ~/Documents/archive') => makePermission({ id: `sr-${command}`, sessionId: 's1', tool: 'Bash', input: { command }, risk: { level: 'serious', reason: 'Deletes a folder' } });
  const labels = () => [...screen.getByRole('group', { name: 'Permission request' }).querySelectorAll('button')].filter((b) => !b.closest('[data-command]')).map((b) => b.textContent?.replace(/\s+\d$/, '').trim());
  afterEach(() => { vi.useRealTimers(); });

  it('starts with Deny first and Review, no Allow and no Always allow', () => {
    renderWithIdx(<PermissionCard permission={serious()} active />);
    expect(labels().slice(0, 2)).toEqual(['Deny', 'Review']);
    expect(screen.queryByRole('button', { name: /^Allow|Always allow/ })).toBeNull();
  });
  it('key 1 opens Review and never allows', () => {
    const { client } = renderWithIdx(<PermissionCard permission={serious()} active />);
    arm();
    fireEvent.keyDown(window, { key: '1' });
    expect(screen.getByRole('button', { name: /Hold to allow/ })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: '1' });
    expect(decisions(client.calls)).toEqual([]);
  });
  it('Review shows Hold to allow, Deny and Not now; letting go early sends nothing, a full hold allows', () => {
    vi.useFakeTimers();
    const { client } = renderWithIdx(<PermissionCard permission={serious()} active />);
    fireEvent.click(screen.getByRole('button', { name: /^Review/ }), { detail: 1 });
    expect(labels().slice(0, 3)).toEqual(['Deny', 'Hold to allow', 'Not now']);
    const hold = screen.getByRole('button', { name: /Hold to allow/ });
    fireEvent.pointerDown(hold, { button: 0 });
    expect(hold).toHaveTextContent('Keep holding…');
    act(() => { vi.advanceTimersByTime(SERIOUS_APPROVAL.holdMs - 100); });
    fireEvent.pointerUp(hold);
    act(() => { vi.advanceTimersByTime(2000); });
    expect(decisions(client.calls)).toEqual([]);
    expect(hold).toHaveTextContent('Hold to allow');
    fireEvent.pointerDown(hold, { button: 0 });
    act(() => { vi.advanceTimersByTime(SERIOUS_APPROVAL.holdMs + 10); });
    expect(decisions(client.calls)).toEqual(['allow']);
  });
  it('a plain mouse click on Hold to allow sends nothing; a keyboard press does once armed', () => {
    const { client } = renderWithIdx(<PermissionCard permission={serious()} active />);
    fireEvent.click(screen.getByRole('button', { name: /^Review/ }), { detail: 1 });
    fireEvent.click(screen.getByRole('button', { name: /Hold to allow/ }), { detail: 1 });
    expect(decisions(client.calls)).toEqual([]);
    arm();
    fireEvent.click(screen.getByRole('button', { name: /Hold to allow/ }), { detail: 0 });
    expect(decisions(client.calls)).toEqual(['allow']);
  });
  it('Not now goes back to Review and answers nothing', async () => {
    const { user, client } = renderWithIdx(<PermissionCard permission={serious()} active />);
    await user.click(screen.getByRole('button', { name: /^Review/ }));
    await user.click(screen.getByRole('button', { name: 'Not now' }));
    expect(labels().slice(0, 2)).toEqual(['Deny', 'Review']);
    expect(decisions(client.calls)).toEqual([]);
  });
  it('a held line is serious too; a delete the judge graded caution keeps Allow', () => {
    const { unmount } = renderWithIdx(<PermissionCard permission={{ ...makePermission({ id: 'h1', sessionId: 's1', tool: 'Bash', input: { command: 'npm publish' }, risk: { level: 'caution', reason: 'x' } }), held: { key: 'publish', reason: 'publishes', label: 'Publish' } }} active />);
    expect(labels()[1]).toMatch(/^Review/);
    unmount();
    renderWithIdx(<PermissionCard permission={makePermission({ id: 'c1', sessionId: 's1', tool: 'Bash', input: { command: 'rm ./tmp/a.txt' }, risk: { level: 'caution', reason: 'x' } })} active />);
    expect(labels()[1]).toMatch(/^Allow/);
  });
  it('isSeriousRequest: judged serious, held, or a delete with no verdict', () => {
    expect(isSeriousRequest({ risk: { level: 'serious', reason: 'x' }, tool: 'Bash', input: {} }, false)).toBe(true);
    expect(isSeriousRequest({ risk: undefined, held: { key: 'k', reason: 'r', label: 'L' }, tool: 'Bash', input: {} }, false)).toBe(true);
    expect(isSeriousRequest({ risk: undefined, tool: 'Bash', input: {} }, true)).toBe(true);
    expect(isSeriousRequest({ risk: { level: 'caution', reason: 'x' }, tool: 'Bash', input: {} }, true)).toBe(false);
    expect(isSeriousRequest({ risk: { level: 'caution', reason: 'x' }, tool: 'Bash', input: { command: 'git reset --hard HEAD' } }, false)).toBe(true);
    expect(isSeriousRequest({ risk: undefined, tool: 'Bash', input: {} }, false)).toBe(false);
  });
});

// IDX-660: the real Grok request of 27 Oct, and the "Always allow" scope each CLI really applies.
describe('IDX-660 command card', () => {
  const REAL = `aws ec2 describe-key-pairs --region us-east-1 --query 'KeyPairs[].KeyName' --output text; echo; test -s "$HOME/.cache/huggingface/token" && echo HF_TOKEN_PRESENT || echo NO_TOKEN; aws ec2 describe-instances --region us-east-1 --instance-ids i-0a3ce1c363920a1d0 --output json`;
  const grokPerm = makePermission({ id: 'gk', sessionId: 'gk', tool: 'Bash', title: `Execute \`${REAL}\``, input: { command: REAL, raw: { description: 'Find key name, HF token, and old subnet' } }, risk: { level: 'caution', reason: 'reads', ruleId: 'cloud.read' } });
  const grokState = (mode: 'bypass' | 'ask') => ({ state: { sessions: { gk: makeSession({ id: 'gk', kind: 'grok', permissionMode: mode }) } } });
  it('plain first line, the command once and whole (IDX-1404: never cut into step rows), Copy, and a scoped Always allow', async () => {
    const { user, client } = renderWithIdx(<PermissionCard permission={grokPerm} active />, grokState('ask'));
    const card = screen.getByRole('group', { name: 'Permission request' });
    expect(within(card).getByRole('heading')).toHaveTextContent('Read from AWS');
    expect(card.querySelector('[data-kicker]')).toHaveTextContent(/^Grok/);
    expect(card).toHaveTextContent('Find key name, HF token, and old subnet');
    expect(card).not.toHaveTextContent('Execute `');
    expect(card.querySelectorAll('[data-step]')).toHaveLength(0);
    expect(within(card).getByTestId('approval-command-text').textContent).toBe(REAL);
    expect(within(card).getByRole('button', { name: /Copy/ })).toBeInTheDocument();
    const always = within(card).getByRole('button', { name: /For this chat: allow aws ec2 describe-\* · test/ });
    await user.click(always);
    expect(decisions(client.calls)).toEqual(['always']);
  });
  it('a Cursor title that is the command in backticks is not shown again', () => {
    const c = makePermission({ id: 'cu', sessionId: 'cu', tool: 'Bash', title: '`git status`', input: { command: 'git status' } });
    renderWithIdx(<PermissionCard permission={c} active />, { state: { sessions: { cu: makeSession({ id: 'cu', kind: 'cursor' }) } } });
    expect((document.body.textContent ?? '').split('git status').length - 1).toBe(1);
    expect(screen.queryByText('`git status`')).toBeNull();
  });
  it('a Grok chat in Run without asking that asks anyway says why', () => {
    renderWithIdx(<PermissionCard permission={grokPerm} active />, grokState('bypass'));
    expect(screen.getByText(/This chat is in Run without asking, and Grok asked anyway/)).toBeInTheDocument();
  });
  it('Always allow says what it allows, per agent', () => {
    const p = makePermission({ id: 'aw', sessionId: 'aw', tool: 'Bash', input: { command: 'git status' } });
    const label = (kind: 'claude' | 'gemini' | 'cursor', extra: object = {}) => {
      const r = renderWithIdx(<PermissionCard permission={{ ...p, ...extra }} active />, { state: { sessions: { aw: makeSession({ id: 'aw', kind }) } } });
      const t = screen.getByTestId('approval-always').textContent;
      r.unmount();
      return t;
    };
    expect(label('gemini')).toMatch(/^For this chat: allow git status/);
    expect(label('cursor')).toMatch(/^For this chat: allow this exact command/);
    expect(label('claude')).toMatch(/^For this chat: allow this exact command/);
    expect(label('claude', { suggestions: [{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'git status:*' }], behavior: 'allow', destination: 'localSettings' }] })).toMatch(/^Always allow git status \*/);
  });
});

// ---- the text a question refers to stays readable; one border language ----
describe('request card context and borders', () => {
  const withPreview = makePermission({ id: 'qp', sessionId: 's1', tool: 'AskUserQuestion', isQuestion: true, input: { questions: [{ question: 'Send both?', header: 'Send', multiSelect: false,
    options: [{ label: 'Send both', description: '', preview: 'Subject: Support ticket\nBody line' }, { label: 'Ticket only', description: '', preview: 'Subject: Only the ticket' }, { label: 'Change wording', description: '' }] }] } });
  it('shows a preview with no hover (the Recommended option first), then the option pointed at; one without a preview says so', async () => {
    const { user } = renderWithIdx(<PermissionCard permission={withPreview} active />);
    const box = () => document.querySelector<HTMLElement>('[data-option-preview]');
    expect(box()).toHaveTextContent('Subject: Support ticket');
    expect(box()?.tagName).toBe('PRE');
    await user.hover(document.querySelector('[data-option="Ticket only"]')!);
    expect(box()).toHaveTextContent('Subject: Only the ticket');
    await user.hover(document.querySelector('[data-option="Change wording"]')!);
    expect(box()).toBeNull();
    expect(document.querySelector('[data-option-preview-none]')).not.toBeNull();
  });
  it('the answer buttons sit in the footer, outside the scrolling middle', () => {
    renderWithIdx(<PermissionCard permission={withPreview} active />);
    const body = document.querySelector<HTMLElement>('[data-card-body]')!;
    const footer = document.querySelector<HTMLElement>('[data-card-footer]')!;
    expect(body.className).toContain('overflow-y-auto');
    expect(footer.contains(screen.getByRole('button', { name: 'Submit answer' }))).toBe(true);
    expect(footer.contains(screen.getByTestId('question-skip'))).toBe(true);
    expect(body.contains(screen.getByRole('button', { name: 'Submit answer' }))).toBe(false);
    expect(footer.closest('[data-card-body]')).toBeNull();
  });
  it('a question without previews draws no preview box', () => {
    renderWithIdx(<PermissionCard permission={makePermission({ id: 'qn', sessionId: 's1', tool: 'AskUserQuestion', isQuestion: true, input: { questions: [{ question: 'Which?', header: 'h', multiSelect: false, options: [{ label: 'A', description: '' }, { label: 'B', description: '' }] }] } })} active />);
    expect(document.querySelector('[data-option-preview]')).toBeNull();
  });
  it('the card keeps to a share of the thread and scrolls its own body; it scrolls itself into view when it appears', () => {
    const calls: unknown[] = [];
    const orig = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (arg?: unknown) { calls.push(arg); };
    const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => { cb(0); return 1; });
    const ch = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(400);
    renderWithIdx(<div style={{ overflowY: 'auto', height: 400 }}><PermissionCard permission={withPreview} active /></div>);
    const card = document.querySelector<HTMLElement>('[data-permission-card]')!;
    // 55% of 400 is 220, under the 300 px floor: the floor wins.
    expect(card.style.getPropertyValue('--card-max')).toBe('300px');
    expect(card.querySelector('[data-card-body]')?.className).toContain('overflow-y-auto');
    expect(calls).toEqual([{ block: 'end' }]);
    raf.mockRestore();
    ch.mockRestore();
    Element.prototype.scrollIntoView = orig;
  });
  it('script focus draws no ring (CSS), Tab does; the card keeps the amber rail only', () => {
    const css = readFileSync(join(__dirname, '..', 'styles.css'), 'utf8');
    expect(css).toMatch(/html:not\(\[data-focus-kbd\]\) :is\(\[data-permission-card\], \[data-ship-card\]\):focus-visible \{ outline: none; \}/);
    renderWithIdx(<PermissionCard permission={withPreview} active />);
    expect(document.querySelector('[data-permission-card]')?.getAttribute('data-stripe')).toBe('ask');
  });
});
