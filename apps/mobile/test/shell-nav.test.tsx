import { beforeEach, describe, expect, it } from '@jest/globals';
import { applyLink, clearAutoSkip, narrowInbox, noteLeftChat, openSingleWait, updateKind } from '../src/links';
import { SHEET_FORM } from '../src/kit/Sheet';
import { SF_SYMBOL } from '../src/kit/symbols';
import type { IconName } from '../src/kit/base';
import { inboxSearchOptions } from '../src/nav';
import { useApp } from '../src/store';

const names: IconName[] = ['inbox', 'folder', 'search', 'pulse', 'plus', 'compose', 'desktop', 'gear', 'arrow-up', 'stop', 'close', 'x', 'mic',
  'shield', 'warn', 'octagon', 'failed', 'gauge', 'question', 'plan', 'theme', 'bell', 'chart', 'info', 'link', 'unlink', 'qr', 'keyboard', 'later', 'archive', 'open', 'copy', 'share', 'check', 'model', 'mode', 'more', 'filter', 'attach', 'arrow-down', 'usage', 'projects'];

describe('native shell', () => {
  beforeEach(() => {
    clearAutoSkip();
    useApp.setState({ route: { name: 'inbox' }, history: [], attention: [], inboxQuery: '', tab: 'inbox' });
  });

  it('maps every icon to an SF Symbol', () => {
    for (const name of names) expect(SF_SYMBOL[name]).toMatch(/^[a-z0-9.]+$/);
    expect(SF_SYMBOL.gear).toBe('gearshape');
    expect(SF_SYMBOL.inbox).toBe('tray');
    expect(SF_SYMBOL.close).toBe('xmark');
    expect(Object.keys(SF_SYMBOL).sort()).toEqual([...names].sort());
  });

  it('opens a chat from idx://chat/<id>', () => {
    expect(applyLink('idx://chat/abc')).toBe(true);
    expect(useApp.getState().route).toEqual({ name: 'chat', id: 'abc' });
    expect(applyLink('idx://pair?origin=https%3A%2F%2Fmac&code=23456789')).toBe(false);
  });

  it('opens the only waiting chat, and not again after Back until the next foreground', () => {
    useApp.setState({ attention: [{ sessionId: 'only', projectId: 'p', kind: 'permission', since: 1 }] as never, homeLoaded: true });
    expect(openSingleWait()).toBe(true);
    expect(useApp.getState().route).toEqual({ name: 'chat', id: 'only' });
    useApp.setState({ route: { name: 'inbox' }, history: [] });
    noteLeftChat('only');
    expect(openSingleWait()).toBe(false);
    expect(useApp.getState().route).toEqual({ name: 'inbox' });
    clearAutoSkip();
    expect(openSingleWait()).toBe(true);
    useApp.setState({ route: { name: 'inbox' }, attention: [{ sessionId: 'a', projectId: 'p', kind: 'permission', since: 1 }, { sessionId: 'b', projectId: 'p', kind: 'permission', since: 2 }] as never });
    clearAutoSkip();
    expect(openSingleWait()).toBe(false);
  });

  it('filters inbox rows by the search query and exposes the system search bar', () => {
    const rows = [{ session: { title: 'Billing' } }, { session: { title: 'Docs' } }];
    expect(narrowInbox(rows, '')).toHaveLength(2);
    expect(narrowInbox(rows, 'bill').map((r) => r.session.title)).toEqual(['Billing']);
    const options = inboxSearchOptions();
    expect(options.headerLargeTitleEnabled).toBe(true);
    expect(options.headerSearchBarOptions).toMatchObject({ hideWhenScrolling: false, autoCapitalize: 'none', placement: 'stacked' });
  });

  it('the sheet hugs its content', () => {
    expect(SHEET_FORM.sheetAllowedDetents).toBe('fitToContents');
    expect(SHEET_FORM.stackPresentation).toBe('formSheet');
    expect(SHEET_FORM.sheetGrabberVisible).toBe(true);
  });

  it('names the Mac when the Mac is the older side', () => {
    expect(updateKind('mac-too-old', '0.1.40')).toBe('macOld');
    expect(updateKind('app-too-old', '0.1.40')).toBe('macOld');
    expect(updateKind('app-too-old', '9.0.0')).toBe('appOld');
  });
});
