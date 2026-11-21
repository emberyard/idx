import { describe, expect, it } from 'vitest';
import { BLANK_PAGE_SCRIPT, classifyNetError } from './load-error';

describe('classifyNetError (ticket 524)', () => {
  it.each([
    [-105, 'dns'], [-137, 'dns'], [-102, 'refused'], [-7, 'timeout'], [-118, 'timeout'], [-106, 'offline'], [-109, 'offline'],
    [-6, 'notFound'], [-20, 'blocked'], [-302, 'unsupported'], [-200, 'cert'], [-201, 'cert'], [-299, 'cert'], [-999, 'other'], [-300, 'unsupported'],
  ])('net error %i → %s', (code, kind) => { expect(classifyNetError(code)).toBe(kind); });
  it('-3 (a newer navigation replaced this one) is not an error', () => { expect(classifyNetError(-3)).toBeNull(); });
});

describe('BLANK_PAGE_SCRIPT (ticket 524)', () => {
  it('is a single read-only expression (no assignments to the page, no network)', () => {
    expect(BLANK_PAGE_SCRIPT).not.toMatch(/fetch|XMLHttpRequest|innerHTML\s*=|\.remove\(|location\s*=/);
    expect(() => new Function(`return ${BLANK_PAGE_SCRIPT}`)).not.toThrow();
  });
  const run = (doc: unknown) => new Function('document', `return ${BLANK_PAGE_SCRIPT.replace(/\bdocument\b/g, 'document')}`)(doc) as boolean;
  const body = (text: string, media: boolean) => ({ contentType: 'text/html', body: { innerText: text, querySelector: () => (media ? {} : null) } });
  it('empty body = blank; text or media = not blank; no body = blank; non-HTML = not judged', () => {
    expect(run(body('', false))).toBe(true);
    expect(run(body('  \n ', false))).toBe(true);
    expect(run(body('hello', false))).toBe(false);
    expect(run(body('', true))).toBe(false);
    expect(run({ contentType: 'text/html', body: null })).toBe(true);
    expect(run({ contentType: 'image/png', body: null })).toBe(false);
  });
  it('text that appears once layout runs is not an empty page', () => {
    let laid = false;
    const doc = {
      contentType: 'text/html',
      body: {
        get offsetHeight() { laid = true; return 12; },
        get innerText() { return laid ? 'Fixture page' : ''; },
        querySelector: () => null,
      },
    };
    expect(run(doc)).toBe(false);
  });
});
