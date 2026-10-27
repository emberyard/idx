import { describe, expect, it } from 'vitest';
import { browserKeyAction } from './browser-keys';

const k = (key: string, mods: Partial<{ meta: boolean; shift: boolean; alt: boolean; control: boolean }> = {}, code?: string) =>
  ({ type: 'keyDown', key, ...(code ? { code } : {}), meta: false, shift: false, alt: false, control: false, ...mods });

describe('browserKeyAction (IDX-65)', () => {
  it('maps the browser shortcuts from the SHORTCUTS table', () => {
    expect(browserKeyAction(k('f', { meta: true }))).toBe('find');
    expect(browserKeyAction(k('=', { meta: true }))).toBe('zoomIn');
    expect(browserKeyAction(k('+', { meta: true, shift: true }))).toBe('zoomIn');
    expect(browserKeyAction(k('-', { meta: true }))).toBe('zoomOut');
    expect(browserKeyAction(k('0', { meta: true }))).toBe('zoomReset');
    expect(browserKeyAction(k('r', { meta: true }))).toBe('reload');
    expect(browserKeyAction(k('r', { meta: true, shift: true }))).toBe('hardReload');
    expect(browserKeyAction(k('ˆ', { meta: true, alt: true }, 'KeyI'))).toBe('devtools');
    expect(browserKeyAction(k('˜', { meta: true, alt: true }, 'KeyN'))).toBe('popOut');
    expect(browserKeyAction(k('l', { meta: true }))).toBe('address');
    // IDX-53: ⌘W in the page closes that tab (never the page's own handler, never the window).
    expect(browserKeyAction(k('w', { meta: true }))).toBe('close');
    expect(browserKeyAction(k('w', { meta: true, shift: true }))).toBeNull();
    // IDX-461: ⌘T in the page is a new Browser tab; ⌥⌘T (Claude terminal) stays with the app.
    expect(browserKeyAction(k('t', { meta: true }))).toBe('newTab');
    expect(browserKeyAction(k('†', { meta: true, alt: true }, 'KeyT'))).toBeNull();
    // IDX-657: ⌘⇧A lists every tab; IDX-659: ⌘⇧J switches the panel between beside the chat and full width.
    expect(browserKeyAction(k('A', { meta: true, shift: true }))).toBe('allTabs');
    expect(browserKeyAction(k('J', { meta: true, shift: true }))).toBe('maximize');
  });
  it('leaves everything else (and key-ups) to the page', () => {
    expect(browserKeyAction(k('f'))).toBeNull();
    expect(browserKeyAction(k('a', { meta: true }))).toBeNull();
    expect(browserKeyAction({ ...k('f', { meta: true }), type: 'keyUp' })).toBeNull();
  });
});
