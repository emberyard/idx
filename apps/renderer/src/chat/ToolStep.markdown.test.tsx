import { render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ToolCall } from './timeline';
import { ProjectRootContext, ToolStep } from './ToolStep';
import { closeOpenFence, resultFormat } from './toolSteps';

vi.mock('shiki', () => ({ createCssVariablesTheme: () => ({}), codeToHtml: async (c: string) => `<pre>${c}</pre>` }));

/** ticket 944: Rahul's WebFetch step: a pricing page summarised as markdown showed raw pipes and stars in a code well. */
const PAGE = [
  '**Google Search grounding:** billed per request after the free tier.',
  '',
  '| Model ID | Standard input (per 1M) | Standard output (per 1M) | Batch input | Context |',
  '|---|---|---|---|---|',
  '| gemini-x-pro | $1.25 | $10.00 | $0.62 | 1M |',
  '| gemini-x-flash | $0.30 | $2.50 | $0.15 | 1M |',
  '',
  '- Prices are per million tokens.',
].join('\n');
const call = (o: Partial<ToolCall>): ToolCall => ({ id: 't', name: 'WebFetch', input: {}, output: null, isError: false, ...o });
const open = async (c: Partial<ToolCall>) => {
  const user = userEvent.setup();
  const r = render(<ProjectRootContext.Provider value="/repo"><ToolStep call={call(c)} live={false} now={0} /></ProjectRootContext.Provider>);
  await user.click(r.container.querySelector('[data-tool-step] button')!);
  return r.container;
};

describe('ticket 944: a markdown result reads as markdown', () => {
  it('WebFetch: a table is a table and bold is bold; no code well, no pipes or stars on screen', async () => {
    const c = await open({ input: { url: 'https://ai.google.dev/pricing', prompt: 'List the prices per model' }, output: PAGE });
    const md = await waitFor(() => { const t = c.querySelector('[data-output-markdown] table'); expect(t).not.toBeNull(); return c.querySelector('[data-output-markdown]')!; }, { timeout: 5000 });
    expect(md.querySelector('strong')).toHaveTextContent('Google Search grounding:');
    expect(md.textContent).not.toContain('|');
    expect(md.textContent).not.toContain('**');
    expect(c.querySelector('[data-output] pre')).toBeNull();
  });
  it('Bash output and file contents stay plain code, even when they hold markdown', async () => {
    const c = await open({ name: 'Bash', input: { command: 'cat README.md' }, output: PAGE });
    expect(c.querySelector('[data-output] pre')).not.toBeNull();
    expect(c.querySelector('[data-output-markdown]')).toBeNull();
    expect(resultFormat('Read', PAGE)).toBe('text');
    expect(resultFormat('Grep', PAGE)).toBe('text');
  });
  it('MCP and helper text renders as markdown; JSON and plain lines stay code', () => {
    expect(resultFormat('mcp__docs__search', PAGE)).toBe('markdown');
    expect(resultFormat('Agent', PAGE)).toBe('markdown');
    expect(resultFormat('Task', '## Found\n- a')).toBe('markdown');
    expect(resultFormat('WebSearch', PAGE)).toBe('markdown');
    expect(resultFormat('mcp__db__query', '{"rows": [1, 2]}')).toBe('text');
    expect(resultFormat('mcp__db__query', '[{"a": "**b**"}]')).toBe('text');
    expect(resultFormat('WebFetch', 'plain text with no marks')).toBe('text');
    expect(resultFormat('AskUserQuestion', PAGE)).toBe('text');
  });
  it('a preview cut inside a code fence gets the fence closed', () => {
    expect(closeOpenFence('Intro\n```ts\nconst a = 1;')).toBe('Intro\n```ts\nconst a = 1;\n```');
    expect(closeOpenFence('a\n```\nb\n```')).toBe('a\n```\nb\n```');
    expect(closeOpenFence('~~~\n# hi')).toBe('~~~\n# hi\n~~~');
    expect(closeOpenFence('````\ncode')).toBe('````\ncode\n````');
    expect(closeOpenFence('```\n```js\nconst a = 1;')).toBe('```\n```js\nconst a = 1;\n```');
  });
});
