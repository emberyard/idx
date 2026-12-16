import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { CHAT_LINK, stripChatRef } from '#config';
import { makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { ChatRefChips } from './ChatRefChips';

const ID = '0b6f2c3e-8a1d-4c1e-9a77-3d2b1f0e9c55';
const sessions = { [ID]: makeSession({ id: ID, projectId: 'p2', title: 'Fix the login bug', kind: 'gemini' }) };

function Box({ start }: { start: string }) {
  const [text, setText] = useState(start);
  return <div><output data-testid="text">{text}</output><ChatRefChips text={text} onRemove={(id) => setText((t) => stripChatRef(t, id))} /></div>;
}

describe('ticket 1758: a chat named in the message shows as a chip', () => {
  it('a pasted chat id of a known chat shows the title and the CLI mark; the text keeps the id', () => {
    renderWithIdx(<Box start={`look at ${ID}`} />, { state: { sessions } });
    const chip = screen.getByTestId('chat-ref-chips').querySelector(`[data-chat-ref-chip="${ID}"]`)!;
    expect(chip).toHaveTextContent('Fix the login bug');
    expect(chip.querySelector('[data-cli-mark]')).not.toBeNull();
    expect(screen.getByTestId('text')).toHaveTextContent(ID);
  });

  it('an idx://chat link shows one chip; an id this window does not know shows none', () => {
    renderWithIdx(<Box start={`[x](idx://chat/${ID}) and ${ID} and 11111111-2222-4333-8444-555555555555`} />, { state: { sessions } });
    expect(within(screen.getByTestId('chat-ref-chips')).getAllByRole('listitem')).toHaveLength(1);
  });

  it('no chip for plain text', () => {
    renderWithIdx(<Box start="nothing to see" />, { state: { sessions } });
    expect(screen.queryByTestId('chat-ref-chips')).toBeNull();
  });

  it('Remove takes the reference out of the text', async () => {
    renderWithIdx(<Box start={`look at ${ID}`} />, { state: { sessions } });
    await userEvent.click(screen.getByRole('button', { name: CHAT_LINK.copy.chipRemove('Fix the login bug') }));
    expect(screen.queryByTestId('chat-ref-chips')).toBeNull();
    expect(screen.getByTestId('text').textContent).toBe('look at ');
  });
});
