import { MODEL_SWITCHER } from '#config';
import { COMPOSER_PICKERS } from '@idx/protocol/config-pickers';
import { screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import type { ModelInfo } from '../../host/rpc';
import { createFakeHost } from '../../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../../test/fixtures';
import { renderWithIdx } from '../../test/render';
import { sanitizePrefs, usePrefs } from '../../theme/prefs';
import { Composer } from '../Composer';
import { isUncensoredRow, veniceHover, venicePrice, veniceTags } from './switcherModel';
import { MODEL_WORD } from '../../test/modelTray';

/** IDX-1700: Venice rows in OpenCode's model list carry price, privacy tier and an Uncensored mark (shapes from the capture of 13 Dec 2026). */
const C = MODEL_SWITCHER.copy;
const V = COMPOSER_PICKERS.venice;
const m = (value: string, displayName: string, venice?: ModelInfo['venice']): ModelInfo => ({ value, displayName, ...(venice ? { venice } : {}) } as ModelInfo);
const LIST: ModelInfo[] = [
  m('venice/venice-uncensored-1-2', 'Venice/Venice Uncensored 1.2', { inputPerM: 0.2, outputPerM: 0.9, privacy: 'private', uncensored: true }),
  m('venice/e2ee-gemma-4-26b-a4b-uncensored-p', 'Venice/E2EE Gemma', { inputPerM: 0.19, outputPerM: 0.88, privacy: 'e2ee', uncensored: true }),
  m('venice/gemini-4-carbon', 'Venice/Gemini 4 Carbon', { inputPerM: 5, outputPerM: 25, privacy: 'anonymized', uncensored: false }),
  m('venice/unlisted-model', 'Venice/Unlisted'),
  m('opencode/big-pickle', 'OpenCode/Big Pickle'),
];
const profiles = [makeProfile({ id: 'oc', label: 'OpenCode', provider: 'opencode' as never, kind: 'opencode-default' as never })];
const host = (list: ModelInfo[]) => createFakeHost({
  'account.models': () => ({ models: list, source: 'acp' }),
  'session.models': () => list,
} as never);
const state = () => ({ activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', path: '/work/idx' }) }, profiles, activeSessionByProject: { p1: null }, draft: { model: 'venice/venice-uncensored-1-2', mode: 'ask' as const, profileId: 'oc' } }) as never;
const open = async (list: ModelInfo[]) => {
  const { user } = renderWithIdx(<Composer />, { client: host(list), state: state() });
  await user.click(await screen.findByRole('button', { name: MODEL_WORD }));
  const tray = await screen.findByRole('dialog', { name: C.label });
  return { user, tray };
};
const optionNames = (tray: HTMLElement) => within(tray).getAllByRole('option').map((o) => o.textContent ?? '');

beforeEach(() => { usePrefs.setState(sanitizePrefs({})); });

describe('Venice row words (pure)', () => {
  const row = (value: string, venice?: ModelInfo['venice']) => ({ value, venice, auto: false, header: undefined });
  it('privacy tier and Uncensored tag come from Venice only', () => {
    expect(veniceTags(LIST[0]!.venice)).toEqual([V.privacy.private, V.uncensoredTag]);
    expect(veniceTags(LIST[1]!.venice)).toEqual([V.privacy.e2ee, V.uncensoredTag]);
    expect(veniceTags(LIST[2]!.venice)).toEqual([V.privacy.anonymized]);
    expect(veniceTags(undefined)).toEqual([]);
  });
  it('the price is per million, and a missing figure says so (never $0)', () => {
    expect(venicePrice(row('venice/a', { inputPerM: 0.2, outputPerM: 0.9 }))).toBe('$0.20 / $0.90');
    expect(venicePrice(row('venice/a', { inputPerM: 0.165, outputPerM: 0.55 }))).toBe('$0.165 / $0.55');
    expect(venicePrice(row('venice/a', { inputPerM: 5, outputPerM: 25 }))).toBe('$5.00 / $25.00');
    expect(venicePrice(row('venice/a', { outputPerM: 1 }))).toBe(V.priceNotReported);
    expect(venicePrice(row('venice/a'))).toBeNull();
    expect(venicePrice(row('opencode/big-pickle', { inputPerM: 1, outputPerM: 1 }))).toBeNull();
  });
  it('a Venice row Venice did not describe says not reported; other providers say nothing', () => {
    expect(veniceHover(row('venice/a'))).toEqual([V.notReported]);
    expect(veniceHover(row('opencode/x'))).toEqual([]);
    expect(veniceHover(row('venice/a', { privacy: 'private', uncensored: true, inputPerM: 1 }))).toEqual([V.privacyHover.private, V.priceHover(1, null), V.uncensoredHover]);
  });
  it('only an uncensored Venice model passes the filter', () => {
    expect(isUncensoredRow({ ...row('venice/a', { uncensored: true }), auto: false })).toBe(true);
    expect(isUncensoredRow({ ...row('venice/a', { uncensored: false }), auto: false })).toBe(false);
    expect(isUncensoredRow({ ...row('venice/a'), auto: false })).toBe(false);
  });
});

describe('Venice rows in the model picker', () => {
  it('shows price and privacy on Venice rows and an Uncensored filter that keeps only uncensored models', async () => {
    const { user, tray } = await open(LIST);
    await waitFor(() => expect(screen.getByTestId('model-show-uncensored')).toBeInTheDocument());
    // IDX-1700: `All` is the list as before; the badge text and price are on the row.
    await user.click(screen.getByTestId('model-show-all'));
    const all = optionNames(tray).join('\n');
    expect(all).toContain('$0.20 / $0.90');
    expect(all).toContain(V.privacy.e2ee);
    expect(all).toContain(V.privacy.anonymized);
    await user.click(screen.getByTestId('model-show-uncensored'));
    const only = optionNames(tray);
    expect(only).toHaveLength(2);
    expect(only.join('\n')).toContain('Venice Uncensored 1.2');
    expect(only.join('\n')).toContain('E2EE Gemma');
    expect(only.join('\n')).not.toContain('Gemini 4 Carbon');
    expect(only.join('\n')).not.toContain('Big Pickle');
  });

  it('offers no Uncensored filter when no model carries the tag (Venice not read, or other providers only)', async () => {
    const { tray } = await open([m('venice/unlisted-model', 'Venice/Unlisted'), m('opencode/big-pickle', 'OpenCode/Big Pickle')]);
    await waitFor(() => expect(within(tray).getAllByRole('option').length).toBeGreaterThan(0));
    expect(screen.queryByTestId('model-show-uncensored')).toBeNull();
    expect(optionNames(tray).join('\n')).not.toMatch(/\$\d/);
  });
});
