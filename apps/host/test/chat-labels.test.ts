import { describe, expect, it } from 'vitest';
import type { Message, Part } from '@idx/protocol/schemas';
import { areaOf, deriveLabels, prIn, relativePath, sameLabels, stripTicketPrefix, ticketIn, withTicketPrefix } from '../src/sessions/chat-labels.js';

let n = 0;
const msg = (role: Message['role'], parts: Part[]): Message => ({ id: `m${n++}`, sessionId: 's', role, parts, ts: 1000 + n });
const say = (role: Message['role'], text: string) => msg(role, [{ type: 'text', text }]);
const files = (...f: Array<[string, number, number]>) => msg('system', [{ type: 'files_changed', files: f.map(([path, add, del]) => ({ path, add, del })) }]);
const ROOT = '/work/proj';

describe('IDX-702 ticket key', () => {
  it('finds a key and upper-cases a branch key', () => {
    expect(ticketIn('IDX-702 · fix labels')).toBe('IDX-702');
    expect(ticketIn('work on RFCRM-134 today')).toBe('RFCRM-134');
    expect(ticketIn('feat/idx-702-rule-labels', true)).toBe('IDX-702');
    expect(ticketIn('feat/idx-702-rule-labels')).toBeUndefined();
  });
  it('is not fooled by UTF-8, SHA-256, ISO-8601, versions or a lone dash', () => {
    for (const t of ['save as UTF-8', 'use SHA-256', 'ISO-8601 dates', 'AES-256 key', 'a-1', 'x-ABC-12x', 'IDX-', 'node-22']) expect(ticketIn(t), t).toBeUndefined();
  });
  it('takes the first real key, skipping a look-alike before it', () => {
    expect(ticketIn('UTF-8 handling for ABC-9')).toBe('ABC-9');
  });
});

describe('IDX-702 title prefix', () => {
  it('adds, never doubles, and strips', () => {
    expect(withTicketPrefix('Fix the thing', 'IDX-1')).toBe('IDX-1 · Fix the thing');
    expect(withTicketPrefix('IDX-1 · Fix the thing', 'IDX-1')).toBe('IDX-1 · Fix the thing');
    expect(withTicketPrefix('Fix IDX-1 thing', 'IDX-1')).toBe('Fix IDX-1 thing');
    expect(stripTicketPrefix('IDX-1 · Fix the thing')).toBe('Fix the thing');
    expect(stripTicketPrefix('Fix the thing')).toBe('Fix the thing');
  });
});

describe('IDX-702 areas and paths', () => {
  it('uses the folder under a container folder, else the top folder, none in the root', () => {
    expect(areaOf('apps/host/src/a.ts')).toBe('apps/host');
    expect(areaOf('docs/DEVELOPING.md')).toBe('docs');
    expect(areaOf('package.json')).toBeUndefined();
    expect(areaOf('apps/x.ts')).toBe('apps');
  });
  it('makes paths relative to the chat folder', () => {
    expect(relativePath('/work/proj/apps/host/a.ts', ROOT)).toBe('apps/host/a.ts');
    expect(relativePath('/elsewhere/b.ts', ROOT)).toBe('elsewhere/b.ts');
    expect(relativePath('apps/host/a.ts', ROOT)).toBe('apps/host/a.ts');
  });
});

describe('IDX-702 PR number', () => {
  it('reads a pull URL or "PR #n", newest wins', () => {
    expect(prIn(['opened https://github.com/emberyard/idx/pull/123 ok'])).toBe(123);
    expect(prIn(['see PR #5', 'later: pull request #9'])).toBe(9);
    expect(prIn(['issue #77', 'nothing'])).toBeUndefined();
  });
});

describe('IDX-702 deriveLabels', () => {
  const base = { title: 'Fix labels', kind: 'claude', model: 'opus', root: ROOT };
  it('a chat with nothing yet has only its CLI and model', () => {
    expect(deriveLabels({ ...base, messages: [] })).toEqual({ cli: 'claude', model: 'opus' });
  });
  it('title beats branch beats first asks for the ticket', () => {
    const asks = [say('user', 'please do ASK-3')];
    expect(deriveLabels({ ...base, title: 'T-1x IDX-5 fix', branch: 'feat/BR-2-x', messages: asks }).ticket).toBe('IDX-5');
    expect(deriveLabels({ ...base, branch: 'feat/BR-2-x', messages: asks }).ticket).toBe('BR-2');
    expect(deriveLabels({ ...base, messages: asks }).ticket).toBe('ASK-3');
    expect(deriveLabels({ ...base, messages: [say('user', 'a'), say('user', 'b'), say('user', 'c'), say('user', 'late LATE-9')] }).ticket).toBeUndefined();
  });
  it('does not read a ticket out of what the assistant said', () => {
    expect(deriveLabels({ ...base, messages: [say('user', 'hi'), say('assistant', 'see ZZZ-1')] }).ticket).toBeUndefined();
  });
  it('sums files once each, lines across turns, and ranks areas', () => {
    const l = deriveLabels({
      ...base, branch: 'feat/IDX-123-x',
      messages: [
        say('user', 'go'),
        files(['/work/proj/apps/host/a.ts', 10, 2], ['/work/proj/apps/host/b.ts', 5, 0], ['/work/proj/docs/x.md', 1, 1]),
        files(['/work/proj/apps/host/a.ts', 3, 1], ['/work/proj/README.md', 4, 0]),
      ],
    });
    expect(l.did).toEqual({ files: 4, add: 23, del: 4 });
    expect(l.areas).toEqual(['apps/host', 'docs']);
    expect(l.branch).toBe('feat/IDX-123-x');
    expect(l.ticket).toBe('IDX-123');
  });
  it('takes a PR from tool output', () => {
    const out = msg('assistant', [{ type: 'tool_result', id: 't', output: 'https://github.com/o/r/pull/42', isError: false }]);
    expect(deriveLabels({ ...base, messages: [out] }).pr).toBe(42);
  });
  it('sameLabels compares facts, not identity', () => {
    expect(sameLabels({ ticket: 'A-1' }, { ticket: 'A-1' })).toBe(true);
    expect(sameLabels(undefined, {})).toBe(true);
    expect(sameLabels({ ticket: 'A-1' }, { ticket: 'A-2' })).toBe(false);
  });
});
