import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeProject } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { NewChatHeading } from './NewChatHeading';

describe('NewChatHeading (IDX-1178 E1)', () => {
  it('names the project when the new chat has one', () => {
    renderWithIdx(<NewChatHeading project={makeProject({ id: 'p1', name: 'Billing', kind: 'repo' })} />);
    expect(screen.getByTestId('new-chat-heading')).toHaveTextContent('What should we work on in Billing?');
  });
  it('R2-16: the heading is the centred 28/34 hero, not a left-aligned section title', () => {
    renderWithIdx(<NewChatHeading project={undefined} />);
    expect(screen.getByTestId('new-chat-heading').className).toMatch(/hero-title/);
    expect(screen.getByTestId('new-chat-heading').className).toMatch(/text-center/);
    expect(screen.getByTestId('new-chat-heading').className).not.toMatch(/section-title/);
  });
  it('says the plain question with no project', () => {
    renderWithIdx(<NewChatHeading project={undefined} />);
    expect(screen.getByTestId('new-chat-heading')).toHaveTextContent('What should we work on?');
  });
});

describe('ticket 1183: the New chat page order', () => {
  it('the heading and In row (inside the intro block) go before the message box, the intro block carries the order, not its children', async () => {
    const { readFileSync } = await import('node:fs');
    const { fileURLToPath } = await import('node:url');
    const { dirname, join } = await import('node:path');
    const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'styles.css'), 'utf8');
    expect(css).toMatch(/\[data-new-chat-page\]\[data-placement='center'\] \[data-testid='composer-slot'\] \{ order: -1; \}/);
    expect(css).toMatch(/\[data-new-chat-page\]\[data-placement='center'\] \[data-new-chat-intro\] \{ order: -1; \}/);
    // the old rule matched children that are no longer flex items (the intro wraps them) and left the box above its heading
    expect(css).not.toMatch(/:is\(\[data-new-chat-heading\], \[data-in-row\]\) \{ order: -1; \}/);
  });
});
