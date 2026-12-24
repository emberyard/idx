import { screen, waitFor, within } from '@testing-library/react';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { COMPOSER_PICKERS } from '@idx/protocol/config-pickers';
import { AntigravityStart } from '../../antigravity/AntigravityChat';
import { TerminalDraftStart } from '../../app/TerminalDraftStart';
import { useAccountMeta } from '../../accounts/meta';
import type { ModelInfo } from '../../host/rpc';
import { createFakeHost } from '../../test/fakeHost';
import { makeMessage, makeProfile, makeProject, makeSession, textPart } from '../../test/fixtures';
import { renderWithIdx } from '../../test/render';
import { sanitizePrefs, usePrefs } from '../../theme/prefs';
import { Composer } from '../Composer';
import { useSwitcher } from '../switcher/ModelSwitcher';
import { usePickers } from './pickerState';

/** ticket 1707: one composer row for every harness, the figures above the box, the narrow merge and the hand-off entries. */

let width: number | null = null;
vi.mock('../../lib/useElementWidth', async (orig) => ({ ...(await orig<typeof import('../../lib/useElementWidth')>()), useElementWidth: () => width }));

const K = COMPOSER_PICKERS.copy;
const SLOTS = ['plus', 'mode', 'harness', 'account', 'model', 'effort', 'mic', 'send'];
const CLAUDE: ModelInfo[] = [{ value: 'opus', displayName: 'Opus', description: '', supportsEffort: true, effortLevels: ['low', 'high'] } as ModelInfo];

const personal = makeProfile({ id: 'personal', label: 'Personal' });
const work = makeProfile({ id: 'work', label: 'Work', kind: 'claude-subscription' });
const gem = makeProfile({ id: 'gem', label: 'Gemini', provider: 'gemini', kind: 'gemini-default' });
const grok = makeProfile({ id: 'grok', label: 'Grok', provider: 'grok', kind: 'grok-default' });
const cur = makeProfile({ id: 'cur', label: 'Cursor', provider: 'cursor', kind: 'cursor-default' });
const agy = makeProfile({ id: 'agy', label: 'Antigravity', provider: 'gemini', kind: 'antigravity-default' });
const ALL = [personal, work, gem, agy, grok, cur];

const host = () => createFakeHost({ 'account.models': () => ({ models: CLAUDE, source: 'cli' }), 'session.models': () => CLAUDE } as never);
const draft = (profileId: string, extra: Record<string, unknown> = {}) => ({
  activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', path: '/work/p1' }) }, profiles: ALL, activeSessionByProject: { p1: null },
  draft: { model: null, mode: 'ask', profileId, ...extra },
}) as never;
const started = () => ({
  activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', path: '/work/p1' }) }, profiles: ALL, activeSessionByProject: { p1: 's1' },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', model: 'opus', profileId: 'personal', kind: 'claude' } as never) },
  messages: { s1: [makeMessage({ id: 'u1', sessionId: 's1', role: 'user', ts: 1, parts: [textPart('hi')] })] },
}) as never;
const slotOrder = () => Array.from(document.querySelectorAll<HTMLElement>('[data-slot]')).map((e) => e.dataset.slot).filter((s): s is string => SLOTS.includes(s ?? ''));

beforeEach(() => {
  width = null;
  usePrefs.setState(sanitizePrefs({}));
  act(() => { useAccountMeta.setState({ usage: {}, details: {}, loaded: true }); useSwitcher.getState().close(); usePickers.getState().close(); });
});
afterEach(() => { width = null; });

describe('ticket 1707: one composer row for every harness', () => {
  it('walks every harness: plus, mode, then Harness · Account · Model · Effort, then the mic and Send, in the same order', async () => {
    const seen: Record<string, string[]> = {};
    for (const [id, surface] of [['personal', 'chat'], ['gem', 'chat'], ['grok', 'chat'], ['cur', 'chat'], ['agy', 'agy'], ['personal', 'terminal']] as const) {
      const ui = surface === 'agy' ? <AntigravityStart /> : surface === 'terminal' ? <TerminalDraftStart /> : <Composer />;
      const r = renderWithIdx(ui, { client: host(), state: draft(id, surface === 'terminal' ? { surface: 'terminal' } : {}) });
      await waitFor(() => expect(slotOrder()).toContain('effort'));
      seen[`${id}/${surface}`] = slotOrder();
      r.unmount();
    }
    for (const [key, order] of Object.entries(seen)) expect([{ key, order: SLOTS }, { key, order: SLOTS.filter((x) => x !== 'account') }]).toContainEqual({ key, order }); // ticket 1824: a sole account named like its harness (Gemini) leaves the account word out
  });

  it('the picker words carry no usage text', async () => {
    act(() => useAccountMeta.setState({ usage: { personal: { accountId: 'personal', updatedAt: Date.now(), windows: [{ id: 'five_hour', percent: 40, resetsAt: Date.now() + 3_600_000, at: Date.now() }] } } } as never));
    renderWithIdx(<Composer />, { client: host(), state: draft('personal') });
    const words = await screen.findByRole('group', { name: K.group });
    await waitFor(() => expect(document.querySelector('[data-figure="plan"]')).toHaveAttribute('data-known'));
    expect(words.textContent).not.toMatch(/%|left/);
  });
});

describe('ticket 1707: a started chat hands off from the Harness and Account pickers', () => {
  // ticket 1830: each menu holds only what belongs to it (no repeated Hand off block).
  it('the Agent picker ends with Continue with another agent and has no Move to another account', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host(), state: started() });
    await user.click(await screen.findByRole('button', { name: /^Agent: / }));
    const cont = await screen.findByTestId('hand-off-continue');
    expect(cont).toHaveTextContent(K.continueElsewhere);
    expect(cont).not.toBeDisabled();
    expect(screen.queryByTestId('hand-off-move')).toBeNull();
  });

  it('the Account picker ends with Move to another account and has no Continue with another agent', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host(), state: started() });
    await user.click(await screen.findByRole('button', { name: /^Account: / }));
    const move = await screen.findByTestId('hand-off-move');
    expect(move).toHaveTextContent(K.moveAccount);
    expect(move).not.toBeDisabled(); // a second Claude account (Work) is there to move to
    expect(screen.queryByTestId('hand-off-continue')).toBeNull();
  });

  it('Continue with another agent opens the hand-off list', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host(), state: started() });
    await user.click(await screen.findByRole('button', { name: /^Agent: / }));
    await user.click(await screen.findByTestId('hand-off-continue'));
    await waitFor(() => expect(useSwitcher.getState()).toMatchObject({ handoff: true }));
  });
});
