import { describe, expect, it } from 'vitest';
import { makeMessage, makeSession, textPart } from '../test/fixtures';
import { displayedChatTitle, headerChatTitle } from './displayedTitle';

const wide = { about: true, wide: true, chars: 80 };
const ask = (id: string, text: string) => makeMessage({ id, sessionId: 's', role: 'user', parts: [textPart(text)] });

describe('header shows the chat name; the row tells chats apart', () => {
  it('at 2560 wide an auto-named chat keeps its name in the header, never first ask to latest ask', () => {
    const session = makeSession({ id: 's', title: 'Fix the login redirect', titleSource: 'auto-local' });
    const messages = [ask('a', 'Fix the login redirect'), ask('b', 'Now also add tests for the logout path please')];
    const header = headerChatTitle(session, messages);
    expect(header).toBe('Fix the login redirect');
    expect(header).not.toContain('→');
    // The sidebar row is allowed the about line at that width; the header is not.
    expect(displayedChatTitle(session, messages, wide)).toContain('→');
  });

  it('a placeholder-named chat reads as the placeholder in the header but tells itself apart in the wide row', () => {
    const session = makeSession({ id: 's', title: 'New session', titleSource: 'auto-local', preview: 'Ship the footer' });
    const messages = [ask('m', 'Ship the footer')];
    expect(headerChatTitle(session, messages)).toBe('New chat');
    const row = displayedChatTitle(session, messages, wide);
    expect(row).toContain('Ship the footer');
    expect(row).not.toBe('New chat');
  });
});
