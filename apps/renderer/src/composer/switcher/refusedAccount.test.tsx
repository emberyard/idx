import { act, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ACCOUNT_REFUSED, MODEL_SWITCHER } from '#config';
import type { AccountUsage, ModelInfo } from '../../host/rpc';
import { makeMessage, makeProfile, makeProject, makeSession, textPart } from '../../test/fixtures';
import { createFakeHost } from '../../test/fakeHost';
import { renderWithIdx } from '../../test/render';
import { accountRefusal, useAccountMeta } from '../../accounts/meta';
import { Composer } from '../Composer';
import { useSwitcher } from './ModelSwitcher';
import { MODEL_WORD, openAccountList } from '../../test/modelTray';

/** Ticket 1649: an account whose CLI refused the plan shows as not usable with the CLI's own words, never "N% left". */

const C = MODEL_SWITCHER.copy;
const WORDS = "Claude Code can't use your Claude subscription, usually because a payment is past due";
const personal = makeProfile({ id: 'personal', label: 'Personal', kind: 'claude-default' });
const second = makeProfile({ id: 'second', label: 'Second', kind: 'claude-subscription' });
const full = (accountId: string): AccountUsage => ({ accountId, updatedAt: 1, windows: [{ id: 'five_hour', percent: 0, resetsAt: Date.now() + 3_600_000 }] });
const refused = (accountId: string): AccountUsage => ({ ...full(accountId), check: { at: 2, source: 'chat-event', basis: 'measured', ok: false, failure: { kind: ACCOUNT_REFUSED.kind, message: WORDS } } });

beforeEach(() => { act(() => { useAccountMeta.setState({ usage: {}, details: {}, loaded: true }); useSwitcher.getState().close(); }); });

describe('ticket 1649: an account the CLI refused', () => {
  it('accountRefusal reads only the refusal kind of a failed check', () => {
    expect(accountRefusal(refused('second'))).toBe(WORDS);
    expect(accountRefusal(full('second'))).toBeUndefined();
    expect(accountRefusal({ ...full('second'), check: { at: 2, source: 'sdk-usage', basis: 'measured', ok: false, failure: { kind: 'timeout', message: 'x' } } })).toBeUndefined();
    expect(accountRefusal({ ...refused('second'), check: { at: 3, source: 'sdk-usage', basis: 'measured', ok: true } })).toBeUndefined();
  });

  it('the context ring and the account row say Not usable with the CLI\'s words, not "100% left"', async () => {
    useAccountMeta.setState({ usage: { personal: full('personal'), second: refused('second') } });
    const models: ModelInfo[] = [{ value: 'opus', displayName: 'Opus', description: '' } as ModelInfo];
    const state = {
      activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', path: '/w' }) }, profiles: [personal, second],
      activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', model: 'opus', profileId: 'second' }) },
      messages: { s1: [makeMessage({ id: 'u1', sessionId: 's1', role: 'user', ts: 1, parts: [textPart('hi')] })] },
    } as never;
    const { user } = renderWithIdx(<Composer />, { client: createFakeHost({ 'account.models': () => ({ models, source: 'cli' }), 'session.models': () => models } as never), state });
    const word = await screen.findByRole('button', { name: MODEL_WORD });
    expect(word.textContent).not.toMatch(/% left/);
    // ticket 1944: the figure row under a started chat is gone; the context ring holds the plan readout.
    await user.click(screen.getByTestId('context-ring'));
    await vi.waitFor(() => expect(document.querySelector('[data-ring-limits]')).toHaveTextContent(ACCOUNT_REFUSED.hover(second.label, WORDS)));
    expect(document.querySelector('[data-ring-limits]')!.textContent).not.toMatch(/% left/);
    await user.keyboard('{Escape}');
    const menu = await openAccountList(user);
    const row = within(menu).getByRole('radio', { name: /^Second/ });
    expect(row.querySelector('[data-account-left]')!.textContent).toBe(`${ACCOUNT_REFUSED.short} · ${WORDS}`);
    expect(row.querySelector('[data-account-bar]')).toBeNull();
    expect(within(menu).getByRole('radio', { name: /^Personal/ }).textContent).toMatch(/100% left/);
  });
});
