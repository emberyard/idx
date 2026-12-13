import { describe, expect, it } from 'vitest';
import { CHAT_SYNC, CHAT_TERMINAL } from '@idx/protocol/config';
import { macOnlyOf } from '../src/index.ts';
import { guardCall } from '../../../apps/host/src/phone/guard.ts';
import { terminalSendRefusal } from '../../../apps/host/src/phone/terminal-send.ts';

/**
 * IDX-1592: the reason the phone shows in the list and in the chat is the reason the host gives. Each case here is run through the host's own
 * rules (`guardCall` for a message to a terminal chat, `terminalSendRefusal`, and the host's `notClaude` words for another CLI) and must agree.
 */
const term = { terminalId: 't1', since: 1 };
const chat = (over: Record<string, unknown>) => ({ kind: 'claude', profileId: 'a', permissionMode: 'ask', handoff: term, ...over }) as never;
const profiles = [{ id: 'a', metered: false }, { id: 'bill', metered: true }] as never[];
const sendVia = async (facts: { mode: string | null; metered: boolean }) => guardCall('session.send', { id: 's1', input: { text: 'hello' } }, {
  folders: async () => [], terminalChat: () => ({ mode: facts.mode, screenMode: null, bypassPrompt: false, metered: facts.metered }),
});

describe('macOnlyOf mirrors the host guard', () => {
  for (const mode of ['bypass', 'auto', 'dontAsk']) {
    it(`a terminal chat in ${mode}: same words as the guard`, async () => {
      const why = macOnlyOf(chat({ permissionMode: mode }), profiles);
      expect(why?.kind).toBe('mode');
      const g = await sendVia({ mode, metered: false });
      expect(g).toEqual({ ok: false, message: why?.reason });
      expect(terminalSendRefusal('hello', { mode, screenMode: null, bypassPrompt: false, metered: false })).toBe(why?.reason);
    });
  }
  it('a terminal chat on a billed account: same words as the guard', async () => {
    const why = macOnlyOf(chat({ profileId: 'bill' }), profiles);
    expect(why?.kind).toBe('metered');
    expect(await sendVia({ mode: 'ask', metered: true })).toEqual({ ok: false, message: why?.reason });
  });
  for (const kind of ['gemini', 'grok', 'cursor', 'codex']) {
    it(`another CLI's terminal (${kind}): the host's own notClaude words`, () => {
      expect(macOnlyOf(chat({ kind }), profiles)).toEqual({ kind: 'terminal', reason: CHAT_SYNC.phoneTerminal.notClaude(CHAT_TERMINAL.name[kind] ?? 'This agent') });
    });
  }
  for (const mode of ['ask', 'accept-edits', 'plan', null]) {
    it(`a Claude terminal in ${mode ?? 'no mode'} on a plain account is accepted by both`, async () => {
      expect(macOnlyOf(chat({ permissionMode: mode }), profiles)).toBeNull();
      expect((await sendVia({ mode, metered: false })).ok).toBe(true);
    });
  }
  it('a chat in the chat view is never tagged: the guard sends it on', async () => {
    for (const mode of ['ask', 'bypass', 'auto']) expect(macOnlyOf(chat({ permissionMode: mode, handoff: undefined }), profiles)).toBeNull();
    const g = await guardCall('session.send', { id: 's1', input: { text: 'hello' } }, { folders: async () => [], terminalChat: () => null });
    expect(g.ok).toBe(true);
  });
});
