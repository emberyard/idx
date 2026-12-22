import { describe, expect, it } from 'vitest';
import { setCalmForTest } from '../store/calmScreen';
import { makeProfile, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { SessionRow } from './SessionRow';

/** ticket 1877: the calmer sidebar row keeps the agent mark, and a failed chat keeps its age. */
const HOUR = 3_600_000;
const row = () => {
  const session = makeSession({ id: 's1', title: 'Export the month', status: 'error', lastEventAt: Date.now() - 2 * HOUR, lastActivityAt: Date.now() - 2 * HOUR });
  renderWithIdx(<SessionRow session={session} active={false} now={Date.now()} onSelect={() => {}} />, {
    state: { profiles: [makeProfile({ id: 'personal' })], sessions: { s1: session }, attention: [{ sessionId: 's1', projectId: session.projectId, kind: 'error', since: Date.now() - 2 * HOUR }] },
  });
  return document.querySelector<HTMLElement>('[data-chat-row="s1"]')!;
};

describe('the chat row with Calmer screen', () => {
  it('On: one slot, the agent mark stays, a failed chat keeps its age', () => {
    setCalmForTest(true);
    const r = row();
    expect(r.querySelector('[data-one-slot]')).not.toBeNull();
    expect(r.querySelector('[data-agent-slot]')).not.toBeNull();
    expect(r.querySelector('[data-failed-age]')?.textContent).toMatch(/^[0-9]+h$/);
  });
  it('Off: the two columns as before', () => {
    setCalmForTest(false);
    const r = row();
    expect(r.querySelector('[data-one-slot]')).toBeNull();
    expect(r.querySelector('[data-failed-age]')).toBeNull();
  });
});
