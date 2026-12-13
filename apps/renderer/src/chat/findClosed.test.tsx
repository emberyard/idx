import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { foldMemory } from '../store/foldMemory';
import { renderWithIdx } from '../test/render';
import { FindBar } from './FindBar';
import type { TimelineItem, ToolCall } from './timeline';

vi.mock('shiki', () => ({
  createCssVariablesTheme: () => ({ name: 'idx' }),
  codeToHtml: vi.fn(async (code: string) => `<pre class="shiki"><code>${code.split('\n').map((l) => `<span class="line">${l}</span>`).join('')}</code></pre>`),
}));
const { CodeBlock } = await import('./CodeBlock');
const { ToolStep } = await import('./ToolStep');
const { WorkRow } = await import('./WorkRow');

/** ticket 1718: find counts and reaches text inside closed code blocks, tool output and step groups. */
function Harness({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  return (<><div ref={ref} role="log">{children}</div><FindBar scope={ref} version={0} onClose={() => {}} /></>);
}
const status = () => screen.getByRole('status');
const box = () => screen.getByRole('searchbox', { name: 'Find in transcript' });

beforeEach(() => { localStorage.clear(); foldMemory.clear('chat-1'); });
afterEach(() => vi.restoreAllMocks());

const lines = (n: number, at: number, word: string) => Array.from({ length: n }, (_, i) => (i === at ? `the ${word} is here` : `line ${i + 1}`)).join('\n');
const call = (o: Partial<ToolCall>): ToolCall => ({ id: 't', name: 'Grep', input: { pattern: 'x' }, output: null, isError: false, ...o });
type Work = Extract<TimelineItem, { kind: 'work' }>;
const work = (o: Partial<Work>): Work => ({ kind: 'work', id: 'w', durationMs: 94_000, startedAt: 0, entries: [], live: false, ...o });

describe('find reaches text in closed folds (ticket 1718)', () => {
  it('a match past the preview of a closed code block is counted, and stepping to it opens that block', async () => {
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView');
    const user = userEvent.setup();
    render(<Harness><CodeBlock code={lines(40, 30, 'zebra')} lang="ts" foldLong /></Harness>);
    expect(screen.getByTestId('code-block')).toHaveAttribute('data-folded', 'true');
    await user.type(box(), 'zebra');
    expect(status()).toHaveTextContent('1 of 1');
    await waitFor(() => expect(screen.getByTestId('code-block')).not.toHaveAttribute('data-folded'));
    expect(screen.getByTestId('code-block')).toHaveTextContent('the zebra is here');
    expect(scroll).toHaveBeenCalled();
  });

  it('a match in the output of a closed tool step is counted, and stepping to it opens that step', async () => {
    const user = userEvent.setup();
    const { container } = render(<Harness><ToolStep call={call({ output: 'a.ts:1: one\nb.ts:2: needle here\n' })} live={false} now={0} /></Harness>);
    expect(container.querySelector('[data-step-output]')).toBeNull();
    await user.type(box(), 'needle');
    expect(status()).toHaveTextContent('1 of 1');
    await waitFor(() => expect(container.querySelector('[data-step-output]')).toHaveTextContent('needle here'));
    expect(status()).toHaveTextContent('1 of 1');
  });

  it('a match in a step of a closed work group opens the group, then the step', async () => {
    const user = userEvent.setup();
    const entries = [
      { kind: 'tool' as const, call: call({ id: 'a', output: 'nothing here' }) },
      { kind: 'tool' as const, call: call({ id: 'b', output: 'first llama\nsecond llama' }) },
    ];
    const { container } = renderWithIdx(<Harness><WorkRow item={work({ entries })} now={0} /></Harness>);
    expect(container.querySelector('[data-tool-step]')).toBeNull();
    await user.type(box(), 'llama');
    expect(status()).toHaveTextContent('1 of 2');
    await waitFor(() => expect(container.querySelectorAll('[data-tool-step]').length).toBe(2));
    await waitFor(() => expect(container.querySelector('[data-step-output]')).toHaveTextContent('first llama'));
    expect(status()).toHaveTextContent('1 of 2');
    // the next match is in the same, already open, step: nothing else opens
    await user.keyboard('{Enter}');
    expect(status()).toHaveTextContent('2 of 2');
    expect(container.querySelectorAll('[data-step-output]').length).toBe(1);
  });

  it('only the fold of the current match opens; the others stay closed', async () => {
    const user = userEvent.setup();
    const { container } = render(<Harness>
      <ToolStep call={call({ id: 'a', output: 'alpha ibex' })} live={false} now={0} />
      <ToolStep call={call({ id: 'b', output: 'beta ibex' })} live={false} now={0} />
    </Harness>);
    await user.type(box(), 'ibex');
    expect(status()).toHaveTextContent('1 of 2');
    await waitFor(() => expect(container.querySelectorAll('[data-step-output]').length).toBe(1));
    await user.keyboard('{Enter}');
    expect(status()).toHaveTextContent('2 of 2');
    await waitFor(() => expect(container.querySelectorAll('[data-step-output]').length).toBe(2));
  });
});
