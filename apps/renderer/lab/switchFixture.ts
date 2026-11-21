import { CHAT_FORK } from '#config';
import type { AccountUsage, ModelInfo, Profile } from '../src/host/rpc';
import { makeProfile } from '../src/test/fixtures';

/**
 * ticket 1266: the model picker's lab world. Six agents, two Claude accounts (one limited until later today, one near its weekly limit),
 * an agent that reports no limits (Gemini), a long list (Cursor), a model with no options (Haiku-style row), and a carried chat.
 * Names here are fixture strings for pictures, not a product list: the app reads every name from the agent's own model list.
 */
export const SWITCH_SCENES = ['model', 'model-search', 'model-carry', 'model-new', 'carried', 'carry-draft'] as const;
export type SwitchScene = (typeof SWITCH_SCENES)[number];
export const isSwitchScene = (s: string): s is SwitchScene => (SWITCH_SCENES as readonly string[]).includes(s);

export const switchProfiles = (): Profile[] => [
  makeProfile({ id: 'personal', label: 'Personal', provider: 'claude', kind: 'claude-subscription' }),
  makeProfile({ id: 'work', label: 'Work', provider: 'claude', kind: 'claude-subscription' }),
  makeProfile({ id: 'codex', label: 'Codex', provider: 'codex', kind: 'codex-default' } as never),
  makeProfile({ id: 'gemini', label: 'Gemini', provider: 'gemini', kind: 'gemini-default' }),
  makeProfile({ id: 'grok', label: 'Grok', provider: 'grok', kind: 'grok-default' } as never),
  makeProfile({ id: 'cursor', label: 'Cursor', provider: 'cursor', kind: 'cursor-default' } as never),
];

const m = (value: string, displayName: string, extra: Partial<ModelInfo> = {}): ModelInfo => ({ value, displayName, description: '', ...extra } as ModelInfo);
const effort = { supportsEffort: true, effortLevels: ['low', 'medium', 'high', 'xhigh', 'max'] } as Partial<ModelInfo>;

export function switchModels(id: string): ModelInfo[] {
  if (id === 'personal' || id === 'work') {
    return [
      m('default', 'Default', { isDefault: true, resolvedModel: 'sonnet', ...effort } as Partial<ModelInfo>),
      m('opus', 'Opus 5.5', { description: 'Most capable', ...effort }),
      m('sonnet', 'Sonnet 5.5', { description: 'Everyday work', ...effort }),
      m('fable', 'Fable 5.2', { description: 'Long tasks', ...effort }),
      m('haiku', 'Haiku 5.5', { description: 'Fast and light' }),
    ];
  }
  if (id === 'codex') return [m('gpt-sol', 'gpt-sol', { isDefault: true, ...effort }), m('gpt-sol-mini', 'gpt-sol mini', effort), m('gpt-luna', 'gpt-luna')];
  if (id === 'gemini') return [m('gemini-argon', 'Gemini Argon', { isDefault: true }), m('gemini-flash', 'Gemini Flash'), m('gemini-flash-lite', 'Gemini Flash Lite')];
  if (id === 'grok') return [m('grok-code', 'Grok Code', { isDefault: true, cliDefault: true }), m('grok-fast', 'Grok Fast', { description: 'Fast variant' })];
  // Cursor: a long list, included and billed models.
  const fam = ['composer', 'claude-opus', 'claude-fable', 'claude-sonnet', 'claude-haiku', 'gpt-sol', 'gpt-luna', 'gemini-argon', 'gemini-flash', 'grok'];
  const out: ModelInfo[] = [m('default', 'Included model', { isDefault: true })];
  fam.forEach((f, i) => {
    out.push(m(`${f}`, f.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()), { billing: i % 3 === 0 ? 'included' : 'billed' } as never));
    out.push(m(`${f}-fast`, `${f.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())} Fast`, { billing: 'billed' } as never));
    out.push(m(`${f}-thinking`, `${f.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())} Thinking`, { billing: 'billed' } as never));
  });
  return out;
}

export function switchUsage(now: number): Record<string, AccountUsage> {
  const hour = 3_600_000;
  return {
    personal: { accountId: 'personal', updatedAt: now - 60_000, windows: [{ id: 'five_hour', percent: 100, status: 'rejected', resetsAt: now + 2 * hour }, { id: 'seven_day', percent: 64, resetsAt: now + 50 * hour }] } as AccountUsage,
    work: { accountId: 'work', updatedAt: now - 60_000, windows: [{ id: 'five_hour', percent: 30, resetsAt: now + 3 * hour }, { id: 'seven_day', percent: 86, resetsAt: now + 70 * hour }] } as AccountUsage,
    codex: { accountId: 'codex', updatedAt: now - 60_000, windows: [{ id: 'five_hour', percent: 12, resetsAt: now + 4 * hour }, { id: 'seven_day', percent: 21, resetsAt: now + 90 * hour }] } as AccountUsage,
  };
}

const P = CHAT_FORK.copy.pack;
export const carriedPack = (parentId: string): string => [
  P.heading('Claude', 'Fix the flaky upload test', parentId),
  P.modelThere('Sonnet 5.5'),
  P.noTranscript,
  '',
  P.files(['src/upload/retry.ts', 'src/upload/retry.test.ts'], 0),
  '',
  `## ${P.turns}`,
  P.omitted(3),
  P.omittedItem(1, 'Why does the upload test time out on slow runners?'),
  P.omittedItem(2, 'Show me the retry loop'),
  P.omittedItem(3, 'Try a longer timeout first'),
  '',
  `${P.me}: Make the retry wait grow each time and cap it at 30 seconds.`,
  `${P.reply}: Done: the wait doubles from 1 s and stops at 30 s; the test now waits on the retry instead of a fixed sleep.`,
  '',
  P.next,
].join('\n');
