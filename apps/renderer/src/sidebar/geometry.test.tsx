import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Row } from '../ui';
import { ROW_NESTED } from './geometry';

/** Apply the step the way a stylesheet would (ticket 2053: a chat under its project stands `ms-6`, 24 px, in), then read the used margin. */
function installStep(): () => void {
  const style = document.createElement('style');
  style.textContent = '[class~="ms-6"]{margin-inline-start:24px}';
  document.head.append(style);
  return () => style.remove();
}

const inset = (el: Element): number => parseFloat(getComputedStyle(el).marginInlineStart) || 0;

describe('chats stay indented under their project', () => {
  it('moves the nested control one 24 px step to the right of the project control and leaves the actions button flush', () => {
    const drop = installStep();
    render(
      <div>
        <Row variant="list" title="Repo" onClick={() => undefined} />
        <Row variant="list" title="Composer" onClick={() => undefined} controlProps={{ className: ROW_NESTED }} trailing={<button type="button">Chat actions</button>} />
      </div>,
    );
    const project = screen.getByRole('button', { name: 'Repo' });
    const chat = screen.getByRole('button', { name: 'Composer' });
    const actions = screen.getByRole('button', { name: 'Chat actions' });
    expect(chat.className.split(' ')).toContain('ms-6');
    expect(project.className.split(' ')).not.toContain('ms-6');
    expect(inset(chat) - inset(project)).toBe(24);
    expect(actions.className.split(' ')).not.toContain('ms-6');
    expect(inset(actions)).toBe(0);
    drop();
  });
});
