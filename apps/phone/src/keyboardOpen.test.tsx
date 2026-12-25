import { PHONE_WORDS } from '@idx/protocol/config-phone-words';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Permission, Project, Session } from '@idx/protocol/schemas';
import { keyboardOpen } from '@idx/phone-core';
import { ConnContext } from './app';
import type { Connection } from './connection';
import { ChatScreen } from './screens/Chat';
import { NO_SAFETY, usePhone } from './store';

/** IDX-1592 area 1 (keyboard open) and area 6 (New chat): one row message box, a request kept above it, 44 px suggestion chips. */
const now = Date.now();
const project = { id: 'p1', name: 'idx', path: '/work/idx', kind: 'folder' } as unknown as Project;
const session = { id: 'k', projectId: 'p1', profileId: 'a', kind: 'claude', title: 'Crop the hero', status: 'needs_you', createdAt: 1, updatedAt: 1, lastEventAt: now - 60_000, pinned: false, archived: false } as Session;
const question = { id: 'q', sessionId: 'k', ts: 1, tool: 'AskUserQuestion', isQuestion: true, allowAlways: false, input: { questions: [{ question: 'Which cache should the image service use?', multiSelect: false, options: [{ label: 'In memory' }, { label: 'Redis' }] }] } } as unknown as Permission;
const tool = { id: 't', sessionId: 'k', ts: 1, tool: 'Bash', title: 'Run a script', input: { command: 'node scripts/resize.mjs --all' }, description: 'node scripts/resize.mjs --all', risk: { level: 'caution', reason: 'Runs a script' }, isQuestion: false, allowAlways: true } as unknown as Permission;
const conn = { call: vi.fn(async () => ({})), retryNow: vi.fn() } as unknown as Connection;
const open = (pending: Permission[]) => {
  usePhone.setState({ conn: 'online', projects: [project], sessions: { k: session }, attention: [], profiles: [], chats: { k: { messages: [], pending, streaming: {}, loaded: true } }, loadedAt: now, waiting: {} });
  return render(<ConnContext.Provider value={conn}><ChatScreen id="k" /></ConnContext.Provider>);
};
const fakeViewport = (visible: number) => {
  const vv = Object.assign(new EventTarget(), { height: visible, scale: 1 });
  Object.defineProperty(window, 'visualViewport', { configurable: true, value: vv });
  Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value: 568 });
  return vv;
};
const typeInto = (el: HTMLElement) => { el.focus(); fireEvent.focusIn(el); };

afterEach(() => {
  cleanup();
  Object.defineProperty(window, 'visualViewport', { configurable: true, value: undefined });
  usePhone.setState({ conn: 'connecting', safety: NO_SAFETY, waiting: {}, chats: {} });
});

describe('keyboardOpen: the one rule', () => {
  it('is open only when the visible height is much shorter, nothing is zoomed and a field has focus', () => {
    expect(keyboardOpen({ innerHeight: 568, visibleHeight: 308, scale: 1, editing: true })).toBe(true);
    expect(keyboardOpen({ innerHeight: 568, visibleHeight: 308, scale: 1, editing: false })).toBe(false);
    expect(keyboardOpen({ innerHeight: 568, visibleHeight: 308, scale: 2, editing: true })).toBe(false);
    expect(keyboardOpen({ innerHeight: 568, visibleHeight: 520, scale: 1, editing: true })).toBe(false);
  });
});

describe('chat with the keyboard up', () => {
  it('marks the screen with the visible height while typing, and not without the keyboard', () => {
    fakeViewport(568);
    open([]);
    expect(screen.getByTestId('composer').closest('main')).not.toHaveAttribute('data-keyboard');
    cleanup();
    const vv = fakeViewport(308);
    open([]);
    const box = screen.getByTestId('composer');
    typeInto(box);
    const main = box.closest('main')!;
    expect(main).toHaveAttribute('data-keyboard');
    expect(main.style.getPropertyValue('--idx-vv-height')).toBe('308px');
    // The keys go away: back to the full screen.
    vv.height = 568;
    act(() => { vv.dispatchEvent(new Event('resize')); });
    expect(main).not.toHaveAttribute('data-keyboard');
  });

  it('keeps a question title pinned above the message box when replying in free text', () => {
    fakeViewport(308);
    open([question]);
    fireEvent.click(screen.getByTestId('reply-instead'));
    typeInto(screen.getByTestId('composer'));
    const pin = screen.getByTestId('reply-pin');
    expect(screen.getByTestId('reply-pin-title').textContent).toBe('Which cache should the image service use?');
    const form = screen.getByTestId('composer').closest('form')!;
    expect(pin.compareDocumentPosition(form) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByTestId('thread').contains(pin)).toBe(false);
    expect(screen.queryByTestId('approval-dock')).toBeNull();
  });

  it('keeps risk, one command line, and Deny / Review for an approval replied to instead; Review shows the full card', () => {
    fakeViewport(308);
    open([tool]);
    fireEvent.click(screen.getByTestId('reply-instead'));
    typeInto(screen.getByTestId('composer'));
    const pin = screen.getByTestId('reply-pin');
    expect(within(pin).getByTestId('reply-pin-command').textContent).toBe('node scripts/resize.mjs --all');
    expect(within(pin).getByTestId('deny')).toBeInTheDocument();
    expect(within(pin).getByTestId('allow').textContent).toBe(PHONE_WORDS.buttons.review);
    expect(within(pin).queryByTestId('deny-with-note')).toBeNull();
    expect(pin.textContent).toMatch(/Nothing is allowed yet/);
    // Ticket 2012: one tap never allows from here, whatever the length: it shows the card with the whole command.
    fireEvent.click(within(pin).getByTestId('allow'));
    expect(screen.queryByTestId('reply-pin')).toBeNull();
    expect(screen.getByTestId('approval-dock')).toBeInTheDocument();
    expect(screen.queryByTestId('allow-undo')).toBeNull();
  });

  it('shows the request card in the thread as before when the keyboard is down', () => {
    fakeViewport(568);
    open([question]);
    fireEvent.click(screen.getByTestId('reply-instead'));
    expect(screen.queryByTestId('reply-pin')).toBeNull();
    expect(screen.getByTestId('approval-dock')).toBeInTheDocument();
  });
});

describe('styles: one-row composer and 44 px suggestion chips', () => {
  const css = readFileSync(join(__dirname, 'styles.css'), 'utf8');
  it('hides chips and mic and lays the box out in one row only with the keyboard up', () => {
    expect(css).toMatch(/\.screen-chat\[data-keyboard\] \.composer-box \{ flex-direction: row;/);
    expect(css).toMatch(/\.screen-chat\[data-keyboard\] :is\([^)]*\.composer-runs[^)]*\.composer-mic[^)]*\) \{ display: none; \}/);
  });
  it('makes the New chat suggestion chips as tall as every other touch target', () => {
    expect(css).toMatch(/\.newchat-templates \.chip \{ min-height: var\(--touch\);/);
  });
  it('puts the New chat Start bar in the flow under a scrolling form, so it never covers a section', () => {
    expect(css).toMatch(/\.screen-form-split \.dock \{ position: static;/);
    expect(css).toMatch(/\.screen-form-split \.form \{ flex: 1 1 auto; min-height: 0; overflow-y: auto;/);
    expect(readFileSync(join(__dirname, 'screens/NewChatSheet.tsx'), 'utf8')).toMatch(/className="screen screen-form screen-form-split"/);
  });
});
