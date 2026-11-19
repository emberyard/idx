import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ProjectRootContext, ToolStep } from './ToolStep';
import { WorkRow } from './WorkRow';
import { fileParts } from './paths';
import { STEP_GRID } from './stepGrid';
import type { ToolCall } from './timeline';
import { renderWithIdx } from '../test/render';

const call = (o: Partial<ToolCall>): ToolCall => ({ id: 't', name: 'Bash', input: {}, output: null, isError: false, ...o });

describe('IDX-1223 step rows', () => {
  it('a shell step is a sans summary, and the raw command is there when the step opens', async () => {
    const user = userEvent.setup();
    const { container } = render(
      <ProjectRootContext.Provider value="/repo">
        <ToolStep call={call({ input: { command: 'pnpm test' }, output: 'ok' })} live={false} now={0} />
      </ProjectRootContext.Provider>,
    );
    const summary = container.querySelector('[data-tool-summary]');
    expect(summary).toHaveTextContent('pnpm test');
    expect(summary?.className ?? '').not.toContain('type-code');
    expect(summary?.className ?? '').toContain('type-ui');
    await user.click(screen.getByRole('button', { name: /Bash/ }));
    await user.click(screen.getByRole('button', { name: 'Command' }));
    expect(container.querySelector('[data-command-section] pre')).toHaveTextContent('$ pnpm test');
  });

  it('a file step shows the name and a readable parent, not a middle ellipsis', () => {
    expect(fileParts('apps/renderer/src/chat/ToolStep.tsx', '…').dir).toBe('src/chat');
    const { container } = render(
      <ProjectRootContext.Provider value="">
        <ToolStep call={call({ name: 'Read', input: { file_path: 'apps/renderer/src/chat/ToolStep.tsx' }, output: 'x' })} live={false} now={0} />
      </ProjectRootContext.Provider>,
    );
    expect(container.querySelector('[data-tool-summary]')).toHaveTextContent('ToolStep.tsx');
    expect(container.querySelector('[data-tool-dir]')).toHaveTextContent('src/chat');
    expect(container.querySelector('[data-tool-dir]')?.className).toContain('text-muted-foreground');
    expect(container.textContent).not.toContain('apps/…/chat');
  });

  it('the Worked chevron, the step chevron and the output use one column', () => {
    const { container } = renderWithIdx(
      <ProjectRootContext.Provider value="/repo">
        <WorkRow item={{
          kind: 'work', id: 'w', entries: [{ kind: 'tool', call: call({ input: { command: 'pnpm test', description: 'Run the tests' }, output: 'ok' }) }],
          live: false, durationMs: 94000, startedAt: 0, diffMessageId: 'm', fileCount: 1,
        }} now={0} sessionId="s1" />
      </ProjectRootContext.Provider>,
    );
    // Default fold is closed. Open by clicking so the step mounts.
    // The header chevron is the same 16 px icon as a step, and the steps panel is not indented a second time.
    const worked = container.querySelector('[data-work-row] [data-fold-chevron]');
    expect(worked).toHaveAttribute('data-chevron-size', 'md');
    expect(worked?.getAttribute('class')).toContain(STEP_GRID.chevron);
    expect(container.querySelector('[data-steps]')?.className ?? '').not.toContain('pl-6');
  });

  it('Open diff is a small button and the duration keeps a fixed slot', async () => {
    const user = userEvent.setup();
    const { container } = renderWithIdx(
      <WorkRow item={{
        kind: 'work', id: 'w', entries: [{ kind: 'tool', call: call({ input: { command: 'pnpm test', description: 'Run the tests' }, output: 'Tests passed' }) }],
        live: false, durationMs: 94000, startedAt: 0, diffMessageId: 'm', fileCount: 1,
      }} now={0} sessionId="s1" />,
    );
    const diff = screen.getByRole('button', { name: 'Open diff' });
    expect(diff).toHaveAttribute('data-variant', 'secondary');
    expect(diff).toHaveClass('h-control-xs');
    const time = container.querySelector('[data-work-time]');
    expect(time).toHaveClass('w-16');
    expect(time).toHaveClass('text-right');
    expect(container.querySelector('[data-work-head]')).toHaveClass('gap-3');
    const workedBtn = screen.getByRole('button', { name: /Worked/ });
    if (workedBtn.getAttribute('aria-expanded') !== 'true') await user.click(workedBtn);
    await user.click(screen.getByRole('button', { name: /Bash/ }));
    const step = container.querySelector('[data-tool-step] [data-fold-chevron]');
    const worked = container.querySelector('[data-work-head] [data-fold-chevron]');
    expect(step).toHaveAttribute('data-chevron-size', 'md');
    expect(worked).toHaveAttribute('data-chevron-size', 'md');
    expect(container.querySelector('[data-step-output]')?.getAttribute('class')).toContain(STEP_GRID.body);
    expect(container.querySelector('[data-tool-summary]')).toHaveTextContent('Run the tests');
    expect(container.querySelector('[data-tool-summary]')?.className).not.toContain('type-code');
  });
});
