import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { ModelInfo } from '../../host/rpc';
import { makeMessage, makeProfile, makeProject, makeSession, textPart } from '../../test/fixtures';
import { createFakeHost } from '../../test/fakeHost';
import { renderWithIdx } from '../../test/render';
import { Composer } from '../Composer';
import { MODEL_WORD } from '../../test/modelTray';

// ticket 1671: the model the person picked is the model the chip names, even when the last reply (an auto-shorten, a fallback) ran on another one.
const models: ModelInfo[] = [
  { value: 'opus', displayName: 'Opus 5.5', description: '', resolvedModel: 'claude-opus-5-5' } as ModelInfo,
  { value: 'fable', displayName: 'Fable 5.2', description: '', resolvedModel: 'claude-fable-5-2' } as ModelInfo,
];
const profile = makeProfile({ id: 'dubmate', label: 'Dubmate', kind: 'claude-subscription' });
const reply = makeMessage({ id: 'r1', sessionId: 's1', role: 'system', ts: 5, parts: [{ type: 'usage', inputTokens: 1, outputTokens: 1, durationMs: 1, costUsd: 0, totalCostUsd: 0, totalTokens: 2, model: 'claude-fable-5-2', requestedModel: 'opus' } as never] });

describe('ticket 1671: the chip names the chosen model', () => {
  it('chat set to Opus 5.5, last reply asked Opus but ran on Fable: the chip reads Opus 5.5 (the mark and hover say Fable answered)', async () => {
    renderWithIdx(<Composer />, {
      client: createFakeHost({ 'account.models': () => ({ models, source: 'cli' }), 'session.models': () => models } as never),
      state: {
        activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', path: '/w' }) }, profiles: [profile], models, modelsAccount: 'dubmate',
        activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', model: 'opus', profileId: 'dubmate', kind: 'claude' } as never) },
        messages: { s1: [makeMessage({ id: 'u1', sessionId: 's1', role: 'user', ts: 1, parts: [textPart('hi')] }), reply] },
      } as never,
    });
    const chip = await screen.findByRole('button', { name: MODEL_WORD });
    expect(chip.querySelector('[data-picker-label]')!.textContent).toContain('Opus 5.5');
    expect(chip.querySelector('[data-picker-label]')!.textContent).not.toContain('Fable');
    expect(chip.querySelector('[data-picker-ran]')).not.toBeNull();
  });
});
