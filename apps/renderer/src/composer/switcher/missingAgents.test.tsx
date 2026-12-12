import { AGENT_PRESENCE, MODEL_SWITCHER } from '#config';
import { screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import type { ModelInfo, Profile } from '../../host/rpc';
import { createFakeHost } from '../../test/fakeHost';
import { makeProfile, makeProject } from '../../test/fixtures';
import { renderWithIdx } from '../../test/render';
import { sanitizePrefs, usePrefs } from '../../theme/prefs';
import { Composer } from '../Composer';
import { pickerProfiles } from './switcherModel';

/**
 * Ticket 1384 (owner, 24 Nov): a Mac that has only Claude and Gemini. Every built-in agent still has its account row, but the host marks the
 * ones whose CLI is not installed (`available: false`). The picker offers none of them: no chip, no model in search, no count in "N more
 * in hidden providers", and one quiet "Add an agent" that leads to Agents and accounts. Invented names and model ids.
 */
const C = MODEL_SWITCHER.copy;
const m = (value: string): ModelInfo => ({ value, displayName: value } as ModelInfo);
const LISTS: Record<string, ModelInfo[]> = {
  personal: [m('fam-a-5'), m('fam-h-5')],
  gm: [m('gem-5-pro'), m('gem-5-flash')],
  cx: [m('cx-5'), m('cx-5-mini')],
  kimi: [m('k-5')],
};
const gone = { available: false } as Partial<Profile>;
const profiles = [
  makeProfile({ id: 'personal', label: 'Personal' }),
  makeProfile({ id: 'gm', label: 'Gemini', provider: 'gemini', kind: 'gemini-default' }),
  makeProfile({ id: 'cx', label: 'Codex', provider: 'codex' as never, kind: 'codex-default' as never, ...gone }),
  makeProfile({ id: 'gk', label: 'Grok', provider: 'grok', kind: 'grok-default', ...gone }),
  makeProfile({ id: 'cur', label: 'Cursor', provider: 'cursor', kind: 'cursor-default', ...gone }),
  makeProfile({ id: 'kimi', label: 'Kimi', provider: 'kimi' as never, kind: 'kimi-default' as never, ...gone }),
  makeProfile({ id: 'oc', label: 'OpenCode', provider: 'opencode' as never, kind: 'opencode-default' as never, ...gone }),
];
const host = () => createFakeHost({
  'account.models': (p: { id: string }) => ({ models: LISTS[p.id] ?? [], source: 'cli' }),
  'session.models': (p: { profileId?: string }) => LISTS[p.profileId ?? 'personal'] ?? LISTS.personal,
} as never);
const state = (draftProfileId = 'personal') => ({ activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', path: '/work/app' }) }, profiles, activeSessionByProject: { p1: null }, draft: { model: null, mode: 'ask' as const, profileId: draftProfileId } }) as never;

beforeEach(() => usePrefs.setState(sanitizePrefs({})));

async function open(draft?: string) {
  const r = renderWithIdx(<Composer />, { client: host(), state: state(draft) });
  await r.user.click(await screen.findByRole('button', { name: /^Model: / }));
  const tray = await screen.findByRole('dialog', { name: C.label });
  return { ...r, tray, search: within(tray).getByRole('combobox') };
}

describe('pickerProfiles (pure)', () => {
  it('leaves out agents marked unavailable, keeps the chat in front, names the missing agents once in rail order', () => {
    const r = pickerProfiles(profiles, null);
    expect(r.shown.map((p) => p.id)).toEqual(['personal', 'gm']);
    expect(r.missing).toEqual(['codex', 'grok', 'cursor', 'kimi', 'opencode']);
    const inFront = pickerProfiles(profiles, 'cx');
    expect(inFront.shown.map((p) => p.id)).toContain('cx');
    expect(inFront.missing).not.toContain('codex');
  });
  it('an account with no mark (not looked at yet) is offered: unknown never hides an agent', () => {
    expect(pickerProfiles([makeProfile({ id: 'cx', provider: 'codex' as never, kind: 'codex-default' as never })], null).shown).toHaveLength(1);
  });
});

describe('model picker on a Mac with only Claude and Gemini', () => {
  it('lists models of Claude and Gemini only, never asks the missing agents for models, and offers one quiet Add an agent', async () => {
    const { tray, client, user } = await open();
    // Ticket 1707: the model list holds the harness in use; the harnesses (and Add a harness) are the Harness picker's.
    await waitFor(() => expect(Array.from(tray.querySelectorAll('[role="group"][aria-label]')).map((g) => g.getAttribute('aria-label'))).toEqual(['Claude']));
    const asked = client.calls.filter((c) => c.method === 'account.models').map((c) => (c.params as { id: string }).id);
    expect(asked).not.toEqual(expect.arrayContaining(['cx']));
    expect(asked.some((id) => ['cx', 'gk', 'cur', 'kimi', 'oc'].includes(id))).toBe(false);
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: /^Harness: / }));
    const rows = await screen.findAllByRole('radio');
    expect(rows.filter((r) => r.hasAttribute('data-harness-row')).map((r) => r.getAttribute('data-harness-row'))).toEqual(['claude', 'gemini']);
    const add = screen.getByTestId('add-harness');
    expect(add.textContent).toContain(AGENT_PRESENCE.addAgentHint);
  });

  it('search lists no model of a missing agent and "N more in hidden providers" does not count them', async () => {
    const { tray, search, user } = await open();
    await user.type(search, '5');
    await waitFor(() => expect(within(tray).getAllByRole('option').length).toBeGreaterThan(0));
    const text = within(tray).getAllByRole('option').map((o) => o.textContent ?? '').join(' ');
    expect(text).not.toMatch(/cx-5|k-5|Codex|Kimi/);
    expect(tray.querySelector('[data-scope-more]')).toBeNull();
    // Agent words of a missing agent name nothing: "codex" is search text, and finds nothing.
    await user.clear(search);
    await user.type(search, 'codex');
    await waitFor(() => expect(within(tray).queryAllByRole('option')).toHaveLength(0));
  });
});
