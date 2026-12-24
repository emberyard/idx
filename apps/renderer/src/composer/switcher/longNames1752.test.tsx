import { MODEL_SWITCHER } from '#config';
import { screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import type { ModelInfo } from '../../host/rpc';
import { createFakeHost } from '../../test/fakeHost';
import { makeProfile, makeProject } from '../../test/fixtures';
import { renderWithIdx } from '../../test/render';
import { sanitizePrefs, usePrefs } from '../../theme/prefs';
import { Composer } from '../Composer';
import { namedProvider, splitByProvider, type PickRow } from './switcherModel';
import { MODEL_WORD } from '../../test/modelTray';

/** Ticket 1752: the model picker never cuts a name in the middle, and a provider is one heading, not a prefix on every row. */
const C = MODEL_SWITCHER.copy;
const NAMES = ['Dolphin Mistral 24B Venice Edition Uncensored Iterated Large Flash', 'DeepSeek V4.1 Flash Uncensored', 'Gemini 4 Carbon'];
const m = (slug: string, name: string): ModelInfo => ({ value: `venice/${slug}`, displayName: `Venice/${name}`, venice: { inputPerM: 0.33, outputPerM: 1.32, privacy: 'private', uncensored: true } } as ModelInfo);
const LIST: ModelInfo[] = [...NAMES.map((n, i) => m(`model-${i}`, n)), { value: 'opencode/big-pickle', displayName: 'OpenCode/Big Pickle' } as ModelInfo];
const profiles = [makeProfile({ id: 'oc', label: 'OpenCode', provider: 'opencode' as never, kind: 'opencode-default' as never })];
const host = createFakeHost({ 'account.models': () => ({ models: LIST, source: 'acp' }), 'session.models': () => LIST } as never);
const state = () => ({ activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', path: '/work/idx' }) }, profiles, activeSessionByProject: { p1: null }, draft: { model: 'venice/model-1', mode: 'ask' as const, profileId: 'oc' } }) as never;

beforeEach(() => usePrefs.setState(sanitizePrefs({})));

describe('ticket 1752 model names in the picker', () => {
  it('a long name is in the row whole, never cut in the middle, and the provider is a heading shown once', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host, state: state() });
    await user.click(await screen.findByRole('button', { name: MODEL_WORD }));
    const tray = await screen.findByRole('dialog', { name: C.label });
    await user.click(screen.getByTestId('model-show-all'));
    const titles = Array.from(tray.querySelectorAll('[data-option-title]')).map((t) => t.textContent);
    for (const n of NAMES) expect(titles).toContain(n);
    expect(titles.some((t) => t?.startsWith('Venice'))).toBe(false);
    expect(tray.querySelector('[data-middle-cut]')).toBeNull();
    expect(tray.querySelectorAll('[data-model-name][data-end-cut]').length).toBeGreaterThan(0);
    const heads = Array.from(tray.querySelectorAll('[role="group"][aria-label]')).map((g) => g.getAttribute('aria-label'));
    expect(heads.filter((h) => h?.includes('Venice'))).toHaveLength(1);
    const venice = within(tray).getByRole('group', { name: /Venice/ });
    expect(within(venice).getAllByRole('option')).toHaveLength(NAMES.length);
    expect(within(venice).getAllByRole('option').every((o) => o.querySelector('[data-option-meta]') !== null)).toBe(true);
  });

  it('only a row whose id names the same provider is grouped (a slash in a name is not a provider)', () => {
    const row = (label: string, value: string): PickRow => ({ key: value, accountId: 'a', agent: 'opencode', cliName: 'OpenCode', accountLabel: 'a', value, label, tags: [], auto: false, custom: false, billed: false } as PickRow);
    expect(namedProvider(row('Venice/Gemini 4', 'venice/gemini-4'))?.name).toBe('Gemini 4');
    expect(namedProvider(row('Claude Opus 4.5 / thinking', 'claude-opus-4-5-thinking'))).toBeNull();
    const out = splitByProvider([{ id: 'agent:oc', label: 'OpenCode', rows: [row('Big Pickle', 'big-pickle'), row('Venice/A', 'venice/a'), row('Other/B', 'other/b'), row('Venice/C', 'venice/c')] }]);
    expect(out.map((s) => [s.label, s.rows.map((r) => r.label)])).toEqual([['OpenCode', ['Big Pickle']], ['OpenCode · Venice', ['Venice/A', 'Venice/C']], ['OpenCode · Other', ['Other/B']]]);
    expect(out[0]!.id).toBe('agent:oc');
  });
});
