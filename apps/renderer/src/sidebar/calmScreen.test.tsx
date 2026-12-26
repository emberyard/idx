import { describe, expect, it } from 'vitest';
import { makeProfile, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { SessionRow } from './SessionRow';

/** ticket 1877: the calmer sidebar row keeps the agent mark, and a failed chat says so before its title. */
const HOUR = 3_600_000;
const row = () => {
  const session = makeSession({ id: 's1', title: 'Export the month', status: 'error', lastEventAt: Date.now() - 2 * HOUR, lastActivityAt: Date.now() - 2 * HOUR });
  renderWithIdx(<SessionRow session={session} active={false} now={Date.now()} onSelect={() => {}} />, {
    state: { profiles: [makeProfile({ id: 'personal' })], sessions: { s1: session }, attention: [{ sessionId: 's1', projectId: session.projectId, kind: 'error', since: Date.now() - 2 * HOUR }] },
  });
  return document.querySelector<HTMLElement>('[data-chat-row="s1"]')!;
};

describe('the chat row', () => {
  it('ticket 2030: a failed chat wears its cross in the slot before the title; its age is in the hover text', () => {
    const r = row();
    expect(r.querySelector('[data-mark-slot] [data-row-mark-kind="failed"]')).not.toBeNull();
    expect(r.querySelector('button')).toHaveAttribute('aria-description', expect.stringContaining('Failed'));
    expect(r.querySelector('[data-row-age-rest]')).toBeNull();
  });
});
