import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { LABS } from '#config';
import { LAYERED_DEFAULTS } from '@idx/protocol/config-layered-defaults';
import { resolveAll } from '@idx/protocol/layered-defaults';
import type { LabRow, LabsSnapshot, LayeredDefaultsState } from '@idx/protocol/schemas';
import { useLabsStore } from '../store/labs';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { LayeredDefaults } from './LayeredDefaults';

const C = LAYERED_DEFAULTS.copy;
const ID = 'template:handoff.heading';
const setLab = (state: 'on' | 'off'): void => {
  const f = LABS.features.find((x) => x.id === LAYERED_DEFAULTS.labId)!;
  const row = { id: f.id, name: f.name, what: f.what, writes: f.writes, since: f.since, ships: f.ships, limited: f.limited, state, projects: [], cap: null } as LabRow;
  act(() => useLabsStore.setState({ snapshot: { features: [row] } as unknown as LabsSnapshot, load: 'ready' }));
};
afterEach(() => act(() => useLabsStore.setState({ snapshot: null, load: 'loading' })));

/** Keeps one user-layer text in memory; resolves with the real protocol helper. */
function host() {
  let user: Record<string, string> = {};
  const state = (): LayeredDefaultsState => ({
    on: true,
    items: resolveAll({ user }).map((r) => ({ ...r, ...(user[r.id] ? { ownText: user[r.id]! } : {}), inheritedText: r.defaultText })),
  });
  const client = createFakeHost({
    'defaults.get': () => state(),
    'defaults.set': (p) => { if (p.text === null) delete user[p.id]; else user = { ...user, [p.id]: p.text }; return state(); },
  });
  return client;
}
const card = async (title: string) => (await screen.findByText(title)).closest('[data-layered-id]') as HTMLElement;
const title = LAYERED_DEFAULTS.items.find((i) => i.id === ID)!.title;

describe('Settings ▸ Defaults and overrides (ticket 509)', () => {
  it('is absent and asks the host nothing while the switch is off', () => {
    setLab('off');
    const client = host();
    const { container } = renderWithIdx(<LayeredDefaults />, { client });
    expect(container.querySelector('[data-layered-defaults]')).toBeNull();
    expect(client.calls.filter((c) => c.method === 'defaults.get')).toHaveLength(0);
  });

  it('shows the source layer, edits, shows the diff against the default, and resets', async () => {
    setLab('on');
    const client = host();
    const { user } = renderWithIdx(<LayeredDefaults />, { client });
    let c = await card(title);
    expect(c.dataset.source).toBe('built-in');
    await user.click(within(c).getByRole('button', { name: `${C.edit}: ${title}` }));
    const box = within(c).getByRole('textbox');
    await user.clear(box);
    await user.type(box, 'My own opening line');
    await user.click(within(c).getByRole('button', { name: C.save }));
    await waitFor(async () => expect((await card(title)).dataset.source).toBe('user'));
    expect(client.calls.find((x) => x.method === 'defaults.set')!.params).toEqual({ id: ID, text: 'My own opening line' });
    c = await card(title);
    expect(within(c).getByText(C.layerLabel.user)).toBeInTheDocument();
    await user.click(within(c).getByRole('button', { name: `${C.diff}: ${title}` }));
    expect(c.querySelector('[data-op="add"]')?.textContent).toContain('My own opening line');
    expect(c.querySelector('[data-op="remove"]')).not.toBeNull();
    await user.click(within(c).getByRole('button', { name: `${C.reset}: ${title}` }));
    await waitFor(async () => expect((await card(title)).dataset.source).toBe('built-in'));
    expect(client.calls.filter((x) => x.method === 'defaults.set').at(-1)!.params).toEqual({ id: ID, text: null });
  });

  it('a project scope sends the project id', async () => {
    setLab('on');
    const client = host();
    const { user } = renderWithIdx(<LayeredDefaults projectId="p1" />, { client });
    const c = await card(title);
    await user.click(within(c).getByRole('button', { name: `${C.edit}: ${title}` }));
    await user.type(within(c).getByRole('textbox'), ' extra');
    await user.click(within(c).getByRole('button', { name: C.save }));
    await waitFor(() => expect(client.calls.find((x) => x.method === 'defaults.set')!.params).toMatchObject({ projectId: 'p1', id: ID }));
  });
});
