import { screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { makeProfile, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { usePrefs } from '../theme/prefs';
import { setItemShown } from './layout';
import { SessionRow } from './SessionRow';

/** ticket 1496 (H1): a chat row says, at rest, when something was last said in it; its hover text says when exactly and where it stands. */
const HOUR = 3_600_000;
const row = (o: Parameters<typeof makeSession>[0]) => {
  const now = Date.now();
  const session = makeSession({ id: 's1', title: 'Fix the login page', lastEventAt: now - 3 * HOUR, lastActivityAt: now - 3 * HOUR, ...o });
  renderWithIdx(<SessionRow session={session} active={false} now={now} onSelect={() => {}} />, {
    state: { profiles: [makeProfile({ id: 'personal' })], sessions: { s1: session } },
  });
  return document.querySelector('[data-chat-row="s1"]') as HTMLElement;
};

afterEach(() => usePrefs.getState().update({ sidebarItems: {} }));

describe('ticket 1496 H1: time and where it stands on a chat row', () => {
  it('an idle chat shows its age at rest at the right edge', () => {
    const r = row({});
    const rest = r.querySelector('[data-row-age-rest]');
    expect(rest).not.toBeNull();
    expect(rest).toHaveTextContent('3h');
    // ticket 1757: it stays in the fixed R1 column; the hover actions overlay that column and the age fades beneath them.
    expect(rest!.closest('[data-r1]')).not.toBeNull();
  });

  it('ticket 1748: a chat that needs you keeps its state mark (at the right) and says why at the right (Approve, Question, Plan) in the place of its time', () => {
    const r = row({ status: 'needs_you' });
    expect(r.querySelector('[data-action-mark] [data-row-mark-kind]')).not.toBeNull();
    expect(r.querySelector('[data-row-reason]')).toHaveAttribute('data-row-reason', 'question'); // the word is the mark's hover text (ticket 1757)
    expect(r.querySelector('[data-r1] [data-row-age-rest]')).not.toBeNull();
  });

  it('Settings ▸ Chat list ▸ Time on chat rows Off hides it', () => {
    setItemShown('rowAge', false);
    expect(row({}).querySelector('[data-row-age-rest]')).toBeNull();
  });

  // ticket 1830: the hover says when the chat was last active; never an excerpt of its last message, and no repeat of a title that fits.
  it('the hover text says when it was last active and never a message excerpt', () => {
    row({ preview: 'Add a remember-me box to the sign in form' });
    const title = screen.getByText('Fix the login page');
    expect(title).toHaveAttribute('aria-description', expect.stringMatching(/^Last activity (Today|Yesterday) \d\d:\d\d$/));
  });

  it('a working chat hover is still only the last activity', () => {
    row({ status: 'working' });
    expect(screen.getByText('Fix the login page')).toHaveAttribute('aria-description', expect.stringMatching(/^Last activity /));
  });
});
