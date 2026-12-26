import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { makeProfile, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { usePrefs } from '../theme/prefs';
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
  it('ticket 2053: a quiet chat row says its age at the right; a stored Off takes it away, and the hover text still says when', () => {
    expect(row({}).querySelector('[data-row-meta] [data-age]')).not.toBeNull();
    cleanup();
    usePrefs.getState().update({ sidebarItems: { rowAge: false } });
    expect(row({}).querySelector('[data-age]')).toBeNull();
    expect(screen.getByText('Fix the login page')).toHaveAttribute('aria-description', expect.stringContaining('Last activity'));
  });

  it('ticket 2053: a chat that needs you says Needs you at its right, in place of the time', () => {
    const r = row({ status: 'needs_you' });
    expect(r.querySelector('[data-row-meta] [data-row-mark-kind="needs"]')).toHaveTextContent('Needs you');
    expect(r.querySelector('[data-age]')).toBeNull();
  });

  // ticket 1830: the hover says when the chat was last active; never an excerpt of its last message, and no repeat of a title that fits.
  it('the hover text says when it was last active and never a message excerpt', () => {
    row({ preview: 'Add a remember-me box to the sign in form' });
    const title = screen.getByText('Fix the login page');
    expect(title).toHaveAttribute('aria-description', expect.stringMatching(/^Fix the login page · Last activity (Today|Yesterday) \d\d:\d\d$/));
  });

  it('a working chat hover is still only the last activity', () => {
    row({ status: 'working' });
    expect(screen.getByText('Fix the login page')).toHaveAttribute('aria-description', expect.stringMatching(/^Fix the login page · Last activity /));
  });
});
