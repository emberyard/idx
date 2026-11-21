import { describe, expect, it } from 'vitest';
import { LIBRARY, OUTPUTS, libraryDateSince, outputContinueText, outputKind, parseLibraryQuery } from '../src/config-search.js';

describe('library query', () => {
  it('takes prefixes off the words and keeps has:files and needs:you', () => {
    const p = parseLibraryQuery('hello in:"My App" agent:grok account:personal since:2026-01-02 until:2026-01-03 has:files needs:you');
    expect(p.text).toBe('hello');
    expect(p.projects).toEqual(['my app']);
    expect(p.agents).toEqual(['grok']);
    expect(p.account).toBe('personal');
    expect(p.hasFiles).toBe(true);
    expect(p.needsYou).toBe(true);
    expect(p.since).toBe(new Date('2026-01-02T00:00:00').getTime());
    expect(p.until).toBe(new Date('2026-01-03T23:59:59.999').getTime());
  });

  it('drops a bad date instead of searching it as a word', () => {
    const p = parseLibraryQuery('hello since:yesterday');
    expect(p.text).toBe('hello');
    expect(p.since).toBeUndefined();
  });

  it('dates: any is unbounded, today is local midnight', () => {
    const now = new Date('2026-06-15T15:00:00').getTime();
    expect(libraryDateSince('any', now)).toBeUndefined();
    expect(libraryDateSince('today', now)).toBe(new Date('2026-06-15T00:00:00').getTime());
    expect(libraryDateSince('7', now)).toBe(now - 7 * 86_400_000);
  });
});

describe('output kinds', () => {
  it('counts reports, pictures, pages and documents, and skips code', () => {
    expect(outputKind('report.md')).toBe('markdown');
    expect(outputKind('shot.PNG')).toBe('image');
    expect(outputKind('page.html')).toBe('html');
    expect(outputKind('brief.pdf')).toBe('pdf');
    expect(outputKind('notes.txt')).toBe('document');
    expect(outputKind('main.ts')).toBeNull();
  });

  it('drafts a new chat from the file and sends nothing', () => {
    expect(outputContinueText('report.md', '/tmp/report.md', 'heliofolio')).toContain('heliofolio');
    expect(outputContinueText('report.md', '/tmp/report.md', '  ')).not.toContain('heliofolio');
    expect(LIBRARY.noProject).toBe('00000000-0000-4000-8000-000000000000');
    expect(OUTPUTS.copy.empty.length).toBeGreaterThan(0);
  });
});
