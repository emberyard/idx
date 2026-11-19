import { describe, expect, it } from 'vitest';
import { makeMessage, makeSession, textPart } from '../test/fixtures';
import { displayedChatTitle } from './displayedTitle';

const wide = { about: true, wide: true, chars: 80 };

describe('header and sidebar share one chat name', () => {
  it('a placeholder name stays the placeholder in both places, and is not replaced by the first message', () => {
    const session = makeSession({ id: 's', title: 'New session', titleSource: 'auto-local', preview: 'Ship the footer' });
    const messages = [makeMessage({ id: 'm', sessionId: 's', role: 'user', parts: [textPart('Ship the footer')] })];
    const header = displayedChatTitle(session, messages, wide);
    const row = displayedChatTitle(session, messages, wide);
    expect(header).toBe('New chat');
    expect(row).toBe(header);
    expect(header).not.toContain('Ship the footer');
  });
});
