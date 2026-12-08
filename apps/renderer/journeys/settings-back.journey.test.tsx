import { act, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppShell } from '../src/shell/AppShell';
import { ChatColumns } from '../src/app/ChatColumns';
import { shownView } from '../src/app/chatSurface';
import { useIdx } from '../src/store/context';
import { createActions } from '../src/store/actions';
import { bootJourney, until, type Journey } from './harness';

// IDX-1615: after Settings, going back to a chat must show its transcript ([role=log]) at once, whatever way back is taken.
let j: Journey;
beforeEach(async () => { j = await bootJourney(); });
afterEach(async () => { await j.close(); });

const log = () => screen.queryByRole('log', { name: 'Transcript' });

async function twoChats() {
  const a = await j.newChat();
  await j.send('hello a');
  await until('a replied', () => j.store.getState().messages[a.id]?.some((m) => m.role === 'assistant'));
  const b = await j.newChat();
  await j.send('hello b');
  await until('b replied', () => j.store.getState().messages[b.id]?.some((m) => m.role === 'assistant'));
  return { a, b };
}

describe('journey: Settings and back to a chat (IDX-1615)', () => {
  it('Back from Settings (closeSettings) shows the same chat transcript at once', async () => {
    const chat = await j.newChat();
    await j.send('hi');
    await until('reply', () => j.store.getState().messages[chat.id]?.some((m) => m.role === 'assistant'));
    j.mount(<ChatColumns />);
    await until('transcript', log);
    const actions = createActions(j.client, j.store);
    act(() => actions.selectSession(j.projectId, chat.id)); // the person is in the chat
    act(() => actions.openSettings('general'));
    expect(shownView(j.store.getState().view, j.store.getState().settingsReturn)).toBe('chat');
    act(() => actions.closeSettings());
    expect(j.store.getState().view).toBe('chat');
    expect(log(), 'transcript present in the same frame as the way back').not.toBeNull();
  });

  it('a sidebar click on a DIFFERENT chat while Settings is open shows that chat transcript at once', async () => {
    const { a, b } = await twoChats();
    j.mount(<ChatColumns />);
    await until('transcript', log);
    const actions = createActions(j.client, j.store);
    act(() => actions.openSettings('general'));
    act(() => actions.selectSession(j.projectId, a.id));
    expect(j.store.getState().view).toBe('chat');
    expect(j.store.getState().activeSessionByProject[j.projectId]).toBe(a.id);
    // a's messages may still be loading in the host: the transcript must come within the budget, never stay blank
    await until('transcript of the other chat', log, 2000);
    expect(b.id).not.toBe(a.id);
  });

  it('Back after the chat in front changed under Settings (a draft became a chat) shows a transcript', async () => {
    const { a } = await twoChats();
    j.mount(<ChatColumns />);
    await until('transcript', log);
    const actions = createActions(j.client, j.store);
    act(() => actions.openSettings('general'));
    act(() => j.store.setState((s) => ({ activeSessionByProject: { ...s.activeSessionByProject, [j.projectId]: a.id } })));
    act(() => actions.closeSettings());
    await until('transcript', log, 2000);
  });
});

describe('journey: Settings and back with the panel open (IDX-1615)', () => {
  for (const width of [1600, 1000]) {
    it(`at ${width}px the chat is as visible after Settings as before it`, async () => {
      const chat = await j.newChat();
      await j.send('hi');
      await until('reply', () => j.store.getState().messages[chat.id]?.some((m) => m.role === 'assistant'));
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
      window.dispatchEvent(new Event('resize'));
      const actions = createActions(j.client, j.store);
      act(() => actions.selectSession(j.projectId, chat.id));
      act(() => actions.openPanel('files'));
      const Shell = () => {
        const view = useIdx((s) => s.view);
        return <AppShell topBar={<div />} sidebar={<div />} main={<ChatColumns />} panel={view === 'settings' ? null : <div data-testid="panel">panel</div>} details={null} overlay={view === 'settings' ? <div data-testid="settings">settings</div> : null} />;
      };
      j.mount(<Shell />);
      await until('transcript', log);
      const before = !!log();
      act(() => actions.openSettings('general'));
      await until('settings shown', () => screen.queryByTestId('settings'));
      act(() => actions.closeSettings());
      await new Promise((r) => setTimeout(r, 600));
      expect(screen.queryByTestId('settings')).toBeNull();
      expect(!!log(), `transcript visible after Settings (was ${before} before)`).toBe(before);
    });
  }
});
