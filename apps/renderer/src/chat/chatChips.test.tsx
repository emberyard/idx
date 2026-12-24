import { CHAT_LINK } from '#config';
import { waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { useToasts } from '../ui/Toast';
import { MasterChatContext } from '../master/MasterChatContext';
import { LazyMarkdown, preloadMarkdown } from './LazyMarkdown';
import { SentText } from './SentText';

const A = 'a2e141a4-2b97-4a7a-a1ed-4e3b58ad0f2a';
const GONE = '11111111-2222-4333-8444-555555555555';
const chat = makeSession({ id: A, projectId: 'p1', title: 'Conversations and replies' });
const chips = (c: HTMLElement): HTMLElement[] => [...c.querySelectorAll<HTMLElement>('[data-chat-chip]')];
const state = { sessions: { [A]: chat }, windowProjectIds: ['p1'] };
const host = () => createFakeHost({ 'session.list': () => [chat] });

describe('ticket 1884 a chat named in a sent message is one chip', () => {
  it('the old Copy chat reference (link, then the same id) is one chip with the chat\u2019s current name; no raw link or id', async () => {
    const said = `this one should be for all the replies [conversations and replies](idx://chat/${A})\n${A} hand that work to it`;
    const { container } = renderWithIdx(<SentText text={said} />, { client: host(), state });
    await waitFor(() => expect(chips(container)).toHaveLength(1));
    expect(chips(container)[0]).toHaveAccessibleName('Conversations and replies');
    expect(chips(container)[0]!.querySelector('[data-cli-mark]')).not.toBeNull();
    expect(container.textContent).not.toContain('idx://');
    expect(container.textContent).not.toContain(A);
    expect(container.textContent).toContain('hand that work to it');
  });

  it('a bare id of a known chat is a chip, any other id and code stay text', async () => {
    const said = `ask ${A}, not ${GONE} or \`${A}\``;
    const { container } = renderWithIdx(<SentText text={said} />, { client: host(), state });
    await waitFor(() => expect(chips(container)).toHaveLength(1));
    expect(container.textContent).toContain(`not ${GONE} or \`${A}\``);
  });

  it('a chat that is not on this Mac: the link\u2019s own name, dimmed, with the reason; a click says so', async () => {
    const { container, user } = renderWithIdx(<SentText text={`see [Old laptop notes](idx://chat/${GONE})`} />, { client: host(), state });
    await waitFor(() => expect(chips(container)[0]).toHaveAttribute('data-chat-missing'));
    expect(chips(container)[0]).toHaveTextContent('Old laptop notes');
    expect(chips(container)[0]).toHaveAttribute('aria-description', CHAT_LINK.copy.missing);
    await user.click(chips(container)[0]!);
    await waitFor(() => expect(useToasts.getState().items.some((t) => t.title === CHAT_LINK.copy.missing)).toBe(true));
  });

  it('click opens the chat; in a master chat the person\u2019s own words still get the quiet chip', async () => {
    const { container, user, store } = renderWithIdx(<MasterChatContext.Provider value={true}><SentText text={`idx://chat/${A}`} /></MasterChatContext.Provider>, { client: host(), state });
    await waitFor(() => expect(chips(container)).toHaveLength(1));
    expect(container.querySelector('[data-master-chip]')).toBeNull();
    await user.click(chips(container)[0]!);
    await waitFor(() => expect(store.getState().activeSessionByProject['p1']).toBe(A));
  });

  it('a long message cut inside a reference shows the chip whole', async () => {
    const said = `${'line\n'.repeat(2)}${'x'.repeat(5)} [conversations](idx://chat/${A})\n${'more words here\n'.repeat(60)}`;
    const { container } = renderWithIdx(<SentText text={said} />, { client: host(), state });
    await waitFor(() => expect(chips(container).length).toBeGreaterThan(0));
    for (const el of container.querySelectorAll('[data-long-text] > p:not([hidden])')) expect(el.textContent).not.toContain('idx://');
  });
});

describe('ticket 1884 answers use the same chip', () => {
  it('a link, a link with its id, a bare address and a known bare id; code stays', async () => {
    await preloadMarkdown();
    const said = `To [the replies chat](idx://chat/${A}) and [x](idx://chat/${A})\n${A}.\n\nAlso idx://chat/${A} and ${A}, not ${GONE}.\n\n\`${A}\``;
    const { container } = renderWithIdx(<LazyMarkdown text={said} />, { client: host(), state });
    await waitFor(() => expect(chips(container)).toHaveLength(4));
    for (const c of chips(container)) expect(c).toHaveAccessibleName('Conversations and replies');
    expect(container.textContent).not.toContain('idx://');
    expect(container.textContent).toContain(`not ${GONE}.`);
    expect(container.querySelector('code')).toHaveTextContent(A);
  });
});
