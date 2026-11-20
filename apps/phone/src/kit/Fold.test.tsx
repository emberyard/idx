import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { Disclosure } from './Fold';

afterEach(cleanup);

describe('phone Disclosure', () => {
  it('a closed panel is not in the page, so nothing inside it can be tabbed to or read', async () => {
    const user = userEvent.setup();
    render(<Disclosure summary="Files"><a href="#x">Open file</a></Disclosure>);
    expect(screen.queryByRole('link', { name: 'Open file' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Files' }));
    expect(screen.getByRole('link', { name: 'Open file' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Files' })).toHaveAttribute('aria-expanded', 'true');
  });
  it('a retained closed panel stays in the page but inert and hidden from readers', () => {
    render(<Disclosure retain summary="Report"><button type="button">Copy</button></Disclosure>);
    expect(screen.queryByRole('button', { name: 'Copy' })).toBeNull();
    const panel = document.querySelector('[data-fold-panel]') as HTMLElement;
    expect(panel).toHaveAttribute('inert');
    expect(panel).toHaveAttribute('aria-hidden', 'true');
  });
});
