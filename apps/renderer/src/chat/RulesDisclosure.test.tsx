import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { WORKING_RULES } from '#config';
import type { ChatRules } from '@idx/protocol/schemas';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { RulesDisclosure } from './RulesDisclosure';

const D = WORKING_RULES.disclosure;
const host = (r: ChatRules) => createFakeHost({ 'rules.forChat': () => r });

describe('Chat disclosure (IDX-547)', () => {
  it('shows the text that was sent and the channel, and Open Settings goes to the rules page', async () => {
    const client = host({ channel: 'system-prompt', enabled: true, sent: { at: 1, text: 'SENT PACK', ruleIds: ['a'] }, pending: 'LATER PACK' });
    const { user, store } = renderWithIdx(<RulesDisclosure sessionId="s1" />, { client });
    expect(await screen.findByText(new RegExp(D.on))).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: new RegExp(D.view) }));
    const dlg = await screen.findByRole('dialog', { name: D.title });
    expect(within(dlg).getByText('SENT PACK')).toBeInTheDocument();
    expect(within(dlg).queryByText('LATER PACK')).toBeNull();
    expect(within(dlg).getByText(D.system)).toBeInTheDocument();
    await user.click(within(dlg).getByRole('button', { name: D.edit }));
    expect(store.getState().settingsSection).toBe('rules');
  });

  it('before the first message it shows the pending text with the pending line', async () => {
    const client = host({ channel: 'first-turn', enabled: true, pending: 'PENDING PACK' });
    const { user } = renderWithIdx(<RulesDisclosure sessionId="s1" />, { client });
    await user.click(await screen.findByRole('button', { name: new RegExp(D.view) }));
    const dlg = await screen.findByRole('dialog');
    expect(within(dlg).getByText('PENDING PACK')).toBeInTheDocument();
    expect(within(dlg).getByText(new RegExp(D.pending))).toBeInTheDocument();
    expect(within(dlg).getByText(new RegExp(D.firstTurn))).toBeInTheDocument();
  });

  it('shows the off state without a view button', async () => {
    renderWithIdx(<RulesDisclosure sessionId="s1" />, { client: host({ channel: 'system-prompt', enabled: false, pending: '' }) });
    expect(await screen.findByText(D.off)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: new RegExp(D.view) })).toBeNull();
  });

  it('compact (a narrow header): icon only, no visible words, still opens the text, button at least the minimum target', async () => {
    const client = host({ channel: 'system-prompt', enabled: true, sent: { at: 1, text: 'SENT PACK', ruleIds: ['a'] }, pending: '' });
    const { user, container } = renderWithIdx(<RulesDisclosure sessionId="s1" compact />, { client });
    const btn = await screen.findByRole('button', { name: new RegExp(D.view) });
    expect(container.querySelector('[data-rules-disclosure]')?.textContent).toBe('');
    expect(btn.className).toMatch(/h-control-xs/);
    await user.click(btn);
    expect(within(await screen.findByRole('dialog', { name: D.title })).getByText('SENT PACK')).toBeInTheDocument();
  });

  it('is hidden when the chat has no channel', async () => {
    const client = host({ channel: 'none', enabled: false, pending: '' });
    const { container } = renderWithIdx(<RulesDisclosure sessionId="s1" />, { client });
    await waitFor(() => expect(client.calls.some((c) => c.method === 'rules.forChat')).toBe(true));
    expect(container.querySelector('[data-rules-disclosure]')).toBeNull();
  });
});
