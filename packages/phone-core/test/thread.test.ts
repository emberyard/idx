import { describe, expect, it } from 'vitest';
import { ACP_TURN, INTERRUPT, PHONE_CHAT_V2 } from '@idx/protocol/config';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import type { Message } from '@idx/protocol/schemas';
import { continuePieceKey, foldLabel, friendlyRpc, rpcReason, isReachabilityError, longChatFixture, modelLabel, piecesOf, pxFromEnd, queueSend, sticksToEnd, threadItems, toolCardsOf } from '../src/index.ts';

const msg = (id: string, parts: Message['parts']): Message => ({ id, sessionId: 's', role: 'assistant', parts, ts: 1 } as Message);

describe('IDX-807 phone chat behaviour', () => {
  it('follows only when the reader is already near the end', () => {
    expect(sticksToEnd(pxFromEnd(2000, 800, 1100))).toBe(true);
    expect(sticksToEnd(pxFromEnd(5000, 800, 0))).toBe(false);
    expect(PHONE_CHAT_V2.followPx).toBeGreaterThan(400);
  });

  it('folds finished steps, and keeps a running or failed step outside', () => {
    const messages = [
      msg('a', [
        { type: 'tool_use', id: '1', name: 'Bash', input: { command: 'a' } },
        { type: 'tool_use', id: '2', name: 'Bash', input: { command: 'b' } },
        { type: 'tool_use', id: '3', name: 'Edit', input: { file_path: '/p/a.ts', old_string: 'a', new_string: 'b' } },
        { type: 'tool_use', id: '4', name: 'Read', input: { file_path: '/p/a.ts' } },
        { type: 'text', text: 'Done.' },
      ]),
      msg('t', [{ type: 'tool_result', id: '1', output: 'ok', isError: false }, { type: 'tool_result', id: '2', output: 'ok', isError: false }, { type: 'tool_result', id: '3', output: 'no', isError: true }]),
    ];
    const cards = toolCardsOf(messages);
    const pieces = piecesOf('a', messages[0]!.parts, cards);
    const fold = pieces.find((p) => p.kind === 'fold');
    expect(fold && fold.kind === 'fold' ? fold.cards.map((c) => c.id) : []).toEqual(['1', '2']);
    expect(fold && fold.kind === 'fold' ? fold.label : '').toBe(foldLabel([{ name: 'Bash' }, { name: 'Bash' }]));
    expect(foldLabel([{ name: 'Bash' }, { name: 'Bash' }, { name: 'Edit' }])).toBe('Ran 2 commands, edited 1 file · Done');
    expect(pieces.filter((p) => p.kind === 'card').map((p) => p.kind === 'card' ? p.card.id : '')).toEqual(['3', '4']);
    expect(pieces.some((p) => p.kind === 'prose')).toBe(true);
  });

  it('maps a raw error and queues a send while the Mac is away', () => {
    expect(friendlyRpc('Forbidden').text).toBe('This phone cannot do that.');
    expect(friendlyRpc('Forbidden').detail).toBe('Forbidden');
    expect(friendlyRpc('something odd').text).toBe(PHONE_CHAT_V2.copy.errorGeneric);
    expect(isReachabilityError('socket hang up')).toBe(true);
    // IDX-1113: the Mac's own plain refusal is shown as written; machine output stays generic (the raw text is behind Details).
    expect(rpcReason('Change to Run without asking on the Mac').text).toBe('Change to Run without asking on the Mac');
    expect(rpcReason('[{"code":"invalid_type","path":["firstPrompt"]}]').text).toBe(PHONE_CHAT_V2.copy.errorGeneric);
    expect(rpcReason('Forbidden').text).toBe('This phone cannot do that.');
    expect(rpcReason('').text).toBe(PHONE_CHAT_V2.copy.errorGeneric);
    expect(queueSend(['a'], '  b ')).toEqual(['a', 'b']);
    expect(queueSend([], '  ')).toEqual([]);
  });

  it('uses the human model name and shortens a long one', () => {
    expect(modelLabel('opus', { opus: 'Opus' }, 'Chosen by the CLI')).toEqual({ full: 'Opus', chip: 'Opus' });
    const long = 'claude-opus-very-long-id';
    const named = modelLabel(long, {}, 'x', 10);
    expect(named.full).toBe(long);
    expect(named.chip.endsWith('…')).toBe(true);
    expect(named.chip.length).toBe(10);
  });

  it('builds a 300-message thread faster as folded rows than as one card per step', () => {
    const messages = longChatFixture(300);
    const cards = toolCardsOf(messages);
    const before = () => {
      let n = 0;
      for (const m of messages) for (const p of m.parts) if (p.type === 'tool_use' || p.type === 'text') n += 1;
      return n;
    };
    const t0 = performance.now();
    for (let i = 0; i < 30; i++) before();
    const rawMs = performance.now() - t0;
    const t1 = performance.now();
    let rows = 0;
    for (let i = 0; i < 30; i++) rows = threadItems(messages, cards, [], false).length;
    const foldedMs = performance.now() - t1;
    expect(rows).toBe(300);
    expect(foldedMs).toBeLessThan(rawMs * 40 + 500);
    expect(messages).toHaveLength(300);
  });

  it('round 2: a picture in a chat says it is on the Mac instead of vanishing', () => {
    const user = { id: 'u', sessionId: 's', role: 'user', parts: [{ type: 'text', text: 'Look' }, { type: 'image', path: '/Users/x/Library/IDX/images/shot-1.png' }], ts: 1 } as Message;
    const reply = msg('a', [{ type: 'image', path: 'C:\\tmp\\chart.png' }]);
    const items = threadItems([user, reply], toolCardsOf([user, reply]), [], false);
    expect(items[0]).toMatchObject({ kind: 'user', text: `Look\n${PHONE_NATIVE.chat.pictureOnMac('shot-1.png')}` });
    expect(threadItems([user, reply], toolCardsOf([user, reply]), [], false)[0]).toBe(items[0]);
    expect(items[1]).toMatchObject({ kind: 'agent', pieces: [{ kind: 'note', text: PHONE_NATIVE.chat.pictureOnMac('chart.png') }] });
    expect(threadItems([user, reply], toolCardsOf([user, reply]), [], false)[1]).toBe(items[1]);
  });

  it('IDX-999: a picture that was not sent is marked, and a stop says what was kept', () => {
    const user = { id: 'u', sessionId: 's', role: 'user', parts: [{ type: 'text', text: 'Look' }, { type: 'image', path: '/tmp/pic.png' }, { type: 'notice', kind: 'info', tone: 'warning', title: 'left out' }], ts: 1 } as Message;
    const stop = msg('a', [{ type: 'notice', kind: 'stopped', title: INTERRUPT.copy.stoppedRow }]);
    const items = threadItems([user, stop], toolCardsOf([user, stop]), [], false);
    expect(items[0]).toMatchObject({ kind: 'user', text: 'Look', files: [{ name: 'pic.png', mark: ACP_TURN.pictureMark }], note: 'left out', noteTone: 'warning', held: true });
    expect(items[1]).toMatchObject({ kind: 'agent', pieces: [{ kind: 'note', text: `${INTERRUPT.copy.stoppedRow} · ${INTERRUPT.copy.stoppedDetail}`, tone: 'muted', stopped: true }] });
    const agent = items[1];
    expect(agent && agent.kind === 'agent' ? continuePieceKey(items, true) : null).toBe(agent && agent.kind === 'agent' ? agent.pieces[0]!.key : null);
    expect(continuePieceKey(items, false)).toBeNull();
    expect(continuePieceKey([...items, { key: 'u2', kind: 'user', text: 'next' }], true)).toBeNull();
    const answered = threadItems([user, msg('b', [{ type: 'notice', kind: 'stopped', title: INTERRUPT.copy.stoppedRow }, { type: 'text', text: 'More after the stop.' }])], new Map(), [], false);
    expect(continuePieceKey(answered, true)).toBeNull();
    const kept = threadItems([user, msg('c', [{ type: 'notice', kind: 'stopped', title: INTERRUPT.copy.stoppedRow }, { type: 'worked', durationMs: 1000, toolCount: 0 }])], new Map(), [], false);
    expect(continuePieceKey(kept, true)).toBeTruthy();
  });
});

describe('a fold says Done only when its turn is over (IDX-1244)', () => {
  const steps = [{ name: 'Bash' }, { name: 'Bash' }];
  const parts: Message['parts'] = [
    { type: 'tool_use', id: '1', name: 'Bash', input: { command: 'a' } },
    { type: 'tool_use', id: '2', name: 'Bash', input: { command: 'b' } },
  ];
  const messages = [msg('a', parts), { id: 't', sessionId: 's', role: 'tool', ts: 1, parts: [{ type: 'tool_result', id: '1', output: 'ok', isError: false }, { type: 'tool_result', id: '2', output: 'ok', isError: false }] } as Message];
  const labelOf = (working: boolean): string => {
    const row = threadItems(messages, toolCardsOf(messages), [], working).find((i) => i.kind === 'agent');
    const fold = row && row.kind === 'agent' ? row.pieces.find((p) => p.kind === 'fold') : undefined;
    return fold && fold.kind === 'fold' ? fold.label : '';
  };
  it('while it runs: the steps only', () => {
    expect(foldLabel(steps, true)).toBe('Ran 2 commands');
    expect(labelOf(true)).toBe('Ran 2 commands');
  });
  it('once the turn is over: the same fold says Done (the row is not cached from the running turn)', () => {
    expect(labelOf(false)).toBe('Ran 2 commands · Done');
  });
});
