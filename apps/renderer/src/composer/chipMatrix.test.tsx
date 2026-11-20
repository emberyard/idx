import { CLI_CHIP, MODELS, permissionModeInfo } from '#config';
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { Composer } from './Composer';
import { modelLabel } from './models';

/** ticket 166: every chip, in a draft and in a started chat, for Claude and for Gemini: value shown and why it is (not) editable. */
const B = MODELS.gemini.brands[0]![0];
const CLAUDE_LIST = [
  { value: 'default', displayName: 'Default (recommended)', resolvedModel: 'fam-a-5-5', isDefault: true },
  { value: 'fam-a', displayName: 'Fam A 5.5', resolvedModel: 'fam-a-5-5' },
  { value: 'fam-b-4-6', displayName: 'Fam B 4.6' },
];
const GEMINI_LIST = [{ value: MODELS.autoAlias, displayName: 'Auto' }, { value: `${B}-3.8-flash`, displayName: `${B}-3.8-flash` }, { value: `${B}-3.1-pro-preview`, displayName: `${B}-3.1-pro-preview` }];
const profiles = [makeProfile({ id: 'personal', label: 'Personal' }), makeProfile({ id: 'gem', label: 'Gem', provider: 'gemini', kind: 'gemini-default' })];

function render(agent: 'claude' | 'gemini', phase: 'draft' | 'started', mode: 'ask' | 'plan' = 'plan') {
  const profileId = agent === 'claude' ? 'personal' : 'gem';
  const model = agent === 'claude' ? 'fam-b-4-6' : `${B}-3.8-flash`;
  const client = createFakeHost({
    'account.models': (p: { id: string }) => ({ models: p.id === 'gem' ? GEMINI_LIST : CLAUDE_LIST, source: 'cli' }),
    'session.models': () => (agent === 'claude' ? CLAUDE_LIST : GEMINI_LIST),
  });
  return renderWithIdx(<Composer />, { client, state: {
    activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', path: '/work/idx' }) }, profiles,
    activeSessionByProject: { p1: phase === 'started' ? 's1' : null },
    sessions: phase === 'started' ? { s1: makeSession({ id: 's1', projectId: 'p1', kind: agent, profileId, model, permissionMode: mode }) } : {},
    draft: { model, mode, profileId },
  } });
}

describe('ticket 166: chip matrix (draft vs started x Claude vs Gemini)', () => {
  for (const agent of ['claude', 'gemini'] as const) {
    for (const phase of ['draft', 'started'] as const) {
      describe(`${phase} ${agent} chat`, () => {
        const modelLabel = agent === 'claude' ? 'Fam B 4.6' : 'Gemini 3.8 Flash';
        const accountLabel = agent === 'claude' ? 'Claude' : 'Gemini';
        it('shows the real model, mode and account, never blank', async () => {
          render(agent, phase);
          expect(await screen.findByRole('button', { name: `Model: ${modelLabel}` })).toBeEnabled();
          expect(screen.getByRole('button', { name: `Mode: ${permissionModeInfo('plan').label}` })).toBeEnabled();
          // A started chat names its CLI in the header: the locked chip is gone from the box (IDX-1162).
          const chip = screen.queryByRole('button', { name: `${CLI_CHIP.ariaPrefix}: ${accountLabel}` });
          if (phase === 'draft') expect(chip).toBeInTheDocument(); else expect(chip).toBeNull();
        });
        it('the model and mode chips are editable; the account chip is editable only before the first send, and says why when not', async () => {
          render(agent, phase);
          await screen.findByRole('button', { name: `Model: ${modelLabel}` });
          if (phase !== 'draft') { expect(screen.queryByRole('button', { name: `${CLI_CHIP.ariaPrefix}: ${accountLabel}` })).toBeNull(); return; }
          const account = screen.getByRole('button', { name: `${CLI_CHIP.ariaPrefix}: ${accountLabel}` });
          if (phase === 'draft') {
            expect(account).toBeEnabled();
            expect(account).not.toHaveAttribute('data-locked');
          } else {
            expect(account).toBeDisabled();
            expect(account.getAttribute('aria-description')).toContain('Fixed for this chat');
            expect(account.getAttribute('aria-description')).toContain('Start a new chat');
          }
        });
      });
    }
  }

  it('in a draft, switching agent swaps the model list at once and drops the other agent\'s model', async () => {
    const { user, store } = render('claude', 'draft');
    await screen.findByRole('button', { name: 'Model: Fam B 4.6' });
    await user.click(screen.getByRole('button', { name: `${CLI_CHIP.ariaPrefix}: Claude` }));
    await user.click(await screen.findByRole('menuitemcheckbox', { name: /Gem/ }));
    expect(store.getState().draft.profileId).toBe('gem');
    expect(store.getState().draft.model).toBeNull(); // no Claude alias reaches Gemini
    await user.click(await screen.findByRole('button', { name: 'Model: Default model' }));
    const rows = screen.getAllByRole('menuitemcheckbox').map((e) => e.textContent ?? '');
    expect(rows.some((r) => r.includes('Fam'))).toBe(false);
    expect(rows.some((r) => r.includes('Gemini 3.8 Flash'))).toBe(true);
  });
});

describe('ticket 176: a started chat\'s model chip is the chat\'s own, never a remembered pick of another agent', () => {
  const claudeRemembered = 'sonnet'; // what the draft held (Claude's remembered model in this project)
  function started(agent: 'claude' | 'gemini', model: string | undefined, loaded: boolean) {
    const profileId = agent === 'claude' ? 'personal' : 'gem';
    const client = createFakeHost({
      'account.models': (p: { id: string }) => ({ models: loaded ? (p.id === 'gem' ? GEMINI_LIST : CLAUDE_LIST) : [], source: 'cli' }),
      'session.models': () => (loaded ? (agent === 'claude' ? CLAUDE_LIST : GEMINI_LIST) : []),
    });
    return renderWithIdx(<Composer />, { client, state: {
      activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', path: '/work/idx' }) }, profiles,
      activeSessionByProject: { p1: 's1' },
      sessions: { s1: makeSession({ id: 's1', projectId: 'p1', kind: agent, profileId, ...(model ? { model } : {}), permissionMode: 'bypass' }) },
      draft: { model: claudeRemembered, mode: 'ask' as const, profileId: 'personal' },
    } });
  }
  for (const loaded of [true, false]) {
    it(`Gemini chat on Auto (no model of its own), list ${loaded ? 'loaded' : 'not loaded'}: chip says Auto, not "${claudeRemembered}"`, async () => {
      started('gemini', undefined, loaded);
      expect(await screen.findByRole('button', { name: 'Model: Default model' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /sonnet/i })).toBeNull();
    });
  }
  it('Gemini chat with an explicit model shows its friendly name', async () => {
    started('gemini', `${B}-3.8-flash`, true);
    expect(await screen.findByRole('button', { name: 'Model: Gemini 3.8 Flash' })).toBeInTheDocument();
  });
  it('Claude chat with no model of its own shows the default row, not the draft', async () => {
    started('claude', undefined, true);
    expect(await screen.findByRole('button', { name: 'Model: Default model' })).toBeInTheDocument();
  });
  it('mode chip shows the chat\'s real mode (Full access = Bypass), not the draft\'s', async () => {
    started('gemini', undefined, true);
    expect(await screen.findByRole('button', { name: `Mode: ${permissionModeInfo('bypass').label}` })).toBeInTheDocument();
  });
  it('an unknown plain alias is never shown raw in lower case', () => {
    expect(modelLabel('sonnet', [])).toBe('Sonnet');
    expect(modelLabel('auto', [])).toBe(MODELS.autoLabel);
  });
});
