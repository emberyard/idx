import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CHAT_MEMORY } from '#config';
import { methods, type ContextEntry, type ContextRecord } from '@idx/protocol/schemas';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { MemoryView, sourceLabel } from './MemoryView';

/** ticket 460 A2: Details ▸ What IDX knows: grouped lines, sources, pin / edit / delete, project roll-up. */

const P = '11111111-1111-4111-8111-111111111111';
const MIN = 60_000;
const entry = (o: Partial<ContextEntry>): ContextEntry => ({
  id: 'e1', sessionId: 's1', projectId: P, kind: 'goal', text: 'Build the record', source: { kind: 'message', id: 'm1', messageId: 'm1', role: 'user', ts: Date.now() - MIN },
  origin: 'observed', pinned: false, writtenAt: 1, ...o,
});

/** A host stand-in that keeps the lines, checks every call against the REAL protocol schemas and applies the same edit rules. */
function memoryHost(initial: ContextEntry[]) {
  let list = initial.map((e) => ({ ...e }));
  const rec = (scope: 'chat' | 'project'): ContextRecord => ({ scope, id: scope === 'chat' ? 's1' : P, entries: list, updatedAt: 1, ...(scope === 'project' ? { chats: [{ sessionId: 's1', title: 'Chat one' }, { sessionId: 's2', title: 'Chat two' }] } : {}) });
  return createFakeHost({
    'context.read': (p) => { const q = methods['context.read'].params.parse(p); return methods['context.read'].result.parse(rec('chatId' in q ? 'chat' : 'project')); },
    'context.update': (p) => {
      const q = methods['context.update'].params.parse(p);
      list = list.map((e) => (e.id !== q.entryId ? e : { ...e, ...(q.text !== undefined ? { text: q.text, origin: e.origin === 'observed' ? 'edited' as const : e.origin } : {}), ...(q.pinned !== undefined ? { pinned: q.pinned } : {}) }));
      return list.find((e) => e.id === q.entryId)!;
    },
    'context.remove': (p) => { list = list.filter((e) => e.id !== methods['context.remove'].params.parse(p).entryId); return { ok: true as const }; },
    'context.refresh': () => rec('chat'),
  });
}

const state = { sessions: { s1: makeSession({ id: 's1', projectId: P }) }, profiles: [makeProfile()] };

describe('What IDX knows', () => {
  it('groups lines by kind in the record order, says where each came from, and links only lines with a message', async () => {
    const client = memoryHost([
      entry({ id: 'g', kind: 'goal', text: 'Build the record' }),
      entry({ id: 'c', kind: 'command', text: 'pnpm test', detail: { outcome: 'failed' }, source: { kind: 'tool', id: 'b3', messageId: 'm9', role: 'assistant', ts: Date.now() } }),
      entry({ id: 'l', kind: 'link', text: 'Branch feat/x', source: { kind: 'label', id: 'branch', ts: Date.now() } }),
      entry({ id: 'u', kind: 'decision', text: 'Use SQLite', origin: 'user', source: { kind: 'user', id: 'you', ts: Date.now() } }),
    ]);
    renderWithIdx(<MemoryView sessionId="s1" projectId={P} />, { client, state });
    await screen.findByText('Build the record');
    const groups = [...document.querySelectorAll('[data-memory-group]')].map((g) => g.getAttribute('data-memory-group'));
    expect(groups).toEqual(['goal', 'decision', 'command', 'link']);
    const cmd = document.querySelector('[data-memory-entry="c"]') as HTMLElement;
    expect(within(cmd).getByText(CHAT_MEMORY.copy.commandFailed)).toBeInTheDocument();
    expect(within(cmd).getByText(CHAT_MEMORY.copy.source.tool!)).toBeInTheDocument();
    expect(within(cmd).getByRole('button', { name: CHAT_MEMORY.copy.showSource })).toBeInTheDocument();
    const label = document.querySelector('[data-memory-entry="l"]') as HTMLElement;
    expect(within(label).queryByRole('button', { name: CHAT_MEMORY.copy.showSource })).toBeNull(); // a git label has no message to open
    expect(within(document.querySelector('[data-memory-entry="u"]') as HTMLElement).getByText(CHAT_MEMORY.copy.added)).toBeInTheDocument();
    expect(sourceLabel(entry({}))).toBe(CHAT_MEMORY.copy.source.user);
  });

  it('edit marks the line "edited by you"; pin and delete go to the host and the list follows', async () => {
    const client = memoryHost([entry({ id: 'g' }), entry({ id: 's', kind: 'state', text: 'echo: done', source: { kind: 'message', id: 'm2', messageId: 'm2', role: 'assistant', ts: Date.now() } })]);
    const { user } = renderWithIdx(<MemoryView sessionId="s1" projectId={P} />, { client, state });
    const row = () => document.querySelector('[data-memory-entry="g"]') as HTMLElement;
    await screen.findByText('Build the record');
    await user.click(within(row()).getByRole('button', { name: CHAT_MEMORY.copy.edit }));
    const box = within(row()).getByRole('textbox', { name: CHAT_MEMORY.copy.edit });
    await user.clear(box);
    await user.type(box, 'Ship the record');
    await user.click(within(row()).getByRole('button', { name: CHAT_MEMORY.copy.save }));
    await waitFor(() => expect(within(row()).getByText(CHAT_MEMORY.copy.edited)).toBeInTheDocument());
    expect(within(row()).getByText('Ship the record')).toBeInTheDocument();
    await user.click(within(row()).getByRole('button', { name: CHAT_MEMORY.copy.pin }));
    await waitFor(() => expect(row().getAttribute('data-pinned')).toBe('true'));
    await user.click(within(document.querySelector('[data-memory-entry="s"]') as HTMLElement).getByRole('button', { name: CHAT_MEMORY.copy.remove }));
    await waitFor(() => expect(document.querySelector('[data-memory-entry="s"]')).toBeNull());
    expect(client.calls.map((c) => c.method)).toEqual(expect.arrayContaining(['context.update', 'context.remove']));
  });

  it('the Project scope reads the roll-up and names each line\'s chat; a context.changed event reads again', async () => {
    const client = memoryHost([entry({ id: 'a', sessionId: 's1', text: 'Goal A' }), entry({ id: 'b', sessionId: 's2', text: 'Goal B' })]);
    const { user } = renderWithIdx(<MemoryView sessionId="s1" projectId={P} />, { client, state });
    await screen.findByText('Goal A');
    await user.click(screen.getByRole('radio', { name: CHAT_MEMORY.copy.scopeProject }));
    expect(await screen.findByText(CHAT_MEMORY.copy.fromChat('Chat two'))).toBeInTheDocument();
    expect(client.calls.some((c) => c.method === 'context.read' && 'projectId' in (c.params as object))).toBe(true);
    const before = client.calls.filter((c) => c.method === 'context.read').length;
    client.emit('context.changed', { sessionId: 's2', projectId: P });
    await waitFor(() => expect(client.calls.filter((c) => c.method === 'context.read').length).toBe(before + 1));
  });

  it('an empty record says so in one line', async () => {
    renderWithIdx(<MemoryView sessionId="s1" projectId={P} />, { client: memoryHost([]), state });
    expect(await screen.findByTestId('memory-empty')).toHaveTextContent(CHAT_MEMORY.copy.empty);
  });
});
