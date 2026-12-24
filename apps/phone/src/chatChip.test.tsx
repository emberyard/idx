import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Connection } from '@idx/phone-core';
import { CHAT_LINK } from '@idx/protocol/config-chat-links';
import type { Message, Session } from '@idx/protocol/schemas';
import { ConnContext } from './app';
import { MessageView } from './parts/Message';
import { usePhone } from './store';

const ID = 'a2e141a4-2b97-4a7a-a1ed-4e3b58ad0f2a';
const GONE = '11111111-2222-4333-8444-555555555555';
const chat = { id: ID, projectId: 'p1', profileId: 'personal', kind: 'claude', title: 'Conversations and replies' } as Session;
const sent = (text: string): Message => ({ id: 'm', sessionId: 's1', role: 'user', ts: 1, parts: [{ type: 'text', text }] } as Message);

afterEach(() => { cleanup(); usePhone.setState({ sessions: {} }); });

describe('IDX-1884 the phone chip', () => {
  it('a sent message shows the chat by name and opens it; no raw link or id', () => {
    usePhone.setState({ sessions: { [ID]: chat } });
    render(<MessageView m={sent(`for [old name](idx://chat/${ID})\n${ID} please`)} results={new Map()} />);
    const chip = screen.getByTestId('chat-chip');
    expect(chip.textContent).toContain('Conversations and replies');
    expect(chip.querySelector('[data-cli-mark]')).not.toBeNull();
    expect(document.body.textContent).not.toContain('idx://');
    expect(document.body.textContent).not.toContain(ID);
    fireEvent.click(chip);
    expect(window.location.hash).toContain(ID);
  });

  it('a chat the Mac does not have keeps the link name, dimmed, and says why on a tap', async () => {
    const call = vi.fn(async () => []);
    render(
      <ConnContext.Provider value={{ call } as unknown as Connection}>
        <MessageView m={sent(`see [Old laptop notes](idx://chat/${GONE}) and ${ID.replace('a2', 'b3')}`)} results={new Map()} />
      </ConnContext.Provider>,
    );
    await waitFor(() => expect(screen.getByTestId('chat-chip').getAttribute('data-chat-missing')).toBe('true'));
    expect(screen.getByTestId('chat-chip').textContent).toBe('Old laptop notes');
    expect(document.body.textContent).toContain(ID.replace('a2', 'b3'));
    fireEvent.click(screen.getByTestId('chat-chip'));
    expect(screen.getByRole('status').textContent).toContain(CHAT_LINK.copy.missing);
    expect(call).toHaveBeenCalledWith('session.list', { includeArchived: true });
  });
});
