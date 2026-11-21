import { describe, expect, it } from 'vitest';
import { OWNER_CELL, OWNER_CELL_BOLD, OWNER_CELL_REST, OWNER_TABLE } from '../src/config-overflow.ts';

describe('owner cell', () => {
  it('keeps the en dash, the non-breaking hyphen, the arrows, and a bold sentence', () => {
    expect(OWNER_CELL_BOLD).toContain('\u2013');
    expect(OWNER_CELL_BOLD).toContain('\u2011');
    expect(OWNER_CELL_REST).toContain('\u2192');
    expect(OWNER_CELL_REST).toContain('\u2013');
    expect(OWNER_CELL.startsWith(OWNER_CELL_BOLD)).toBe(true);
    expect(OWNER_TABLE).toContain(`**${OWNER_CELL_BOLD}**${OWNER_CELL_REST}`);
    expect(OWNER_TABLE).toContain('What we sent');
    expect(OWNER_TABLE).toContain('Result');
  });
});
