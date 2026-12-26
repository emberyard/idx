import { beforeEach, describe, expect, it } from '@jest/globals';
import { applyLink, updateKind } from '../src/links';
import { SF_SYMBOL } from '../src/kit/symbols';
import type { IconName } from '../src/kit/base';
import { useApp } from '../src/store';

const names: IconName[] = ['inbox', 'folder', 'search', 'pulse', 'plus', 'compose', 'desktop', 'gear', 'arrow-up', 'stop', 'close', 'x', 'mic',
  'shield', 'warn', 'octagon', 'failed', 'gauge', 'question', 'plan', 'theme', 'bell', 'chart', 'info', 'link', 'unlink', 'qr', 'keyboard', 'later', 'skip', 'archive', 'pin', 'rename', 'open', 'copy', 'share', 'check', 'model', 'mode', 'more', 'menu', 'photo', 'camera', 'filter', 'attach', 'arrow-down', 'usage', 'projects', 'chats', 'user', 'offline', 'full', 'star', 'star-on'];

describe('native shell', () => {
  beforeEach(() => {
    useApp.setState({ route: { name: 'inbox' }, history: [], attention: [], tab: 'inbox' });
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

  it('names the Mac when the Mac is the older side', () => {
    expect(updateKind('mac-too-old', '0.1.40')).toBe('macOld');
    expect(updateKind('app-too-old', '0.1.40')).toBe('macOld');
    expect(updateKind('app-too-old', '9.0.0')).toBe('appOld');
  });
});
