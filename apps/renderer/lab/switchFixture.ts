import { CHAT_FORK, MODELS } from '#config';
import type { AccountUsage, Message, ModelInfo, Profile } from '../src/host/rpc';
import { makeMessage, makeProfile, textPart } from '../src/test/fixtures';

/**
 * ticket 1266: the model picker's lab world. Six agents, two Claude accounts (one limited until later today, one near its weekly limit),
 * an agent that reports no limits (Gemini), a long list (Cursor), a model with no options (Haiku-style row), and a carried chat.
 * Names here are fixture strings for pictures, not a product list: the app reads every name from the agent's own model list.
 */
export const SWITCH_SCENES = ['model-many', 'model-many-new', 'model', 'model-search', 'model-carry', 'model-new', 'carried', 'carry-draft', 'model-local', 'model-local-search', 'model-local-typo', 'model-local-empty', 'model-across', 'model-across-empty', 'model-scope', 'picker-settings', 'reply-model'] as const;
/** IDX-1657: an agent with very many models (OpenCode-style): a started chat on it, and a new chat with starred and recent models. */
export const MANY_SCENES: readonly string[] = ['model-many', 'model-many-new'];
/** IDX-1370: the long-name scenes: a local server account (Ollama-style) with many long model names. */
export const LOCAL_SCENES: readonly string[] = ['model-local', 'model-local-search', 'model-local-typo', 'model-local-empty', 'model-across', 'model-across-empty', 'model-scope', 'picker-settings'];
/** Ticket 1370 (owner): search across every agent, its empty view, the provider filter row, and the Settings switches. */
export const ACROSS_SCENES: readonly string[] = ['model-across', 'model-across-empty', 'model-scope', 'picker-settings'];
/** IDX-1370: what each long-name scene types into the search. */
export const LOCAL_QUERY: Readonly<Record<string, string>> = { 'model-local-search': 'q4 k m', 'model-local-typo': 'ocrhid 32b', 'model-local-empty': 'mistrall-large', 'model-across': 'co', 'model-scope': 'co' };
/** IDX-1370: the model the long-name chat runs (the chip shows its short form). */
export const LOCAL_CURRENT = 'hf.co/acme-labs/orchid-coder-32b-instruct-abliterated-i1-GGUF:Q5_K_M';
export type SwitchScene = (typeof SWITCH_SCENES)[number];
export const isSwitchScene = (s: string): s is SwitchScene => (SWITCH_SCENES as readonly string[]).includes(s);

export const switchProfiles = (local = false, many = false): Profile[] => [
  ...(many ? [makeProfile({ id: 'opencode', label: 'OpenCode', provider: 'opencode', kind: 'opencode-default' } as never)] : []),
  ...(local ? [makeProfile({ id: 'ollama', label: 'Ollama (local)', provider: 'claude', kind: 'claude-custom', config: { endpointMode: 'local', baseUrl: 'http://127.0.0.1:11434' } })] : []),
  makeProfile({ id: 'personal', label: 'Personal', provider: 'claude', kind: 'claude-subscription' }),
  makeProfile({ id: 'work', label: 'Work', provider: 'claude', kind: 'claude-subscription' }),
  makeProfile({ id: 'codex', label: 'Codex', provider: 'codex', kind: 'codex-default' } as never),
  makeProfile({ id: 'gemini', label: 'Gemini', provider: 'gemini', kind: 'gemini-default' }),
  makeProfile({ id: 'grok', label: 'Grok', provider: 'grok', kind: 'grok-default' } as never),
  makeProfile({ id: 'cursor', label: 'Cursor', provider: 'cursor', kind: 'cursor-default' } as never),
];

const m = (value: string, displayName: string, extra: Partial<ModelInfo> = {}): ModelInfo => ({ value, displayName, description: '', ...extra } as ModelInfo);
const effort = { supportsEffort: true, effortLevels: ['low', 'medium', 'high', 'xhigh', 'max'] } as Partial<ModelInfo>;

/**
 * IDX-1370: invented names in the shapes local servers list (Ollama tags with size and quantisation, HuggingFace paths ending in a GGUF
 * tag). Demo strings for pictures, not real models.
 */
export function localModels(): ModelInfo[] {
  const GB = 1024 ** 3;
  const row = (value: string, gb: number, params: string, quant: string, ctx: number): ModelInfo => ({ value, displayName: value, description: '', facts: { local: true, sizeBytes: Math.round(gb * GB), parameterSize: params, quantization: quant, contextTokens: ctx } } as ModelInfo);
  const out: ModelInfo[] = [
    row(LOCAL_CURRENT, 21.7, '32.8B', 'Q5_K_M', 131072),
    row('hf.co/acme-labs/orchid-coder-32b-instruct-abliterated-i1-GGUF:Q4_K_M', 18.5, '32.8B', 'Q4_K_M', 131072),
    row('hf.co/acme-labs/orchid-coder-32b-instruct-abliterated-i1-GGUF:IQ3_XXS', 12.1, '32.8B', 'IQ3_XXS', 131072),
    row('hf.co/northwind-research/Lumen-Chat-3.2-70B-Instruct-Uncensored-GGUF:Q4_K_M', 39.6, '70.6B', 'Q4_K_M', 32768),
    row('hf.co/northwind-research/Lumen-Chat-3.2-70B-Instruct-Uncensored-GGUF:Q6_K', 54.0, '70.6B', 'Q6_K', 32768),
    row('lumen-chat:70b-instruct-q4_K_M', 39.6, '70.6B', 'Q4_K_M', 32768),
    row('lumen-chat:70b-instruct-q8_0', 70.1, '70.6B', 'Q8_0', 32768),
    row('lumen-chat:8b-instruct-q8_0', 8.1, '8.0B', 'Q8_0', 32768),
    row('tidewater-coder-next:30b-a3b-instruct-2611-q4_K_M', 18.6, '30.5B', 'Q4_K_M', 262144),
    row('tidewater-coder-next:30b-a3b-instruct-2611-q8_0', 32.4, '30.5B', 'Q8_0', 262144),
    row('quartz-moe:235b-a22b-thinking-2611-q3_K_S', 101.2, '235B', 'Q3_K_S', 262144),
    row('quartz-moe:14b', 9.3, '14.8B', 'Q4_K_M', 40960),
    row('hf.co/bramble-ai/Fennel-Coder-14B-Instruct-v2.5-GGUF:Q5_K_M', 10.5, '14.8B', 'Q5_K_M', 32768),
    row('hf.co/bramble-ai/Fennel-Coder-7B-Instruct-v2.5-GGUF:Q8_0', 8.1, '7.6B', 'Q8_0', 32768),
    row('saffron-embed:0.6b', 0.6, '0.6B', 'Q8_0', 32768),
  ];
  // and many more of the same shapes, as a busy local library has
  for (let i = 0; i < 48; i++) out.push(row(`hf.co/community-${i % 9}/meadow-${['instruct', 'coder', 'chat', 'reasoner'][i % 4]}-${8 + (i % 6) * 6}b-v${1 + (i % 3)}.${i % 10}-GGUF:Q${3 + (i % 5)}_K_${['S', 'M', 'L'][i % 3]}`, 4 + (i % 7) * 3, `${8 + (i % 6) * 6}B`, `Q${3 + (i % 5)}_K_${['S', 'M', 'L'][i % 3]}`, 32768));
  return out;
}

/** IDX-1657: invented providers in the shape OpenCode lists them (the provider, a slash, the model); one provider has 60 models. */
export function manyModels(): ModelInfo[] {
  const out: ModelInfo[] = [m('default', 'Default', { isDefault: true })];
  const spec: Array<[string, string, number]> = [['Nova', 'nova', 60], ['Quill', 'quill', 24], ['Delta', 'delta', 18], ['Harbor', 'harbor', 12], ['Pine', 'pine', 8]];
  for (const [label, id, n] of spec) for (let i = 1; i <= n; i++) out.push(m(`${id}/${id}-${i}`, `${label}/${label} ${i}${i % 5 === 0 ? ' Flash' : i % 7 === 0 ? ' Mini' : ''}`, i % 3 === 0 ? effort : {}));
  out.push(m('opencode/beam-free', 'OpenCode/Beam Free'));
  return out;
}

export function switchModels(id: string): ModelInfo[] {
  if (id === 'opencode') return manyModels();
  if (id === 'ollama') return localModels();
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

/**
 * Ticket 1380: a chat that ran on Opus at low effort, then changed to Fable. The first reply has no record of its own (a stopped turn, or one
 * read back from the agent's file), so before the fix it borrowed the chat's current model; the second ran on Fable. Invented text.
 */
export function replyModelMessages(now: number): Message[] {
  const t = (min: number) => now - min * 60_000;
  const msg = (id: string, role: Message['role'], parts: Message['parts'], ts: number) => makeMessage({ id, sessionId: 's1', role, parts, ts });
  const usage = (model: string, requested: string, effort?: 'low'): Message['parts'][number] => ({ type: 'usage', inputTokens: 18_400, outputTokens: 640, durationMs: 7_400, costUsd: 0, totalCostUsd: 0, totalTokens: 19_040, model, requestedModel: requested, profileId: 'work', ...(effort ? { effort } : {}) } as never);
  return [
    msg('u1', 'user', [textPart('Why does the upload test time out only on the slow runner?')], t(9)),
    msg('a1', 'assistant', [textPart('The retry waits a fixed 2 s, and the slow runner needs about 3 s to answer the first request, so every try gives up early. Waiting for the answer before retrying fixes it.')], t(8.8)),
    msg(`${MODELS.switched.idPrefix}1`, 'system', [{ type: 'notice', kind: 'info', title: MODELS.switched.title('Fable 5.2', 'Work'), switchedModel: 'fable', switchedFrom: 'opus' } as never], t(6.1)),
    msg('u2', 'user', [textPart('Make the retry wait for the answer, and cap the whole wait at 30 s.')], t(6)),
    msg('a2', 'assistant', [textPart('Done. The retry now waits for the server to answer, then backs off 1, 2, 4 and 8 s, and never waits longer than 30 s in total. The upload test passes on the slow runner in 4.1 s.')], t(5.2)),
    msg('turn:2', 'system', [usage('fable', 'fable')], t(5.1)),
  ];
}

/**
 * Ticket 1384: a Mac that has only Claude and Gemini (Grok turned off, no Codex, no Ollama). Every built-in agent still has its account
 * row; the host marks the ones it cannot run (`available: false`). Invented names.
 */
export const MISSING_SCENES: readonly string[] = ['missing-new', 'missing-picker', 'missing-capabilities', 'missing-notice', 'off-accounts', 'off-chat', 'off-capabilities'];
export const missingProfiles = (): Profile[] => [
  makeProfile({ id: 'personal', label: 'Personal', provider: 'claude', kind: 'claude-subscription' }),
  makeProfile({ id: 'gemini', label: 'Gemini', provider: 'gemini', kind: 'gemini-default' }),
  ...([['codex', 'Codex', 'codex-default'], ['grok', 'Grok', 'grok-default'], ['cursor', 'Cursor', 'cursor-default'], ['kimi', 'Kimi', 'kimi-default'], ['opencode', 'OpenCode', 'opencode-default'], ['dsh', 'DeepSeek Harness', 'dsh-default']] as const)
    // Ticket 1387: Grok is installed but switched off by the person; the others are not installed.
    .map(([id, label, kind]) => makeProfile({ id, label, provider: id, kind, available: false, ...(id === 'grok' ? { off: true } : {}) } as never)),
  makeProfile({ id: 'agy', label: 'Antigravity', provider: 'gemini', kind: 'antigravity-default', available: false } as never),
];
