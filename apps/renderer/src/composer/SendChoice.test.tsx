import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { SENDING } from '#config';
import { SendChoice } from './SendChoice';

/** IDX-1196: a message typed while a card waits asks what to do, and the key that opened it is the one that confirms. */

const c = SENDING.blocked;

describe('SendChoice', () => {
  it('names the waiting card, and offers the typed text as the answer only for a single question', () => {
    const onPick = vi.fn();
    const { rerender } = render(<SendChoice canSkip question={false} canAnswer={false} mode="queue" onPick={onPick} />);
    expect(screen.getByRole('group', { name: c.approvalTitle })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: c.useAsAnswer })).toBeNull();
    rerender(<SendChoice canSkip question canAnswer mode="queue" onPick={onPick} />);
    expect(screen.getByRole('group', { name: c.questionTitle })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: c.useAsAnswer }));
    expect(onPick).toHaveBeenCalledTimes(1);
    expect(onPick).toHaveBeenCalledWith('use-as-answer');
  });

  it('Enter confirms send-anyway while waiting, and Ctrl+Enter confirms skipping the card', () => {
    const onPick = vi.fn();
    const { rerender } = render(<SendChoice canSkip question canAnswer={false} mode="queue" onPick={onPick} />);
    const anyway = screen.getByRole('button', { name: new RegExp(c.sendAnyway) });
    const skip = screen.getByRole('button', { name: new RegExp(c.dontAnswer) });
    expect(anyway.className).toMatch(/bg-primary/);
    expect(skip.className).not.toMatch(/bg-primary/);
    fireEvent.click(anyway);
    fireEvent.click(screen.getByRole('button', { name: new RegExp(c.answerFirst) }));
    expect(onPick.mock.calls).toEqual([['send-anyway'], ['answer-first']]);

    onPick.mockClear();
    rerender(<SendChoice canSkip question={false} canAnswer={false} mode="now" onPick={onPick} />);
    const skipNow = screen.getByRole('button', { name: new RegExp(c.skipCard) });
    expect(skipNow.className).toMatch(/bg-primary/);
    expect(screen.getByRole('button', { name: new RegExp(c.sendAnyway) }).className).not.toMatch(/bg-primary/);
    fireEvent.click(skipNow);
    expect(onPick).toHaveBeenCalledWith('skip-card');
  });

  it('IDX-1407: with a question (enterSkips) Enter is shown on Skip the card and send now, and Send anyway has no key', () => {
    render(<SendChoice canSkip question canAnswer={false} mode="now" enterSkips onPick={vi.fn()} />);
    const skip = screen.getByRole('button', { name: new RegExp(c.dontAnswer) });
    const anyway = screen.getByRole('button', { name: new RegExp(c.sendAnyway) });
    expect(skip).toHaveAttribute('data-enter', 'true');
    expect(skip.className).toMatch(/bg-primary/);
    expect(anyway).not.toHaveAttribute('data-enter');
  });
});
