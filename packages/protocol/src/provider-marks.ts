/**
 * IDX-1674: which company mark names a model. The agent's own mark (Claude, OpenCode, Cursor) says which program runs; this says whose
 * model it is, so an OpenCode list of OpenAI, Google, Anthropic, xAI and Mistral models no longer shows OpenCode on every line.
 * One table, one resolver, every surface (desktop, phone site, native). Marks come from `brand-icons.ts` (bundled, never fetched).
 * Unknown company: the neutral `generic` mark and no company name. Never a wrong mark, never a guess.
 */
import type { BrandIconId } from './brand-icons.js';

export interface ProviderMarkDef {
  /** The company as a person says it. */
  readonly company: string;
  readonly mark: BrandIconId;
  /** Provider ids, written the way agents write them ("openai", "amazon-bedrock", "Hugging Face"): compared with case, spaces and dashes ignored. */
  readonly providers: readonly string[];
  /** Model-id family starts ("gpt", "claude"): compared the same way against the model's own name (the part after the last "/"). */
  readonly families: readonly string[];
}

export const PROVIDER_MARK: readonly ProviderMarkDef[] = [
  { company: 'OpenAI', mark: 'openai', providers: ['openai', 'codex'], families: ['gpt', 'o1', 'o3', 'o4', 'chatgpt', 'codex'] },
  { company: 'Anthropic', mark: 'anthropic', providers: ['anthropic', 'claude'], families: ['claude', 'opus', 'sonnet', 'haiku'] },
  { company: 'Google', mark: 'google', providers: ['google', 'googlevertex', 'vertex', 'googleai', 'aistudio', 'gemini'], families: ['gemini', 'gemma'] },
  { company: 'xAI', mark: 'xai', providers: ['xai', 'grok'], families: ['grok'] },
  { company: 'Mistral AI', mark: 'mistral', providers: ['mistral', 'mistralai'], families: ['mistral', 'ministral', 'codestral', 'devstral', 'magistral', 'pixtral', 'mixtral'] },
  { company: 'DeepSeek', mark: 'dsh', providers: ['deepseek'], families: ['deepseek'] },
  { company: 'Qwen', mark: 'qwen', providers: ['qwen', 'alibaba', 'alibabacn', 'alibabacloud', 'dashscope'], families: ['qwen', 'qwq', 'qvq'] },
  { company: 'Meta', mark: 'meta', providers: ['meta', 'metallama', 'llama'], families: ['llama', 'codellama'] },
  { company: 'Moonshot AI', mark: 'kimi', providers: ['moonshot', 'moonshotai', 'kimi', 'kimiforcoding'], families: ['kimi', 'moonshot'] },
  { company: 'MiniMax', mark: 'minimax', providers: ['minimax', 'minimaxai', 'minimaxcn'], families: ['minimax'] },
  { company: 'NVIDIA', mark: 'nvidia', providers: ['nvidia'], families: ['nemotron'] },
  { company: 'Perplexity', mark: 'perplexity', providers: ['perplexity'], families: ['sonar'] },
  { company: 'Hugging Face', mark: 'huggingface', providers: ['huggingface', 'hf'], families: [] },
  { company: 'Ollama', mark: 'ollama', providers: ['ollama', 'ollamacloud'], families: [] },
  { company: 'OpenRouter', mark: 'openrouter', providers: ['openrouter'], families: [] },
  { company: 'Amazon', mark: 'amazon', providers: ['amazon', 'amazonbedrock', 'bedrock'], families: ['nova', 'titan'] },
  { company: 'Microsoft', mark: 'microsoft', providers: ['microsoft', 'azure', 'azurecognitiveservices'], families: [] },
];

export interface ProviderMarkResult {
  readonly mark: BrandIconId;
  /** Null when the company is not known (the mark is then `generic`). */
  readonly company: string | null;
  readonly known: boolean;
}

const UNKNOWN: ProviderMarkResult = { mark: 'generic', company: null, known: false };
const norm = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * The company behind a model or a provider line. A model's own family wins ("openrouter/anthropic/claude-x" is Anthropic's model); a
 * provider id is used when the model says nothing ("venice/some-model" under a provider we know). Give only `provider` for a provider line.
 */
export function resolveProviderMark(input: { provider?: string | null | undefined; model?: string | null | undefined }): ProviderMarkResult {
  const model = input.model?.trim() ?? '';
  if (model !== '') {
    const segs = model.split('/').filter(Boolean);
    const tail = norm(segs[segs.length - 1] ?? '');
    if (tail !== '') for (const d of PROVIDER_MARK) if (d.families.some((f) => tail.startsWith(norm(f)))) return { mark: d.mark, company: d.company, known: true };
  }
  // ticket 1857: a provider's note in brackets ("Ollama (local)", "Self-hosted AWS (4x GPU)") is not part of its id.
  const provider = norm((input.provider ?? (model.includes('/') ? model.split('/')[0]! : '')).replace(/\([^)]*\)/g, ''));
  if (provider !== '') for (const d of PROVIDER_MARK) if (d.providers.some((p) => norm(p) === provider)) return { mark: d.mark, company: d.company, known: true };
  return UNKNOWN;
}
