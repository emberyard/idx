// ticket 114 (temporary) Pick projects from Yantra: picker UI and its entry points. Fake host, synthetic Yantra list.
import { screen, waitFor, within } from '@testing-library/react';
import { YANTRA_IMPORT } from '#config';
import { afterEach, describe, expect, it } from 'vitest';
import type { YantraProject } from '../host/rpc';
import { createFakeHost } from '../test/fakeHost';
import { makeProject } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { YantraDataCard } from './YantraDataCard';
import { openYantraPicker, resetYantraFoundForTests, YantraHomeButton, YantraPickerHost } from './YantraPicker';

const C = YANTRA_IMPORT.copy;
const NOW = Date.now();
const list: YantraProject[] = [
  { path: '/y/sandboxes/google-sheets-1781', name: 'Universal tool', customName: true, sandbox: true, lastOpenedAt: NOW - 60_000, missing: false },
  { path: '/code/yt-metrics', name: 'yt-metrics', customName: false, sandbox: false, lastOpenedAt: NOW - 3_600_000, missing: false },
  { path: '/code/already', name: 'already', customName: false, sandbox: false, lastOpenedAt: NOW - 7_200_000, missing: false, inIdx: '11111111-1111-4111-8111-111111111111' },
  { path: '/y/sandboxes/t1-1774', name: 't1', customName: true, sandbox: true, lastOpenedAt: NOW - 86_400_000, missing: true },
];

function host(found = true) {
  return createFakeHost({
    'yantra.detect': () => ({ found }),
    'yantra.projects': () => ({ found, projects: list }),
    'yantra.add': (p) => ({ added: p.paths.map((path, i) => makeProject({ id: `aaaaaaa${i}-1111-4111-8111-111111111111`, path, name: list.find((x) => x.path === path)!.name })), already: [], skipped: [] }),
  });
}

afterEach(() => resetYantraFoundForTests());

describe('ticket 114 Pick projects from Yantra', () => {
  it('lists Yantra names, paths and sandboxes; missing folders and projects already added cannot be picked', async () => {
    const client = host();
    renderWithIdx(<YantraPickerHost />, { client });
    openYantraPicker();
    const ul = await screen.findByRole('list', { name: 'Yantra projects' });
    expect(screen.getByText(C.promise)).toBeInTheDocument();
    const rows = within(ul).getAllByRole('listitem');
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringContaining('Universal tool'), expect.stringContaining('yt-metrics'), expect.stringContaining('already'), expect.stringContaining('t1'),
    ]);
    expect(rows[0]).toHaveTextContent(C.sandbox);
    expect(rows[0]).toHaveTextContent('/y/sandboxes/google-sheets-1781');
    expect(within(rows[2]!).getByRole('checkbox')).toBeDisabled();
    expect(rows[2]).toHaveTextContent(C.already);
    expect(within(rows[3]!).getByRole('checkbox')).toBeDisabled();
    expect(rows[3]).toHaveTextContent(C.missing);
  });

  it('search filters by name or path; Add sends only the picked paths and opens them', async () => {
    const client = host();
    const { user } = renderWithIdx(<YantraPickerHost />, { client });
    openYantraPicker();
    await screen.findByRole('list', { name: 'Yantra projects' });
    await user.type(screen.getByRole('textbox', { name: C.search }), 'universal');
    expect(within(screen.getByRole('list', { name: 'Yantra projects' })).getAllByRole('listitem')).toHaveLength(1);
    await user.click(screen.getByRole('checkbox', { name: 'Universal tool' }));
    await user.click(screen.getByRole('button', { name: 'Add 1' }));
    await waitFor(() => expect(client.calls.find((c) => c.method === 'yantra.add')?.params).toEqual({ paths: ['/y/sandboxes/google-sheets-1781'] }));
    await waitFor(() => expect(screen.queryByRole('list', { name: 'Yantra projects' })).toBeNull());
  });

  it('Select all picks every pickable row shown (never a missing or already-added one)', async () => {
    const client = host();
    const { user } = renderWithIdx(<YantraPickerHost />, { client });
    openYantraPicker();
    await screen.findByRole('list', { name: 'Yantra projects' });
    await user.click(screen.getByRole('button', { name: 'Select all' }));
    await user.click(screen.getByRole('button', { name: 'Add 2' }));
    await waitFor(() => expect(client.calls.find((c) => c.method === 'yantra.add')?.params).toEqual({ paths: ['/y/sandboxes/google-sheets-1781', '/code/yt-metrics'] }));
  });

  it('entry points show only when Yantra data is found', async () => {
    const yes = host(true);
    const a = renderWithIdx(<><YantraHomeButton /><YantraDataCard /></>, { client: yes });
    expect(await screen.findAllByRole('button', { name: C.menu })).toHaveLength(2);
    a.unmount();
    resetYantraFoundForTests();
    const no = host(false);
    renderWithIdx(<><YantraHomeButton /><YantraDataCard /></>, { client: no });
    await waitFor(() => expect(no.calls.some((c) => c.method === 'yantra.detect')).toBe(true));
    expect(screen.queryByRole('button', { name: C.menu })).toBeNull();
  });
});
