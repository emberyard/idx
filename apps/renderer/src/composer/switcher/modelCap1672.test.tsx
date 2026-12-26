import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { MODEL_SWITCHER } from '#config';
import type { AccountUsage, Message } from '../../host/rpc';
import { makeMessage, makeProfile, makeProject, makeSession, textPart } from '../../test/fixtures';
import { createFakeHost } from '../../test/fakeHost';
import { renderWithIdx } from '../../test/render';
import { useAccountMeta } from '../../accounts/meta';
import { AccountChip } from './AccountChip';
import { accountModelCaps, accountReaches, agentGroups, limitShort } from './switcherModel';

// ticket 1672: a cap on ONE model (Fable) must not read as the whole account at its limit; the account row keeps the all-models figure.
const HOUR = 3_600_000;
const dubmate = makeProfile({ id: 'dubmate', label: 'Dubmate', kind: 'claude-subscription' });
const other = makeProfile({ id: 'other', label: 'Other', kind: 'claude-subscription' });
const FABLE = "You've hit your Fable limit · resets Dec 11 at 3:30am (Asia/Calcutta). Switch to another model.";
const at = Date.now() + 3 * 24 * HOUR;
const u: AccountUsage = { accountId: 'dubmate', updatedAt: Date.now(), windows: [{ id: 'seven_day', percent: 73, status: 'allowed', resetsAt: at }, { id: 'seven_day_model_fable', percent: 100, status: 'rejected', resetsAt: at }] };
const notice: Message = makeMessage({ id: 'l1', sessionId: 's1', role: 'system', ts: Date.now() + 1000, parts: [{ type: 'notice', kind: 'limit', title: FABLE, limitStatus: 'rejected', tone: 'warning', accountId: 'dubmate', resetsAt: at }] });
const user1 = makeMessage({ id: 'u1', sessionId: 's1', role: 'user', ts: 1, parts: [textPart('hi')] });
const chats = [{ id: 's1', profileId: 'dubmate', messages: [user1, notice], model: 'fable' }];

beforeEach(() => { act(() => useAccountMeta.setState({ usage: { dubmate: u }, details: {}, loaded: true })); });

describe('ticket 1672: a model-only cap is not an account limit', () => {
  it('accountReaches leaves the account free; accountModelCaps names the model', () => {
    const now = Date.now();
    expect(accountReaches([dubmate], { dubmate: u }, chats, now, 's1').dubmate).toBeNull();
    expect(accountModelCaps([dubmate], { dubmate: u }, chats, now, 's1').dubmate).toMatchObject({ model: 'Fable', resetsAt: at });
    // the account's own report alone (no chat open) says the same
    expect(accountReaches([dubmate], { dubmate: u }, [], now, null).dubmate).toBeNull();
    expect(accountModelCaps([dubmate], { dubmate: u }, [], now, null).dubmate).toMatchObject({ model: 'Fable' });
  });
  it('the picker row keeps the all-models figure, never Limit reached', () => {
    const now = Date.now();
    const reaches = accountReaches([dubmate, other], { dubmate: u }, chats, now, 's1');
    const [row] = agentGroups([dubmate, other], { dubmate: u }, [], now, () => 'T', reaches)[0]!.accounts;
    expect(row!.limit.tone).not.toBe('limited');
    expect(limitShort(row!.limit).text).toBe('Week 27% left');
  });
  it('the account menu shows 27% left and a quiet Fable note, no red Limit reached', async () => {
    const host = createFakeHost();
    renderWithIdx(<AccountChip scope="s1" />, {
      client: host, state: {
        activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, profiles: [dubmate, other],
        projects: { p1: makeProject({ id: 'p1', name: 'x', kind: 'repo', path: '/x' }) },
        sessions: { s1: makeSession({ id: 's1', projectId: 'p1', profileId: 'dubmate', model: 'fable' }) },
        messages: { s1: [user1, notice] },
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: /Dubmate/ }));
    const row = document.querySelector('[data-account-row="dubmate"]');
    expect(row).not.toBeNull();
    expect(row!.textContent).not.toContain(MODEL_SWITCHER.copy.account.reached);
    expect(row!.querySelector('[data-account-model-cap]')?.textContent).toMatch(/^Fable limit reached · resets /);
    expect(row!.querySelector('[data-account-left]')?.textContent).toContain('27%');
  });
});
