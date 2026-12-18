import { waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CLI_FEATURES } from '#config';
import { COMPOSER_PICKERS } from '@idx/protocol/config-pickers';
import type { ModelInfo } from '../../host/rpc';
import { createFakeHost } from '../../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../../test/fixtures';
import { renderWithIdx } from '../../test/render';
import { findModel } from '../models';
import { EffortList } from './EffortPicker';

const K = COMPOSER_PICKERS.copy;
const LIST: ModelInfo[] = [
  { value: 'default', displayName: 'Default', description: '', isDefault: true, supportsEffort: true, effortLevels: ['low', 'medium', 'high'] } as ModelInfo,
  { value: 'claude-opus-4-8', displayName: 'Opus', description: '', supportsEffort: true, effortLevels: ['low', 'medium', 'high', 'xhigh', 'max'] } as ModelInfo,
  { value: 'claude-sonnet-4-6', displayName: 'Sonnet', description: '', supportsEffort: true, effortLevels: ['low', 'high'] } as ModelInfo,
];
const dubmate = makeProfile({ id: 'dub', label: 'Dubmate', kind: 'claude-subscription' });
const chat = (model: string, models: ModelInfo[]) => renderWithIdx(<EffortList onDone={() => undefined} />, {
  client: createFakeHost({ 'account.models': () => ({ models, source: 'cli' }), 'session.models': () => models } as never),
  state: {
    activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', path: '/work/p1' }) }, profiles: [dubmate], activeSessionByProject: { p1: 's1' },
    sessions: { s1: makeSession({ id: 's1', projectId: 'p1', model, profileId: 'dub', kind: 'claude' } as never) },
  } as never,
});

describe('ticket 1826: Opus on a non-default account shows its effort levels', () => {
  it('one lookup resolves an alias, a tagged id and a dated id to the same row', () => {
    for (const id of ['claude-opus-4-8', 'opus', 'claude-opus-4-8[1m]', 'claude-opus-4-8-20260101']) expect(findModel(LIST, id)?.displayName).toBe('Opus');
    expect(findModel(LIST, 'mystery')).toBeUndefined();
  });

  for (const id of ['opus', 'claude-opus-4-8[1m]']) {
    it(`the list for "${id}" is a live menu headed "Effort for Opus"`, async () => {
      chat(id, LIST);
      await waitFor(() => expect(document.querySelector('[data-effort-picker]')).not.toBeNull());
      await waitFor(() => expect(document.querySelector('[data-effort-picker]')?.getAttribute('data-dimmed')).toBeNull());
      expect(document.querySelector('[data-effort-picker]')?.textContent).toContain(K.effortFor('Opus'));
      expect(document.querySelectorAll('[data-effort]').length).toBe(6);
      expect(document.querySelector('[data-effort-note]')?.textContent).not.toBe(CLI_FEATURES.effortNoLevels);
    });
  }

  it('a model not in the list is never called "no effort levels"; the dimmed rows show no selection', async () => {
    chat('mystery', LIST);
    await waitFor(() => expect(document.querySelector('[data-effort-note]')?.textContent).toBe(CLI_FEATURES.effortUnknown));
    const root = document.querySelector('[data-effort-picker]')!;
    expect(root.getAttribute('data-dimmed')).toBe('true');
    expect(root.querySelector('[data-selected], [data-selection-mark], [aria-checked="true"]')).toBeNull();
  });
});
