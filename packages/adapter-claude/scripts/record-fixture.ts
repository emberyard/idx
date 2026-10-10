import { appendFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { query, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';

const [cwd, prompt] = process.argv.slice(2);
const executable = process.env.IDX_CLAUDE_PATH;
if (cwd === undefined || prompt === undefined || executable === undefined) {
  console.error('usage: IDX_CLAUDE_PATH=<path to claude> pnpm --filter @idx/adapter-claude record <cwd> "<prompt>"');
  process.exit(2);
}
const out = join(tmpdir(), `idx-fixture-${Date.now()}.jsonl`);
const write = (step: unknown): Promise<void> => appendFile(out, `${JSON.stringify(step)}\n`);

async function* input(): AsyncGenerator<SDKUserMessage> {
  yield { type: 'user', message: { role: 'user', content: prompt ?? '' }, parent_tool_use_id: null };
}

await write({ kind: 'awaitInput' });
const q = query({
  prompt: input(),
  options: {
    cwd, pathToClaudeCodeExecutable: executable,
    systemPrompt: { type: 'preset', preset: 'claude_code' }, settingSources: ['user', 'project', 'local'],
    includePartialMessages: true, enableFileCheckpointing: true, extraArgs: { 'replay-user-messages': null },
    permissionMode: 'default',
    canUseTool: async (toolName, toolInput, options) => {
      const { signal: _signal, ...recorded } = options;
      await write({ kind: 'permission', toolName, input: toolInput, options: recorded });
      return { behavior: 'allow', updatedInput: toolInput };
    },
  },
});
for await (const message of q) await write({ kind: 'emit', message });
await write({ kind: 'end' });
console.log(`recorded ${out}`);
