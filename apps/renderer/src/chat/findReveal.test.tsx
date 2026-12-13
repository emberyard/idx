import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Fold } from '../ui';
import { FindBar } from './FindBar';
import { SentText } from './SentText';

/** jsdom has no layout: a paragraph is "clamped" while it carries the line-clamp style (its content is taller than its box). */
function fakeClamp() {
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockImplementation(function (this: HTMLElement) { return this.style.webkitLineClamp ? 400 : 100; });
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => 100);
}
afterEach(() => vi.restoreAllMocks());

const long = Array.from({ length: 30 }, (_, i) => `line ${i} with affi in it`).join('\n');

function Harness({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  return (<><div ref={ref} role="log">{children}</div><FindBar scope={ref} version={0} onClose={() => {}} /></>);
}
const status = () => screen.getByRole('status');

const short = Array.from({ length: 5 }, (_, i) => `line ${i} with affi in it`).join('\n');

describe('find opens folded content (IDX-1713)', () => {
  it('a match in a long message folded behind Show all lines opens it and counts every match', async () => {
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView');
    const user = userEvent.setup();
    render(<Harness><SentText text={long} /></Harness>);
    expect(screen.getByRole('button', { name: 'Show all 30 lines' })).toHaveAttribute('aria-expanded', 'false');
    await user.type(screen.getByRole('searchbox', { name: 'Find in transcript' }), 'affi');
    expect(status()).toHaveTextContent('1 of 30');
    expect(screen.getByRole('button', { name: 'Show all 30 lines' })).toHaveAttribute('aria-expanded', 'false'); // match 1 is in the preview
    await user.keyboard('{Shift>}{Enter}{/Shift}'); // previous wraps to the last match, in the folded part
    expect(status()).toHaveTextContent('30 of 30');
    expect(screen.getByRole('button', { name: 'Show less' })).toHaveAttribute('aria-expanded', 'true');
    expect(scroll).toHaveBeenCalled();
  });

  it('a match in a message clamped behind Show all opens it and scrolls to the match', async () => {
    fakeClamp();
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView');
    const user = userEvent.setup();
    render(<Harness><SentText text={short} /></Harness>);
    const toggle = screen.getByRole('button', { name: 'Show all' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await user.type(screen.getByRole('searchbox', { name: 'Find in transcript' }), 'affi');
    expect(status()).toHaveTextContent('1 of 5');
    expect(screen.getByRole('button', { name: /show less/i })).toHaveAttribute('aria-expanded', 'true');
    expect(scroll).toHaveBeenCalled();
    // next / previous keep working and the fold stays open
    await user.keyboard('{Enter}');
    expect(status()).toHaveTextContent('2 of 5');
    expect(screen.getByRole('button', { name: /show less/i })).toBeInTheDocument();
  });

  it('a match in a closed retained fold panel opens the fold', async () => {
    const user = userEvent.setup();
    render(<Harness><Fold id="f" retain label="Details"><p>the affi is here</p></Fold></Harness>);
    const head = screen.getByRole('button', { name: 'Details' });
    expect(head).toHaveAttribute('aria-expanded', 'false');
    await user.type(screen.getByRole('searchbox', { name: 'Find in transcript' }), 'affi');
    expect(status()).toHaveTextContent('1 of 1');
    expect(head).toHaveAttribute('aria-expanded', 'true');
  });
});
