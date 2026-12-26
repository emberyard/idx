import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/** Ticket 1875: `SessionService.apply` is the only writer of a chat's status. */
const SRC = fileURLToPath(new URL('../src', import.meta.url));

const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const path = join(dir, e.name);
  return e.isDirectory() ? files(path) : e.name.endsWith('.ts') && !e.name.endsWith('.test.ts') ? [path] : [];
});

/** The argument text of every call that patches a stored chat: from its "(" to the matching ")". */
function patchCalls(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/\b(?:updateSession|this\.update)\(/g)) {
    let depth = 1;
    let i = m.index + m[0].length;
    const from = i;
    for (; i < text.length && depth > 0; i++) depth += text[i] === '(' ? 1 : text[i] === ')' ? -1 : 0;
    out.push(text.slice(from, i - 1));
  }
  return out;
}

const writesStatus = (args: string): boolean => /[{,]\s*status\s*[,}:]/.test(args);

describe('ticket 1875: one place stores a chat status', () => {
  it('knows a status write when it sees one', () => {
    expect(writesStatus("id, { status: 'idle' }")).toBe(true);
    expect(writesStatus('id, { status, lastError }')).toBe(true);
    expect(writesStatus('id, { title: patch.status }')).toBe(false);
  });

  it('only SessionService.apply writes one, and no SQL does it beside the store', () => {
    const found: string[] = [];
    for (const path of files(SRC)) {
      const text = readFileSync(path, 'utf8');
      const name = relative(SRC, path);
      for (const args of patchCalls(text)) if (writesStatus(args)) found.push(`${name}: ${args.split(',').slice(0, 2).join(',')}`);
      if (/UPDATE sessions SET[^'"`]*\bstatus\s*=/.test(text)) found.push(`${name}: SQL`);
    }
    expect(found).toEqual(['sessions/session-service.ts: id, { status']);
    const service = readFileSync(join(SRC, 'sessions/session-service.ts'), 'utf8');
    expect(service).not.toMatch(/\bsetStatus\b\s*\(/);
    const apply = service.slice(service.indexOf('  private apply('), service.indexOf('* IDX-920: one quiet line'));
    expect(patchCalls(apply).filter(writesStatus)).toHaveLength(1);
  });
});
