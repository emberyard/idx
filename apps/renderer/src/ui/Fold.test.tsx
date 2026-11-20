import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { foldMemory } from '../store/foldMemory';
import { Fold, FoldScopeContext } from './Fold';

const scoped = (scope: string | null, ui: React.ReactElement) => <FoldScopeContext.Provider value={scope}>{ui}</FoldScopeContext.Provider>;

describe('Fold: the one fold pattern (IDX-245)', () => {
  it('the whole header row is one button named by its label, with aria-expanded and no Collapse/Expand wording', async () => {
    const user = userEvent.setup();
    render(<Fold label="Worked for 1m 34s · 5 steps">content</Fold>);
    const b = screen.getByRole('button', { name: 'Worked for 1m 34s · 5 steps' });
    expect(b).toHaveAttribute('aria-expanded', 'false');
    expect(b).not.toHaveAttribute('aria-label');
    expect(b).not.toHaveAttribute('aria-controls');
    expect(screen.queryByText('content')).toBeNull();
    await user.click(b);
    expect(b).toHaveAttribute('aria-expanded', 'true');
    const panel = screen.getByText('content');
    expect(b).toHaveAttribute('aria-controls', panel.id);
  });
  it('the chevron is on the left, points right when closed and rotates down when open', async () => {
    const user = userEvent.setup();
    render(<Fold label="Label">x</Fold>);
    const b = screen.getByRole('button');
    expect(b.firstElementChild).toHaveAttribute('data-fold-chevron');
    expect(b.firstElementChild).not.toHaveClass('rotate-90');
    await user.click(b);
    expect(b.firstElementChild).toHaveClass('rotate-90');
  });
  it('Enter and Space toggle a focused header', async () => {
    const user = userEvent.setup();
    render(<Fold label="Label">x</Fold>);
    await user.tab();
    await user.keyboard('{Enter}');
    expect(screen.getByText('x')).toBeInTheDocument();
    await user.keyboard(' ');
    expect(screen.queryByText('x')).toBeNull();
  });
  it('defaultOpen applies until the user clicks; the click then wins even if the default flips', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<Fold label="L" defaultOpen={false}>x</Fold>);
    expect(screen.queryByText('x')).toBeNull();
    rerender(<Fold label="L" defaultOpen>x</Fold>); // the default follows live state: it opens itself
    expect(screen.getByText('x')).toBeInTheDocument();
    await user.click(screen.getByRole('button'));
    rerender(<Fold label="L" defaultOpen>x</Fold>);
    expect(screen.queryByText('x')).toBeNull(); // user closed it; stays closed
  });
  it('a disabled fold (nothing inside) cannot open and shows no chevron', () => {
    render(<Fold label="Thinking" disabled defaultOpen>x</Fold>);
    expect(screen.getByRole('button')).toBeDisabled();
    expect(document.querySelector('[data-fold-chevron]')).toBeNull();
    expect(screen.queryByText('x')).toBeNull();
  });
  it('actions sit beside the toggle, not inside it, and do not toggle it', async () => {
    const user = userEvent.setup();
    let clicked = 0;
    render(<Fold label="Edit a.ts" actions={<button type="button" onClick={() => { clicked += 1; }}>Open</button>}>x</Fold>);
    await user.click(screen.getByRole('button', { name: 'Open' }));
    expect(clicked).toBe(1);
    expect(screen.getByRole('button', { name: 'Edit a.ts' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByRole('button', { name: 'Edit a.ts' })).not.toContainElement(screen.getByRole('button', { name: 'Open' }));
  });
  it('with a scope the state is remembered: remount, and a different chat has its own', async () => {
    const user = userEvent.setup();
    const { unmount } = render(scoped('chat-1', <Fold id="work-a" label="L">x</Fold>));
    await user.click(screen.getByRole('button'));
    expect(foldMemory.get('chat-1', 'work-a')).toBe(true);
    unmount();
    render(scoped('chat-1', <Fold id="work-a" label="L">x</Fold>));
    expect(screen.getByText('x')).toBeInTheDocument(); // came back open
    render(scoped('chat-2', <Fold id="work-a" label="L2">y</Fold>));
    expect(screen.queryByText('y')).toBeNull();
  });
  it('a remembered CLOSED state beats an open default', async () => {
    foldMemory.set('chat-1', 'edit-1', false);
    render(scoped('chat-1', <Fold id="edit-1" label="L" defaultOpen>x</Fold>));
    expect(screen.queryByText('x')).toBeNull();
  });
  it('without an id or a scope the state is local only', async () => {
    const user = userEvent.setup();
    render(scoped('chat-1', <Fold label="L">x</Fold>));
    await user.click(screen.getByRole('button'));
    expect(screen.getByText('x')).toBeInTheDocument();
    expect(foldMemory.all('chat-1')).toEqual({});
  });
  it('a retained closed panel is inert and hidden from readers; open it and it is live', async () => {
    const user = userEvent.setup();
    render(<Fold retain label="Details"><button type="button">Copy</button></Fold>);
    const panel = document.querySelector('[id]:not(button)') as HTMLElement;
    expect(panel).toHaveAttribute('inert');
    expect(panel).toHaveAttribute('aria-hidden', 'true');
    expect(screen.queryByRole('button', { name: 'Copy' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Details' }));
    expect(panel).not.toHaveAttribute('inert');
    expect(screen.getByRole('button', { name: 'Copy' })).toBeInTheDocument();
  });
});
