import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ProviderMark } from './ProviderMark';

describe('ProviderMark (IDX-1674)', () => {
  it('a known company draws its mark and, when named, says "Company · model"', () => {
    render(<ProviderMark model="openai/gpt-5.5" name="GPT-5.5" named />);
    const el = screen.getByRole('img', { name: 'OpenAI · GPT-5.5' });
    expect(el).toHaveAttribute('data-provider-mark', 'openai');
    expect(el.querySelector('[data-brand-icon="openai"]')).not.toBeNull();
  });
  it('an unknown company draws the neutral mark and never claims one', () => {
    render(<ProviderMark provider="orbit" model="orbit/orb-1" name="Orb 1" named />);
    const el = screen.getByRole('img', { name: 'Orb 1' });
    expect(el).toHaveAttribute('data-provider-mark', 'generic');
    expect(el.querySelector('[data-brand-icon="generic"]')).not.toBeNull();
  });
  it('unnamed it is decorative', () => {
    const { container } = render(<ProviderMark provider="anthropic" />);
    expect(container.querySelector('[data-provider-mark="anthropic"]')).toHaveAttribute('aria-hidden', 'true');
  });
});
