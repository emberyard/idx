import { describe, expect, it } from 'vitest';
import { AGENT_HISTORY_NAMES, agentHistoryList, LABS, OUTSIDE_CHATS, PAST_CHAT_TOOLS } from '../src/config.js';
import { RECALL, RECALL_CLI_NAMES, RECALL_CLIS } from '../src/config-recall.js';
import { OutsideCli } from '../src/schemas/outside.js';

// IDX-1559: every sentence that lists the agents whose saved chats the app reads must list every one of them.
const names = Object.values(AGENT_HISTORY_NAMES);
const elsewhere = LABS.features.find((f) => f.id === OUTSIDE_CHATS.labId)!;

describe('agents named where the app says which saved chats it reads', () => {
  it('a reader cannot exist without a name, or a name without a reader', () => {
    expect([...RECALL_CLIS].sort()).toEqual(Object.keys(AGENT_HISTORY_NAMES).sort());
    expect([...OutsideCli.options].sort()).toEqual([...RECALL_CLIS].sort());
    expect(Object.keys(RECALL_CLI_NAMES).sort()).toEqual([...RECALL_CLIS].sort());
  });
  it.each([
    ['the search tool help', PAST_CHAT_TOOLS.searchHelp, names],
    ['the Past chats setting help', RECALL.copy.settingIndexHelp, names],
    ['the Labs row for chats started elsewhere', elsewhere.writes, names],
    ['the turn-on text (Claude chats need no switch)', OUTSIDE_CHATS.copy.turnOnBody, names.filter((n) => n !== AGENT_HISTORY_NAMES.claude)],
  ])('%s names every reader', (_label, text, must) => {
    for (const n of must) expect(text, n).toContain(n);
  });
  it('names nothing that has no reader', () => {
    expect(PAST_CHAT_TOOLS.searchHelp).not.toContain('DeepSeek');
    expect(agentHistoryList()).toBe('Claude Code, Codex, Gemini, Grok, Cursor, Antigravity, Kimi and OpenCode');
    expect(agentHistoryList(['claude'])).not.toContain('Claude');
  });
});
