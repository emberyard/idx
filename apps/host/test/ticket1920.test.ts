import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { pausedMessages, makeSessionEnv, type SessionEnv } from './session-env.js';

/** Ticket 1920: Resume from a phone sends what the paused row itself holds: a phone cannot name the Mac's picture files. */
let env: SessionEnv;
afterEach(async () => { await env.sessions.stopAll(); env.cleanup(); });

describe('resume of a paused message from a phone', () => {
  it('sends the row\'s words and pictures, once', async () => {
    env = makeSessionEnv({ holdPrefix: '!hold', gemini: true });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'gemini' });
    await env.sessions.send(s.id, { text: '!hold build it' });
    const picture = join(env.projectDir ?? process.env.TMPDIR ?? '.', 'ticket1920.png');
    writeFileSync(picture, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
    await env.sessions.send(s.id, { text: 'look at this', images: [picture] });
    await env.sessions.interrupt(s.id);
    const row = pausedMessages(env.sessions, s.id)[0]!.messages[0]!;
    const again = { text: '', clientId: row.clientId!, resume: true, via: 'phone' as const };
    const first = await env.sessions.send(s.id, again);
    expect(pausedMessages(env.sessions, s.id)).toEqual([]);
    const mine = () => env.sessions.messages(s.id).messages.filter((m) => m.clientId === row.clientId);
    expect(mine().map((m) => m.parts.map((p) => p.type).filter((t) => t === 'text' || t === 'image').sort())).toEqual([['image', 'text']]);
    await expect(env.sessions.send(s.id, again)).resolves.toEqual(first);
    expect(mine()).toHaveLength(1);
  });
});
