import { MODELS } from '#config';
import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ModelInfo } from '../host/rpc';
import { createFakeHost } from '../test/fakeHost';
import { makeMessage, makeProfile, makeProject, makeSession, textPart } from '../test/fixtures';
import { openModelTray, trayRows } from '../test/modelTray';
import { renderWithIdx } from '../test/render';
import { Composer } from './Composer';

vi.mock('shiki', () => ({ createCssVariablesTheme: () => ({}), codeToHtml: async (c: string) => `<pre>${c}</pre>` }));
const { Transcript } = await import('../chat/Transcript');

/** What `agy models` printed for the account (never from config). */
const AGY: ModelInfo[] = [
  { value: 'gemini-3.8-flash-high', displayName: 'Gemini 3.8 Flash (High)', description: '' },
  { value: 'gemini-3.8-flash-low', displayName: 'Gemini 3.8 Flash (Low)', description: '' },
  { value: 'claude-sonnet-4-6', displayName: 'Claude Sonnet 4.6 (Thinking)', description: '' },
];
const agy = makeProfile({ id: 'agy', label: 'Antigravity', provider: 'gemini', kind: 'antigravity-default' } as never);
const host = () => createFakeHost({ 'account.models': () => ({ models: AGY, source: 'cli' }), 'session.models': () => AGY } as never);
const base = { activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', path: '/work/app' }) }, profiles: [agy] };

describe('Antigravity is honest about its models', () => {
  it('the picker offers only what the account reported: no early row from config', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host(), state: { ...base, activeSessionByProject: { p1: null }, draft: { model: null, mode: 'ask' as const, profileId: 'agy' } } as never });
    const tray = await openModelTray(user);
    const names = trayRows(tray).map((r) => r.textContent ?? '');
    expect(names.some((n) => /Gemini 3\.8 Flash \(High\)/.test(n))).toBe(true);
    expect(names.some((n) => /Neon|Early/.test(n))).toBe(false);
    expect(trayRows(tray).filter((r) => !/Default/.test(r.textContent ?? ''))).toHaveLength(AGY.length);
  });

  it('a turn on another model than the chat asked for: one plain line names both, and the chip shows the one in use', async () => {
    const asked = 'gemini-4-neon';
    const messages = [
      makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('hi??')], ts: 1 }),
      makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', parts: [textPart('Hello')], ts: 2 }),
      makeMessage({ id: 'turn:1', sessionId: 's1', role: 'system', ts: 3, parts: [{ type: 'usage', inputTokens: 10, outputTokens: 2, durationMs: 100, costUsd: 0, totalCostUsd: 0, totalTokens: 12, model: 'gemini-3.8-flash-high', requestedModel: asked } as never] }),
    ];
    const st = { ...base, activeSessionByProject: { p1: 's1' }, live: { s1: true as const }, messages: { s1: messages }, messagesLoad: { s1: { status: 'ready' as const, error: null } },
      sessions: { s1: makeSession({ id: 's1', projectId: 'p1', kind: 'gemini', profileId: 'agy', model: asked, status: 'idle' }) } } as never;
    renderWithIdx(<div><Transcript sessionId="s1" /><Composer /></div>, { client: host(), state: st });
    const note = await screen.findByText(/is not available on this account/);
    expect(note.textContent).toBe(MODELS.substituted('Gemini 4 Neon', 'Gemini 3.8 Flash (High)'));
    expect(await screen.findByRole('button', { name: 'Model: Gemini 3.8 Flash (High)' })).toBeInTheDocument();
  });

  it('a started chat with no model on the record and no account default: the chip says Antigravity, never blank, and the mode chip has its words', async () => {
    const st = { ...base, activeSessionByProject: { p1: 's1' }, live: { s1: true as const }, messages: { s1: [] }, messagesLoad: { s1: { status: 'ready' as const, error: null } },
      sessions: { s1: makeSession({ id: 's1', projectId: 'p1', kind: 'gemini', profileId: 'agy', status: 'idle', permissionMode: 'ask' }) } } as never;
    renderWithIdx(<Composer />, { client: host(), state: st });
    const chip = await screen.findByRole('button', { name: /^Model: / });
    expect(chip.querySelector('[data-picker-label]')!.textContent).toBe('Antigravity');
    expect(screen.getByRole('button', { name: /^Mode: / })).toHaveTextContent(/Ask first/);
  });
});
