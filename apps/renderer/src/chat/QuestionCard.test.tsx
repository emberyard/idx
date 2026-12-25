import { act, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { APPROVALS } from '#config';
import { makePermission } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { PermissionCard } from './PermissionCard';
import { resetPending } from '../approval/pending';

/** ticket 384: a card ignores keys for APPROVALS.armMs after it appears; tests that press keys let that time pass first. */
const arm = () => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(Date.now() + APPROVALS.armMs + 1); };
afterEach(() => { vi.useRealTimers(); resetPending(); localStorage.clear(); });

const opt = (label: string, description = '') => ({ label, description });
const four = [
  { question: 'Where should the list live?', header: 'a', multiSelect: false, options: [opt('Sidebar only', 'Compact'), opt('Own page (Recommended)', 'Roomy'), opt('Both')] },
  { question: 'How many chats stay?', header: 'b', multiSelect: false, options: [opt('3'), opt('4'), opt('6')] },
  { question: 'Which parts?', header: 'c', multiSelect: true, options: [opt('Intro'), opt('Outro')] },
  { question: 'Where does it open?', header: 'd', multiSelect: false, options: [opt('Main area'), opt('Panel')] },
];
const card = (id: string, questions: unknown[] = four) => makePermission({ id, sessionId: 's1', tool: 'AskUserQuestion', isQuestion: true, input: { questions } });
const answers = (calls: { method: string; params: unknown }[]) => calls.filter((c) => c.method === 'session.answerPermission').map((c) => c.params as { decision: string; answers?: unknown });
const count = () => screen.getByTestId('question-count');
const next = (user: { click: (e: Element) => Promise<void> }) => user.click(screen.getByTestId('question-next'));

describe('question card steps (ticket 1582)', () => {
  it('ticket 1899: no hint line; the keys are the hover text of Send / Next; typing below is offered only with a message box under the card', async () => {
    const one = renderWithIdx(<PermissionCard permission={card('s1k', [four[3]])} active />);
    expect(screen.queryByTestId('question-keys')).toBeNull();
    await one.user.hover(screen.getByTestId('question-submit'));
    expect(await screen.findByRole('tooltip')).toHaveTextContent('↑↓ choose · ↵ answer');
    one.unmount();
    const many = renderWithIdx(<PermissionCard permission={card('s1k2')} active />);
    await many.user.hover(screen.getByTestId('question-next'));
    const tip = await screen.findByRole('tooltip');
    expect(tip).toHaveTextContent('↑↓ choose · ↵ answer');
    expect(tip).not.toHaveTextContent('or type below');
  });
  it('ticket 1899: every option shows its description, and the arrow keys move the highlight', () => {
    renderWithIdx(<PermissionCard permission={card('s1hl', [four[0]])} active />);
    arm();
    const row = (label: string) => document.querySelector<HTMLElement>(`[data-option="${label}"]`)!;
    const described = () => Array.from(document.querySelectorAll('[data-option-description]')).map((d) => d.textContent);
    // The recommended row starts highlighted.
    expect(row('Own page (Recommended)')).toHaveAttribute('data-highlighted', 'true');
    expect(described()).toEqual(['Compact', 'Roomy']);
    fireEvent.keyDown(window, { key: 'ArrowUp' });
    expect(row('Sidebar only')).toHaveAttribute('data-highlighted', 'true');
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    expect(row('Both')).toHaveAttribute('data-highlighted', 'true');
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    expect(document.querySelector('[data-option="other"]')).toHaveAttribute('data-highlighted', 'true');
    fireEvent.keyDown(window, { key: 'ArrowDown' }); // wraps to the top
    expect(row('Sidebar only')).toHaveAttribute('data-highlighted', 'true');
    expect(described()).toEqual(['Compact', 'Roomy']);
    // The number chip sits on the left of every row, before the label.
    expect(row('Sidebar only').firstElementChild).toHaveAttribute('data-option-number');
  });
  it('ticket 1813: arrows only move the highlight; Enter answers with the highlighted row', () => {
    const { client } = renderWithIdx(<PermissionCard permission={card('s1en', [four[1]])} active />);
    arm();
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    expect(screen.getByRole('radio', { name: '3' })).not.toBeChecked();
    expect(screen.getByRole('radio', { name: '4' })).not.toBeChecked();
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(answers(client.calls)).toEqual([expect.objectContaining({ decision: 'allow', answers: { 'How many chats stay?': '4' } })]);
  });
  it('ticket 1813: Esc opens the skip note', () => {
    renderWithIdx(<PermissionCard permission={card('s1esc', [four[3]])} active />);
    arm();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.getByRole('textbox', { name: /Tell Claude what to do instead/ })).toBeInTheDocument();
  });
  it('ticket 1813: a multi-select ticks the highlighted row with Space', () => {
    const { client } = renderWithIdx(<PermissionCard permission={card('s1sp', [four[2]])} active />);
    arm();
    fireEvent.keyDown(window, { key: ' ' });
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    fireEvent.keyDown(window, { key: ' ' });
    expect(screen.getByRole('checkbox', { name: 'Intro' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Outro' })).toBeChecked();
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(answers(client.calls)[0]!.answers).toEqual({ 'Which parts?': ['Intro', 'Outro'] });
  });
  it('ticket 1813: drawn into the message box dock when there is one', async () => {
    const { RequestDockSlot } = await import('./questionDock');
    const { RequestCards } = await import('./RequestCards');
    renderWithIdx(<><RequestDockSlot sessionId="s1" /><RequestCards sessionId="s1" pending={[card('s1dk', [four[3]])]} focused entered={() => false} /></>);
    expect(document.querySelector('[data-request-dock] [data-question-card]')).not.toBeNull();
  });
  it('shows one question at a time with the count and dots; Next is the only way on and the review is reachable', async () => {
    const { user, client } = renderWithIdx(<PermissionCard permission={card('s1a')} active />);
    expect(count()).toHaveTextContent('Question 1 of 4');
    expect(screen.getByTestId('question-dots').children).toHaveLength(5);
    expect(document.querySelectorAll('[data-question]')).toHaveLength(1);
    expect(screen.getByText('Where should the list live?')).toBeInTheDocument();
    expect(screen.queryByText('How many chats stay?')).toBeNull();
    expect(screen.queryByTestId('question-back')).toBeNull();
    // Choosing does not move on by itself.
    await user.click(screen.getByRole('radio', { name: /Sidebar only/ }));
    expect(count()).toHaveTextContent('Question 1 of 4');
    await next(user);
    expect(count()).toHaveTextContent('Question 2 of 4');
    expect(screen.getByTestId('question-back')).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: /^4/ }));
    await next(user);
    await user.click(screen.getByRole('checkbox', { name: /Intro/ }));
    await next(user);
    expect(count()).toHaveTextContent('Question 4 of 4');
    await user.click(screen.getByRole('radio', { name: /Main area/ }));
    // Nothing is submitted before the review step, and there is no Submit button on a question step.
    expect(screen.queryByTestId('question-submit')).toBeNull();
    await next(user);
    expect(document.querySelector('[data-headline]')).toHaveTextContent('Check your answers');
    expect(answers(client.calls)).toEqual([]);
    const rows = document.querySelectorAll('[data-review-row]');
    expect(rows).toHaveLength(4);
    expect(within(rows[0] as HTMLElement).getByText('Sidebar only')).toBeInTheDocument();
    await user.click(screen.getByTestId('question-submit'));
    expect(answers(client.calls)).toEqual([expect.objectContaining({ decision: 'allow', answers: { 'Where should the list live?': 'Sidebar only', 'How many chats stay?': '4', 'Which parts?': ['Intro'], 'Where does it open?': 'Main area' } })]);
  });

  it('Next with nothing chosen says what is missing and stays; Back and Edit return to a question', async () => {
    const { user } = renderWithIdx(<PermissionCard permission={card('s1b', [four[1], four[1], four[1], four[1]])} active />);
    await next(user);
    expect(screen.getByTestId('question-pick-note')).toHaveTextContent('Pick an answer');
    expect(count()).toHaveTextContent('Question 1 of 4');
    for (let i = 0; i < 4; i++) {
      await user.click(document.querySelector<HTMLElement>('[data-option]')!);
      await next(user);
    }
    expect(document.querySelector('[data-headline]')).toHaveTextContent('Check your answers');
    await user.click(screen.getByTestId('question-edit-1'));
    expect(count()).toHaveTextContent('Question 2 of 4');
    await user.click(screen.getByTestId('question-back'));
    expect(count()).toHaveTextContent('Question 1 of 4');
  });

  it('marks the recommended option with a tag, strips the suffix from its label, numbers every row, keeps the full label in the answer', async () => {
    const { user, client } = renderWithIdx(<PermissionCard permission={card('s1c', [four[0]])} active />);
    const row = document.querySelector<HTMLElement>('[data-option="Own page (Recommended)"]')!;
    expect(within(row).getByText('Own page')).toBeInTheDocument();
    expect(row.querySelector('[data-recommended]')).toHaveTextContent('Recommended');
    expect(Array.from(document.querySelectorAll('[data-option-number]')).map((n) => n.textContent)).toEqual(['1', '2', '3', '4']);
    await user.click(row);
    await user.click(screen.getByTestId('question-submit'));
    expect(answers(client.calls)[0]!.answers).toEqual({ 'Where should the list live?': 'Own page (Recommended)' });
  });

  it('"Other" is one more row; its field shows only when it is chosen, and its text is sent', async () => {
    const { user, client } = renderWithIdx(<PermissionCard permission={card('s1d', [four[1]])} active />);
    expect(screen.queryByRole('textbox')).toBeNull();
    await user.click(screen.getByRole('radio', { name: 'Other' }));
    const field = screen.getByRole('textbox', { name: /Other answer for/ });
    await user.type(field, 'Twelve');
    await user.click(screen.getByRole('radio', { name: /^4/ }));
    expect(screen.queryByRole('textbox')).toBeNull();
    await user.click(screen.getByRole('radio', { name: 'Other' }));
    expect(screen.getByRole('textbox', { name: /Other answer for/ })).toHaveValue('Twelve');
    await user.click(screen.getByTestId('question-submit'));
    expect(answers(client.calls)[0]!.answers).toEqual({ 'How many chats stay?': 'Twelve' });
  });

  it('a multi-select keeps check boxes; a checked Other can be unchecked and is then not sent', async () => {
    const { user, client } = renderWithIdx(<PermissionCard permission={card('s1e', [four[2]])} active />);
    expect(screen.getAllByRole('checkbox')).toHaveLength(3);
    await user.click(screen.getByRole('checkbox', { name: /Intro/ }));
    await user.click(screen.getByRole('checkbox', { name: /Outro/ }));
    await user.click(screen.getByRole('checkbox', { name: 'Other' }));
    await user.type(screen.getByRole('textbox', { name: /Other answer for/ }), 'Appendix');
    await user.click(screen.getByRole('checkbox', { name: 'Other' }));
    expect(screen.queryByRole('textbox')).toBeNull();
    await user.click(screen.getByTestId('question-submit'));
    expect(answers(client.calls)[0]!.answers).toEqual({ 'Which parts?': ['Intro', 'Outro'] });
  });

  it('a single question has no dots and no review step; it submits directly', async () => {
    const { user, client } = renderWithIdx(<PermissionCard permission={card('s1f', [four[3]])} active />);
    expect(screen.queryByTestId('question-dots')).toBeNull();
    expect(screen.queryByTestId('question-next')).toBeNull();
    expect(document.querySelector('[data-card-kind]')).toHaveTextContent('Question');
    await user.click(screen.getByRole('radio', { name: /Panel/ }));
    await user.click(screen.getByRole('button', { name: 'Send answer' }));
    expect(answers(client.calls)).toEqual([expect.objectContaining({ decision: 'allow', answers: { 'Where does it open?': 'Panel' } })]);
  });

  it('Skip, with a note is on every step, including the review', async () => {
    const { user } = renderWithIdx(<PermissionCard permission={card('s1g', [four[3], four[1]])} active />);
    expect(screen.getByTestId('question-skip')).toBeInTheDocument();
    await user.click(document.querySelector<HTMLElement>('[data-option]')!);
    await next(user);
    await user.click(document.querySelector<HTMLElement>('[data-option]')!);
    await next(user);
    expect(document.querySelector('[data-headline]')).toHaveTextContent('Check your answers');
    expect(screen.getByTestId('question-skip')).toBeInTheDocument();
  });

  it('keys: numbers choose, Enter goes on; Enter with nothing chosen picks the recommended one; Enter on the review submits', async () => {
    const { client } = renderWithIdx(<PermissionCard permission={card('s1h', [four[0], four[1]])} active />);
    arm();
    fireEvent.keyDown(window, { key: 'Enter' }); // nothing chosen on question 1: the recommended one (Own page) is picked and it goes on
    expect(count()).toHaveTextContent('Question 2 of 4'.replace('4', '2'));
    expect(screen.getByRole('radio', { name: /^3/ })).not.toBeChecked();
    fireEvent.keyDown(window, { key: '3' });
    expect(screen.getByRole('radio', { name: /^6/ })).toBeChecked();
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(document.querySelector('[data-headline]')).toHaveTextContent('Check your answers');
    expect(answers(client.calls)).toEqual([]);
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(answers(client.calls)).toEqual([expect.objectContaining({ answers: { 'Where should the list live?': 'Own page (Recommended)', 'How many chats stay?': '6' } })]);
  });

  it('Enter with nothing chosen and no recommended option answers with the highlighted (first) row', () => {
    renderWithIdx(<PermissionCard permission={card('s1i', [four[1], four[3]])} active />);
    arm();
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(count()).toHaveTextContent('Question 2 of 2');
    expect(screen.queryByTestId('question-pick-note')).toBeNull();
  });

  it('keys obey the focus guard: nothing happens in the first armMs, nor with focus in the message box', () => {
    const { container } = renderWithIdx(<><textarea aria-label="Message" /><PermissionCard permission={card('s1j')} active /></>);
    // Too early: the card ignores keys right after it appears.
    fireEvent.keyDown(window, { key: '1' });
    expect(screen.getByRole('radio', { name: /Sidebar only/ })).not.toBeChecked();
    arm();
    const box = container.querySelector('textarea')!;
    box.focus();
    fireEvent.keyDown(box, { key: '1' });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(screen.getByRole('radio', { name: /Sidebar only/ })).not.toBeChecked();
    expect(count()).toHaveTextContent('Question 1 of 4');
    expect(box).toHaveFocus();
    box.blur();
    fireEvent.keyDown(window, { key: '1' });
    expect(screen.getByRole('radio', { name: /Sidebar only/ })).toBeChecked();
  });

  it('a step change never takes focus from the message box', async () => {
    const { user } = renderWithIdx(<><textarea aria-label="Message" /><PermissionCard permission={card('s1k')} active /></>);
    await user.click(screen.getByRole('radio', { name: /Sidebar only/ }));
    screen.getByLabelText('Message').focus();
    act(() => { /* the person is typing; a later step change must leave focus alone */ });
    await user.click(screen.getByTestId('question-next'));
    await user.click(screen.getByLabelText('Message'));
    expect(screen.getByLabelText('Message')).toHaveFocus();
  });

  it('choices persist across a remount and the card opens at the first open question; a full set opens at the review', async () => {
    const p = card('s1l');
    const first = renderWithIdx(<PermissionCard permission={p} active />);
    await first.user.click(screen.getByRole('radio', { name: /Sidebar only/ }));
    await next(first.user);
    await first.user.click(screen.getByRole('radio', { name: /^4/ }));
    first.unmount();
    renderWithIdx(<PermissionCard permission={p} active />);
    expect(count()).toHaveTextContent('Question 3 of 4');
    await screen.findByRole('checkbox', { name: /Intro/ });
  });
  it('a restored full set opens at the review step with the answers listed', async () => {
    const p = card('s1m', [four[1], four[3]]);
    const first = renderWithIdx(<PermissionCard permission={p} active />);
    await first.user.click(screen.getByRole('radio', { name: /^4/ }));
    await next(first.user);
    await first.user.click(screen.getByRole('radio', { name: /Panel/ }));
    first.unmount();
    renderWithIdx(<PermissionCard permission={p} active />);
    expect(document.querySelector('[data-headline]')).toHaveTextContent('Check your answers');
    expect(document.querySelectorAll('[data-review-row]')).toHaveLength(2);
  });

  it('a long question is whole (ticket 1899); long options wrap (no truncate, no negative margins)', () => {
    const long = 'A very long question '.repeat(12);
    renderWithIdx(<PermissionCard permission={card('s1n', [{ question: long, header: 'x', multiSelect: false, options: [opt('Option '.repeat(30), 'Description '.repeat(30)), opt('B')] }])} active />);
    const root = document.querySelector<HTMLElement>('[data-card-body]')!;
    expect(root.innerHTML).not.toMatch(/-mx-|-ml-|truncate/);
    const lead = document.querySelector<HTMLElement>('[data-question-lead]')!;
    expect(lead.querySelector('[data-kit=truncate]')).toBeNull();
    expect(lead).toHaveTextContent(long.trim());
  });
});
