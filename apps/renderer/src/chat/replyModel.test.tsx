import { describe, expect, it } from 'vitest';
import { Message as MessageSchema } from '@idx/protocol/schemas';
import { MODELS } from '#config';
import type { Message, ModelInfo, Part } from '../host/rpc';
import { makeMessage, makeProfile, makeSession, T0, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { buildTimeline, type TimelineItem } from './timeline';
import { TurnAuthor } from './TurnAuthor';

/**
 * Ticket 1380: the line above a reply names the model that wrote THAT reply, and never changes when the chat switches model later.
 * Owner's report: a Claude chat on Opus at low effort, then switched to Fable; every reply (the earlier Opus ones too) read "Fable".
 * Invented model names; the app reads every name from the agent's own list.
 */
const m = (value: string, displayName: string, extra: Partial<ModelInfo> = {}): ModelInfo => ({ value, displayName, description: '', ...extra } as ModelInfo);
const MODEL_LIST: ModelInfo[] = [
  m('default', 'Default', { isDefault: true, resolvedModel: 'claude-fable-5-2' } as Partial<ModelInfo>),
  m('opus', 'Opus 5.5', { resolvedModel: 'claude-opus-5-5' } as Partial<ModelInfo>),
  m('sonnet', 'Sonnet 5.5', { resolvedModel: 'claude-sonnet-5-5' } as Partial<ModelInfo>),
  m('fable', 'Fable 5.2', { resolvedModel: 'claude-fable-5-2' } as Partial<ModelInfo>),
];

let seq = 0;
const at = () => T0 + (seq += 1000);
const prompt = (text: string): Message => makeMessage({ id: `u${seq}`, role: 'user', parts: [textPart(text)], ts: at() });
const reply = (text: string): Message => makeMessage({ id: `a${seq}`, role: 'assistant', parts: [textPart(text)], ts: at() });
const usage = (o: Partial<Extract<Part, { type: 'usage' }>>): Message =>
  makeMessage({ id: `turn:${seq}`, role: 'system', ts: at(), parts: [{ type: 'usage', inputTokens: 10, outputTokens: 5, durationMs: 900, costUsd: null, totalCostUsd: null, totalTokens: 15, profileId: 'personal', ...o } as Part] });
const worked = (model?: string): Message => makeMessage({ id: `turn:${seq}`, role: 'system', ts: at(), parts: [{ type: 'worked', durationMs: 900, toolCount: 0, ...(model ? { model } : {}) } as Part] });
/** A "Model changed to …" line as the host writes it now (ids), or as older builds wrote it (title only). */
const switched = (name: string, ids?: { to: string; from?: string }): Message => makeMessage({
  id: `${MODELS.switched.idPrefix}${seq}`, role: 'system', ts: at(),
  parts: [{ type: 'notice', kind: 'info', title: MODELS.switched.title(name, 'Personal'), ...(ids ? { switchedModel: ids.to, ...(ids.from ? { switchedFrom: ids.from } : {}) } : {}) } as Part],
});

function labels(messages: Message[], chatModel: string, working = false): string[] {
  const items = buildTimeline(messages, working);
  const leads = items.filter((i): i is Extract<TimelineItem, { kind: 'text' | 'work' }> => (i.kind === 'text' || i.kind === 'work') && i.lead !== undefined);
  const state = { state: { sessions: { s1: makeSession({ id: 's1', kind: 'claude', profileId: 'personal', model: chatModel }) }, profiles: [makeProfile({ id: 'personal', provider: 'claude', kind: 'claude-subscription' })], models: MODEL_LIST } };
  return leads.map((i) => {
    const { container, unmount } = renderWithIdx(<TurnAuthor sessionId="s1" lead={i.lead!} />, state as never);
    const t = container.querySelector('[data-turn-model]')?.textContent ?? '';
    unmount();
    return t;
  });
}
/** The chat read back from disk: every message through the stored-shape schema, as a reload does. */
const reload = (msgs: Message[]): Message[] => msgs.map((x) => MessageSchema.parse(JSON.parse(JSON.stringify(x))) as Message);

describe('ticket 1380: the model above a reply is the one that wrote it', () => {
  it('owner report: Opus (low) then Fable; reply 1 stays Opus, reply 2 is Fable, and the same after a reload', () => {
    const msgs = [
      prompt('one'), reply('first answer'), usage({ model: 'claude-opus-5-5', requestedModel: 'opus', effort: 'low' }),
      switched('Fable 5.2', { to: 'fable', from: 'claude-opus-5-5' }),
      prompt('two'), reply('second answer'), usage({ model: 'claude-fable-5-2', requestedModel: 'fable' }),
    ];
    expect(labels(msgs, 'fable')).toEqual(['Opus 5.5', 'Fable 5.2']);
    expect(labels(reload(msgs), 'fable')).toEqual(['Opus 5.5', 'Fable 5.2']);
    // Switching again changes nothing above the replies already written.
    expect(labels(reload(msgs), 'sonnet')).toEqual(['Opus 5.5', 'Fable 5.2']);
  });
  it('the same chat when the earlier replies have no record of their own (stopped, or read back from the CLI): never the current model', () => {
    const msgs = [
      prompt('one'), reply('first answer'), prompt('two'), reply('second answer'),
      switched('Fable 5.2', { to: 'fable', from: 'claude-opus-5-5' }),
      prompt('three'), reply('third answer'), usage({ model: 'claude-fable-5-2', requestedModel: 'fable' }),
    ];
    // Before the fix all three read "Fable 5.2" (the chat's model now).
    expect(labels(msgs, 'fable')).toEqual(['Opus 5.5', 'Opus 5.5', 'Fable 5.2']);
  });
  it('the agent answered on a model other than the one asked for: the label says what answered', () => {
    const msgs = [prompt('one'), reply('answer'), usage({ model: 'claude-sonnet-5-5', requestedModel: 'opus' })];
    const [label] = labels(msgs, 'opus');
    expect(label).toContain('Sonnet 5.5');
    expect(label).not.toBe('Opus 5.5');
  });
  it('an agent that reports no usage (Cursor) is named from its Worked record', () => {
    const msgs = [prompt('one'), reply('answer'), worked('opus'), switched('Fable 5.2', { to: 'fable' }), prompt('two'), reply('answer'), worked('fable')];
    expect(labels(msgs, 'fable')).toEqual(['Opus 5.5', 'Fable 5.2']);
  });
  it('old chat with only older "Model changed to" lines (title, no ids): replies after a line take its model; before it, the next record', () => {
    const msgs = [
      prompt('one'), reply('a'), prompt('two'), reply('b'), usage({ model: 'claude-opus-5-5' }),
      switched('Fable 5.2'),
      prompt('three'), reply('c'),
    ];
    expect(labels(msgs, 'sonnet')).toEqual(['Opus 5.5', 'Opus 5.5', 'Fable 5.2']);
  });
  it('old chat with no record and no change lines: no model name rather than a wrong one', () => {
    const msgs = [prompt('one'), reply('a'), prompt('two'), reply('b')];
    expect(labels(msgs, 'fable')).toEqual(['', '']);
  });
  it('only the turn still running (no record yet) shows the chat model', () => {
    const msgs = [prompt('one'), reply('a'), usage({ model: 'claude-opus-5-5' }), prompt('two'), reply('writing…')];
    expect(labels(msgs, 'fable', true)).toEqual(['Opus 5.5', 'Fable 5.2']);
  });
});
