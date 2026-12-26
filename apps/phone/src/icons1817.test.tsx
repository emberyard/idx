import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Project, Session } from '@idx/protocol/schemas';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { GLOSSARY } from '@idx/protocol/config';
import { ConnContext } from './app';
import type { Connection } from './connection';
import { ProjectsScreen } from './screens/Projects';
import { ProjectScreen } from './screens/Project';
import { NO_SAFETY, usePhone } from './store';
import { Icon } from './parts/icons';

afterEach(() => { cleanup(); usePhone.setState({ conn: 'connecting', safety: NO_SAFETY, waiting: {}, chats: {} }); });
const project = { id: 'p1', name: 'idx', path: '/w', kind: 'folder' } as unknown as Project;
const session = { id: 'k', projectId: 'p1', profileId: 'a', kind: 'claude', title: 'T', status: 'idle', createdAt: 1, updatedAt: 1, lastEventAt: 1, pinned: false, archived: false } as Session;
const conn = { call: vi.fn(async () => ({})), retryNow: vi.fn() } as unknown as Connection;
const shape = (el: Element) => el.querySelector('path')?.getAttribute('d');
const seed = () => usePhone.setState({ conn: 'online', projects: [project], sessions: { k: session }, attention: [], profiles: [], loadedAt: Date.now() });

describe('W-13 one meaning per glyph', () => {
  it('New project is a folder-plus with its word; New chat is the plain plus with a tooltip', () => {
    seed();
    const { unmount } = render(<ConnContext.Provider value={conn}><ProjectsScreen /></ConnContext.Provider>);
    const np = screen.getByTestId('new-project');
    expect(np.textContent).toContain(PHONE_WEB.copy.newProjectWord);
    expect(np.getAttribute('title')).toBeTruthy();
    expect(shape(np)).toBe(shape(render(<Icon name="folder-plus" />).container));
    expect(shape(np)).not.toBe(shape(render(<Icon name="plus" />).container));
    unmount();
    cleanup();
    render(<ConnContext.Provider value={conn}><ProjectScreen id="p1" /></ConnContext.Provider>);
    const nc = screen.getByTestId('new-chat');
    expect(nc.getAttribute('title')).toBe(GLOSSARY.newChat);
    expect(shape(nc)).toBe(shape(render(<Icon name="plus" />).container));
  });
});
