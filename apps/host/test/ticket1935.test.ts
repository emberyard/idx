import { isSlashCommand } from '@idx/protocol/driver';
import { describe, expect, it } from 'vitest';
import { judgeWait } from '../../../packages/adapter-claude/src/wait-guard.js';
import { HIDDEN, maskSecrets } from '../src/cli-bridge/guard.js';

describe('ticket 1935', () => {
  it('a slash command goes alone; a pasted path is an ordinary message', () => {
    for (const t of ['/compact', '  /model opus', '/plugin:cmd now']) expect(isSlashCommand(t)).toBe(true);
    for (const t of ['/Users/someone/file.ts has a bug', '/tmp/x', 'fix /compact']) expect(isSlashCommand(t)).toBe(false);
  });

  it('ordinary words with "sk-" stay; only the key itself is hidden', () => {
    const words = 'task-notification row, ask-user-question, risk-assessment-notes.md, disk-usage-report';
    expect(maskSecrets({ title: words })).toEqual({ title: words });
    const out = maskSecrets({ line: 'key sk-ant-api03-abcdefghij1234567890 here', password: 'hunter22x' });
    expect(out).toEqual({ line: `key ${HIDDEN} here`, password: HIDDEN });
  });

  it('a long sleep followed by another line is still held back', () => {
    expect(judgeWait('sleep 600\ngh run view')).not.toBeNull();
    expect(judgeWait('sleep 5\necho done')).toBeNull();
  });
});
