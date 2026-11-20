import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { TextLink } from './TextLink';

describe('TextLink', () => {
  it('keeps a 28 px hit area and pulls the extra height back out of the line', () => {
    render(<p>Read the <TextLink>docs</TextLink> first.</p>);
    const link = screen.getByRole('button', { name: 'docs' });
    expect(link.className).toMatch(/\bmin-h-control-xs\b/);
    expect(link.className).toContain("-my-1");
    expect(link.className).toMatch(/\binline-flex\b/);
  });
});
