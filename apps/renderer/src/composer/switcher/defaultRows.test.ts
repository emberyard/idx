import { AGENT_CHOICE_LABEL, MODELS } from '#config';
import { describe, expect, it } from 'vitest';
import { makeProfile } from '../../test/fixtures';
import { buildModelMenu } from '../models';
import { switchModels } from '../../../lab/switchFixture';
import { menuFor, sectionsOf, type SwitchAccount } from './switcherModel';

/** Ticket 1370 (lead review): each agent's Default row names its own agent; a local server's models never sit under "Claude". */
describe('Default row per agent', () => {
  it('names the agent it belongs to, never another agent', () => {
    const name: Record<string, string> = { claude: 'Claude Code', codex: 'Codex', gemini: 'Gemini CLI', grok: 'Grok', cursor: 'IDX picks an included model', kimi: 'Kimi', opencode: 'OpenCode', dsh: 'DeepSeek Harness' };
    for (const provider of Object.keys(MODELS.providerLabel) as (keyof typeof MODELS.providerLabel)[]) {
      const text = buildModelMenu([], provider).auto.description ?? '';
      const own = provider === 'cursor' ? MODELS.cursorNoIncludedHint : name[provider]!;
      expect(text, provider).toContain(own);
      for (const [other, n] of Object.entries(name)) if (other !== provider && n !== own && provider !== 'cursor') expect(text, `${provider} says ${other}`).not.toContain(n);
    }
    expect(buildModelMenu([], 'gemini', [], [], 'antigravity').auto.description).toBe(MODELS.autoHint.antigravity());
    expect(menuFor({ provider: 'claude', agent: 'acp', cliName: 'Wren' }, []).auto.description).toContain('Wren');
    expect(AGENT_CHOICE_LABEL.codex).toBe('Codex');
  });
});

describe('a local server list', () => {
  it('puts the rest of the models under Installed, not under the agent maker', () => {
    const profile = makeProfile({ id: 'ollama', kind: 'claude-custom' as never, config: { endpointMode: 'local' } as never });
    const a = { id: 'ollama', label: 'Ollama (local)', agent: 'claude', cliName: 'Claude', provider: 'claude', cli: null, profile, limit: { tone: 'ok', text: '' }, metered: false } as unknown as SwitchAccount;
    const menu = menuFor(a, switchModels('ollama'));
    const labels = sectionsOf(a, menu, { latestFirst: true, stats: new Map(), sort: 'recent', pinned: [], recent: [] }).map((s) => s.label).filter(Boolean);
    expect(labels).not.toContain(MODELS.providerLabel.claude);
    expect(labels).toContain(MODELS.installedHeading);
  });
});
