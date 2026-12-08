import { MASTER_CHAT } from '@idx/protocol/config-master';
import type { LabRow } from '@idx/protocol/schemas';
import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BETA_MARK, LABS, labStage, type LabFeature } from '#config';
import { SessionHeader } from '../chat/SessionHeader';
import { HomeMaster } from '../home/HomeMaster';
import { SettingsNav } from '../settings/SettingsNav';
import { SettingsView } from '../settings/SettingsView';
import { startLabsFeed, useLabsStore } from '../store/labs';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { mockMatchMedia } from '../test/media';
import { openFolds } from '../test/openFolds';
import { renderWithIdx } from '../test/render';
import { BetaMark } from '../ui';
import { AppMasterRow } from './AppMasterRow';
import { MasterRow } from './MasterRow';
import { MasterWorkPanel } from './MasterWorkPanel';

// IDX-1628: the Beta mark reads ONE field, `stage: 'beta'` on the feature's LABS.features row, on every surface a beta feature is entered from.
const BETA_IDS = ['master.chat', 'master.fresh'];
const features = LABS.features as unknown as LabFeature[];
const stageOf = (id: string) => features.find((f) => f.id === id) as { stage?: 'beta' };
const rowOf = (f: LabFeature): LabRow => ({
  id: f.id, name: f.name, what: f.what, writes: f.writes, since: f.since, ships: f.ships,
  limited: f.limited.kind === 'projects' ? { kind: 'projects' } : { kind: 'cap', unit: f.limited.unit, default: f.limited.default, min: f.limited.min, max: f.limited.max },
  state: 'on', projects: [], cap: null,
});
const labsOn = () => ({ features: [{ ...rowOf(features.find((f) => f.id === MASTER_CHAT.labId)!) }] });
const P = 'p1';
const project = makeProject({ id: P, name: 'site', kind: 'repo', path: '/code/site', quick: false });
const master = makeSession({ id: 'm1', projectId: P, title: 'first words', role: 'master', providerSessionId: 'prov-m1' });
const ready = { recentLoad: { status: 'ready' as const, error: null } };
const base = { ...ready, activeProjectId: P, windowProjectIds: [P], projects: { [P]: project }, sessions: { m1: master }, sessionsLoad: { [P]: { status: 'ready' as const, error: null } } };

let saved: Array<'beta' | undefined> = [];
beforeEach(() => {
  saved = BETA_IDS.map((id) => stageOf(id).stage);
  useLabsStore.setState({ snapshot: labsOn(), load: 'ready' });
});
afterEach(() => {
  BETA_IDS.forEach((id, i) => { const f = stageOf(id); if (saved[i]) f.stage = saved[i]; else delete f.stage; });
  useLabsStore.setState({ snapshot: null, load: 'loading' });
});
/** Take the stage off master.chat, to prove a non-beta feature shows no mark on the same surface. */
const makeStable = () => { delete stageOf(MASTER_CHAT.labId).stage; };
const marks = (root: ParentNode = document) => [...root.querySelectorAll('[data-beta-mark]')];

describe('IDX-1628: the Beta mark', () => {
  it('the config marks exactly master.chat and master.fresh, and nothing else (run.watch is not beta)', () => {
    expect(features.filter((f) => f.stage === 'beta').map((f) => f.id).sort()).toEqual([...BETA_IDS].sort());
    expect(labStage('app.signals')).toBeUndefined();
  });
  it('is one small neutral tag with its words and hover text from config, and draws nothing for a non-beta feature', () => {
    render(<><BetaMark labId="master.chat" /><BetaMark labId="run.watch" /></>);
    const [m, ...rest] = marks();
    expect(rest).toHaveLength(0);
    expect(m).toHaveTextContent(BETA_MARK.word);
    expect(screen.getByRole('note', { name: BETA_MARK.hover })).toBe(m);
    expect(m!.className).not.toMatch(/attn|danger|ok-|purple|red|amber/);
  });
  it('sidebar: the CEO row and the Team Lead row show it, and lose it when the feature is not beta', async () => {
    const client = createFakeHost({ 'work.counts': () => ({ open: 0, needsYou: 0, done: 0 }) });
    const { unmount } = renderWithIdx(<><AppMasterRow /><MasterRow projectId={P} nested /></>, { client, state: base });
    await waitFor(() => expect(document.querySelector('[data-app-master-row] [data-beta-mark]')).not.toBeNull());
    expect(document.querySelector('[data-master-row] [data-beta-mark]')).not.toBeNull();
    unmount();
    makeStable();
    renderWithIdx(<><AppMasterRow /><MasterRow projectId={P} nested /></>, { client, state: base });
    await screen.findByRole('button', { name: new RegExp(MASTER_CHAT.appMaster.row.label) });
    expect(marks()).toHaveLength(0);
  });
  it('the coordinator chat header shows it only while the feature is beta', async () => {
    mockMatchMedia((q) => q.includes('min-width'));
    const state = { ...base, activeSessionByProject: { [P]: 'm1' }, sidebarOpen: true, messagesLoad: { m1: { status: 'ready' as const, error: null } } };
    const { unmount } = renderWithIdx(<SessionHeader />, { client: createFakeHost({}), state });
    await waitFor(() => expect(document.querySelector('[data-master-title] [data-beta-mark]')).not.toBeNull());
    unmount();
    makeStable();
    renderWithIdx(<SessionHeader />, { client: createFakeHost({}), state });
    await waitFor(() => expect(document.querySelector('[data-master-title]')).not.toBeNull());
    expect(marks()).toHaveLength(0);
  });
  it('the Home CEO box shows it above the box, not inside the message box, and only while beta', async () => {
    const state = { activeProjectId: null, view: 'home' as const, windowProjectIds: [P], projects: { [P]: project }, sessions: {}, profiles: [makeProfile({ id: 'personal', label: 'Personal', provider: 'claude', kind: 'claude-subscription' })], draft: { model: null, mode: 'ask' as const, profileId: 'personal' } };
    const client = createFakeHost({ 'work.countsByProject': () => [] });
    const { unmount } = renderWithIdx(<HomeMaster />, { client, state });
    await screen.findByTestId('composer');
    expect(document.querySelector('[data-home-master] > [data-home-master-beta] [data-beta-mark]')).not.toBeNull();
    expect(document.querySelector('[data-testid="composer"] [data-beta-mark]')).toBeNull();
    unmount();
    makeStable();
    renderWithIdx(<HomeMaster />, { client, state });
    await screen.findByTestId('composer');
    expect(marks()).toHaveLength(0);
  });
  it('Labs shows the Beta mark on exactly the beta rows, and the row is named CEO and Team Lead', async () => {
    const all = features.filter((f) => !f.retired).map(rowOf);
    const client = createFakeHost({ 'labs.get': () => ({ features: all }) });
    const stop = startLabsFeed(client);
    renderWithIdx(<><SettingsNav /><SettingsView /></>, { client, state: { view: 'settings', settingsSection: 'general' } });
    await waitFor(() => expect(document.querySelector('[data-advanced-toggle]')).not.toBeNull());
    await openFolds();
    await waitFor(() => expect(document.querySelector('[data-lab]')).not.toBeNull());
    const labs = [...document.querySelectorAll('[data-lab]')];
    expect(labs.length).toBeGreaterThan(2);
    for (const li of labs) {
      const id = li.getAttribute('data-lab')!;
      expect(li.querySelectorAll('[data-beta-mark]').length, id).toBe(BETA_IDS.includes(id) ? 1 : 0);
    }
    expect(document.querySelector('[data-lab="master.chat"]')).toHaveTextContent('Chats that hand out work');
    stop();
  });
});

describe('ticket 1628: Off hides the whole CEO and Team Lead feature at once, On brings it back with its chats', () => {
  const offOn = (on: boolean) => { const f = features.find((x) => x.id === MASTER_CHAT.labId)!; useLabsStore.setState({ snapshot: { features: [{ ...rowOf(f), state: on ? 'on' : 'off' }] }, load: 'ready' }); };
  const sel = ['[data-app-master-row]', '[data-master-row]', '[data-home-master]', '[data-master-work]', '[data-beta-mark]'];
  const shown = () => sel.filter((q) => document.querySelector(q) !== null);
  const surfaces = <><AppMasterRow /><MasterRow projectId={P} nested /><HomeMaster /><MasterWorkPanel projectId={P} /></>;
  const homeState = { ...base, view: 'home' as const, profiles: [makeProfile({ id: 'personal', label: 'Personal', provider: 'claude', kind: 'claude-subscription' })], draft: { model: null, mode: 'ask' as const, profileId: 'personal' } };
  it('with the switch Off nothing of it is drawn, and no coordinator call is made', async () => {
    offOn(false);
    const client = createFakeHost({ 'work.counts': () => ({ open: 1, needsYou: 0, done: 0 }), 'work.countsByProject': () => [], 'work.list': () => [], 'asks.list': () => ({ rows: [], answeredCount: 0, droppedCount: 0 }) });
    renderWithIdx(surfaces, { client, state: homeState });
    await new Promise((r) => setTimeout(r, 50));
    expect(shown()).toEqual([]);
    expect(client.calls.filter((c) => /^(work|master)\./.test(c.method))).toEqual([]);
  });
  it('flipping Off then On in the same window hides then restores every surface; the chat row is untouched', async () => {
    offOn(true);
    const client = createFakeHost({ 'work.counts': () => ({ open: 1, needsYou: 0, done: 0 }), 'work.countsByProject': () => [], 'work.list': () => [], 'asks.list': () => ({ rows: [], answeredCount: 0, droppedCount: 0 }) });
    const { store } = renderWithIdx(surfaces, { client, state: homeState });
    await waitFor(() => expect(shown()).toEqual(expect.arrayContaining(['[data-app-master-row]', '[data-master-row]', '[data-home-master]', '[data-master-work]', '[data-beta-mark]'])));
    act(() => offOn(false));
    await waitFor(() => expect(shown()).toEqual([]));
    expect(store.getState().sessions.m1?.role).toBe('master'); // the chat and its row are kept
    act(() => offOn(true));
    await waitFor(() => expect(shown()).toContain('[data-master-row]'));
  });
  it('with Off the coordinator header falls back to an ordinary chat header', async () => {
    offOn(false);
    mockMatchMedia((q) => q.includes('min-width'));
    renderWithIdx(<SessionHeader />, { client: createFakeHost({}), state: { ...base, activeSessionByProject: { [P]: 'm1' }, sidebarOpen: true, messagesLoad: { m1: { status: 'ready' as const, error: null } } } });
    await waitFor(() => expect(document.querySelector('header')).not.toBeNull());
    expect(document.querySelector('[data-master-title], [data-beta-mark]')).toBeNull();
  });
});
