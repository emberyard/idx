import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Permission, Project, Session } from '@idx/protocol/schemas';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { ConnContext } from './app';
import type { Connection } from './connection';
import { ChatScreen } from './screens/Chat';
import { ProjectsScreen } from './screens/Projects';
import { NO_SAFETY, usePhone } from './store';

/** IDX-1592 lane D: small-screen polish (audit findings 11 to 15). */
const now = Date.now();
const project = { id: 'p1', name: 'idx', path: '/work/idx', kind: 'folder' } as unknown as Project;
const session = { id: 'k', projectId: 'p1', profileId: 'a', kind: 'claude', title: 'Release v0.1.89 and push the tag to the remote', status: 'needs_you', createdAt: 1, updatedAt: 1, lastEventAt: now - 60_000, pinned: false, archived: false } as Session;
const tool = { id: 't', sessionId: 'k', ts: 1, tool: 'Bash', title: 'Run a script', input: { command: 'node scripts/resize.mjs --all' }, description: 'node scripts/resize.mjs --all', risk: { level: 'caution', reason: 'Runs a script' }, isQuestion: false, allowAlways: true } as unknown as Permission;
const conn = { call: vi.fn(async () => ({})), retryNow: vi.fn() } as unknown as Connection;
const css = readFileSync(join(__dirname, 'styles.css'), 'utf8');
const open = (pending: Permission[]) => {
  usePhone.setState({ conn: 'online', projects: [project], sessions: { k: session }, attention: [], profiles: [], chats: { k: { messages: [], pending, streaming: {}, loaded: true } }, loadedAt: now, waiting: {} });
  return render(<ConnContext.Provider value={conn}><ChatScreen id="k" /></ConnContext.Provider>);
};

afterEach(() => { cleanup(); usePhone.setState({ conn: 'connecting', safety: NO_SAFETY, waiting: {}, chats: {} }); });

describe('phone polish, small screens', () => {
  it('lets a long chat title use two lines instead of one truncated line', () => {
    expect(css).toMatch(/\.bar-title h1 \{[^}]*-webkit-line-clamp: 2/);
    expect(css).not.toMatch(/\.bar-title h1 \{[^}]*white-space: nowrap/);
  });

  it('keeps the answer buttons whole: no label wraps, the pair stacks when it does not fit', () => {
    expect(css).toMatch(/\.actions \.btn \{[^}]*white-space: nowrap/);
    expect(css).toMatch(/\.actions \.btn \{[^}]*min-width: max-content/);
  });

  it('puts the model and mode chips in the same bar as add, mic and send (no second row)', () => {
    open([]);
    const bar = screen.getByTestId('composer-add').closest('.composer-bar')!;
    expect(bar.contains(screen.getByTestId('mode-button'))).toBe(true);
    expect(bar.contains(screen.getByTestId('send'))).toBe(true);
    expect(css).not.toMatch(/\.composer-runs \{ order: -1/);
  });

  it('marks the chat as asking while a request waits, so a phone on its side can hide the title row', () => {
    open([tool]);
    const main = screen.getByTestId('composer').closest('main')!;
    expect(main).toHaveAttribute('data-asking');
    // Landscape: only the Back button stays in the strip, so the chat is never a trap.
    expect(css).toMatch(/\.screen-chat\[data-asking\] > \.bar > :not\(\.bar-back\) \{ display: none; \}/);
    expect(css).not.toMatch(/\.screen-chat\[data-asking\] > \.bar \{ display: none; \}/);
    expect(main.querySelector('.bar-back')).toBeTruthy();
    expect(screen.getByRole('button', { name: PHONE_REMOTE.app.back })).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('reply-instead'));
    expect(main).not.toHaveAttribute('data-asking');
  });

  it('reaches Settings from the third tab, not from a gear on Projects', () => {
    usePhone.setState({ conn: 'online', projects: [project], sessions: { k: session }, attention: [], profiles: [], loadedAt: now });
    render(<ConnContext.Provider value={conn}><ProjectsScreen /></ConnContext.Provider>);
    expect(screen.queryByTestId('open-settings')).toBeNull();
  });
});
