import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { COMPOSER, PERMISSION_MODES } from '#config';
import { CHAT_SURFACE } from '@idx/protocol/config-chatstd';
import { ORCHESTRATION } from '@idx/protocol/config-orchestration';
import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { OrchBoard, OrchRow } from '../host/rpc';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { DEFAULT_PREFS, usePrefs } from '../theme/prefs';
import { Composer } from './Composer';

const NOW = Date.now();
const U = (n: number) => `0000000${n}-0000-4000-8000-000000000000`;
const projects = { p1: makeProject({ id: 'p1', name: 'Outreach console', kind: 'repo', path: '/work/outreach' }) };
const profile = makeProfile({ id: 'personal', label: 'Personal' });
const draft = (over: Record<string, unknown> = {}) => ({
  activeProjectId: 'p1', projects, windowProjectIds: ['p1'], homeIn: 'p1',
  activeSessionByProject: { p1: null }, profiles: [profile],
  projectCards: { p1: { git: true, branch: 'main' } },
  draft: { model: null, mode: 'ask' as const, profileId: 'personal' },
  ...over,
}) as never;
const row = (n: number, state: OrchRow['state']): OrchRow => ({
  childId: U(n), mainId: 's1', task: `Task ${n}`, cli: 'claude', profileId: 'personal', model: null,
  state, createdAt: NOW - n * 1000, startedAt: NOW, finishedAt: null, lastLine: '',
});
const board = (rows: OrchRow[]): OrchBoard => ({ mainId: 's1', perMain: 4, rows, tokens: null, leadOn: true, via: 'tools', cannot: null, child: false });
const strip = () => screen.getByRole('group', { name: COMPOSER.strip.label });
const form = () => screen.getByRole('form', { name: 'Composer' });
const gone = (id: string) => expect(document.querySelector(id)).toBeNull();

describe('the chat surface', () => {
  it('a new chat shows the context row and the box, and nothing about workers, copies or the old notice', async () => {
    usePrefs.setState({ ...DEFAULT_PREFS, runWithoutAskingSeen: true });
    const { user } = renderWithIdx(<Composer />, { client: createFakeHost({}), state: draft() });
    const box = form();
    expect(strip().nextElementSibling).toBe(document.querySelector('.composer-surface'));
    expect(screen.queryByTestId('status-line')).toBeNull();
    gone('[data-bypass-notice]');
    gone('[data-carry-chip]');
    gone('[data-copy-choice]');
    const surface = document.querySelector('.composer-surface');
    if (!(surface instanceof HTMLElement)) throw new Error('composer surface missing');
    expect(within(surface).getByRole('textbox', { name: 'Message' })).toBeInTheDocument();
    expect(within(surface).getAllByRole('group', { name: 'Message options' })).toHaveLength(1);
    expect(box.querySelectorAll('[role="group"][aria-label="Message options"]')).toHaveLength(1);
    await user.click(within(surface).getByRole('button', { name: COMPOSER.plusMenu }));
    expect(screen.queryByRole('menuitem', { name: CHAT_SURFACE.hand })).toBeNull();
    expect(box.textContent ?? '').not.toMatch(/worker/i);
  });

  it('a chat with three workers shows one line, the width of the box, directly above the context row', async () => {
    usePrefs.setState({ ...DEFAULT_PREFS, runWithoutAskingSeen: true });
    const rows = [row(1, 'working'), row(2, 'working'), row(3, 'needs_you')];
    const client = createFakeHost({ 'orchestration.board': () => board(rows) });
    const { user, store } = renderWithIdx(<Composer />, {
      client,
      state: draft({ sidebarOpen: false, activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'idle' }) } }), // the header names no project, so the strip shows
    });
    const line = await screen.findByTestId('status-line');
    // IDX-1574: the line is the roster line (the panel's footer says the same): 3 agents running, 2 working, 1 needs you. Only the needs part is amber.
    expect(screen.getAllByTestId('status-line')).toHaveLength(1);
    expect(line).toHaveAttribute('aria-label', '3 helpers working \u00b7 1 needs you');
    expect(line.querySelectorAll('.text-attn-text')).toHaveLength(1);
    expect(line.querySelector('.text-attn-text')).toHaveTextContent('1 needs you');
    expect(form().contains(line)).toBe(true);
    expect(document.querySelector('.composer-surface')!.contains(line)).toBe(false);
    expect(line.nextElementSibling).toBe(strip());
    expect(strip().nextElementSibling).toBe(document.querySelector('.composer-surface'));
    expect(line.className).toContain('w-full');
    expect(line.className).not.toMatch(/\bmx-|w-screen/);
    expect(strip().className).toContain('mx-5');
    await user.click(within(line).getByRole('button', { name: 'Open the Agents panel' }));
    expect(store.getState().rightPanel).toMatchObject({ open: true, tab: 'agents' });
    await user.click(within(form()).getByRole('button', { name: COMPOSER.plusMenu }));
    await user.click(await screen.findByRole('menuitem', { name: CHAT_SURFACE.hand }));
    expect(await screen.findByRole('dialog', { name: ORCHESTRATION.copy.delegateTitle })).toBeInTheDocument();
  });

  it('a started chat with no workers shows no workers line', async () => {
    const client = createFakeHost({ 'orchestration.board': () => board([]) });
    renderWithIdx(<Composer />, {
      client,
      state: draft({ sidebarOpen: false, activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1' }) } }),
    });
    await waitFor(() => expect(client.calls.some((c) => c.method === 'orchestration.board')).toBe(true));
    expect(screen.queryByTestId('status-line')).toBeNull();
    expect(strip().nextElementSibling).toBe(document.querySelector('.composer-surface'));
  });

  it('the first time Run without asking is chosen, the confirm stays in the menu and is remembered once', async () => {
    usePrefs.setState({ ...DEFAULT_PREFS, runWithoutAskingSeen: false, bypassConfirmed: {} });
    const mode = PERMISSION_MODES.find((m) => m.id === 'bypass')!;
    const { user, store } = renderWithIdx(<Composer />, { client: createFakeHost({}), state: draft() });
    const open = () => user.click(screen.getByRole('button', { name: `Mode: ${PERMISSION_MODES.find((m) => m.id === 'ask')!.label}` }));
    await open();
    await user.click(await screen.findByRole('menuitemcheckbox', { name: mode.label }));
    expect(await screen.findByRole('menuitem', { name: CHAT_SURFACE.bypass.confirm })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: CHAT_SURFACE.bypass.turnOn })).toBeInTheDocument();
    await user.click(screen.getByRole('menuitem', { name: CHAT_SURFACE.bypass.cancel }));
    expect(usePrefs.getState().runWithoutAskingSeen).toBe(false);
    expect(store.getState().draft.mode).toBe('ask');
    await open();
    await user.click(await screen.findByRole('menuitemcheckbox', { name: mode.label }));
    await user.click(await screen.findByRole('menuitem', { name: CHAT_SURFACE.bypass.turnOn }));
    expect(usePrefs.getState().runWithoutAskingSeen).toBe(true);
    expect(usePrefs.getState().bypassConfirmed.p1).toBe(true);
    expect(store.getState().draft.mode).toBe('bypass');
    store.setState((s) => ({ draft: { ...s.draft, mode: 'ask' } }));
    const ask = PERMISSION_MODES.find((m) => m.id === 'ask')!;
    await user.click(await screen.findByRole('button', { name: `Mode: ${ask.label}` }));
    await user.click(await screen.findByRole('menuitemcheckbox', { name: mode.label }));
    expect(screen.queryByRole('menuitem', { name: CHAT_SURFACE.bypass.confirm })).toBeNull();
    expect(store.getState().draft.mode).toBe('bypass');
  });
});

describe('removed sentences stay out of the renderer', () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
  const phrases = [
    ['All', 'quiet'].join(' '),
    ['No workers', 'yet'].join(' '),
    ['Own working', 'copy'].join(' '),
    ['Work in the project', 'folder'].join(' '),
    ['Handed over', 'from'].join(' '),
    ['exchange', 'carried'].join(' '),
    ["Don't show", 'again'].join(' '),
    ['Don\u2019t show', 'again'].join(' '),
  ];
  const walk = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === 'node_modules' || name === 'dist' ? [] : walk(path);
    return /\.(tsx?|jsx?|html|css|md)$/.test(name) ? [path] : [];
  });

  it('does not draw the sentences that left the chat', () => {
    const hits: string[] = [];
    for (const file of [...walk(join(root, 'src')), ...walk(join(root, 'lab'))]) {
      const text = readFileSync(file, 'utf8');
      for (const phrase of phrases) if (text.includes(phrase)) hits.push(`${file}: ${phrase}`);
    }
    expect(hits).toEqual([]);
  });
});
