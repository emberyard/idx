import { hiddenContext, withoutHiddenContext } from '@idx/protocol/cli-markup';
import { INTERRUPT } from '@idx/protocol/config';
import { isSlashCommand } from '@idx/protocol/driver';
import { geminiRecordsToMessages } from '../../../packages/adapter-gemini/src/gemini-history.js';
import { describe, expect, it } from 'vitest';
import { judgeWait } from '../../../packages/adapter-claude/src/wait-guard.js';
import { HIDDEN, maskSecrets } from '../src/cli-bridge/guard.js';
import { withoutOwnTurn } from '../src/sessions/session-service.js';
import { makeSessionEnv } from './session-env.js';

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

  it("IDX's own turn read back from Gemini's store is not another writer's, and shows only the typed words", () => {
    const context = hiddenContext('Rules: be brief.\n\n<system-reminder>\nran `ls`\n</system-reminder>\n\ntiming');
    expect(context.match(/system-reminder/g)).toHaveLength(2); // one block
    const records = [
      { id: 'u', type: 'user', content: [{ text: context }, { text: 'message 2' }] },
      { id: 'g', type: 'gemini', content: 'reply' },
    ];
    expect(withoutOwnTurn(records, ['message 2'])).toEqual([]);
    expect(geminiRecordsToMessages(records as never, 's', 0)[0]!.parts).toEqual([{ type: 'text', text: 'message 2' }]);
    expect(withoutHiddenContext('keep <system-reminder>x</system-reminder>')).toBe('keep <system-reminder>x</system-reminder>');
  });

  it('a DeepSeek chat that starts fresh is set up again, once', async () => {
    const env = makeSessionEnv({ agents: ['dsh'], autoReply: true });
    try {
      const chat = await env.sessions.create({ projectId: env.projectId, kind: 'dsh' });
      const context = () => (env.lastDriver().calls.filter((c) => c.method === 'send').at(-1)!.args[0] as { context?: string }).context;
      await env.sessions.send(chat.id, { text: 'one' });
      const setup = context();
      expect(setup).toBeTruthy();
      await env.sessions.send(chat.id, { text: 'two' });
      expect(context()).toBeUndefined();
      await env.sessions.release(chat.id, { force: true });
      await env.sessions.send(chat.id, { text: 'three' });
      expect(context()).toBe(setup);
    } finally { env.cleanup(); }
  });

  it('stopping a chat that waits on a card leaves one row naming who did it', async () => {
    const env = makeSessionEnv({ permissionPrefix: '!p ' });
    try {
      for (const way of ['interrupt', 'release'] as const) {
        const [a, b] = [await env.sessions.create({ projectId: env.projectId, kind: 'claude' }), await env.sessions.create({ projectId: env.projectId, kind: 'claude' })];
        await env.sessions.send(b.id, { text: '!p ls' });
        expect(env.sessions.get(b.id).status).toBe('needs_you');
        if (way === 'interrupt') await env.sessions.interrupt(b.id, false, false, a.id);
        else await env.sessions.release(b.id, { force: true, byChat: a.id });
        const rows = env.sessions.messages(b.id).messages.flatMap((m) => m.parts).filter((p) => p.type === 'notice' && p.kind === 'stopped');
        expect(rows).toHaveLength(1);
        expect((rows[0] as { title: string }).title).not.toBe(INTERRUPT.copy.stoppedRow);
      }
    } finally { env.cleanup(); }
  });

  it('a long sleep followed by another line is still held back', () => {
    expect(judgeWait('sleep 600\ngh run view')).not.toBeNull();
    expect(judgeWait('sleep 5\necho done')).toBeNull();
  });
});
