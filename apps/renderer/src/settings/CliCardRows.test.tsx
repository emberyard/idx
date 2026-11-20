import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CliCard } from './CliCard';

describe('card rows share the card inset', () => {
  it('rows under the header sit in the same 16 px inset as the account rows and the note', () => {
    const { container } = render(<CliCard id="antigravity" title="Antigravity" rows={<div data-testid="row">Read plan usage</div>}><p>accounts</p></CliCard>);
    const wrap = container.querySelector('[data-cli-card-rows]') as HTMLElement;
    expect(wrap.className).toContain('px-4');
    expect(wrap.querySelector('[data-testid="row"]')).not.toBeNull();
  });
  it('no rows, no wrapper', () => {
    const { container } = render(<CliCard id="antigravity" title="Antigravity"><p>accounts</p></CliCard>);
    expect(container.querySelector('[data-cli-card-rows]')).toBeNull();
  });
});
