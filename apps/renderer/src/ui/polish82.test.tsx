import { ACCOUNTS } from '#config';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { detailWithout, meterTone, UsageMeter } from '../accounts/parts';
import { Dialog } from './Dialog';
import { DropdownMenu } from './DropdownMenu';
import { InlineCode } from './InlineCode';
import { NoMatches } from './ListControls';
import { Segmented } from './Segmented';

// ticket 82: design-polish backlog from the v0.1.9 review.
describe('ticket 82 polish', () => {
  it('Segmented is a radiogroup: the picked option is checked, arrows move the choice', async () => {
    const user = userEvent.setup();
    function H() {
      const [v, setV] = useState<'local' | 'gateway'>('gateway');
      return <Segmented label="Billing" value={v} onValueChange={setV} options={[{ value: 'local', label: 'Local' }, { value: 'gateway', label: 'Gateway' }]} />;
    }
    render(<H />);
    expect(screen.getByRole('radiogroup', { name: 'Billing' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Gateway' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Local' })).toHaveAttribute('tabindex', '-1');
    await user.click(screen.getByRole('radio', { name: 'Local' }));
    expect(screen.getByRole('radio', { name: 'Local' })).toBeChecked();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('radio', { name: 'Gateway' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Gateway' })).toHaveFocus();
  });

  it('Segmented with nothing picked keeps the first option as the tab stop', () => {
    render(<Segmented label="Preset" value={null} onValueChange={() => {}} options={[{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }]} />);
    expect(screen.getByRole('radio', { name: 'A' })).toHaveAttribute('tabindex', '0');
    expect(screen.getByRole('radio', { name: 'A' })).not.toBeChecked();
  });

  it('arrows skip a disabled segment, and nothing picked steps onto an enabled end', async () => {
    const user = userEvent.setup();
    function Mode({ start }: { start: string | null }) {
      const [v, setV] = useState<string | null>(start);
      return (
        <Segmented label="Mode" value={v} onValueChange={setV} options={[
          { value: 'a', label: 'A' },
          { value: 'b', label: 'B', disabled: true },
          { value: 'c', label: 'C' },
        ]} />
      );
    }
    const picked = render(<Mode start="a" />);
    expect(screen.getByRole('radio', { name: 'A' }).className).toMatch(/hover:bg-overlay-hover/);
    expect(screen.getByRole('radio', { name: 'A' }).className).toMatch(/active:bg-overlay-pressed/);
    expect(screen.getByRole('radio', { name: 'A' }).className).toMatch(/shadow-\[inset/);
    await user.tab();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('radio', { name: 'C' })).toBeChecked();
    picked.unmount();
    const blank = render(<Mode start={null} />);
    await user.tab();
    await user.keyboard('{ArrowLeft}');
    expect(screen.getByRole('radio', { name: 'C' })).toBeChecked();
    blank.unmount();
    render(<Segmented label="Mode" value={null} onValueChange={() => {}} options={[{ value: 'a', label: 'A', disabled: true }, { value: 'c', label: 'C' }]} />);
    expect(screen.getByRole('radio', { name: 'C' })).toHaveAttribute('tabindex', '0');
    expect(screen.getByRole('radio', { name: 'A' })).toHaveAttribute('tabindex', '-1');
  });

  it('InlineCode shows `backticked` text as code, never literal backticks', () => {
    const { container } = render(<p><InlineCode text="Pull it (for example `ollama pull x`) first" /></p>);
    expect(container.textContent).toBe('Pull it (for example ollama pull x) first');
    expect(container.querySelector('code')?.textContent).toBe('ollama pull x');
  });

  it('NoMatches says so when a filter matches nothing, and is silent otherwise', () => {
    const { rerender } = render(<NoMatches list={{ query: 'zz', matching: 0 }} noun="errors" />);
    expect(screen.getByRole('status')).toHaveTextContent('No errors match “zz”.');
    rerender(<NoMatches list={{ query: 'zz', matching: 2 }} noun="errors" />);
    expect(screen.queryByRole('status')).toBeNull();
    rerender(<NoMatches list={{ query: ' ', matching: 0 }} noun="errors" />);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('the status detail drops what the account line already shows (plan words, email)', () => {
    expect(detailWithout('Claude Max · me@x.com', 'Claude · Max · me@x.com')).toBe('');
    expect(detailWithout("me@x.com's Organization", 'Claude · Max me@x.com')).toBe('');
    expect(detailWithout('Bedrock · profile work', 'Bedrock')).toBe('profile work');
    expect(detailWithout('API key saved', 'Claude · API key')).toBe('API key saved');
    expect(detailWithout(undefined, 'x')).toBe('');
  });

  it('usage meter tones: ink, amber from warnAt, red from criticalAt', () => {
    expect(meterTone(12)).toBe('bg-foreground/70'); // ink below warn: no green for "fine" (ticket 1172)
    expect(meterTone(81)).toBe('bg-attn');
    expect(meterTone(96)).toBe('bg-danger');
    expect(ACCOUNTS.usage.criticalAtPercent).toBeGreaterThan(ACCOUNTS.usage.warnAtPercent);
  });

  it('usage meter rows share one grid (bars line up whatever the reset text)', () => {
    const now = Date.now();
    render(<UsageMeter usage={{ profileId: 'p', updatedAt: now, windows: [
      { id: 'seven_day', percent: 81, resetsAt: now + 3_600_000 },
      { id: 'five_hour', percent: 12, resetsAt: now + 86_400_000 * 3 },
    ] } as never} />);
    const grid = screen.getByTestId('usage-meter');
    expect(grid.className).toMatch(/\bgrid\b/);
    expect(grid.className).toContain('--idx-size-meter-reset');
    for (const row of grid.querySelectorAll('[data-usage-window]')) expect(row.className).toBe('contents');
  });

  it('a dialog caps to the window and scrolls inside, below the top bar', () => {
    render(<Dialog open onOpenChange={() => {}} title="Tall"><div style={{ height: 2000 }} /></Dialog>);
    const d = screen.getByRole('dialog', { name: 'Tall' });
    expect(d.className).toContain('max-h-full');
    expect(d.className).toContain('overflow-y-auto');
    expect(d.parentElement?.className).toContain('pt-topbar');
    expect(d.parentElement?.className).toContain('app-no-drag');
  });

  it('a menu wraps long descriptions instead of truncating them', async () => {
    const user = userEvent.setup();
    render(<DropdownMenu label="Mode" entries={[{ kind: 'item', id: 'a', label: 'Auto', description: 'A long description that must wrap, not run off the window', onSelect: () => {} }]}
      trigger={(p) => <button type="button" {...p}>open</button>} />);
    await user.click(screen.getByRole('button', { name: 'open' }));
    const desc = screen.getByText(/A long description/);
    expect(desc.className).not.toContain('truncate');
    expect(screen.getByRole('menu').className).toContain('app-no-drag');
  });
});
