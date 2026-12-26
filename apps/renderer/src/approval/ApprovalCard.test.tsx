import { act, fireEvent, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APPROVALS, STOPPED_ASK, WORDS } from '#config';
import { APPROVAL_FLOW, SERIOUS_APPROVAL } from '@idx/protocol/config-approval-card';
import { makePermission, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { ApprovalCard } from './ApprovalCard';
import { cancelUndo, resetPending } from './pending';
import { useAnswerFlow } from './useAnswerFlow';
import type { Permission } from '../host/rpc';
import { clipEverything, tipOf } from '../test/tooltip';

/**
 * IDX-1163 lane A. These tests are the safety net of the most dangerous screen in the app. Every check is by data-testid:
 * fixed slots, High risk never allowed by a click or a key, keys meant for the message box never answer, Undo really cancels.
 */
const mk = (id: string, level: 'safe' | 'caution' | 'serious' | null, command = 'pnpm test', extra: Partial<Permission> = {}): Permission =>
  makePermission({ id, sessionId: 's1', tool: 'Bash', input: { command }, ...(level ? { risk: { level, reason: `Because ${id}` } } : {}), ...extra });
const LOW = mk('low', 'safe');
const MEDIUM = mk('medium', 'caution', 'pnpm install');
const HIGH = mk('high', 'serious', 'rm -rf ./build');

const answers = (calls: { method: string; params: unknown }[]) => calls.filter((c) => c.method === 'session.answerPermission').map((c) => c.params as { decision: string; permissionId: string });
const mouse = (el: HTMLElement) => fireEvent.click(el, { detail: 1 });
const tid = (id: string) => screen.getByTestId(id);
const maybe = (id: string) => screen.queryByTestId(id);
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const arm = () => wait(APPROVALS.armMs + 5);
const key = (k: string) => fireEvent.keyDown(window, { key: k });
const show = (p: Permission, variant: 'full' | 'row' = 'full', active = true) => renderWithIdx(<ApprovalCard permission={p} variant={variant} active={active} />);

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { resetPending(); vi.useRealTimers(); });

/** The buttons inside the answer row, in DOM order. */
const slots = () => [...within(tid('approval-actions')).getAllByRole('button')].map((b) => b.getAttribute('data-testid'));

describe('fixed slots: Deny, then Allow / Review / Hold rightmost, in every state and form', () => {
  it.each([['low', LOW, 'approval-allow'], ['medium', MEDIUM, 'approval-allow'], ['high', HIGH, 'approval-review']] as const)('%s risk, full and row', (_n, p, right) => {
    for (const variant of ['full', 'row'] as const) {
      const { unmount } = show(p, variant);
      expect(slots()).toEqual(['approval-deny', right]);
      expect(tid('approval-card')).toHaveAttribute('data-variant', variant);
      unmount();
    }
  });
  it('an unrated request is Medium: same slots, Medium risk word', () => {
    show(mk('none', null));
    expect(slots()).toEqual(['approval-deny', 'approval-allow']);
    expect(tid('approval-card')).toHaveAttribute('data-risk', 'medium');
    expect(tid('approval-risk')).toHaveTextContent('Medium risk');
  });
  it('the Medium second step keeps the two slots, with Back at the left', () => {
    show(MEDIUM);
    expect(tid('approval-allow')).toHaveTextContent(WORDS.request.allowStep);
    mouse(tid('approval-allow'));
    expect(slots()).toEqual(['approval-deny', 'approval-allow']);
    expect(tid('approval-secondary')).toContainElement(tid('approval-not-now'));
    expect(tid('approval-allow')).toHaveTextContent(WORDS.request.confirmAllow.files);
  });
  it('the High review keeps the two slots: Deny, then Hold to allow', () => {
    show(HIGH);
    mouse(tid('approval-review'));
    expect(slots()).toEqual(['approval-deny', 'approval-hold']);
  });
  it('the right slot is the last child of the row and Deny is never to its right (DOM order)', () => {
    show(HIGH, 'row');
    const deny = tid('approval-deny'); const review = tid('approval-review');
    expect(deny.compareDocumentPosition(review) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const last = tid('approval-actions').lastElementChild;
    expect(last === review || last?.querySelector('button') === review).toBe(true);
  });
  it('a network step does not swap them: emphasis follows risk only', () => {
    show(mk('net', 'caution', 'curl https://example.com/x.sh'));
    expect(slots()).toEqual(['approval-deny', 'approval-allow']);
    expect(tid('approval-allow').className).toMatch(/bg-primary/);
    expect(tid('approval-deny').className).not.toMatch(/bg-primary/);
  });
});

describe('row head', () => {
  it('the chat title that the row clips stays available on hover', () => {
    const title = 'A very long chat title that the inbox row clips';
    const undo = clipEverything();
    try {
      renderWithIdx(<ApprovalCard permission={LOW} variant="row" active />, {
        state: { sessions: { s1: makeSession({ id: 's1', title }) } },
      });
      const line = [...screen.getByTestId('approval-row-head').querySelectorAll('[data-kit=truncate]')].find((e) => e.textContent === title)!;
      expect(line).not.toHaveAttribute('title');
      expect(tipOf(line)).toBe(title);
    } finally { undo(); }
  });
});

describe('words', () => {
  it('Low / Medium / High risk chip with a shape, the plain consequence line, and the category tag', () => {
    for (const [p, word] of [[LOW, 'Low risk'], [MEDIUM, 'Medium risk'], [HIGH, 'High risk']] as const) {
      const { unmount } = show(p);
      expect(tid('approval-risk')).toHaveTextContent(word);
      expect(tid('approval-risk').querySelector('svg')).not.toBeNull();
      expect(document.querySelector('[data-risk-reason]')).toHaveTextContent(`Because ${p.id}`);
      expect(document.querySelector('[data-step-tag]')).toBeNull(); // IDX-1183: the risk chip is the one tag (no "deletes" / "reads" chip beside the command)
      unmount();
    }
  });
  it('the buttons say Allow and Deny, never "Allow once"', () => {
    show(LOW);
    expect(tid('approval-allow')).toHaveTextContent(/^Allow/);
    expect(screen.queryByText(/Allow once/)).toBeNull();
  });
});

describe('Low risk: Allow waits 5 s and Undo really cancels', () => {
  it('Allow sends nothing yet; Undo then sends nothing, ever', () => {
    const { client } = show(LOW);
    mouse(tid('approval-allow'));
    expect(tid('approval-undo-line')).toHaveTextContent('Allowing in 5 s');
    expect(answers(client.calls)).toHaveLength(0);
    wait(3000);
    mouse(tid('approval-undo'));
    wait(60_000);
    expect(answers(client.calls)).toHaveLength(0);
    expect(slots()).toEqual(['approval-deny', 'approval-allow']);
    expect(maybe('approval-undo-line')).toBeNull();
  });
  it('IDX-1183: Deny during the window cancels the pending Allow and sends Deny once', () => {
    const { client } = show(LOW);
    mouse(tid('approval-allow'));
    wait(1000);
    mouse(tid('approval-deny'));
    wait(APPROVAL_FLOW.undoMs + 50);
    expect(answers(client.calls)).toEqual([expect.objectContaining({ decision: 'deny', permissionId: 'low' })]);
  });
  it('IDX-1183: key 3 during the window is Deny, and Allow is not also sent', () => {
    const { client } = show(LOW);
    mouse(tid('approval-allow'));
    arm();
    key('3');
    wait(APPROVAL_FLOW.undoMs + 50);
    expect(answers(client.calls)).toEqual([expect.objectContaining({ decision: 'deny', permissionId: 'low' })]);
  });
  it('left alone for the full window it sends exactly once', () => {
    const { client } = show(LOW);
    mouse(tid('approval-allow'));
    wait(APPROVAL_FLOW.undoMs + 50);
    expect(answers(client.calls)).toEqual([expect.objectContaining({ decision: 'allow', permissionId: 'low' })]);
    wait(60_000);
    expect(answers(client.calls)).toHaveLength(1);
  });
  it('Send now sends at once, exactly once', () => {
    const { client } = show(LOW);
    mouse(tid('approval-allow'));
    mouse(tid('approval-send-now'));
    expect(answers(client.calls)).toHaveLength(1);
    wait(APPROVAL_FLOW.undoMs + 50);
    expect(answers(client.calls)).toHaveLength(1);
    expect(tid('approval-sent')).toHaveTextContent('Allowed');
  });
  it('IDX-1183: leaving the chat (unmounting) during the window still sends that Allow once', () => {
    const { client, unmount } = show(LOW);
    mouse(tid('approval-allow'));
    unmount();
    wait(APPROVAL_FLOW.undoMs + 50);
    expect(answers(client.calls)).toEqual([expect.objectContaining({ decision: 'allow', permissionId: 'low' })]);
    wait(60_000);
    expect(answers(client.calls)).toHaveLength(1);
  });
  it('IDX-1183: unmounting keeps the countdown; another mount of the same request still sends it once', () => {
    const { client, unmount } = show(LOW);
    mouse(tid('approval-allow'));
    unmount();
    renderWithIdx(<ApprovalCard permission={LOW} variant="row" active={false} />, { client });
    expect(tid('approval-undo')).toBeInTheDocument();
    wait(APPROVAL_FLOW.undoMs + 50);
    expect(answers(client.calls)).toHaveLength(1);
    wait(60_000);
    expect(answers(client.calls)).toHaveLength(1);
  });
  it('an Undo that comes after the send says so honestly and sends nothing more', () => {
    let lateNote: () => string | null = () => null;
    let undo: () => void = () => {};
    const Probe = () => { const f = useAnswerFlow(LOW); lateNote = () => f.note; undo = f.undo; return <button data-testid="go" onClick={() => f.press('allow')}>go</button>; };
    const { client } = renderWithIdx(<Probe />);
    mouse(tid('go'));
    wait(APPROVAL_FLOW.undoMs + 50);
    expect(answers(client.calls)).toHaveLength(1);
    act(() => undo());
    expect(lateNote()).toBe(APPROVAL_FLOW.copy.tooLate);
    expect(cancelUndo('low')).toBe('too-late');
    wait(60_000);
    expect(answers(client.calls)).toHaveLength(1);
  });
  it('pressing Allow twice cannot send twice', () => {
    const { client } = show(LOW);
    mouse(tid('approval-allow'));
    expect(maybe('approval-allow')).toBeNull();
    wait(APPROVAL_FLOW.undoMs + 50);
    expect(answers(client.calls)).toHaveLength(1);
  });
  it('key 1 starts the window; ⌘Z (nothing else focused) undoes it; typing ⌘Z in a field does not', () => {
    const { client } = renderWithIdx(<><textarea aria-label="box" /><ApprovalCard permission={LOW} variant="full" active /></>);
    arm();
    key('1');
    expect(tid('approval-undo-line')).toBeInTheDocument();
    screen.getByRole('textbox', { name: 'box' }).focus();
    fireEvent.keyDown(window, { key: 'z', metaKey: true });
    expect(tid('approval-undo-line')).toBeInTheDocument();
    (document.activeElement as HTMLElement).blur();
    fireEvent.keyDown(window, { key: 'z', metaKey: true });
    expect(maybe('approval-undo-line')).toBeNull();
    wait(60_000);
    expect(answers(client.calls)).toHaveLength(0);
  });
  it('a stopped chat is not held back: its Allow says Resume and allow and goes at once, no countdown', () => {
    renderWithIdx(<ApprovalCard permission={LOW} variant="full" active />, { state: { sessions: { s1: makeSession({ id: 's1', status: 'idle' }) }, permissions: { s1: [LOW] }, live: {}, liveKnown: true } });
    expect(tid('approval-allow')).toHaveTextContent('Resume and allow');
    expect(screen.getByTestId('approval-deny')).toHaveTextContent('Resume and deny');
    expect(document.querySelector('[data-stopped-note]')?.textContent).toBe(STOPPED_ASK.copy.choose);
    expect(tid('approval-risk')).toHaveTextContent('Chat stopped · Low risk');
    expect(document.querySelector('details')).toBeNull();
    mouse(tid('approval-allow'));
    expect(maybe('approval-undo-line')).toBeNull();
    expect(tid('approval-card')).toHaveAttribute('data-state', 'sent');
  });
});

describe('Medium risk: press, see the whole command, press again', () => {
  it('the first Allow sends nothing; the second names what it lets through, takes no press for a moment, then sends once', () => {
    const { client } = show(MEDIUM);
    mouse(tid('approval-allow'));
    expect(tid('approval-card')).toHaveAttribute('data-state', 'confirm');
    expect(document.querySelector('[data-command]')).toHaveTextContent('pnpm install');
    expect(tid('approval-allow')).toHaveAttribute('data-arming');
    mouse(tid('approval-allow')); // a double click
    expect(answers(client.calls)).toHaveLength(0);
    arm();
    expect(tid('approval-allow')).not.toHaveAttribute('data-arming');
    mouse(tid('approval-allow'));
    expect(answers(client.calls)).toEqual([expect.objectContaining({ decision: 'allow' })]);
    mouse(document.querySelector('[data-testid="approval-allow"]') ?? document.body);
    expect(answers(client.calls)).toHaveLength(1);
  });
  it('Back and Esc close the second step and answer nothing', () => {
    const { client } = show(MEDIUM);
    mouse(tid('approval-allow'));
    mouse(tid('approval-not-now'));
    expect(tid('approval-card')).toHaveAttribute('data-state', 'idle');
    mouse(tid('approval-allow'));
    arm();
    key('Escape');
    expect(tid('approval-card')).toHaveAttribute('data-state', 'idle');
    expect(answers(client.calls)).toHaveLength(0);
  });
  it('key 1 arms the confirm; key 1 again sends, but not as a double-tap inside the arm window', () => {
    const { client } = show(MEDIUM);
    arm();
    key('1');
    expect(tid('approval-card')).toHaveAttribute('data-state', 'confirm');
    key('1');
    expect(answers(client.calls)).toHaveLength(0);
    wait(APPROVALS.armMs + 5);
    key('1');
    expect(answers(client.calls)).toEqual([expect.objectContaining({ decision: 'allow' })]);
  });
  it('key 3 in the second step is Deny, as its button says', () => {
    const { client } = show(MEDIUM);
    arm();
    key('1');
    wait(APPROVALS.armMs + 5);
    key('3');
    expect(answers(client.calls)).toEqual([expect.objectContaining({ decision: 'deny' })]);
  });
});

describe('High risk can never be allowed by one click or one key', () => {
  it('a click on Review opens it and sends nothing; no Always allow anywhere', () => {
    const { client } = show(HIGH);
    expect(maybe('approval-always')).toBeNull();
    mouse(tid('approval-review'));
    expect(tid('approval-card')).toHaveAttribute('data-state', 'review');
    expect(document.querySelector('[data-serious-title]')).toBeNull();
    expect(document.querySelector('[data-hold-hint]')).toHaveTextContent(WORDS.request.holdNote(SERIOUS_APPROVAL.holdMs));
    expect(maybe('approval-always')).toBeNull();
    expect(answers(client.calls)).toHaveLength(0);
  });
  it('key 1 opens Review and never allows, however often it is pressed; key 2 does nothing', () => {
    const { client } = show(HIGH);
    arm();
    key('1');
    expect(tid('approval-hold')).toBeInTheDocument();
    for (let i = 0; i < 4; i += 1) { wait(APPROVALS.armMs + 5); key('1'); }
    key('2');
    expect(answers(client.calls)).toHaveLength(0);
  });
  it('a plain click on Hold to allow, or a half-second press, sends nothing; the full hold allows once', () => {
    const { client } = show(HIGH);
    mouse(tid('approval-review'));
    mouse(tid('approval-hold'));
    fireEvent.pointerDown(tid('approval-hold'), { button: 0 });
    wait(SERIOUS_APPROVAL.holdMs - 200);
    fireEvent.pointerUp(tid('approval-hold'));
    wait(5000);
    expect(answers(client.calls)).toHaveLength(0);
    fireEvent.pointerDown(tid('approval-hold'), { button: 0 });
    wait(SERIOUS_APPROVAL.holdMs + 20);
    expect(answers(client.calls)).toEqual([expect.objectContaining({ decision: 'allow' })]);
    wait(5000);
    expect(answers(client.calls)).toHaveLength(1);
  });
  it('a held (Bypass) request and a judged-Low irreversible command are High too', () => {
    const held = mk('held', 'caution', 'npm publish', { held: { key: 'publish', reason: 'publishes', label: 'Publish' } });
    const { unmount } = show(held);
    expect(tid('approval-card')).toHaveAttribute('data-risk', 'high');
    expect(maybe('approval-allow')).toBeNull();
    unmount();
    show(mk('force', 'safe', 'git reset --hard HEAD~3'));
    expect(tid('approval-card')).toHaveAttribute('data-risk', 'high');
    expect(maybe('approval-allow')).toBeNull();
  });
  it('Not now closes Review and answers nothing; Deny is sent at once', () => {
    const { client } = show(HIGH);
    mouse(tid('approval-review'));
    mouse(tid('approval-not-now'));
    expect(slots()).toEqual(['approval-deny', 'approval-review']);
    mouse(tid('approval-deny'));
    expect(answers(client.calls)).toEqual([expect.objectContaining({ decision: 'deny' })]);
  });
});

describe('a key meant for the message box can never allow anything', () => {
  it.each([['low', LOW], ['medium', MEDIUM], ['high', HIGH], ['none', mk('none2', null)]] as const)('%s: keys typed in the message box do nothing', (_n, p) => {
    const { client } = renderWithIdx(<><textarea aria-label="box" /><ApprovalCard permission={p} variant="full" active /></>);
    const box = screen.getByRole('textbox', { name: 'box' });
    box.focus();
    arm();
    for (const k of ['1', '2', '3', '1', '1']) fireEvent.keyDown(box, { key: k });
    for (const k of ['1', '3']) fireEvent.keyDown(window, { key: k });
    expect(answers(client.calls)).toHaveLength(0);
    expect(tid('approval-card')).toHaveAttribute('data-state', 'idle');
    wait(60_000);
    expect(answers(client.calls)).toHaveLength(0);
  });
  it('a card that appears while you type leaves focus in the box; nothing typed before it counts', () => {
    let showCard: (v: boolean) => void = () => {};
    const Harness = () => { const [on, set] = useState(false); showCard = set; return <><textarea aria-label="box" />{on ? <ApprovalCard permission={LOW} variant="full" active /> : null}</>; };
    const { client } = renderWithIdx(<Harness />);
    const box = screen.getByRole('textbox', { name: 'box' });
    box.focus();
    act(() => showCard(true));
    expect(box).toHaveFocus();
    key('1'); key('3');
    fireEvent.keyDown(box, { key: '1' });
    expect(answers(client.calls)).toHaveLength(0);
  });
  it('keys and keyboard presses in the first moments after the card appears answer nothing (arming)', () => {
    const { client } = show(LOW);
    key('1'); key('3');
    fireEvent.click(tid('approval-deny'), { detail: 0 });
    fireEvent.click(tid('approval-allow'), { detail: 0 });
    expect(answers(client.calls)).toHaveLength(0);
    expect(tid('approval-card')).toHaveAttribute('data-state', 'idle');
  });
  it('an inactive card ignores keys', () => {
    const { client } = show(LOW, 'full', false);
    arm();
    key('1'); key('3');
    expect(answers(client.calls)).toHaveLength(0);
  });
  it('keys do nothing while focus sits in another control', () => {
    const { client } = renderWithIdx(<><button>elsewhere</button><ApprovalCard permission={LOW} variant="full" active /></>);
    arm();
    screen.getByRole('button', { name: 'elsewhere' }).focus();
    fireEvent.keyDown(screen.getByRole('button', { name: 'elsewhere' }), { key: '1' });
    fireEvent.keyDown(window, { key: '3' });
    expect(answers(client.calls)).toHaveLength(0);
  });
  it('Esc never denies', () => {
    const { client } = show(LOW);
    arm();
    key('Escape');
    expect(answers(client.calls)).toHaveLength(0);
  });
});

describe('Deny, Always and the note', () => {
  it('Deny is sent at once, with no undo, and only once', () => {
    const { client } = show(MEDIUM);
    mouse(tid('approval-deny'));
    mouse(document.querySelector('[data-testid="approval-deny"]') ?? document.body);
    expect(answers(client.calls)).toEqual([expect.objectContaining({ decision: 'deny' })]);
    expect(tid('approval-sent')).toHaveTextContent('Denied');
  });
  it('"Say what to do instead" sends the deny with the note; Esc closes the box and denies nothing', () => {
    const { client } = show(MEDIUM);
    mouse(tid('approval-deny-note'));
    const box = screen.getByRole('textbox');
    fireEvent.keyDown(box, { key: 'Escape' });
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(answers(client.calls)).toHaveLength(0);
    mouse(tid('approval-deny-note'));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'use the build script' } });
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });
    const sent = client.calls.find((c) => c.method === 'session.answerPermission')!.params as { decision: string; message: string };
    expect(sent.decision).toBe('deny');
    expect(sent.message).toContain('use the build script');
  });
  it('Always allow is on the full card for Low and Medium, never in the row, never for High', () => {
    const { unmount } = show(MEDIUM);
    expect(tid('approval-always')).toBeInTheDocument();
    unmount();
    const row = show(MEDIUM, 'row');
    expect(maybe('approval-always')).toBeNull();
    row.unmount();
    show(HIGH);
    expect(maybe('approval-always')).toBeNull();
  });
  it('Always allow says what it covers first; only the button of that step grants it, never a key', () => {
    const { client } = show(LOW);
    arm();
    key('2');
    expect(tid('approval-always-step')).toHaveTextContent(WORDS.always.title);
    expect(tid('approval-always-step')).toHaveTextContent(WORDS.always.lasts.chat);
    mouse(tid('approval-always-grant')); // too soon
    arm();
    for (const k of ['1', '2']) key(k);
    expect(answers(client.calls)).toHaveLength(0);
    key('Escape');
    expect(maybe('approval-always-step')).toBeNull();
    mouse(tid('approval-always'));
    arm();
    mouse(tid('approval-always-grant'));
    expect(answers(client.calls)).toEqual([expect.objectContaining({ decision: 'always' })]);
  });
});

describe('an answer that did not go through', () => {
  it('says so and brings the buttons back', async () => {
    const { client } = renderWithIdx(<ApprovalCard permission={MEDIUM} variant="full" active />, { state: { permissions: { s1: [MEDIUM] } } });
    mouse(tid('approval-deny'));
    expect(answers(client.calls)).toHaveLength(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(APPROVAL_FLOW.confirmMs + 50); });
    expect(tid('approval-error')).toHaveTextContent(APPROVAL_FLOW.copy.failed);
    expect(slots()).toEqual(['approval-deny', 'approval-allow']);
  });
});

describe('the row form', () => {
  it('Show all sits in the title row beside the age, and every row has Deny and Allow in the same fixed width', () => {
    const long = `pnpm run ${'very-long-argument '.repeat(20)}`;
    renderWithIdx(<ApprovalCard permission={mk('rowshow', 'caution', long)} variant="row" active />, { state: { sessions: { s1: makeSession({ id: 's1', title: 'Refactor billing' }) } } });
    expect(tid('approval-row-head')).toContainElement(tid('approval-show-all'));
    expect(tid('approval-deny').className).toContain('w-44');
    expect(tid('approval-allow').className).toContain('w-44');
  });
  // ticket 1259: the row's title is the same plain line as the chat card's (one card family).
  it('the row names the request in the same plain title as the chat card', () => {
    renderWithIdx(<ApprovalCard permission={mk('rowpush', 'caution', 'git push origin HEAD')} variant="row" active={false} />, { state: { sessions: { s1: makeSession({ id: 's1', title: 'Push' }) } } });
    expect(document.querySelector('[data-plain-ask]')).toHaveTextContent('Push commits');
  });
  it('shows a plain sentence first, the command folded, and Deny/Allow in one right column', () => {
    const long = `pnpm run ${'very-long-argument '.repeat(20)}`;
    renderWithIdx(<ApprovalCard permission={mk('rowlong', 'caution', long)} variant="row" active={false} />, { state: { sessions: { s1: makeSession({ id: 's1', title: 'Refactor billing' }) } } });
    expect(tid('approval-card')).toHaveAttribute('data-layout', 'two-line');
    expect(tid('approval-row-head')).toHaveTextContent('Refactor billing');
    expect(tid('approval-risk')).toHaveTextContent('Medium risk');
    expect(screen.queryByText('Because rowlong')).toBeNull();
    expect(document.querySelector('[data-plain-ask]')?.textContent).toBe('Run the very-long-argument script');
    expect(screen.getByTestId('approval-command')).toHaveAttribute('data-clamped', 'true');
    const line = document.querySelector('[data-inbox-action-line]');
    expect(line?.className).toContain('grid-cols-[minmax(0,1fr)_auto]');
    expect(line).toContainElement(screen.getByTestId('approval-command'));
    expect(line?.querySelector('[data-testid="approval-actions"]')?.parentElement?.parentElement?.className).toContain('justify-self-end');
    expect(tid('approval-command')).toHaveAttribute('aria-description', long);
    expect(tid('approval-command')).not.toHaveAttribute('title');
    expect(tid('approval-command')).toHaveTextContent(/^pnpm run very-long-argument.*very-long-argument\s*$/);
    mouse(tid('approval-show-all'));
    expect(tid('approval-command')).toHaveAttribute('data-clamped', 'false');
    expect(tid('approval-command')).toHaveTextContent(/pnpm run/);
    expect(screen.getByText(/Because rowlong/)).toBeInTheDocument();
  });
  it('High Review expands the row into the full form in place, with Hold in the right slot', () => {
    show(HIGH, 'row');
    mouse(tid('approval-review'));
    expect(tid('approval-card')).toHaveAttribute('data-variant', 'row');
    expect(slots()).toEqual(['approval-deny', 'approval-hold']);
    expect(document.querySelector('[data-command]')).toHaveTextContent('rm -rf ./build');
  });
  it('a row has no auto-allow countdown text, and its title is the plain line (never "wants to")', () => {
    show({ ...LOW, autoAllowAt: Date.now() + 20_000 }, 'row');
    expect(screen.queryByRole('timer')).toBeNull();
    expect(document.querySelector('[data-headline]')?.textContent).not.toMatch(/wants to/);
  });
});

describe('polish (IDX-1179)', () => {
  it('High review: the title is plain ink, red stays on the consequence and the Hold button, and one short caption replaces the helper', () => {
    show(HIGH);
    mouse(tid('approval-review'));
    expect(document.querySelector('[data-serious-title]')).toBeNull();
    expect(document.querySelector('[data-risk-reason]')!.className).not.toMatch(/error|danger/); // IDX-1183: the reason is plain ink, the chip carries the red
    expect(tid('approval-hold').className).toMatch(/bg-primary/);
    expect(tid('approval-hold').className).not.toMatch(/danger/);
    expect(tid('approval-hold').querySelector('kbd')).not.toBeNull();
    expect(document.querySelector('[data-hold-hint]')).toHaveTextContent(WORDS.request.holdNote(SERIOUS_APPROVAL.holdMs));
    expect(document.querySelector('[data-hold-hint]')).not.toHaveTextContent(SERIOUS_APPROVAL.copy.title);
  });
  it('the hold fill is a transform, never a width', () => {
    show(HIGH);
    mouse(tid('approval-review'));
    const fill = tid('approval-hold').querySelector('span[aria-hidden]') as HTMLElement;
    expect(fill.style.transform).toBe('scaleX(0)');
    expect(fill.style.width).toBe('');
    expect(fill.className).toMatch(/origin-left/);
  });
  it('a raised card with a risk stripe and the risk in words at the top, and quiet secondary actions (design v3)', () => {
    show(MEDIUM);
    const card = tid('approval-card');
    expect(card.className).toMatch(/bg-card/);
    expect(card).toHaveAttribute('data-rail', 'needs');
    expect(card.className).toMatch(/request-card/);
    expect(card).toHaveAttribute('data-stripe', 'medium');
    expect(card).not.toHaveAttribute('data-attn-edge');
    // The word comes first in the card and is never colour alone (icon + word).
    const label = card.querySelector('[data-risk-label]')!;
    expect(label).toHaveTextContent('Medium risk');
    expect(label.querySelector('svg')).not.toBeNull();
    expect(label.compareDocumentPosition(card.querySelector('[data-headline]')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    for (const id of ['approval-always', 'approval-deny-note']) expect(tid(id)).toHaveAttribute('data-variant', 'quiet');
  });
});

describe('shortcut hints', () => {
  it('Allow is 1 and Deny is 3 on their buttons; Always allow (a permanent grant) shows at rest under a rule of its own, away from Allow', () => {
    show(LOW);
    expect(tid('approval-allow').querySelector('kbd')).toHaveTextContent('1');
    expect(tid('approval-always').querySelector('kbd')).toHaveTextContent('2');
    expect(tid('approval-deny').querySelector('kbd')).toHaveTextContent('3');
    // ticket 2004: the chat card shows them at rest; only an Inbox row reveals them on hover.
    expect(tid('approval-secondary')).not.toHaveAttribute('data-reveal');
    expect(tid('approval-actions').contains(tid('approval-always'))).toBe(false);
  });
});

describe('round 2 (ticket 1183): quieter cards, same behaviour', () => {
  it('R2-32: a High risk card has one red mark (the chip): no rail, no state word, no "deletes" tag, no helper line; Review is red words, not a filled button', () => {
    show(HIGH);
    const card = tid('approval-card');
    expect(card).not.toHaveAttribute('data-attn-edge'); // IDX-1218: the rail is gone; red stays on the chip
    expect(maybe('approval-state')).toBeNull();
    expect(card.querySelector('[data-step-tag]')).toBeNull();
    expect(maybe('approval-high-note')).toBeNull();
    expect(tid('approval-risk').className).toMatch(/text-danger-text/);
    expect(tid('approval-risk').getAttribute('aria-description')).toContain(APPROVAL_FLOW.copy.highNote);
    expect(tid('approval-risk')).not.toHaveAttribute('title');
    expect(tid('approval-review')).toHaveAttribute('data-variant', 'danger');
    expect(tid('approval-deny')).toHaveAttribute('data-variant', 'secondary');
    expect(tid('approval-review').querySelector('kbd')).toHaveTextContent('1');
    expect(tid('approval-deny').querySelector('kbd')).toHaveTextContent('3');
    expect(maybe('approval-always')).toBeNull();
    expect(tid('approval-review').className).not.toMatch(/bg-danger/);
    expect(card.className).not.toMatch(/error|danger/);
    // The behaviour is unchanged: Deny left of Review, and a press never allows.
    expect(slots()).toEqual(['approval-deny', 'approval-review']);
  });
  it('R2-31: the Undo line reads "Allowing in 5 s" with Undo and Allow now, and the card never says Needs you', () => {
    show(LOW);
    mouse(tid('approval-allow'));
    expect(tid('approval-undo-line')).toHaveTextContent('Allowing in 5 s');
    expect(tid('approval-send-now')).toHaveTextContent('Allow now');
    expect(tid('approval-card')).not.toHaveTextContent('Needs you');
  });
});

describe('IDX-1183 UX-15: one Deny while the note box is open', () => {
  it('the card\'s own Deny and Allow row is gone while the note form is open, and back after Cancel', () => {
    show(makePermission({ id: 'n1', sessionId: 's1', input: { command: 'pnpm test' }, risk: { level: 'caution', reason: 'x' } }));
    mouse(tid('approval-deny-note'));
    expect(maybe('approval-deny')).toBeNull();
    expect(maybe('approval-allow')).toBeNull();
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape' });
    expect(tid('approval-deny')).toBeInTheDocument();
  });
});

describe('a Low card carries no danger mark; a recursive delete is never Low', () => {
  it('a Low-rated delete shows no red step mark, a Medium one still does', () => {
    // IDX-1212: a recursive delete can no longer be Low on the card (the command raises a Low host rating), so the Low case is a plain one-file delete.
    const low = show(mk('lowrm', 'safe', 'rm a.txt'));
    expect(document.querySelector('[data-risk-chip]')?.getAttribute('data-risk-chip')).toBe('low');
    expect(document.querySelector('[data-step-risk]')).toBeNull();
    low.unmount();
    const raised = show(mk('lowrmrf', 'safe', 'rm -rf build'));
    expect(document.querySelector('[data-risk-chip]')?.getAttribute('data-risk-chip')).toBe('high');
    raised.unmount();
    show(mk('medrm', 'caution', 'rm -rf build'));
    expect(document.querySelector('[data-step-risk]')).not.toBeNull();
  });
});

describe('design v3 (ticket 1259): one card family that cannot be read as chat', () => {
  it('the stripe follows the risk: Low ink, Medium amber, High red, each with its word', () => {
    for (const [p, tier, word] of [[LOW, 'low', 'Low risk'], [MEDIUM, 'medium', 'Medium risk'], [HIGH, 'high', 'High risk']] as const) {
      const r = show(p);
      expect(tid('approval-card')).toHaveAttribute('data-stripe', tier);
      expect(tid('approval-card').querySelector('[data-risk-label]')).toHaveTextContent(word);
      r.unmount();
    }
  });
  it('the command sits in a code well that wraps and scrolls (never cut), with Copy as a quiet icon inside it', () => {
    const long = mk('long', 'caution', `pnpm exec vitest run ${'src/very/long/path/name.test.tsx '.repeat(12)}--reporter=verbose`);
    show(long);
    const well = document.querySelector('[data-code-well], [data-command]')!;
    expect(well.className).toMatch(/bg-well/);
    expect(well.innerHTML).toMatch(/whitespace-pre-wrap/);
    expect(well.innerHTML).toMatch(/code-well|line-clamp/);
    expect(well.textContent).toContain('--reporter=verbose');
    expect(well.querySelector('[data-copy-command]')).not.toBeNull();
  });
  it('one primary answer: Allow on Low and Medium, Review on High (never a one-press Allow); Deny is secondary', () => {
    const a = show(MEDIUM);
    expect(tid('approval-allow')).toHaveAttribute('data-variant', 'primary');
    expect(tid('approval-deny')).toHaveAttribute('data-variant', 'secondary');
    a.unmount();
    show(HIGH);
    expect(maybe('approval-allow')).toBeNull();
    expect(tid('approval-review')).toHaveAttribute('data-variant', 'danger');
  });
});
