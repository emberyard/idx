import { AGENT_CHOICE_LABEL, CLI_CHIP, MODELS } from '#config';
import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { ModelInfo } from '../host/rpc';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { Composer } from './Composer';
import { CliPicker } from './Pickers';

/** IDX-1157: the chip of a started chat names the chat's own CLI; a fixed CLI shows a lock; the model chip says "Default model". */
const personal = makeProfile({ id: 'personal', label: 'Personal' });
const gem = makeProfile({ id: 'gem', label: 'Gemini', provider: 'gemini', kind: 'gemini-default' });
const state = (session: ReturnType<typeof makeSession>) => ({
  activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', path: '/work/p1' }) }, profiles: [personal, gem],
  activeSessionByProject: { p1: 's1' }, sessions: { s1: session },
});

describe('IDX-1157: composer agent chip of a started chat', () => {
  it('a Gemini chat whose stored account is a Claude one still says Gemini (seeded / restored chat)', () => {
    renderWithIdx(<CliPicker />, { client: createFakeHost({}), state: state(makeSession({ id: 's1', projectId: 'p1', kind: 'gemini', profileId: 'personal' })) as never });
    expect(screen.getByRole('button', { name: `${CLI_CHIP.ariaPrefix}: ${AGENT_CHOICE_LABEL.gemini}` })).toBeInTheDocument();
  });
  it('a Gemini chat whose account is gone still says Gemini, not Claude', () => {
    renderWithIdx(<CliPicker />, { client: createFakeHost({}), state: state(makeSession({ id: 's1', projectId: 'p1', kind: 'gemini', profileId: 'deleted' })) as never });
    expect(screen.getByRole('button', { name: `${CLI_CHIP.ariaPrefix}: ${AGENT_CHOICE_LABEL.gemini}` })).toBeInTheDocument();
  });
  it('an agent that cannot be changed shows the lock icon', () => {
    renderWithIdx(<CliPicker />, { client: createFakeHost({}), state: state(makeSession({ id: 's1', projectId: 'p1', kind: 'gemini', profileId: 'gem' })) as never });
    const chip = screen.getByRole('button', { name: /^Agent: / });
    expect(chip).toHaveAttribute('data-locked');
    expect(screen.getByTestId('cli-locked-icon')).toBeInTheDocument();
  });
  it('a started chat whose default is a bare "Default" names the agent, never "Default model"', async () => {
    const list = [{ value: 'default', displayName: 'Default', isDefault: true } as ModelInfo];
    const client = createFakeHost({ 'session.models': () => list, 'account.models': () => ({ models: list, source: 'cli' }) });
    renderWithIdx(<Composer />, { client, state: state(makeSession({ id: 's1', projectId: 'p1', kind: 'claude', profileId: 'personal' })) as never });
    await waitFor(() => expect(document.querySelector('[data-picker=model]')).toHaveTextContent('Choose model'));
  });
});
