import { OPEN_PLACE } from '#config';
import { describe, expect, it } from 'vitest';
import { openPlace } from './openPlace';

describe('openPlace (IDX-523: one rule for where a thing opens)', () => {
  it('every kind opens at its home tab with no pin', () => {
    for (const k of OPEN_PLACE.kinds) expect(openPlace(k)).toBe(OPEN_PLACE.home[k]);
  });
  it('a file opens in Details (ticket 1899, one viewer); so do a plan, to-do and output; a page in Browser; a diff in Diff', () => {
    expect(openPlace('file')).toBe('details');
    expect(openPlace('plan')).toBe('details');
    expect(openPlace('todo')).toBe('details');
    expect(openPlace('output')).toBe('details');
    expect(openPlace('page')).toBe('browser');
    expect(openPlace('diff')).toBe('diff');
  });
  it('a pin moves only a kind that allows it, and only to an allowed tab', () => {
    expect(openPlace('file', { file: 'files' })).toBe('files');
    expect(openPlace('page', { page: 'files' })).toBe('browser');
    expect(openPlace('diff', { diff: 'details' })).toBe('diff');
    expect(openPlace('file', { file: 'terminal' })).toBe('details');
  });
  it('the table is consistent: home is always allowed, and every kind has a home', () => {
    for (const k of OPEN_PLACE.kinds) expect((OPEN_PLACE.allowed[k] as readonly string[]).includes(OPEN_PLACE.home[k])).toBe(true);
  });
});
