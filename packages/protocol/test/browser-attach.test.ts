import { describe, expect, it } from 'vitest';
import { BROWSER_ATTACH, formatPageContext, resolveAttachErrors } from '../src/config.js';

const err = (message: string, source = 'app.js', line = 1) => ({ level: 'error', message, source, line });
const base = { url: 'http://localhost:3000/', title: 'My app', console: [], selection: '', hasScreenshot: true };

describe('IDX-559 formatPageContext', () => {
  it('names the address, title, no errors, no selection and the screenshot', () => {
    const t = formatPageContext(base);
    expect(t).toContain('- Address: http://localhost:3000/');
    expect(t).toContain('- Title: My app');
    expect(t).toContain('Console errors: none');
    expect(t).toContain('Selected text: none');
    expect(t).toContain(BROWSER_ATTACH.text.screenshot);
    expect(formatPageContext({ ...base, hasScreenshot: false })).not.toContain(BROWSER_ATTACH.text.screenshot);
  });
  it('keeps only errors, newest N, with source:line, and folds repeats', () => {
    const c = [err('a', 'x.js', 3), { level: 'warning', message: 'w', source: '', line: 0 }, err('b'), err('b'), err('c', '', 0)];
    const t = formatPageContext({ ...base, console: c });
    expect(t).toContain('Console errors (3)');
    expect(t).toContain('a (x.js:3)');
    expect(t).toContain('b (app.js:1) (x2)');
    expect(t).toMatch(/\nc\n/);
    expect(t).not.toContain('w (');
    const newest = formatPageContext({ ...base, console: c, maxErrors: 1 });
    expect(newest).toContain('newest 1 of 3');
    expect(newest).not.toContain('a (x.js:3)');
  });
  it('0 errors asked = none listed; bad values fall back to the default', () => {
    expect(formatPageContext({ ...base, console: [err('boom')], maxErrors: 0 })).toContain('Console errors: none');
    for (const bad of [null, undefined, -1, 1.5, 51, Number.NaN]) expect(resolveAttachErrors(bad)).toBe(BROWSER_ATTACH.defaultMaxErrors);
    expect(resolveAttachErrors(0)).toBe(0);
    expect(resolveAttachErrors(50)).toBe(50);
  });
  it('cuts long messages and selections; a selection cannot close the fence', () => {
    const t = formatPageContext({ ...base, console: [err('e'.repeat(BROWSER_ATTACH.errorChars + 50))], selection: `x\`\`\`y${'z'.repeat(BROWSER_ATTACH.selectionChars)}` });
    expect(t).toContain('e'.repeat(BROWSER_ATTACH.errorChars) + BROWSER_ATTACH.text.cut);
    expect(t).toContain(`x'''y`);
    expect(t.split('```').length - 1).toBe(4);
  });
  it('shows a load failure', () => {
    expect(formatPageContext({ ...base, loadError: 'refused: ERR' })).toContain('- The page did not load: refused: ERR');
  });
});
