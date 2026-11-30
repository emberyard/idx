import { PANES_DRIVE } from '@idx/protocol/config-panes';
import { describe, expect, it } from 'vitest';
import { clickPageScript, parsePageAnswer, typePageScript } from './drive-page.js';

describe('browser page scripts', () => {
  it('keeps a hostile selector and the typed text inside JSON strings', () => {
    const hostile = '");alert(1);//';
    const value = 'a"b\\c</script>';
    const click = clickPageScript(hostile);
    const type = typePageScript(hostile, value);
    expect(click).toContain(`document.querySelector(${JSON.stringify(hostile)})`);
    expect(type).toContain(`document.querySelector(${JSON.stringify(hostile)})`);
    expect(type).toContain(JSON.stringify(value));
    expect(click.includes('querySelector(");alert')).toBe(false);
  });

  it('reads a page answer, and says so when the page did not answer', () => {
    expect(parsePageAnswer('{"ok":true,"text":"Hi"}')).toEqual({ ok: true, text: 'Hi' });
    expect(parsePageAnswer('not json')).toEqual({ ok: false, error: PANES_DRIVE.copy.noAnswer });
    expect(parsePageAnswer('{"ok":false,"error":""}')).toEqual({ ok: false });
  });
});
