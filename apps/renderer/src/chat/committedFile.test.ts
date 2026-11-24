import { describe, expect, it } from 'vitest';
import { fileWasCommitted } from './TurnEndCard';

describe('a commit names the files it took', () => {
  it('a committed README does not mark a different README as committed', () => {
    expect(fileWasCommitted(['README.md'], 'docs/README.md', '/proj/docs/README.md')).toBe(false);
    expect(fileWasCommitted(['README.md'], 'README.md', '/proj/README.md')).toBe(true);
    expect(fileWasCommitted(['/proj/README.md'], 'README.md', '/proj/README.md')).toBe(true);
    expect(fileWasCommitted(null, 'README.md', '/proj/README.md')).toBe(false);
  });
});
