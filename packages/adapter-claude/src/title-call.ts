import type { SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { CLAUDE_SESSION_ENV } from '@idx/protocol/config';
import { AsyncQueue } from './async-queue.js';
import { mergeEnv } from './options.js';
import { realQuery, type QueryFn } from './transport.js';

export interface TitleCallInput {
  claudeExecutable: string;
  /** An empty scratch folder. The call has no tools, so nothing is read or written there. */
  cwd: string;
  baseEnv: Record<string, string | undefined>;
  profileEnv?: Record<string, string> | undefined;
  envUnset?: readonly string[] | undefined;
  clientApp?: string | undefined;
  /** A model alias the CLI resolves itself (never a dated id). */
  model: string;
  system: string;
  prompt: string;
  /** The answer is cut to this many characters; the call is stopped once it is longer. */
  maxChars: number;
  timeoutMs: number;
  query?: QueryFn | undefined;
}

/**
 * IDX-1763: one small, tool-less model call through the person's own signed-in Claude CLI, for chat titles.
 * No tools, no MCP servers, no settings files, nothing saved, one turn, low effort, an empty folder. Resolves the
 * answer text, or null when the CLI gave none; rejects on a failure or the timeout (the caller logs once and drops it).
 */
export async function claudeTitleCall(i: TitleCallInput): Promise<string | null> {
  const input = new AsyncQueue<SDKUserMessage>();
  const env = mergeEnv(i.baseEnv, i.profileEnv ?? {}, i.clientApp, i.envUnset ?? []);
  delete env[CLAUDE_SESSION_ENV.forcePersistence];
  const q = (i.query ?? realQuery)({
    prompt: input,
    options: {
      cwd: i.cwd,
      pathToClaudeCodeExecutable: i.claudeExecutable,
      model: i.model,
      systemPrompt: i.system,
      tools: [],
      allowedTools: [],
      maxTurns: 1,
      effort: 'low',
      thinking: { type: 'disabled' },
      settingSources: [],
      persistSession: false,
      strictMcpConfig: true,
      mcpServers: {},
      env,
    },
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`title call timed out after ${i.timeoutMs} ms`)), i.timeoutMs); });
  void timeout.catch(() => undefined);
  const read = (async (): Promise<string | null> => {
    input.push({ type: 'user', message: { role: 'user', content: i.prompt }, parent_tool_use_id: null } as SDKUserMessage);
    let text = '';
    for await (const m of q) {
      if (m.type === 'assistant') {
        for (const b of m.message.content as Array<{ type: string; text?: string }>) if (b.type === 'text' && b.text) text += b.text;
        if (text.length > i.maxChars) break;
      } else if (m.type === 'result') {
        if (m.subtype === 'success' && typeof m.result === 'string' && m.result.trim()) text = m.result;
        else if (m.subtype !== 'success') throw new Error(`title call ended: ${m.subtype}`);
        break;
      }
    }
    return text.trim() ? text.slice(0, i.maxChars) : null;
  })();
  void read.catch(() => undefined);
  try {
    return await Promise.race([read, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
    input.close();
    q.close();
  }
}
