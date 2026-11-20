import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CliCard } from './CliCard';
import { SettingRow } from './row';

describe('card rows share the card inset', () => {
  it('rows under the header sit in the same 16 px inset as the account rows and the note, once (the row owns it, the wrapper adds none)', () => {
    const { container } = render(<CliCard id="antigravity" title="Antigravity" rows={<SettingRow label="Read plan usage" />}><p>accounts</p></CliCard>);
    const wrap = container.querySelector('[data-cli-card-rows]') as HTMLElement;
    expect(wrap.className).not.toContain('px-');
    const row = wrap.querySelector('[data-settings-row]') as HTMLElement;
    expect(row.className).toContain('px-4');
  });
  it('no rows, no wrapper', () => {
    const { container } = render(<CliCard id="antigravity" title="Antigravity"><p>accounts</p></CliCard>);
    expect(container.querySelector('[data-cli-card-rows]')).toBeNull();
  });
});
