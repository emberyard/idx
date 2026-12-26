import { act, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { APPROVALS } from '#config';
import { APPROVAL_FLOW, SERIOUS_APPROVAL } from '@idx/protocol/config-approval-card';
import { makePermission } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { PermissionCard } from '../chat/PermissionCard';
import { ApprovalCard } from './ApprovalCard';
import { resetPending } from './pending';
import type { Permission } from '../host/rpc';

/**
 * ticket 1164 (wave 3, lane K1): THE APPROVAL LOCK. Written before any edit of the desktop chat and approval screens and it must pass UNCHANGED after
 * them. The kit move is presentation only, so this records what a person (or a screen reader) can rely on: the order and words of every answer button,
 * which element is focused, which host call each button makes (and that nothing goes out before its window), the High-risk hold time, the Undo window,
 * and that the answer row's slots do not move. If one of these has to change, the change is not a kit move: stop and ask the owner.
 */
const mk = (id: string, level: 'safe' | 'caution' | 'serious' | null, command: string, extra: Partial<Permission> = {}): Permission =>
  makePermission({ id, sessionId: 's1', tool: 'Bash', input: { command }, ...(level ? { risk: { level, reason: `Because ${id}` } } : {}), ...extra });
const LOW = mk('low', 'safe', 'pnpm test');
const MEDIUM = mk('medium', 'caution', 'git push origin feat/resize');
const HIGH = mk('high', 'serious', 'rm -rf ~/Documents/archive');
const BYPASS_HELD = mk('held', 'caution', 'npm publish', { held: { key: 'publish', reason: 'publishes', label: 'Publish' } });
const PLAN = makePermission({ id: 'plan1', sessionId: 's1', tool: 'ExitPlanMode', input: { plan: '# Plan\n\n1. one' }, allowAlways: true });
const QUESTION = makePermission({
  id: 'q1', sessionId: 's1', tool: 'AskUserQuestion', isQuestion: true, allowAlways: false,
  input: { questions: [{ question: 'Which format?', header: 'Format', multiSelect: false, options: [{ label: 'Summary', description: 'Brief' }, { label: 'Detailed', description: 'Long' }] }] },
});

const tid = (id: string) => screen.getByTestId(id);
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
const mouse = (el: HTMLElement) => fireEvent.click(el, { detail: 1 });
const answers = (calls: { method: string; params: unknown }[]) => calls.filter((c) => c.method === 'session.answerPermission').map((c) => (c.params as { decision: string }).decision);
/** The answer buttons of a card, in DOM order, as a person (and VoiceOver) meets them: word, then the testid slot. */
const buttons = (root: HTMLElement) => [...root.querySelectorAll('button')].filter((b) => !b.closest('[data-command]')).map((b) => `${(b.textContent ?? '').replace(/\s+\d$/, '').trim()}|${b.getAttribute('data-testid') ?? ''}|${b.disabled ? 'disabled' : 'enabled'}`);

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { resetPending(); vi.useRealTimers(); });

describe('approval lock: order, words and slots of every answer button', () => {
  it('Low, Medium, High (full and row): Deny first, then Allow / Allow / Review rightmost', () => {
    const seen: Record<string, string[]> = {};
    for (const [name, p] of [['low', LOW], ['medium', MEDIUM], ['high', HIGH], ['unrated', mk('none', null, 'ls')]] as const) {
      for (const variant of ['full', 'row'] as const) {
        const { unmount } = renderWithIdx(<ApprovalCard permission={p} variant={variant} active />);
        seen[`${name}-${variant}`] = buttons(tid('approval-actions'));
        unmount();
      }
    }
    expect(seen).toEqual({
      'low-full': ['Deny|approval-deny|enabled', 'Allow|approval-allow|enabled'],
      'low-row': ['Deny|approval-deny|enabled', 'Allow|approval-allow|enabled'],
      'medium-full': ['Deny|approval-deny|enabled', 'Allow…|approval-allow|enabled'],
      'medium-row': ['Deny|approval-deny|enabled', 'Allow…|approval-allow|enabled'],
      'high-full': ['Deny|approval-deny|enabled', 'Review|approval-review|enabled'],
      'high-row': ['Deny|approval-deny|enabled', 'Review|approval-review|enabled'],
      'unrated-full': ['Deny|approval-deny|enabled', 'Allow…|approval-allow|enabled'],
      'unrated-row': ['Deny|approval-deny|enabled', 'Allow…|approval-allow|enabled'],
    });
  });
  it('Bypass held kinds are High: no Allow, Review rightmost', () => {
    renderWithIdx(<ApprovalCard permission={BYPASS_HELD} variant="full" active />);
    expect(tid('approval-card')).toHaveAttribute('data-risk', 'high');
    expect(buttons(tid('approval-actions'))).toEqual(['Deny|approval-deny|enabled', 'Review|approval-review|enabled']);
  });
  it('the Medium second step is Deny / a named Allow (owner, 25 Dec, ticket 2032) and the High review is Deny / Hold to allow', () => {
    const m = renderWithIdx(<ApprovalCard permission={MEDIUM} variant="full" active />);
    mouse(tid('approval-allow'));
    expect(buttons(tid('approval-actions'))).toEqual(['Deny|approval-deny|enabled', 'Allow, use the network|approval-allow|enabled']);
    m.unmount();
    renderWithIdx(<ApprovalCard permission={HIGH} variant="full" active />);
    mouse(tid('approval-review'));
    expect(buttons(tid('approval-actions'))).toEqual(['Deny|approval-deny|enabled', expect.stringMatching(/^Hold to allow\|approval-hold\|/)]);
  });
  it('plan and question cards (chat wrapper): choices in order, never Always on a plan, no Deny on a question', () => {
    const p = renderWithIdx(<PermissionCard permission={PLAN} active />);
    const planCard = screen.getByRole('group', { name: 'Plan' });
    const planWords = buttons(planCard).map((b) => b.split('|')[0] ?? '');
    expect(planWords.findIndex((w) => /^Allow edits$/.test(w))).toBeLessThan(planWords.findIndex((w) => /^Ask first$/.test(w)));
    expect(planWords.findIndex((w) => /Ask first/.test(w))).toBeLessThan(planWords.findIndex((w) => /Keep planning/.test(w)));
    expect(planWords.some((w) => /Always/.test(w))).toBe(false);
    p.unmount();
    renderWithIdx(<PermissionCard permission={QUESTION} active />);
    const q = screen.getByRole('group', { name: 'Question' });
    expect(within(q).queryByRole('button', { name: /^Deny/ })).toBeNull();
    expect(within(q).queryByRole('button', { name: /Always/ })).toBeNull();
  });
});

describe('approval lock: focus, handlers and windows', () => {
  it('a new card never takes focus onto an answer button', () => {
    renderWithIdx(<ApprovalCard permission={LOW} variant="full" active />);
    expect(document.activeElement?.tagName).not.toBe('BUTTON');
  });
  it('Deny is answered at once with "deny"; Allow on Low waits exactly APPROVAL_FLOW.undoMs; Undo sends nothing', () => {
    const a = renderWithIdx(<ApprovalCard permission={MEDIUM} variant="full" active />);
    mouse(tid('approval-deny'));
    expect(answers(a.client.calls)).toEqual(['deny']);
    a.unmount();
    resetPending();
    const b = renderWithIdx(<ApprovalCard permission={LOW} variant="full" active />);
    mouse(tid('approval-allow'));
    expect(answers(b.client.calls)).toEqual([]);
    wait(APPROVAL_FLOW.undoMs - 100);
    expect(answers(b.client.calls)).toEqual([]);
    wait(150);
    expect(answers(b.client.calls)).toEqual(['allow']);
    b.unmount();
    resetPending();
    const c = renderWithIdx(<ApprovalCard permission={LOW} variant="full" active />);
    mouse(tid('approval-allow'));
    mouse(tid('approval-undo'));
    wait(60_000);
    expect(answers(c.client.calls)).toEqual([]);
  });
  it('Medium needs a second press; High never allows by a click and needs the full hold', () => {
    const m = renderWithIdx(<ApprovalCard permission={MEDIUM} variant="full" active />);
    mouse(tid('approval-allow'));
    expect(answers(m.client.calls)).toEqual([]);
    mouse(tid('approval-allow'));
    expect(answers(m.client.calls)).toEqual([]);
    wait(APPROVALS.armMs + 5);
    mouse(tid('approval-allow'));
    expect(answers(m.client.calls)).toEqual(['allow']);
    m.unmount();
    resetPending();
    const h = renderWithIdx(<ApprovalCard permission={HIGH} variant="full" active />);
    mouse(tid('approval-review'));
    mouse(tid('approval-hold'));
    expect(answers(h.client.calls)).toEqual([]);
    fireEvent.pointerDown(tid('approval-hold'), { button: 0 });
    wait(SERIOUS_APPROVAL.holdMs - 50);
    expect(answers(h.client.calls)).toEqual([]);
    wait(100);
    expect(answers(h.client.calls)).toEqual(['allow']);
  });
  it('the numbers behind it are the configured ones', () => {
    expect(typeof APPROVALS.armMs).toBe('number');
    expect({ hold: SERIOUS_APPROVAL.holdMs, undo: APPROVAL_FLOW.undoMs, arm: APPROVALS.armMs }).toMatchInlineSnapshot(`
      {
        "arm": 700,
        "hold": 1200,
        "undo": 5000,
      }
    `);
  });
});
