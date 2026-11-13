import { ANSWER_MARKUP } from '#config';
import { act, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithIdx } from '../test/render';

vi.mock('shiki', () => ({
  createCssVariablesTheme: () => ({ name: 'idx' }),
  codeToHtml: vi.fn(async (code: string) => `<pre class="shiki"><code>${code}</code></pre>`),
}));
const { CodeBlock } = await import('./CodeBlock');

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('code block copy', () => {
  it('says Copied only after the clipboard write resolves, then clears', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    // userEvent.setup() installs its own clipboard, whose writeText always resolves. Stub that one.
    const view = renderWithIdx(<CodeBlock code="const a = 1" lang="ts" />);
    let resolve: (() => void) | undefined;
    vi.spyOn(navigator.clipboard, 'writeText').mockImplementation(() => new Promise<void>((r) => { resolve = r; }));
    await view.user.click(screen.getByRole('button', { name: ANSWER_MARKUP.copy.copyCode }));
    expect(screen.queryByRole('button', { name: ANSWER_MARKUP.copy.copied })).toBeNull();
    await act(async () => { resolve?.(); });
    expect(screen.getByRole('button', { name: ANSWER_MARKUP.copy.copied })).toBeInTheDocument();
    await act(async () => { vi.advanceTimersByTime(ANSWER_MARKUP.copy.copiedMs); });
    expect(screen.getByRole('button', { name: ANSWER_MARKUP.copy.copyCode })).toBeInTheDocument();
  });

  it('a refused write stays Copy code and does not reject', async () => {
    const view = renderWithIdx(<CodeBlock code="const a = 1" lang="ts" />);
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('denied'));
    await view.user.click(screen.getByRole('button', { name: ANSWER_MARKUP.copy.copyCode }));
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByRole('button', { name: ANSWER_MARKUP.copy.copyCode })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: ANSWER_MARKUP.copy.copied })).toBeNull();
  });
});
