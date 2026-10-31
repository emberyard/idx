import { describe, expect, it } from 'vitest';
import { ANNOTATE, ANNOTATE_LAB_ID, LABS, SHORTCUTS, SHORTCUT_GUIDE, annotationPageKey, formatAnnotation, type AnnotationTarget } from '../src/config.js';

const target: AnnotationTarget = {
  kind: 'element', selector: 'main > button.buy', tag: 'button', html: '<button class="buy">Buy</button>', text: 'Buy   now', selection: 'some text',
  styles: { color: 'rgb(0, 0, 0)', 'font-size': '14px', 'not-listed': 'x' }, rect: { x: 10.4, y: 20.6, w: 80, h: 30 }, viewport: { w: 1000, h: 700 },
};
const base = { kind: 'ask' as const, note: 'Why grey?', url: 'http://localhost:3000/shop', title: 'Shop', target, hasScreenshot: true };

describe('ticket 516 formatAnnotation', () => {
  it('names the note, address, target, selector, box, text, selection, key styles, html and the screenshot', () => {
    const t = formatAnnotation(base);
    expect(t).toContain('**Question about the page**');
    expect(t).toContain('Note: Why grey?');
    expect(t).toContain('- Address: http://localhost:3000/shop');
    expect(t).toContain('- Target: <button>');
    expect(t).toContain('- Selector: `main > button.buy`');
    expect(t).toContain('x 10, y 21, 80 x 30');
    expect(t).toContain('- Text: Buy now');
    expect(t).toContain('- Selected text: some text');
    expect(t).toContain('color: rgb(0, 0, 0); font-size: 14px');
    expect(t).not.toContain('not-listed');
    expect(t).toContain('```html\n<button class="buy">Buy</button>\n```');
    expect(t).toContain(ANNOTATE.text.screenshot);
    expect(formatAnnotation({ ...base, hasScreenshot: false })).not.toContain(ANNOTATE.text.screenshot);
  });
  it('has one heading per kind and says "area" for a drag', () => {
    expect(formatAnnotation({ ...base, kind: 'change' })).toContain('**Change requested on the page**');
    expect(formatAnnotation({ ...base, kind: 'comment' })).toContain('**Comment on the page**');
    const area = formatAnnotation({ ...base, target: { ...target, kind: 'area', html: '', text: '', styles: {} } });
    expect(area).toContain('- Target: area');
    expect(area).not.toContain('```html');
  });
  it('cuts long fields and cannot be broken out of its code fence', () => {
    const t = formatAnnotation({ ...base, note: 'n'.repeat(ANNOTATE.limits.noteChars + 50), target: { ...target, html: '<p>```' + 'x'.repeat(ANNOTATE.limits.htmlChars * 2) + '</p>', selector: 'a`b' } });
    expect(t).toContain(`${'n'.repeat(ANNOTATE.limits.noteChars)}…`);
    expect(t).toContain("`a'b`");
    expect(t.split('```').length).toBe(3); // exactly one fenced block
    expect(t.length).toBeLessThan(ANNOTATE.limits.htmlChars + ANNOTATE.limits.noteChars + 1500);
  });
  it('keeps no empty lines for a title or selection that is blank', () => {
    const t = formatAnnotation({ ...base, title: '  ', note: '', target: { ...target, selection: '', text: '' } });
    expect(t).not.toContain('- Title');
    expect(t).not.toContain('Selected text');
    expect(t).not.toContain('Note:');
  });
});

describe('ticket 516 annotationPageKey', () => {
  it('is one page for the fragment and a trailing slash, a different page for another path or query', () => {
    const k = annotationPageKey('http://localhost:3000/shop');
    expect(annotationPageKey('http://localhost:3000/shop/')).toBe(k);
    expect(annotationPageKey('http://localhost:3000/shop#cart')).toBe(k);
    expect(annotationPageKey('http://localhost:3000/shop?x=1')).not.toBe(k);
    expect(annotationPageKey('http://localhost:3000/')).toBe('http://localhost:3000/');
    expect(annotationPageKey('file:///Users/a/page.html')).toBe('file:///Users/a/page.html');
  });
  it('is empty for pages that cannot be annotated', () => {
    for (const u of ['about:blank', 'javascript:alert(1)', 'data:text/html,x', 'not a url', '', 'chrome://gpu']) expect(annotationPageKey(u)).toBe('');
  });
});

describe('ticket 516 registry', () => {
  it('has a Labs row (ships On), a shortcut with a guide row, and its three kinds each have words', () => {
    const row = LABS.features.find((f) => f.id === ANNOTATE_LAB_ID);
    expect(row).toMatchObject({ name: 'Annotate', ships: 'on' });
    expect(row?.since).toBe('0.1.60');
    expect(SHORTCUTS.find((s) => s.id === 'browser.annotate')?.keys).toEqual(['mod+alt+a']);
    expect(SHORTCUT_GUIDE['browser.annotate'].group).toBe('browser');
    for (const k of ANNOTATE.kinds) {
      expect(ANNOTATE.copy.kindLabels[k]).toBeTruthy();
      expect(ANNOTATE.copy.kindHelp[k]).toBeTruthy();
      expect(ANNOTATE.copy.notePlaceholder[k]).toBeTruthy();
      expect(ANNOTATE.text.heading(k)).toBeTruthy();
    }
  });
});
