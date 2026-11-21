import { act, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { resetUsageAnnouncements, useAccountMeta } from '../accounts/meta';
import { UsageWarning } from '../accounts/UsageWarning';
import { Composer } from '../composer/Composer';
import { makeMessage, makeProfile, makeProject, makeSession, textPart } from '../test/fixtures';
import { CLI_MARK } from '#config';
import { repeatedTexts } from '../test/repeats';
import { renderWithIdx } from '../test/render';
import { LimitBanner } from './ChatStatus';
import { SessionHeader } from './SessionHeader';

/**
 * IDX-230: each fact is shown once in the chat view's chrome. These fail when the limit notice, the model, the account or
 * the project name comes back in a second place (they did in v0.1.25: banner + calm line, header + composer chips).
 */
const limit = (title: string, limitStatus: string) => makeMessage({ id: 'l1', sessionId: 's1', role: 'system', parts: [{ type: 'notice', kind: 'limit', title, limitStatus: limitStatus as never, tone: 'warning', resetsAt: Date.now() + 3 * 3600_000 }] });
const base = (messages: ReturnType<typeof makeMessage>[]) => ({
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' },
  projects: { p1: makeProject({ id: 'p1', name: 'finance', kind: 'repo', path: '/Users/r/finance' }) },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', title: 'Q4 budget', providerSessionId: 'prov', profileId: 'personal' }) },
  profiles: [makeProfile({ id: 'personal', label: 'Personal' })],
  messages: { s1: [makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('hi')] }), ...messages] },
});

afterEach(() => { resetUsageAnnouncements(); useAccountMeta.setState({ details: {}, usage: {}, loaded: false }); });

describe('IDX-230: nothing is said twice', () => {
  it('a weekly-limit WARNING shows once (the calm line), not also as the orange banner', () => {
    resetUsageAnnouncements();
    useAccountMeta.setState({ usage: { personal: { accountId: 'personal', updatedAt: Date.now(), windows: [{ id: 'seven_day', percent: 70, resetsAt: Date.now() + 3 * 3600_000 }] } } });
    const view = renderWithIdx(<><LimitBanner sessionId="s1" /><UsageWarning profileId="personal" sessionId="s1" /></>,
      { state: base([limit('Approaching your weekly limit · 77% used', 'allowed_warning')]) });
    act(() => useAccountMeta.setState({ usage: { personal: { accountId: 'personal', updatedAt: Date.now(), windows: [{ id: 'seven_day', percent: 96, resetsAt: Date.now() + 3 * 3600_000 }] } } }));
    const { container } = view;
    expect(screen.getAllByText(/Approaching your weekly limit/)).toHaveLength(1);
    expect(screen.getByTestId('usage-warning')).not.toHaveTextContent(/\d+%/);
    expect(screen.queryByText(/77%/)).toBeNull();
    expect(screen.queryByTestId('limit-banner')).toBeNull();
    expect(repeatedTexts(container)).toEqual([]);
  });
  it('a REACHED limit shows once too (the banner with Continue with another account; the line stays quiet)', () => {
    const { container } = renderWithIdx(<><LimitBanner sessionId="s1" /><UsageWarning profileId="personal" sessionId="s1" /></>,
      { state: base([limit('Usage limit reached · weekly limit', 'rejected')]) });
    expect(screen.getAllByText(/Claude Personal hit its limit, resets at/)).toHaveLength(1);
    expect(repeatedTexts(container)).toEqual([]);
  });
  it('the chat header and the composer do not repeat the title, project, model or account', () => {
    const { container } = renderWithIdx(<><SessionHeader /><Composer /></>, { state: base([makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', parts: [textPart('ok')] })]) });
    // Ticket 793: the header names the CLI in words and the composer chip keeps that name. That pair is the CLI, not the title, project, model or account.
    const cliNamed = new Set(Object.values(CLI_MARK.products));
    expect(repeatedTexts(container).filter((row) => !cliNamed.has(row.replace(/ x\d+$/, '')))).toEqual([]);
    expect(screen.queryByTestId('model-chip')).toBeNull();
    expect(screen.queryByTestId('account-chip')).toBeNull();
  });
  it('the repeat detector itself catches a repeat and ignores hidden text', () => {
    const { container } = renderWithIdx(<div><span>Personal · Max</span><span>Personal · Max</span><span className="sr-only">Heard once</span><span aria-hidden>Heard once</span></div>);
    expect(repeatedTexts(container)).toEqual(['Personal · Max x2']);
  });
});
