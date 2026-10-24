import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { WORKING_RULES } from '#config';
import { resolveRules } from '@idx/protocol/working-rules';
import type { HostSettings } from '@idx/protocol/schemas';
import { makeProject } from '../test/fixtures';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { WorkingRules } from './WorkingRules';

const C = WORKING_RULES;
const FIRST = C.rules[0];
const SECOND = C.rules[1];

/** A host that keeps settings in memory and resolves rules.get from them with the real protocol helper. */
function host(initial: Partial<HostSettings> = {}) {
  let settings: HostSettings = { sandboxCleanupDays: 0, ...initial };
  const client = createFakeHost({
    'settings.get': () => structuredClone(settings),
    'settings.set': (p) => { settings = { ...settings, ...p }; return structuredClone(settings); },
    'rules.get': (p) => {
      const rules = resolveRules({ enabled: settings.workingRulesEnabled, user: settings.workingRules, project: p.projectId ? settings.workingRulesByProject?.[p.projectId] : undefined });
      return { enabled: settings.workingRulesEnabled !== false, rules, pack: '' };
    },
  });
  return { client, get: () => settings };
}
const sets = (client: ReturnType<typeof host>['client']) => client.calls.filter((c) => c.method === 'settings.set').map((c) => c.params);
const card = async (title: string) => (await screen.findByText(title)).closest('[data-rule-id]') as HTMLElement;

describe('Settings ▸ Working rules (IDX-547)', () => {
  it('toggling a rule writes the whole workingRules record', async () => {
    const h = host({ workingRules: { [SECOND.id]: { on: true } } });
    const { user } = renderWithIdx(<WorkingRules />, { client: h.client });
    const box = within(await card(FIRST.title)).getByRole('checkbox');
    await waitFor(() => expect(box).toBeChecked());
    await user.click(box);
    await waitFor(() => expect(sets(h.client)).toEqual([{ workingRules: { [SECOND.id]: { on: true }, [FIRST.id]: { on: false } } }]));
    await waitFor(() => expect(within(screen.getByText(FIRST.title).closest('[data-rule-id]') as HTMLElement).getByText(C.sourceLabel.user)).toBeInTheDocument());
  });

  it('edit text saves on blur; blank goes back to the default', async () => {
    const h = host();
    const { user } = renderWithIdx(<WorkingRules />, { client: h.client });
    const c = await card(FIRST.title);
    await user.click(within(c).getByRole('button', { name: `${C.editLabel}: ${FIRST.title}` }));
    const area = within(c).getByRole('textbox');
    await user.clear(area);
    await user.type(area, 'Only this.');
    await user.tab();
    await waitFor(() => expect(h.get().workingRules).toEqual({ [FIRST.id]: { text: 'Only this.' } }));
    // the refetch after the first save must land before the next edit, or it resets the draft under the cursor
    await waitFor(() => expect(within(c).getByText(C.sourceLabel.user)).toBeInTheDocument());
    await user.clear(within(c).getByRole('textbox'));
    await user.tab();
    await waitFor(() => expect(h.get().workingRules).toEqual({}));
  });

  it('reset one removes only that key; it is disabled while nothing differs from the default', async () => {
    const h = host({ workingRules: { [FIRST.id]: { on: false }, [SECOND.id]: { on: true } } });
    const { user } = renderWithIdx(<WorkingRules />, { client: h.client });
    const c = await card(FIRST.title);
    const reset = within(c).getByRole('button', { name: `${C.resetRule}: ${FIRST.title}` });
    await waitFor(() => expect(reset).toBeEnabled());
    await user.click(reset);
    await waitFor(() => expect(h.get().workingRules).toEqual({ [SECOND.id]: { on: true } }));
    await waitFor(() => expect(within(screen.getByText(FIRST.title).closest('[data-rule-id]') as HTMLElement).getByRole('button', { name: `${C.resetRule}: ${FIRST.title}` })).toBeDisabled());
  });

  it('reset all asks first, then sets the record to {}', async () => {
    const h = host({ workingRules: { [FIRST.id]: { on: false } } });
    const { user } = renderWithIdx(<WorkingRules />, { client: h.client });
    await card(FIRST.title);
    await user.click(screen.getByRole('button', { name: C.resetAll }));
    const dlg = await screen.findByRole('dialog');
    expect(within(dlg).getByText(C.resetAllConfirm)).toBeInTheDocument();
    expect(sets(h.client)).toEqual([]);
    await user.click(within(dlg).getByRole('button', { name: C.resetAll }));
    await waitFor(() => expect(sets(h.client)).toEqual([{ workingRules: {} }]));
  });

  it('the master switch writes workingRulesEnabled', async () => {
    const h = host();
    const { user } = renderWithIdx(<WorkingRules />, { client: h.client });
    const box = await screen.findByRole('checkbox', { name: C.masterLabel });
    await waitFor(() => expect(box).toBeEnabled());
    await user.click(box);
    await waitFor(() => expect(sets(h.client)).toEqual([{ workingRulesEnabled: false }]));
  });

  it('project scope reads the resolved project state and writes workingRulesByProject only', async () => {
    const h = host({ workingRules: { [FIRST.id]: { on: false } } });
    const state = { projects: { p1: makeProject({ id: 'p1', name: 'site' }) } };
    const { user } = renderWithIdx(<WorkingRules />, { client: h.client, state });
    await card(FIRST.title);
    await user.click(screen.getByRole('button', { name: `${C.scopeLabel}: ${C.scopeUser}` }));
    await user.click(await screen.findByRole('menuitemcheckbox', { name: 'site' }));
    expect(await screen.findByText(C.projectHelp)).toBeInTheDocument();
    await waitFor(() => expect(h.client.calls.some((c) => c.method === 'rules.get' && (c.params as { projectId?: string }).projectId === 'p1')).toBe(true));
    const c = await card(FIRST.title);
    await user.click(within(c).getByRole('checkbox'));
    await waitFor(() => expect(sets(h.client)).toEqual([{ workingRulesByProject: { p1: { [FIRST.id]: { on: true } } } }]));
    expect(h.get().workingRules).toEqual({ [FIRST.id]: { on: false } });
  });
});
