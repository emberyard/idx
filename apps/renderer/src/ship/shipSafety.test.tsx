import { REVIEW, shipDecision, type ShipActionId, type ShipContext } from '@idx/protocol/config-review';
import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SERIOUS_APPROVAL } from '@idx/protocol/config-approval-card';
import { renderWithIdx } from '../test/render';
import { ShipConfirm } from './ShipConfirm';
import { resetShipStore } from './shipStore';

/** ticket 1166 (lane E): the table of section 7, walked. Every confirmation comes from `shipDecision`; the interface writes no level. */
type Row = { action: ShipActionId; ctx: ShipContext; risk: 'low' | 'medium' | 'high'; why: string };
const ROWS: Row[] = [
  { action: 'commit', ctx: {}, risk: 'low', why: 'commit on a chat copy' },
  { action: 'commit', ctx: { 'protected-branch': true }, risk: 'medium', why: 'commit on a protected branch' },
  { action: 'commit', ctx: { 'secret-finding': true }, risk: 'high', why: 'a secret finding' },
  { action: 'commit', ctx: { 'protected-branch': true, 'secret-finding': true }, risk: 'high', why: 'protected and a secret: the higher wins' },
  { action: 'push', ctx: {}, risk: 'medium', why: 'push' },
  { action: 'open-pr', ctx: {}, risk: 'medium', why: 'open a PR in a private repository' },
  { action: 'open-pr', ctx: { 'public-repo': true }, risk: 'high', why: 'open a PR in a public repository' },
  { action: 'rerun-checks', ctx: {}, risk: 'medium', why: 're-run failed checks' },
  { action: 'send-failure', ctx: { sendNumber: 1 }, risk: 'low', why: 'first send' },
  { action: 'send-failure', ctx: { sendNumber: 2 }, risk: 'low', why: 'second send' },
  { action: 'send-failure', ctx: { sendNumber: 3 }, risk: 'medium', why: 'third send' },
  { action: 'undo-turn', ctx: {}, risk: 'medium', why: 'undo a turn' },
  { action: 'agent-push-held', ctx: {}, risk: 'high', why: 'the agent pushes during a fix' },
];

beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true }); });
afterEach(() => { vi.useRealTimers(); resetShipStore(); });

function mount(row: Row, onConfirm: () => Promise<unknown>) {
  return renderWithIdx(<ShipConfirm id={`t:${row.why}`} sessionId="s1" action={row.action} ctx={row.ctx} headline="Headline" label="Do it" detail={<p data-testid="exact">the exact command</p>} onConfirm={onConfirm} onNotNow={() => undefined} />);
}
const press = async (): Promise<void> => { await act(async () => { await vi.advanceTimersByTimeAsync(600); }); fireEvent.click(screen.getByTestId(screen.queryByTestId('approval-review') ? 'approval-review' : 'approval-allow'), { detail: 1 }); await act(async () => { await vi.advanceTimersByTimeAsync(0); }); };

describe('ship safety table (spec section 7)', () => {
  it('the table in the protocol config matches what the confirmation shows for every action and situation', () => {
    for (const row of ROWS) {
      const d = shipDecision(row.action, row.ctx);
      expect(d.risk, row.why).toBe(row.risk);
    }
    // every action of the spec's table is a row of the config
    for (const a of REVIEW.safetyOrder) expect(REVIEW.safety[a], a).toBeDefined();
  });

  for (const row of ROWS.filter((r) => r.risk !== 'high')) {
    it(`${row.why}: ${row.risk} risk shows the card's own risk word and ${row.risk === 'low' ? 'one press runs it' : 'needs two presses'}`, async () => {
      const run = vi.fn(() => Promise.resolve());
      mount(row, run);
      expect(screen.getByTestId('ship-confirm')).toHaveAttribute('data-risk', row.risk);
      if (row.risk !== 'low') expect(screen.getByTestId('approval-risk')).toHaveTextContent(`${row.risk === 'medium' ? 'Medium' : 'High'} risk`);
      expect(run).not.toHaveBeenCalled(); // nothing runs from a render
      await press();
      if (row.risk === 'low') { expect(run).toHaveBeenCalledTimes(1); return; }
      expect(run).not.toHaveBeenCalled(); // the first press only shows the whole command
      expect(screen.getByTestId('exact')).toBeInTheDocument();
      expect(screen.getByTestId('approval-confirm')).toHaveTextContent('Allow this?');
      await press();
      expect(run).toHaveBeenCalledTimes(1);
    });
  }

  for (const row of ROWS.filter((r) => r.risk === 'high')) {
    it(`${row.why}: High risk is Review, then a hold; a press can never run it`, async () => {
      const run = vi.fn(() => Promise.resolve());
      mount(row, run);
      expect(screen.getByTestId('ship-confirm')).toHaveAttribute('data-risk', 'high');
      expect(screen.getByTestId('approval-review')).toHaveTextContent(SERIOUS_APPROVAL.copy.review);
      await press();
      expect(run).not.toHaveBeenCalled();
      expect(screen.getByTestId('approval-hold')).toBeInTheDocument();
      // letting go early sends nothing
      fireEvent.pointerDown(screen.getByTestId('approval-hold'), { button: 0 });
      await act(async () => { await vi.advanceTimersByTimeAsync(400); });
      fireEvent.pointerUp(screen.getByTestId('approval-hold'));
      await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
      expect(run).not.toHaveBeenCalled();
      fireEvent.pointerDown(screen.getByTestId('approval-hold'), { button: 0 });
      await act(async () => { await vi.advanceTimersByTimeAsync(SERIOUS_APPROVAL.holdMs + 50); });
      expect(run).toHaveBeenCalledTimes(1);
    });
  }

  it('Bypass changes none of it: owner actions take no permission mode (Decision 13)', () => {
    expect(REVIEW.bypassChangesOwnerActions).toBe(false);
    for (const row of ROWS) expect(shipDecision(row.action, row.ctx)).toEqual(shipDecision(row.action, { ...row.ctx }));
    // a chat in Bypass renders the same confirm
    const { unmount } = renderWithIdx(<ShipConfirm id="b" sessionId="s1" action="open-pr" headline="h" label="l" onConfirm={() => Promise.resolve()} onNotNow={() => undefined} />, { state: { sessions: { s1: { id: 's1', projectId: 'p', permissionMode: 'bypass' } as never } } });
    expect(screen.getByTestId('ship-confirm')).toHaveAttribute('data-risk', 'medium');
    unmount();
  });

  it('the confirm is drawn with the approval card: its slots, ids and Not now left of the answer', () => {
    mount({ action: 'open-pr', ctx: {}, risk: 'medium', why: 'frame' }, () => Promise.resolve());
    const actions = screen.getByTestId('approval-actions');
    const kids = [...actions.querySelectorAll('button')].map((b) => b.getAttribute('data-testid'));
    expect(kids).toEqual(['approval-not-now', 'approval-allow']); // Not now is left of Allow, never the other way round
    expect(document.querySelector('[data-attn-edge]')).not.toBeNull(); // IDX-1191: the shared card carries the attn rail
  });

  it('no component of the ship flow writes a risk level of its own', async () => {
    const files = import.meta.glob(['./*.tsx', '!./*.test.tsx'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
    for (const [path, src] of Object.entries(files)) {
      expect(/\btier=(?:"|\{\s*['"`])/.test(src), `${path} passes a literal tier`).toBe(false);
      expect(/data-risk=["']/.test(src), `${path} writes a literal data-risk`).toBe(false);
      expect(/risk:\s*['"](low|medium|high)['"]/.test(src), `${path} writes a literal risk`).toBe(false);
    }
  });
});
