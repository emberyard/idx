import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { Entry } from './WorkRow';
import { thinkingMarkdown } from './thinkingMarkdown';

describe('thinkingMarkdown (ticket 154)', () => {
  it('puts a glued heading in its own paragraph', () => {
    expect(thinkingMarkdown('...general summary.**Assessing Core Competencies**\nNext.')).toBe('...general summary.\n\n**Assessing Core Competencies**\nNext.');
    expect(thinkingMarkdown('text\n**Heading**\nbody')).toBe('text\n\n**Heading**\nbody');
  });
  it('leaves normal text, inline bold and well-formed breaks alone', () => {
    const ok = 'One.\n\n**Heading**\n\nThis is **bold** inline.';
    expect(thinkingMarkdown(ok)).toBe(ok);
  });
});

describe('Thinking renders as markdown (ticket 154)', () => {
  it('headings show bold, not raw asterisks', async () => {
    const user = userEvent.setup();
    render(<Entry entry={{ kind: 'thinking', text: 'I read the general summary.**Assessing Core Competencies**\n\nSkills next.' }} />);
    await user.click(screen.getByRole('button', { name: /Thinking/ }));
    const strong = await screen.findByText('Assessing Core Competencies');
    expect(strong.tagName).toBe('STRONG');
    expect(document.body.textContent).not.toContain('**');
  });
});
