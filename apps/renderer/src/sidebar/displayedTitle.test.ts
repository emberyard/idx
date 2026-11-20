import { describe, expect, it } from 'vitest';
import { makeMessage, makeSession, textPart } from '../test/fixtures';
import { displayedChatTitle, headerChatTitle } from './displayedTitle';

const ask = (id: string, text: string) => makeMessage({ id, sessionId: 's', role: 'user', parts: [textPart(text)] });

describe('header and sidebar row wear one name (IDX-1234)', () => {
  it('an auto-named chat keeps its name in the header and the row, never first ask to latest ask', () => {
    const session = makeSession({ id: 's', title: 'Fix the login redirect', titleSource: 'auto-local' });
    const messages = [ask('a', 'Fix the login redirect'), ask('b', 'Now also add tests for the logout path please')];
    const header = headerChatTitle(session, messages);
    expect(header).toBe('Fix the login redirect');
    expect(header).not.toContain('→');
    expect(displayedChatTitle(session, messages)).toBe(header);
  });

  it('a placeholder-named chat reads the same in the header and the row', () => {
    const session = makeSession({ id: 's', title: 'New session', titleSource: 'auto-local', preview: 'Ship the footer' });
    const messages = [ask('m', 'Ship the footer')];
    expect(displayedChatTitle(session, messages)).toBe(headerChatTitle(session, messages));
  });
});
