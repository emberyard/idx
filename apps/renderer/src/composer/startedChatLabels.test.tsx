import { permissionModeInfo } from '#config';
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { ModelInfo } from '../host/rpc';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { Composer } from './Composer';
import { MODEL_WORD, findModelWord } from '../test/modelTray';

/** A started chat, from a session record shaped like the real one: the model chip has a name and the mode chip has its words. */
const LIST: ModelInfo[] = [
  { value: 'default', displayName: 'Default (recommended)', isDefault: true, resolvedModel: 'fam-a-5-5', supportsEffort: true },
  { value: 'fam-a', displayName: 'Fam A 5.5', resolvedModel: 'fam-a-5-5', supportsEffort: true },
  { value: 'fam-b', displayName: 'Fam B 4.6' },
];
const host = () => createFakeHost({ 'account.models': () => ({ models: LIST, source: 'cli' }), 'session.models': () => LIST } as never);
const state = (session: Record<string, unknown>) => ({
  activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', path: '/work/app' }) }, profiles: [makeProfile({ id: 'personal', label: 'Personal' })],
  activeSessionByProject: { p1: 's1' }, live: { s1: true as const },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', kind: 'claude', profileId: 'personal', status: 'idle', permissionMode: 'plan', chatOptions: { effort: 'medium' }, ...session }) },
}) as never;

describe('a started chat never shows a nameless model chip or a wordless mode chip', () => {
  it('model id on the session: the chip is the mark, the name and the effort; the mode chip says its words', async () => {
    renderWithIdx(<Composer />, { client: host(), state: state({ model: 'fam-b' }) });
    const chip = await findModelWord('Fam B 4.6');
    expect(chip.querySelector('[data-picker-label]')).toHaveTextContent('Fam B 4.6');
    expect(chip.querySelector('svg, [data-cli-mark]')).not.toBeNull(); // ticket 1953: the mark is on the one model word
    const mode = screen.getByRole('button', { name: /^Mode: / });
    expect(mode).toHaveTextContent(permissionModeInfo('plan').label);
  });

  it('no model id on the session: the account default names the chip (else the agent), and the effort stays muted beside it', async () => {
    renderWithIdx(<Composer />, { client: host(), state: state({ model: undefined }) });
    const chip = await screen.findByRole('button', { name: MODEL_WORD });
    expect(chip.querySelector('[data-picker-label]')!.textContent).toBe('Fam A 5.5');
    expect(chip.querySelector('[data-picker-effort]')).toHaveTextContent('Medium'); // ticket 1953: the effort is on the model word
    expect(screen.getByRole('button', { name: /^Mode: / })).toHaveTextContent(permissionModeInfo('plan').label);
  });

  it('a list that is not read yet: the agent name, never blank; neither chip may shrink away (it keeps its label whatever the row width)', async () => {
    renderWithIdx(<Composer />, { client: createFakeHost({}), state: state({ model: undefined }) });
    const chip = await screen.findByRole('button', { name: MODEL_WORD });
    expect(chip.querySelector('[data-picker-label]')!.textContent).toBe('Claude');
    // The model's name shrinks with an ellipsis but keeps a minimum width: it never vanishes and never sits under another control.
    expect(chip.className).toContain('min-w-0');
    expect(chip.querySelector('[data-picker-label]')!.className).toContain('min-w-6');
    expect(chip.querySelector('[data-picker-label] [data-model-name]')).not.toBeNull(); // IDX-1370: cut in the middle, tag kept
    expect(screen.getByRole('button', { name: /^Mode: / }).className).toContain('shrink-0!');
  });
});
