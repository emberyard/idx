import { size } from '@idx/tokens';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Row } from '../ui';
import { ROW_NESTED } from './geometry';

const INDENT = size['tree-indent'];

/** Apply the tree-indent token the way a stylesheet would, then read the used margin. */
function installTreeIndent(): () => void {
  const style = document.createElement('style');
  style.textContent = `[class*="spacing-tree-indent"]{margin-inline-start:${INDENT}}`;
  document.head.append(style);
  return () => style.remove();
}

const inset = (el: Element): number => parseFloat(getComputedStyle(el).marginInlineStart) || 0;

describe('chats stay indented under their project', () => {
  it('moves the nested control one tree-indent to the right of the project control and leaves the actions button flush', () => {
    const drop = installTreeIndent();
    render(
      <div>
        <Row variant="list" title="Repo" onClick={() => undefined} />
        <Row variant="list" title="Composer" onClick={() => undefined} controlProps={{ className: ROW_NESTED }} trailing={<button type="button">Chat actions</button>} />
      </div>,
    );
    const project = screen.getByRole('button', { name: 'Repo' });
    const chat = screen.getByRole('button', { name: 'Composer' });
    const actions = screen.getByRole('button', { name: 'Chat actions' });
    expect(chat.className).toContain('spacing-tree-indent');
    expect(project.className).not.toContain('spacing-tree-indent');
    expect(inset(chat) - inset(project)).toBe(parseFloat(INDENT));
    expect(actions.className).not.toContain('spacing-tree-indent');
    expect(inset(actions)).toBe(0);
    drop();
  });
});
