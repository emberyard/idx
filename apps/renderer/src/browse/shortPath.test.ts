import { describe, expect, it } from 'vitest';
import { folderIdTail, readableFolder, shortPath } from './Browser';

describe('IDX-1259: a folder the app made shows its readable name, not its number', () => {
  it('drops the long numeric suffix of the last folder only', () => {
    expect(readableFolder('google-sheets-workings-1781463663283')).toBe('google-sheets-workings');
    expect(readableFolder('rebel-lekhak-1778170094207')).toBe('rebel-lekhak');
    expect(readableFolder('app-2026')).toBe('app-2026');
    expect(shortPath('/Users/me/IDX/sandboxes/google-sheets-workings-1781463663283')).toBe('…/sandboxes/google-sheets-workings');
    expect(shortPath('/Users/me/code/idx')).toBe('…/code/idx');
    expect(shortPath('/work')).toBe('/work');
  });
  it('keeps the last digits for telling two folders with one name apart', () => {
    expect(folderIdTail('/a/sandboxes/x-1781463663283')).toBe('…3283');
    expect(folderIdTail('/a/sandboxes/x')).toBeNull();
  });
});
