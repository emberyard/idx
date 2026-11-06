import { describe, expect, it } from 'vitest';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { DESKTOP_BROWSER } from '@idx/protocol/config-desktop-browser';
import { browserChord, orderBrowserChats } from '@idx/protocol/config-desktop-browser';
import { browserMethodAllowed, browserSocketUrl, isBrowserSurface } from './surface';

describe('IDX-997 browser surface', () => {
  it('stays inside the phone allow-list and puts no token in the socket URL', () => {
    for (const method of DESKTOP_BROWSER.methods) expect(PHONE_REMOTE.methods).toContain(method);
    expect(browserMethodAllowed('session.send')).toBe(true);
    expect(browserMethodAllowed('session.setMode')).toBe(false);
    expect(browserMethodAllowed('fs.read')).toBe(false);
    expect(browserSocketUrl({ protocol: 'https:', host: 'mac.ts.net' })).toBe('wss://mac.ts.net/desktop-ws');
    expect(browserSocketUrl({ protocol: 'https:', host: 'mac.ts.net' })).not.toContain('token');
    expect(isBrowserSurface({ documentElement: { dataset: { idxSurface: 'browser' } } })).toBe(true);
    expect(isBrowserSurface({ documentElement: { dataset: {} } })).toBe(false);
  });

  it('puts Needs you first and hides archived chats', () => {
    const rows = orderBrowserChats([
      { id: 'a', status: 'idle', updatedAt: 3, archived: false },
      { id: 'b', status: 'needs_you', updatedAt: 1, archived: false },
      { id: 'c', status: 'working', updatedAt: 2, archived: true },
      { id: 'd', status: 'working', updatedAt: 2, archived: false },
    ]);
    expect(rows.map((r) => r.id)).toEqual(['b', 'd', 'a']);
  });

  it('keeps letters for the message box and still leaves it with Escape', () => {
    expect(browserChord('j', false)).toBe('down');
    expect(browserChord('a', true)).toBeNull();
    expect(browserChord('Escape', true)).toBe('list');
    expect(browserChord('Enter', false)).toBe('open');
  });
});
