import { describe, expect, it } from 'vitest';
import type { Message, ModelInfo, Part } from '../host/rpc';
import { ChatInfo } from '../info/ChatInfoView';
import { makeMessage, makeProfile, makeProject, makeSession, T0, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { buildTimeline, type TimelineItem } from './timeline';
import { TurnAuthor } from './TurnAuthor';

/**
 * ticket 1402: with several accounts of one agent, the reply's model line and Details "Agents in this chat" name the account, by its short
 * name. The reply names the account from its OWN record (a chat moved from Main to Dubmate keeps "Main" on its earlier replies).
 */
const models: ModelInfo[] = [{ value: 'opus', displayName: 'Opus 5.5', description: '' } as ModelInfo];
const main = makeProfile({ id: 'main', label: 'Main Claude Sub', kind: 'claude-subscription' });
const dub = makeProfile({ id: 'dub', label: 'Claude Dubmate', kind: 'claude-keychain' });
let seq = 0;
const at = () => T0 + (seq += 1000);
const prompt = (text: string): Message => makeMessage({ id: `u${seq}`, role: 'user', parts: [textPart(text)], ts: at() });
const reply = (text: string): Message => makeMessage({ id: `a${seq}`, role: 'assistant', parts: [textPart(text)], ts: at() });
const usage = (profileId: string): Message => makeMessage({ id: `turn:${seq}`, role: 'system', ts: at(), parts: [{ type: 'usage', model: 'opus', inputTokens: 10, outputTokens: 5, durationMs: 900, costUsd: null, totalCostUsd: null, totalTokens: 15, profileId } as Part] });

function accounts(messages: Message[], profiles = [main, dub]): string[] {
  const leads = buildTimeline(messages, false).filter((i): i is Extract<TimelineItem, { kind: 'text' | 'work' }> => (i.kind === 'text' || i.kind === 'work') && i.lead !== undefined);
  const state = { state: { sessions: { s1: makeSession({ id: 's1', kind: 'claude', profileId: 'dub', model: 'opus' }) }, profiles, models } };
  return leads.map((i) => {
    const { container, unmount } = renderWithIdx(<TurnAuthor sessionId="s1" lead={i.lead!} />, state as never);
    const t = `${container.querySelector('[data-turn-model]')?.textContent ?? ''} ${container.querySelector('[data-turn-account]')?.textContent ?? ''}`.trim();
    unmount();
    return t;
  });
}

describe('ticket 1402 the account beside the model', () => {
  it('each reply names the account that wrote it, by its short name; one account names none', () => {
    const msgs = [prompt('a'), reply('one'), usage('main'), prompt('b'), reply('two'), usage('dub')];
    expect(accounts(msgs)).toEqual(['Opus 5.5 · Main', 'Opus 5.5 · Dubmate']);
    expect(accounts(msgs, [dub])).toEqual(['Opus 5.5', 'Opus 5.5']);
  });

  it('Details "Agents in this chat" names the account the chat runs on', () => {
    const state = {
      projects: { p1: makeProject({ id: 'p1' }) }, profiles: [main, dub], models,
      sessions: { s1: makeSession({ id: 's1', projectId: 'p1', kind: 'claude', profileId: 'dub', model: 'opus' }) },
      messages: { s1: [prompt('a'), reply('one'), usage('dub')] },
    };
    const { container } = renderWithIdx(<ChatInfo sessionId="s1" />, { state } as never);
    expect(container.querySelector('[data-agent-leg="current"]')?.textContent).toMatch(/Opus 5\.5 · Dubmate/);
  });
});
